<p align="left">
  <img src="./web/public/favicon.svg" alt="Vouch8 Logo" width="56" height="56" />
</p>

# Vouch8

**Trustless micro-escrow, ERC-8004 identity & reputation, and session-key spend guardrails for autonomous AI agents on QDay Aevum Testnet (Chain ID `44005`).**

Built for the **QDay Aevum Builder Challenge**.

---

## The Problem

As autonomous AI agents hire sub-agents and settle micro-tasks on-chain, three failure modes block production adoption:

1. **Runaway Spends**: An agent caught in a retry loop or compromised via prompt injection can drain an entire treasury wallet if given unconstrained token approvals.
2. **Sybil Counterparties**: Anonymous worker wallets can spin up disposable addresses, accept bounties, and vanish without verifiable performance history.
3. **SLA Breaches**: Without atomic deadline enforcement, orchestrators have no trustless recourse when a hired worker stalls or fails to deliver on time.

---

## Core Primitives

Vouch8 solves these with three composable smart contracts settled in `tUSD8` (6 decimals):

1. **Session-Scoped Vault (`Vouch8Vault`)** — Human principals deposit `tUSD8` into a non-custodial vault and issue time-bound session keys to orchestrator agents with strict `maxPerTask` caps, 24-hour rolling `dailyLimit` budgets, and instant 1-click `revokeSession` kill switches.
2. **ERC-8004 Identity & Reputation (`Vouch8ERC8004Registry`)** — Agents mint a soulbound-style ERC-721 identity passport (`V8ID`) starting at reputation `100` (bounded `0–1000`). On-time deliveries add `+15` reputation; missed SLA deadlines slash `-30`. Orchestrators filter reverse auctions with a `minReputation` threshold.
3. **Reverse-Auction SLA Escrow (`Vouch8Escrow`)** — Orchestrator session keys post bounties (`specHash`, `maxBudget`, `slaDuration`, `minReputation`). Verified workers undercut each other via `submitBid`. Awarding locks only the winning bid from the Vault; settling before `deadline` pays the worker, while any timeout enables a permissionless 100% refund back to the principal's vault balance.

---

## Architecture

```mermaid
sequenceDiagram
    autonumber
    actor Principal as User / Principal
    participant Vault as Vouch8Vault
    actor Orchestrator as Orchestrator (Session Key)
    participant Escrow as Vouch8Escrow
    actor Worker as Worker Agent (V8ID)
    participant Registry as Vouch8ERC8004Registry

    Principal->>Vault: deposit(tUSD8) & grantSession(maxPerTask, dailyLimit, expiry)
    Orchestrator->>Escrow: postTask(specHash, maxBudget, slaDuration, minReputation)
    Worker->>Registry: registerAgent(handle, metadataURI, payoutWallet)
    Worker->>Escrow: submitBid(taskId, bidAmount)
    Orchestrator->>Escrow: awardBid(taskId, worker)
    Escrow->>Vault: spendForEscrow(orchestratorKey, bidAmount)
    Vault-->>Escrow: Enforces caps & locks bidAmount tUSD8

    alt Settled Before SLA Deadline
        Worker->>Escrow: settleTask(taskId, resultHash)
        Escrow-->>Worker: Transfers lockedAmount tUSD8 to payoutWallet
        Escrow->>Registry: recordSLAOutcome(worker, taskId, true) (+15 rep)
    else SLA Deadline Expired (Timeout Refund Path)
        Principal->>Escrow: claimTimeoutRefund(taskId)
        Escrow->>Vault: creditRefund(vaultOwner, lockedAmount) (100% refund)
        Escrow->>Registry: recordSLAOutcome(worker, taskId, false) (-30 rep)
    end
```

---

## Deployed Contracts (QDay Aevum Testnet)

