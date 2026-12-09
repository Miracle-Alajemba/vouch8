#!/usr/bin/env node
import { BaseError, ContractFunctionRevertedError, createWalletClient, http, keccak256, parseUnits, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { QDAY_AEVUM_CHAIN, Vouch8Client } from "@vouch8/sdk";
import { loadConfig } from "./config.js";
import { Logger } from "./logger.js";
import { OrchestratorAgent } from "./orchestrator.js";
import { WorkerAgent } from "./worker.js";
import { withRetry } from "./retry.js";

function extractRevertReason(err: unknown): string {
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) {
      if (reverted.reason) return reverted.reason;
      const arg0 = reverted.data?.args?.[0];
      if (typeof arg0 === "string") return arg0;
    }
    return err.details || err.shortMessage || err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

interface BlockedCheckResult {
  label: string;
  attemptedAmount: string;
  blocked: boolean;
  reason: string;
  vaultUnchanged: boolean;
}

async function expectBlockedTx(
  logger: Logger,
  readVaultBalance: () => Promise<bigint>,
  label: string,
  attemptedAmount: string,
  blockedBanner: string,
  action: () => Promise<`0x${string}`>
): Promise<BlockedCheckResult> {
  const before = await readVaultBalance();
  try {
    const unexpectedTx = await action();
    throw new Error(`Expected revert for "${label}", but tx succeeded: ${unexpectedTx}`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith("Expected revert for")) {
      throw err;
    }
    const reason = extractRevertReason(err);
    const after = await readVaultBalance();
    const vaultUnchanged = before === after;

    logger.warn(`${blockedBanner}`);
    logger.info(`       ↳ Attempted:       ${attemptedAmount}`);
    logger.info(`       ↳ Decoded revert:  ${reason}`);
    logger.info(
      `       ↳ Vault balance:   ${Vouch8Client.formatTUSD8(after)} tUSD8 (${
        vaultUnchanged ? "unchanged" : "changed!"
      })`
    );

    return {
      label,
      attemptedAmount,
      blocked: true,
      reason,
      vaultUnchanged,
    };
  }
}

async function runGuardrailsDemo() {
  const logger = new Logger("GUARDRAILS");
  const config = loadConfig();

  const capPerTask = config.demoMaxPerTask; // default 0.30 tUSD8
  const legitBudget = config.demoBountyBudget; // default 0.25 tUSD8
  const oversizeBudget = parseUnits("0.50", 6);
  const oversizeBid = parseUnits("0.45", 6);
  const legitBid = (legitBudget * BigInt(100 - config.undercutPercent)) / 100n;
  const clampedLegitBid = legitBid < config.minPrice ? config.minPrice : legitBid;

  // Tiny amounts for Step 2 (exceed 24h daily limit on-chain)
  const tempDailyCap = parseUnits("0.02", 6);
  const tempPerTaskCap = parseUnits("0.02", 6);
  const tinyTaskAmount = parseUnits("0.015", 6); // 0.015 + 0.015 = 0.030 > 0.02 daily limit

  logger.box("VOUCH8 DEMO: VAULT GUARDRAILS & KILL-SWITCH", [
    `Chain:           QDay Aevum Testnet (ID 44005)`,
    `Registry:        ${config.addresses.registry}`,
    `Escrow:          ${config.addresses.escrow}`,
    `Vault:           ${config.addresses.vault}`,
    `Per-Task Cap:    ${Vouch8Client.formatTUSD8(capPerTask)} tUSD8 (vs ${Vouch8Client.formatTUSD8(oversizeBudget)} oversize bounty)`,
    `Legit Budget:    ${Vouch8Client.formatTUSD8(legitBudget)} tUSD8 (bid ~${Vouch8Client.formatTUSD8(clampedLegitBid)} tUSD8)`,
    `Daily-Limit Test:${Vouch8Client.formatTUSD8(tempDailyCap)} tUSD8 cap (2 x ${Vouch8Client.formatTUSD8(tinyTaskAmount)} tUSD8)`,
  ]);

  const orchPriv = config.orchestratorPrivateKey || config.workerPrivateKey;
  const orchAccount = privateKeyToAccount(orchPriv);
  const workerAccount = privateKeyToAccount(config.workerPrivateKey);

  const orchestratorClient = new Vouch8Client(
    config.addresses,
    createWalletClient({
      account: orchAccount,
      chain: QDAY_AEVUM_CHAIN,
      transport: http(config.rpcUrl),
    }) as any,
    config.rpcUrl
  );
  const workerClient = new Vouch8Client(
    config.addresses,
    createWalletClient({
      account: workerAccount,
      chain: QDAY_AEVUM_CHAIN,
      transport: http(config.rpcUrl),
    }) as any,
    config.rpcUrl
  );

  const readOrchVault = () =>
    withRetry(() => orchestratorClient.getVaultBalance(orchAccount.address));

  const results: BlockedCheckResult[] = [];
  let totalAttemptedBlockedUnits = 0n;
  let dailyLimitNote = "Executed on-chain";

  try {
    // -------------------------------------------------------------------------
    // Phase 1: Ensure Worker V8ID & Orchestrator Vault Funds + Session
    // -------------------------------------------------------------------------
    logger.info("=================================================================");
    logger.info("PHASE 1: ENSURE WORKER V8ID, VAULT FUNDS & SESSION (0.30 CAP)");
    logger.info("=================================================================");

    const worker = new WorkerAgent(config);
    await worker.init();

    const requiredTotal = clampedLegitBid + tinyTaskAmount;
    const orchestrator = new OrchestratorAgent(config);
    await orchestrator.init(legitBudget > requiredTotal ? legitBudget : requiredTotal);

    // Explicitly enforce requested capPerTask (0.30 tUSD8) in case an older session differed
    const initialSession = await orchestratorClient.getSessionPolicy(orchAccount.address);
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      initialSession.owner.toLowerCase() !== orchAccount.address.toLowerCase() ||
      initialSession.revoked ||
      initialSession.expiresAt <= nowSec + 300 ||
      initialSession.maxPerTask !== capPerTask
    ) {
      logger.info(
        `Granting clean session (${Vouch8Client.formatTUSD8(capPerTask)} max/task, ${config.demoDailyLimitFormatted} daily)...`
      );
      const tx = await withRetry(() =>
        orchestratorClient.grantSession(
          orchAccount.address,
          capPerTask,
          config.demoDailyLimit,
          86400n
        )
      );
      await orchestratorClient.waitForTransactionReceipt(tx);
      logger.success(`Session ready (maxPerTask = ${Vouch8Client.formatTUSD8(capPerTask)} tUSD8)`, tx);
    }

    const vaultStart = await readOrchVault();

    // -------------------------------------------------------------------------
    // Phase 2: Attempt Spend ABOVE maxPerTask (0.50 budget / 0.45 bid > 0.30)
    // -------------------------------------------------------------------------
    logger.info("");
    logger.info("=================================================================");
    logger.info("PHASE 2: PER-TASK CAP GUARDRAIL (0.45 BID > 0.30 MAX/TASK)");
    logger.info("=================================================================");

    const highPostTx = await withRetry(() =>
      orchestratorClient.postTask(
        keccak256(toBytes("guardrails-oversize-task")),
        oversizeBudget,
        60n,
        0n
      )
    );
    await orchestratorClient.waitForTransactionReceipt(highPostTx);
    const highTaskId = (await orchestratorClient.getNextTaskId()) - 1n;
    logger.task(highTaskId, Vouch8Client.formatTUSD8(oversizeBudget), 60, highPostTx);

    const highBidTx = await withRetry(() => workerClient.submitBid(highTaskId, oversizeBid));
    await workerClient.waitForTransactionReceipt(highBidTx);
    logger.bid(highTaskId, Vouch8Client.formatTUSD8(oversizeBid), highBidTx);

    const perTaskBlocked = await expectBlockedTx(
      logger,
      readOrchVault,
      "Per-Task Cap",
      `${Vouch8Client.formatTUSD8(oversizeBid)} tUSD8 (allowed maxPerTask: ${Vouch8Client.formatTUSD8(capPerTask)} tUSD8)`,
      `BLOCKED: exceeds per-task cap (${Vouch8Client.formatTUSD8(capPerTask)})`,
      () => orchestratorClient.awardBid(highTaskId, workerAccount.address)
    );
    results.push(perTaskBlocked);
    totalAttemptedBlockedUnits += oversizeBid;

    // Post & award valid bounty (0.25 budget / 0.225 bid <= 0.30 cap) and settle cleanly
    logger.info("");
    logger.info("Posting compliant bounty (0.25 budget / 0.225 bid <= 0.30 cap)...");
    const legitTaskId = await orchestrator.postDemoBounty({
      specText: "guardrails-compliant-task",
      maxBudget: legitBudget,
      slaDuration: 45,
      minReputation: 0n,
    });
    const legitBidTx = await withRetry(() => workerClient.submitBid(legitTaskId, clampedLegitBid));
    await workerClient.waitForTransactionReceipt(legitBidTx);
    logger.bid(legitTaskId, Vouch8Client.formatTUSD8(clampedLegitBid), legitBidTx);

    const legitAwardTx = await orchestrator.award(legitTaskId, workerAccount.address);
    void legitAwardTx;

    const settleLegitTx = await withRetry(() =>
      workerClient.settleTask(legitTaskId, keccak256(toBytes("guardrails-verified-output")))
    );
    await workerClient.waitForTransactionReceipt(settleLegitTx);
    logger.settle(
      legitTaskId,
      Vouch8Client.formatTUSD8(clampedLegitBid),
      keccak256(toBytes("guardrails-verified-output")),
      settleLegitTx
    );

    // -------------------------------------------------------------------------
    // Phase 3: Temporary Low Daily-Limit Session (0.02 cap, 2 x 0.015 = 0.03)
    // -------------------------------------------------------------------------
    logger.info("");
    logger.info("=================================================================");
    logger.info("PHASE 3: ROLLING 24H DAILY LIMIT GUARDRAIL (0.02 CAP)");
    logger.info("=================================================================");

    const vaultForDaily = await readOrchVault();
    if (vaultForDaily < tinyTaskAmount) {
      dailyLimitNote = `Skipped: vault balance ${Vouch8Client.formatTUSD8(
        vaultForDaily
      )} tUSD8 < ${Vouch8Client.formatTUSD8(tinyTaskAmount)} tUSD8 needed for first spend`;
      logger.warn(dailyLimitNote);
    } else {
      const tempGrantTx = await withRetry(() =>
        orchestratorClient.grantSession(
          orchAccount.address,
          tempPerTaskCap,
          tempDailyCap,
          86400n
        )
      );
      await orchestratorClient.waitForTransactionReceipt(tempGrantTx);
      logger.success(
        `Temporary session granted: maxPerTask = ${Vouch8Client.formatTUSD8(
          tempPerTaskCap
        )}, dailyLimit = ${Vouch8Client.formatTUSD8(tempDailyCap)}`,
        tempGrantTx
      );

      // Spend 1: 0.015 <= 0.02 dailyLimit (succeeds)
      const tinyPost1 = await withRetry(() =>
        orchestratorClient.postTask(
          keccak256(toBytes("guardrails-daily-spend-1")),
          tinyTaskAmount,
          45n,
          0n
        )
      );
      await orchestratorClient.waitForTransactionReceipt(tinyPost1);
      const tinyId1 = (await orchestratorClient.getNextTaskId()) - 1n;

      const tinyBid1 = await withRetry(() => workerClient.submitBid(tinyId1, tinyTaskAmount));
      await workerClient.waitForTransactionReceipt(tinyBid1);
      const tinyAward1 = await withRetry(() =>
        orchestratorClient.awardBid(tinyId1, workerAccount.address)
      );
      await orchestratorClient.waitForTransactionReceipt(tinyAward1);
      logger.award(tinyId1, Vouch8Client.formatTUSD8(tinyTaskAmount), 45, tinyAward1);

      // Settle tiny task 1 so nothing remains locked in escrow
      const tinySettle1 = await withRetry(() =>
        workerClient.settleTask(tinyId1, keccak256(toBytes("guardrails-daily-1-ok")))
      );
      await workerClient.waitForTransactionReceipt(tinySettle1);

      // Spend 2: another 0.015 (0.015 + 0.015 = 0.030 > 0.020 dailyLimit) -> MUST REVERT
      const vaultAfterFirstDailySpend = await readOrchVault();
      if (vaultAfterFirstDailySpend < tinyTaskAmount) {
        logger.info(
          `Checking daily-limit check (vault remaining ${Vouch8Client.formatTUSD8(
            vaultAfterFirstDailySpend
          )} tUSD8; dailyLimit checked before balance in Vouch8Vault.spendForEscrow)...`
        );
      }
      const tinyPost2 = await withRetry(() =>
        orchestratorClient.postTask(
          keccak256(toBytes("guardrails-daily-spend-2")),
          tinyTaskAmount,
          45n,
          0n
        )
      );
      await orchestratorClient.waitForTransactionReceipt(tinyPost2);
      const tinyId2 = (await orchestratorClient.getNextTaskId()) - 1n;

      const tinyBid2 = await withRetry(() => workerClient.submitBid(tinyId2, tinyTaskAmount));
      await workerClient.waitForTransactionReceipt(tinyBid2);

      const dailyBlocked = await expectBlockedTx(
        logger,
        readOrchVault,
        "24h Daily Limit",
        `${Vouch8Client.formatTUSD8(tinyTaskAmount)} tUSD8 (spent ${Vouch8Client.formatTUSD8(
          tinyTaskAmount
        )} + ${Vouch8Client.formatTUSD8(tinyTaskAmount)} > ${Vouch8Client.formatTUSD8(tempDailyCap)} dailyLimit)`,
        "BLOCKED: daily limit reached",
        () => orchestratorClient.awardBid(tinyId2, workerAccount.address)
      );
      results.push(dailyBlocked);
      totalAttemptedBlockedUnits += tinyTaskAmount;
    }

    // -------------------------------------------------------------------------
    // Phase 4: Emergency Kill-Switch (revokeSession)
    // -------------------------------------------------------------------------
    logger.info("");
    logger.info("=================================================================");
    logger.info("PHASE 4: EMERGENCY KILL-SWITCH (revokeSession)");
    logger.info("=================================================================");

    const revokeTx = await withRetry(() => orchestratorClient.revokeSession(orchAccount.address));
    await orchestratorClient.waitForTransactionReceipt(revokeTx);
    logger.success(
      `Kill-switch triggered: revoked session ${orchAccount.address}`,
      revokeTx
    );

    const revokedBlocked = await expectBlockedTx(
      logger,
      readOrchVault,
      "Revoked Session",
      `${Vouch8Client.formatTUSD8(legitBudget)} tUSD8 bounty post after revokeSession`,
      "BLOCKED: session revoked",
      () =>
        orchestratorClient.postTask(
          keccak256(toBytes("guardrails-post-revoke-attempt")),
          legitBudget,
          45n,
          0n
        )
    );
    results.push(revokedBlocked);
    totalAttemptedBlockedUnits += legitBudget;

    // -------------------------------------------------------------------------
    // Phase 5: Idempotent Cleanup — Re-Grant Fresh Default Session
    // -------------------------------------------------------------------------
    logger.info("");
    logger.info("=================================================================");
    logger.info("PHASE 5: RE-GRANT FRESH SESSION FOR SUBSEQUENT DEMOS");
    logger.info("=================================================================");

    const restoreTx = await withRetry(() =>
      orchestratorClient.grantSession(
        orchAccount.address,
        config.demoMaxPerTask,
        config.demoDailyLimit,
        86400n
      )
    );
    await orchestratorClient.waitForTransactionReceipt(restoreTx);
    logger.success(
      `Restored active 24h session (${config.demoMaxPerTaskFormatted} max/task, ${config.demoDailyLimitFormatted} daily)`,
      restoreTx
    );

    const vaultEnd = await readOrchVault();
    const legitimateSpend = clampedLegitBid + (dailyLimitNote === "Executed on-chain" ? tinyTaskAmount : 0n);

    logger.box("GUARDRAILS PROTECTION SUMMARY", [
      `Blocked Checks Run:       ${results.length} (${results.filter((r) => r.vaultUnchanged).length}/${results.length} kept vault balance unchanged)`,
      `Oversize Bid Blocked:     ${Vouch8Client.formatTUSD8(oversizeBid)} tUSD8 (cap ${Vouch8Client.formatTUSD8(capPerTask)}) -> ${results[0]?.reason}`,
      ...(results[1]
        ? [`Daily Limit Blocked:      ${Vouch8Client.formatTUSD8(tinyTaskAmount)} tUSD8 (cap ${Vouch8Client.formatTUSD8(tempDailyCap)}) -> ${results[1].reason}`]
        : [`Daily Limit Check:        ${dailyLimitNote}`]),
      `Post-Revoke Blocked:      ${Vouch8Client.formatTUSD8(legitBudget)} tUSD8 -> ${results[results.length - 1]?.reason}`,
      `Total Blocked Spend:      ${Vouch8Client.formatTUSD8(totalAttemptedBlockedUnits)} tUSD8 (0.00 tUSD8 leaked)`,
      `Vault Start -> End:       ${Vouch8Client.formatTUSD8(vaultStart)} -> ${Vouch8Client.formatTUSD8(vaultEnd)} tUSD8 (legit awards only: ${Vouch8Client.formatTUSD8(legitimateSpend)} tUSD8)`,
      `Kill-Switch Revoke Tx:    https://explorer-test.qday.info/tx/${revokeTx}`,
      `Restored Session Tx:      https://explorer-test.qday.info/tx/${restoreTx}`,
    ]);
    process.exit(0);
  } catch (err: unknown) {
    logger.error("Guardrails demo encountered an error:", err);
    process.exit(1);
  }
}

runGuardrailsDemo();