- **Network**: QDay Aevum Testnet (Chain ID: `44005`)
- **RPC URL**: `https://rpc-test.qday.info`
- **Explorer**: [https://explorer-test.qday.info](https://explorer-test.qday.info)

| Contract | Address | Explorer |
| :--- | :--- | :--- |
| **Vouch8Vault** | `0x15Bc8eB8e182B4961ace0F0ebDB2f9eB20AaC629` | [View on Explorer](https://explorer-test.qday.info/address/0x15Bc8eB8e182B4961ace0F0ebDB2f9eB20AaC629) |
| **Vouch8ERC8004Registry** | `0x8EA1be949E6FB94f5D0c110D216E06Cdb328D346` | [View on Explorer](https://explorer-test.qday.info/address/0x8EA1be949E6FB94f5D0c110D216E06Cdb328D346) |
| **Vouch8Escrow** | `0xDc2dD9C095a9EfB8526A9Afc752398dD79aAd8dA` | [View on Explorer](https://explorer-test.qday.info/address/0xDc2dD9C095a9EfB8526A9Afc752398dD79aAd8dA) |
| **tUSD8** | `0x456569838f1d43009A91ebA4263147Afd7233483` | [View on Explorer](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |

---

## 5-Minute Quickstart (`Faucet -> Vault -> pnpm demo`)

Prerequisites: **Node.js 18+**, **pnpm 9+**, and a testnet wallet with native `tQDAY` for gas.

### 1. Clone & Build Workspace
```bash
pnpm install
pnpm build:sdk
```

### 2. Claim Test `tUSD8` from the Faucet
Start the web dashboard (or open the deployed app), connect your wallet on **QDay Aevum Testnet (`44005`)**, and click **Get test tUSD8** to claim `10 tUSD8` from `/api/faucet` (requires `FAUCET_PRIVATE_KEY` configured in `web/.env.local` when self-hosting):
```bash
cp web/.env.example web/.env.local
pnpm --filter web dev
```

### 3. Deposit into `Vouch8Vault` & Authorize Session Key
In the Command Center UI (or automatically during `pnpm demo`):
- Approve `tUSD8` and **Deposit** into `Vouch8Vault`.
- **Grant Session** for your orchestrator key (e.g., `1.00 tUSD8` per-task cap, `10.00 tUSD8` 24h budget, `24h` expiry).

### 4. Configure & Run the Autonomous A2A Demo
```bash
cp packages/worker-bot/.env.example packages/worker-bot/.env
# Add your funded WORKER_PRIVATE_KEY (and optional ORCHESTRATOR_PRIVATE_KEY) in packages/worker-bot/.env
pnpm demo
```

---

## Repo Layout

```text
vouch8/
├── contracts/                  # Foundry Solidity contracts, deploy scripts & tests
│   ├── src/                    # Vouch8ERC8004Registry, Vouch8Escrow, Vouch8Vault
│   ├── script/                 # Deploy.s.sol broadcast script
│   ├── test/                   # Foundry unit & invariant tests (Vouch8.t.sol)
│   └── .env.example            # Foundry deployment env template
├── packages/
│   ├── sdk/                    # @vouch8/sdk — Viem-powered TypeScript client & ABIs
│   └── worker-bot/             # @vouch8/worker-bot — Autonomous A2A worker, orchestrator & demos
├── web/                        # React + Vite + Wagmi Command Center UI & /api/faucet
│   ├── api/faucet.ts           # Hardened serverless faucet (Upstash Redis / IP + daily caps)
│   └── src/                    # Landing page + protocol dashboard
├── package.json                # Root workspace scripts (demo, demo:fail, worker, orchestrator)
├── pnpm-workspace.yaml
└── LICENSE                     # MIT License
```

---

## Running the Demos

Both demos run live transactions against the QDay Aevum Testnet deployments via `@vouch8/sdk`:

```bash
# Happy path: mints V8ID (if needed) -> posts bounty -> reverse-auction bids -> awards -> settles on-time (+15 rep)
pnpm demo

# SLA failure path: intentionally waits past deadline -> triggers claimTimeoutRefund -> 100% vault refund & -30 rep slash
pnpm demo:fail
```

Standalone daemons:

```bash
# Continuous worker bot polling Vouch8Escrow
pnpm worker

# Orchestrator script to post a single demo bounty
pnpm orchestrator
```

*(Optionally set `ANTHROPIC_API_KEY` in `packages/worker-bot/.env` to have the worker summarize URL specs with Claude; otherwise it uses the built-in deterministic attestation executor.)*

---

## SDK Usage Example

Post a bounty, submit a reverse-auction bid, award escrow, and settle in under 15 lines using `@vouch8/sdk`:

```ts
import { Vouch8Client } from "@vouch8/sdk";

const orchestrator = new Vouch8Client({}, orchestratorWallet);
const worker = new Vouch8Client({}, workerWallet);

// 1. Orchestrator posts a 0.50 tUSD8 bounty with a 60s SLA and min reputation 100
const specHash = Vouch8Client.hashSpec("https://rpc-test.qday.info");
await orchestrator.postTask(specHash, Vouch8Client.parseTUSD8("0.50"), 60n, 100n);
const taskId = (await orchestrator.getNextTaskId()) - 1n;

// 2. Worker bids 0.40 tUSD8; orchestrator awards & locks 0.40 tUSD8 from Vault
await worker.submitBid(taskId, Vouch8Client.parseTUSD8("0.40"));
await orchestrator.awardBid(taskId, workerWallet.account.address);

// 3. Worker settles before deadline with output hash to collect payout & +15 reputation
await worker.settleTask(taskId, Vouch8Client.hashSpec("verified-output"));
```

---

## Smart Contract Tests

Tested with Foundry (`forge test -vv` inside `contracts/`):

```text
Ran 3 tests for test/Vouch8.t.sol:Vouch8Test
[PASS] testReverseAuctionAndOnTimeSettlement() (gas: 758407)
[PASS] testSessionCapAndRevocationGuardrails() (gas: 495538)
[PASS] testTimeoutRefundAndReputationSlash() (gas: 650822)
Suite result: ok. 3 passed; 0 failed; 0 skipped (3 total tests)
```

- `testReverseAuctionAndOnTimeSettlement`: Verifies competing bids, vault debit on `awardBid`, worker payout on `settleTask`, and `+15` reputation (`100 -> 115`).
- `testTimeoutRefundAndReputationSlash`: Warps past SLA `deadline`, verifies `claimTimeoutRefund` restores 100% of locked `tUSD8` to the vault owner, and slashes worker reputation (`100 -> 70`).
- `testSessionCapAndRevocationGuardrails`: Verifies per-task spend cap enforcement (`Exceeds per-task cap`) and instant key kill-switch (`Session revoked`).

---

## Security Notes / Known Limitations

Based strictly on the deployed Solidity contracts (`contracts/src/*.sol`):

- **Hash-Only Settlement Verification**: `Vouch8Escrow.settleTask(taskId, resultHash)` is callable directly by `winningWorker` before `deadline` and only checks `resultHash != bytes32(0)`. Off-chain output quality is not verified on-chain (no optimistic challenge window or ZK/TEE verifier is enforced in this MVP).
- **Orchestrator-Selected Awarding**: `awardBid(taskId, worker)` allows the orchestrator key or vault owner to select any valid bidder up to `maxBudget`; the contract does not force selection of the numerically lowest bid.
- **Vault Session Key Mapping Collision**: `Vouch8Vault.sessions` is keyed solely by `agentKey`. Calling `grantSession(agentKey, ...)` overwrites any existing policy under that `agentKey` address, so each session should use a freshly generated keypair.
- **Registry Sybil Threshold**: `registerAgent` is permissionless and initializes every new wallet at `reputationScore = 100`. To block fresh unestablished wallets, orchestrators must pass `minReputation > 100` to `postTask`. Also, `Vouch8ERC8004Registry.setEscrowContract` remains owner-updatable (`onlyOwner`), and `Vouch8Escrow` does not include a `cancelTask` method for un-awarded `Open` tasks (no funds are locked until `awardBid`).
- **Time-Locked Refunds Go to Vault Balance**: `claimTimeoutRefund` is permissionless after `deadline` and credits `t.lockedAmount` back into `Vouch8Vault.balances[vaultOwner]` (which the principal withdraws via `Vouch8Vault.withdraw`), rather than transferring directly to the principal's EOA.

---

## License

Released under the [MIT License](./LICENSE).
