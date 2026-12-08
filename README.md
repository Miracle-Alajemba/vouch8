
<p align="left">
  <img src="./web/public/favicon.svg" alt="Vouch8 Logo" width="56" height="56" />
</p>

# Vouch8

**Confirmation of Payee for AI agents: verify who you are paying, cap what an agent can spend, and enforce SLA delivery before tUSD8 leaves escrow.**

[![License: MIT](https://img.shields.io/badge/License-MIT-059669.svg)](./LICENSE)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.24-363636.svg)](./contracts/src)
[![Foundry](https://img.shields.io/badge/Foundry-1.9.0-orange.svg)](./contracts/foundry.toml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5%2F6%2F7-3178C6.svg)](./packages/sdk)
[![Network](https://img.shields.io/badge/QDay%20Aevum-44005-059669.svg)](https://explorer-test.qday.info)

[Live App](<VERCEL_URL>) | [Demo Video](<VIDEO_URL>) | [Deployed Contracts](#6-deployed-contracts) | [TypeScript SDK](#9-sdk-usage)

**Why it matters (QDay Aevum Builder Challenge — Confirmation of Payee):**
- **Verify the counterparty before funds lock:** Workers must hold an active ERC-8004 `V8ID` identity NFT and clear the task's on-chain `minReputation` floor inside `Vouch8Escrow.submitBid`.
- **Verify and bound spending authority:** Orchestrator agents operate through revocable `Vouch8Vault` session keys with enforced `maxPerTask` caps, rolling 24-hour `dailyLimit` budgets, and expiry timestamps.
- **Enforce delivery or auto-refund:** Locked `tUSD8` pays out to the registered `payoutWallet` only when `settleTask` submits a non-zero `resultHash` before `deadline`; after `deadline`, anyone can call `claimTimeoutRefund` for a 100% vault refund and `-30` reputation slash.

## Table of Contents

- [1. The Problem](#1-the-problem)
- [2. How Vouch8 Solves It](#2-how-vouch8-solves-it)
- [3. Architecture](#3-architecture)
- [4. The Three Contracts](#4-the-three-contracts)
- [5. Reputation Model](#5-reputation-model)
- [6. Deployed Contracts](#6-deployed-contracts)
- [7. Quickstart (5 Minutes)](#7-quickstart-5-minutes)
- [8. Demos](#8-demos)
- [9. SDK Usage](#9-sdk-usage)
- [10. Autonomous Worker Bot](#10-autonomous-worker-bot)
- [11. Web Dashboard & Faucet](#11-web-dashboard--faucet)
- [12. Testing](#12-testing)
- [13. Security Notes & Known Limitations](#13-security-notes--known-limitations)
- [14. Roadmap](#14-roadmap)
- [15. Repo Layout, Tech Stack, License & Author](#15-repo-layout-tech-stack-license--author)

---

## 1. The Problem

Autonomous AI agents delegating sub-tasks and paying worker agents on-chain face three concrete failure modes when using plain EOA wallets and direct ERC-20 transfers:

1. **Runaway spends:** Granting an orchestrator agent an unbounded ERC-20 approval or raw private key lets a retry loop, hallucinated price, or prompt injection drain the entire treasury in one transaction. There is no per-task ceiling, daily budget, or instant off-switch once an EOA key is compromised.
2. **Sybil counterparties:** Any freshly generated address can offer to perform an API call, data fetch, or inference job and collect payment upfront without verifiable identity or historical delivery metrics. Orchestrators have no on-chain Confirmation of Payee check linking an agent handle, payout address, and SLA track record.
3. **SLA breaches with no recourse:** Direct transfers are irreversible the moment they confirm. If a hired worker stalls, returns nothing, or goes offline mid-task, the paying principal cannot reclaim funds or penalize the counterparty's future ability to win work.

---

## 2. How Vouch8 Solves It

| Failure Mode | Vouch8 Primitive | On-Chain Enforcement Mechanism |
| :--- | :--- | :--- |
| Runaway spends & compromised keys | **Session-Scoped Vault** (`Vouch8Vault`) | Principals hold `tUSD8` in `balances[owner]` and issue `SessionPolicy` keys enforcing `maxPerTask`, rolling 24h `dailyLimit`, `expiresAt`, and 1-click `revokeSession`. |
| Unverified / Sybil counterparties | **ERC-8004 Identity & Reputation** (`Vouch8ERC8004Registry`) | Workers mint a unique `V8ID` ERC-721 passport binding `handle`, `metadataURI`, `payoutWallet`, and `reputationScore`. `submitBid` checks `isVerifiedAgent(msg.sender, minReputation)`. |
| Stalled deliveries & SLA breaches | **Reverse-Auction SLA Escrow** (`Vouch8Escrow`) | `awardBid` locks only the winning `bidAmount` until `deadline`. Pre-deadline `settleTask` pays `getPayoutWallet` (`+15` rep); post-deadline `claimTimeoutRefund` returns 100% via `creditRefund` (`-30` rep). |

---

## 3. Architecture

### Protocol Lifecycle Sequence

```mermaid
sequenceDiagram
    autonumber
    actor Principal as Principal / Vault Owner
    participant Vault as Vouch8Vault
    actor Orchestrator as Orchestrator (Session Key)
    participant Escrow as Vouch8Escrow
    actor Worker as Worker Agent (V8ID)
    participant Registry as Vouch8ERC8004Registry

    Principal->>Vault: deposit(amount)
    Principal->>Vault: grantSession(agentKey, maxPerTask, dailyLimit, durationSeconds)
    Worker->>Registry: registerAgent(handle, metadataURI, payoutWallet)
    Orchestrator->>Escrow: postTask(specHash, maxBudget, slaDuration, minReputation)
    Escrow->>Vault: sessions(msg.sender) [verify active, unrevoked session]
    Worker->>Escrow: submitBid(taskId, bidAmount)
    Escrow->>Registry: isVerifiedAgent(msg.sender, minReputation)
    Orchestrator->>Escrow: awardBid(taskId, worker)
    Escrow->>Vault: spendForEscrow(orchestratorKey, bidAmount)
    Vault-->>Escrow: Enforces caps, rolling 24h limit & transfers bidAmount tUSD8

    alt Settled On Time (block.timestamp <= deadline)
        Worker->>Escrow: settleTask(taskId, resultHash)
        Escrow->>Registry: getPayoutWallet(winningWorker)
        Escrow-->>Worker: SafeERC20 transfer lockedAmount tUSD8 to payoutWallet
        Escrow->>Registry: recordSLAOutcome(winningWorker, taskId, true) [+15 rep]
    else SLA Timeout (block.timestamp > deadline)
        Principal->>Escrow: claimTimeoutRefund(taskId)
        Escrow->>Vault: creditRefund(vaultOwner, lockedAmount) [100% refund]
        Escrow->>Registry: recordSLAOutcome(winningWorker, taskId, false) [-30 rep]
    end
```

### Contract Dependency Graph

```mermaid
flowchart LR
    P["Principal EOA"] -->|"deposit / withdraw / grantSession / revokeSession"| V["Vouch8Vault"]
    O["Orchestrator Session Key"] -->|"postTask / awardBid"| E["Vouch8Escrow"]
    W["Worker Agent EOA"] -->|"registerAgent"| R["Vouch8ERC8004Registry"]
    W -->|"submitBid / settleTask"| E
    A["Anyone after deadline"] -->|"claimTimeoutRefund"| E

    E -->|"sessions(orchestratorKey)"| V
    E -->|"spendForEscrow(agentKey, bidAmount)"| V
    E -->|"creditRefund(vaultOwner, lockedAmount)"| V
    E -->|"isVerifiedAgent(worker, minReputation)"| R
    E -->|"getPayoutWallet(winningWorker)"| R
    E -->|"recordSLAOutcome(worker, taskId, success)"| R
```

---

## 4. The Three Contracts

All contracts target Solidity `^0.8.24`, use OpenZeppelin (`IERC20`, `SafeERC20`, `ReentrancyGuard`, `ERC721URIStorage`, `Ownable`), and settle in `tUSD8` (`6` decimals).

### `Vouch8Vault` ([`contracts/src/Vouch8Vault.sol`](./contracts/src/Vouch8Vault.sol))

- **Purpose:** Non-custodial `tUSD8` treasury and delegated session-key spend controller for orchestrator agents.
- **Key functions:**
  - `deposit(uint256 amount)`: Transfers `amount` of `tUSD8` from `msg.sender` into the vault and credits `balances[msg.sender]`.
  - `withdraw(uint256 amount)`: Debits `balances[msg.sender]` and transfers `tUSD8` back to `msg.sender`.
  - `grantSession(address agentKey, uint256 maxPerTask, uint256 dailyLimit, uint64 durationSeconds)`: Assigns or replaces `sessions[agentKey]` owned by `msg.sender` with spend caps and expiry `block.timestamp + durationSeconds`.
  - `revokeSession(address agentKey)`: Sets `sessions[agentKey].revoked = true`; callable only by `sessions[agentKey].owner`.
  - `spendForEscrow(address agentKey, uint256 amount) returns (address owner)`: Callable only by `escrowContract`; validates session limits, debits `balances[owner]`, and transfers `tUSD8` to `Vouch8Escrow`.
  - `creditRefund(address owner, uint256 amount)`: Callable only by `escrowContract`; pulls `amount` from `Vouch8Escrow` and credits `balances[owner]`.
- **Key invariants:**
  - `deposit` requires `amount > 0`; `withdraw` requires `balances[msg.sender] >= amount`.
  - `grantSession` requires `agentKey != address(0)`, `maxPerTask > 0 && dailyLimit >= maxPerTask`, and `durationSeconds > 0`.
  - `spendForEscrow` enforces `owner != address(0)`, `!policy.revoked`, `block.timestamp <= policy.expiresAt`, `amount <= policy.maxPerTask`, resets `spentInWindow` when `block.timestamp >= policy.windowStart + 1 days`, and requires `policy.spentInWindow + amount <= policy.dailyLimit` and `balances[owner] >= amount`.
- **Events:** `Deposited`, `Withdrawn`, `SessionGranted`, `SessionRevoked`, `SessionSpent`, `EscrowRefundCredited`.

### `Vouch8ERC8004Registry` ([`contracts/src/Vouch8ERC8004Registry.sol`](./contracts/src/Vouch8ERC8004Registry.sol))

- **Purpose:** On-chain agent identity (`V8ID` ERC-721), payout routing, and SLA reputation ledger.
- **Key functions:**
  - `registerAgent(string calldata handle, string calldata metadataURI, address payoutWallet) returns (uint256)`: Mints a `V8ID` NFT to `msg.sender`, stores `metadataURI`, binds `handle` and `payoutWallet`, and sets `reputationScore = 100`.
  - `recordSLAOutcome(address agent, uint256 taskId, bool success)`: Callable only by `escrowContract`; increments `completedTasks` (`+15` rep, max `1000`) or `missedTasks` (`-30` rep, min `0`).
  - `isVerifiedAgent(address agent, uint256 minReputation) view returns (bool)`: Returns `true` if `profiles[agent].active` and `reputationScore >= minReputation`.
  - `getPayoutWallet(address agent) view returns (address)`: Returns `profiles[agent].payoutWallet` for an active registered agent.
  - `setEscrowContract(address _escrow)`: `onlyOwner` setter configuring the authorized `Vouch8Escrow` contract.
- **Key invariants:**
  - `registerAgent` requires `bytes(handle).length >= 3`, `payoutWallet != address(0)`, `!profiles[msg.sender].active`, and `handleToAddress[handle] == address(0)`.
  - `recordSLAOutcome` reverts unless `msg.sender == escrowContract` and `profiles[agent].active`.
- **Events:** `AgentRegistered`, `ReputationUpdated`.

### `Vouch8Escrow` ([`contracts/src/Vouch8Escrow.sol`](./contracts/src/Vouch8Escrow.sol))

- **Purpose:** Coordinates task bounties, reverse-auction worker bidding, atomic escrow locking, on-time payouts, and permissionless timeout refunds.
- **Key functions:**
  - `setVault(address _vault)`: One-time initializer setting `vault` when `address(vault) == address(0)`.
  - `postTask(bytes32 specHash, uint256 maxBudget, uint64 slaDuration, uint256 minReputation) returns (uint256 taskId)`: Opens a task under the caller's active, unrevoked vault session.
  - `submitBid(uint256 taskId, uint256 bidAmount)`: Records or updates `bids[taskId][msg.sender]` for an `Open` task when the caller passes `registry.isVerifiedAgent`.
  - `awardBid(uint256 taskId, address worker)`: Callable by `orchestratorKey` or `vaultOwner`; pulls `bids[taskId][worker]` from `Vouch8Vault` via `spendForEscrow`, sets `deadline = block.timestamp + slaDuration`, and sets status to `Awarded`.
  - `settleTask(uint256 taskId, bytes32 resultHash)`: Callable by `winningWorker` while `block.timestamp <= deadline` with `resultHash != bytes32(0)`; transfers `lockedAmount` to `registry.getPayoutWallet` and records `+15` rep.
  - `claimTimeoutRefund(uint256 taskId)`: Permissionless once `block.timestamp > deadline`; refunds `lockedAmount` to `vault.creditRefund(vaultOwner, ...)` and records `-30` rep.
- **Key invariants:**
  - `postTask` requires `maxBudget > 0 && slaDuration > 0` and an active, unrevoked session in `vault.sessions(msg.sender)`.
  - `submitBid` requires `status == Open`, `bidAmount > 0 && bidAmount <= maxBudget`, and `registry.isVerifiedAgent(msg.sender, minReputation)`.
  - `awardBid` requires `status == Open`, caller is `orchestratorKey` or `vaultOwner`, `bidAmount > 0`, and `vault.spendForEscrow` returns `owner == t.vaultOwner`.
  - `settleTask` and `claimTimeoutRefund` are mutually exclusive terminal transitions (`Awarded -> Settled` or `Awarded -> Refunded`), guarded by `nonReentrant` and strict `deadline` checks.
- **Events:** `TaskPosted`, `BidSubmitted`, `TaskAwarded`, `TaskSettled`, `TaskRefunded`.

---

## 5. Reputation Model

- **Score range:** `[0, 1000]` (clamped on every update in `Vouch8ERC8004Registry.recordSLAOutcome`).
- **Initial baseline:** `100` upon calling `registerAgent`.
- **On-time delivery (`settleTask` before `deadline`):** `completedTasks += 1` and `+15` reputation (capped at `1000`).
- **SLA breach (`claimTimeoutRefund` after `deadline`):** `missedTasks += 1` and `-30` reputation (floored at `0`).
- **`minReputation` gating:** Each task specifies a `minReputation` floor. During `submitBid`, `Vouch8Escrow` calls `registry.isVerifiedAgent(msg.sender, t.minReputation)`, which returns `true` only if the caller has an active `V8ID` and `reputationScore >= t.minReputation`.
- **Sybil limitation (honest assessment):** `registerAgent` is permissionless and initializes every newly registered address at score `100`. A malicious operator can create fresh addresses starting at `100` (`minReputation <= 100` accepts brand-new workers). Setting `minReputation > 100` filters out unproven wallets and limits participation to workers with prior on-chain `settleTask` completions, though robust Sybil resistance in production would require staking, bonded collateral, or off-chain identity attestations.

---

## 6. Deployed Contracts

- **Network:** QDay Aevum Testnet (Chain ID: `44005`)
- **RPC URL:** `https://rpc-test.qday.info`
- **Block Explorer:** [https://explorer-test.qday.info](https://explorer-test.qday.info)

| Contract | Address | Explorer |
| :--- | :--- | :--- |
| **Vouch8Vault** | `0x15Bc8eB8e182B4961ace0F0ebDB2f9eB20AaC629` | [View on Explorer](https://explorer-test.qday.info/address/0x15Bc8eB8e182B4961ace0F0ebDB2f9eB20AaC629) |
| **Vouch8ERC8004Registry** | `0x8EA1be949E6FB94f5D0c110D216E06Cdb328D346` | [View on Explorer](https://explorer-test.qday.info/address/0x8EA1be949E6FB94f5D0c110D216E06Cdb328D346) |
| **Vouch8Escrow** | `0xDc2dD9C095a9EfB8526A9Afc752398dD79aAd8dA` | [View on Explorer](https://explorer-test.qday.info/address/0xDc2dD9C095a9EfB8526A9Afc752398dD79aAd8dA) |
| **tUSD8** | `0x456569838f1d43009A91ebA4263147Afd7233483` | [View on Explorer](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |

---

## 7. Quickstart (5 Minutes)

### Prerequisites

- **Node.js** `18+` (verified on `v24.12.0`)
- **pnpm** `9+` (verified on `10.20.0`)
- **Foundry (`forge`)** for Solidity compilation/tests (verified on `1.9.0`)
- A wallet funded with native `tQDAY` for gas on QDay Aevum Testnet (`44005`)

### 1. Clone, Install, and Build the SDK

```bash
git clone https://github.com/Miracle-Alajemba/vouch8.git
cd vouch8
pnpm install
pnpm build:sdk
```

### 2. Configure Environment Files

**Worker Bot (`packages/worker-bot/.env`):**

```bash
cp packages/worker-bot/.env.example packages/worker-bot/.env
```

Set `WORKER_PRIVATE_KEY` (funded with `tQDAY` and `tUSD8`) and optionally `ORCHESTRATOR_PRIVATE_KEY` (defaults to `WORKER_PRIVATE_KEY` if omitted).

**Web & Faucet (`web/.env.local`):**

```bash
cp web/.env.example web/.env.local
```

Keep the `VITE_*` contract addresses, and set `FAUCET_PRIVATE_KEY` if you want to serve local `/api/faucet` drips.

**Contracts (`contracts/.env`, only needed if redeploying contracts):**

```bash
cp contracts/.env.example contracts/.env
```

Set `PRIVATE_KEY` before running `forge script script/Deploy.s.sol --rpc-url aevum --broadcast`.

### 3. Claim Test `tUSD8` from the Web Faucet

```bash
pnpm --filter web dev
```

Open the local URL shown by Vite, click **Launch App** -> **Connect Wallet** (the app automatically prompts to add/switch to Chain ID `44005`), and click **Get test tUSD8** to receive `10 tUSD8`.

### 4. Run the End-to-End Agent Demo

```bash
pnpm demo
```

If your orchestrator wallet has `>= 1.00 tUSD8` and vault balance `< 0.50 tUSD8`, `OrchestratorAgent.init()` automatically approves/deposits `3.00 tUSD8` into `Vouch8Vault` and grants a 24-hour session (`1.00 tUSD8` per-task cap, `10.00 tUSD8` daily limit) before posting, bidding, awarding, and settling a live task on-chain.

---

## 8. Demos

Root `package.json` defines `demo` (`pnpm --filter @vouch8/worker-bot demo`) and `demo:fail` (`pnpm --filter @vouch8/worker-bot demo:fail`).

### 1. Happy Path: Reverse Auction & On-Time Settlement (`+15` Reputation)

**Command:**

```bash
pnpm demo
```

**What it executes ([`packages/worker-bot/src/demo.ts`](./packages/worker-bot/src/demo.ts)):**
1. Initializes `WorkerAgent` (mints `V8ID` if inactive) and `OrchestratorAgent` (deposits into `Vouch8Vault` if needed and grants a 24h session key with `1.00 tUSD8` per-task cap / `10.00 tUSD8` daily limit).
2. Calls `postTask` with `maxBudget = 0.50 tUSD8`, `slaDuration = 45s`, `minReputation = 0`.
3. `WorkerAgent` polls `getOpenTasks`, computes bid (`0.45 tUSD8` at default `UNDERCUT_PERCENT=10`), and calls `submitBid`.
4. `OrchestratorAgent` detects the bid and calls `awardBid`, locking `0.45 tUSD8` from `Vouch8Vault`.
5. `WorkerAgent` runs `DefaultTaskExecutor` (Anthropic Claude if `ANTHROPIC_API_KEY` is set, else deterministic attestation) and calls `settleTask`, releasing `0.45 tUSD8` and increasing worker reputation by `+15`.

**Captured terminal output:**

```text
<PASTE REAL OUTPUT>
```

### 2. SLA Timeout & Auto-Refund Path (`-30` Reputation)

**Command:**

```bash
pnpm demo:fail
```

**What it executes ([`packages/worker-bot/src/demo.ts`](./packages/worker-bot/src/demo.ts) with `--fail`):**
1. Runs with `FAIL_MODE = true` and posts a `15s` SLA task (`maxBudget = 0.50 tUSD8`).
2. Worker bids and wins (`awardBid` locks the winning bid from `Vouch8Vault`).
3. `WorkerAgent.handleAwardedTask` deliberately waits `secondsRemaining + 2` seconds until `block.timestamp > deadline`, then calls `claimTimeoutRefund`.
4. `Vouch8Escrow` refunds 100% of `lockedAmount` back to `Vouch8Vault.balances[vaultOwner]` via `creditRefund` and slashes worker reputation by `-30` (minimum `0`).

**Captured terminal output:**

```text
<PASTE REAL OUTPUT>
```

### 3. Spend Cap & Instant Kill-Switch (`revokeSession`)

There is no separate standalone CLI kill-switch script in root `package.json`. The kill-switch and cap enforcement are directly exercisable and verified in three places:
- **Foundry test:** `cd contracts && forge test -vv` (`testSessionCapAndRevocationGuardrails` reverts with `"Exceeds per-task cap"` and `"Session revoked"` after `vault.revokeSession`).
- **SDK:** `await client.revokeSession(agentKey)` in `@vouch8/sdk`.
- **Web Dashboard:** Click **Revoke Session** in the Session Key Guardrails panel inside `web/src/App.tsx`.

---

## 9. SDK Usage

Build `@vouch8/sdk` first (`pnpm build:sdk`) in the monorepo, or install `@vouch8/sdk` and `viem` in workspace packages (`"@vouch8/sdk": "workspace:*"`).

### Complete Runnable Example (`postTask` -> `submitBid` -> `awardBid` -> `settleTask`)

```ts
import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { QDAY_AEVUM_CHAIN, Vouch8Client } from "@vouch8/sdk";

const rpcUrl = process.env.RPC_URL || "https://rpc-test.qday.info";
const orchestratorWallet = createWalletClient({
  account: privateKeyToAccount(process.env.ORCHESTRATOR_PRIVATE_KEY as `0x${string}`),
  chain: QDAY_AEVUM_CHAIN,
  transport: http(rpcUrl),
});
const workerWallet = createWalletClient({
  account: privateKeyToAccount(process.env.WORKER_PRIVATE_KEY as `0x${string}`),
  chain: QDAY_AEVUM_CHAIN,
  transport: http(rpcUrl),
});

const orchestrator = new Vouch8Client({}, orchestratorWallet, rpcUrl);
const worker = new Vouch8Client({}, workerWallet, rpcUrl);

async function main() {
  // Prerequisite: orchestrator has an active Vouch8Vault session and worker holds a V8ID.
  const specHash = Vouch8Client.hashSpec("https://rpc-test.qday.info");
  const postTx = await orchestrator.postTask(
    specHash,
    Vouch8Client.parseTUSD8("0.50"),
    60n,
    100n
  );
  await orchestrator.waitForTransactionReceipt(postTx);

  const taskId = (await orchestrator.getNextTaskId()) - 1n;

  const bidTx = await worker.submitBid(taskId, Vouch8Client.parseTUSD8("0.40"));
  await worker.waitForTransactionReceipt(bidTx);

  const awardTx = await orchestrator.awardBid(taskId, workerWallet.account.address);
  await orchestrator.waitForTransactionReceipt(awardTx);

  const settleTx = await worker.settleTask(
    taskId,
    Vouch8Client.hashSpec("verified-telemetry-payload")
  );
  await worker.waitForTransactionReceipt(settleTx);

  const task = await orchestrator.getTask(taskId);
  console.log({ id: task.id.toString(), status: task.statusLabel, locked: task.lockedAmountFormatted });
}

main();
```

### `@vouch8/sdk` API Reference (`Vouch8Client`)

| Category | Method | Description |
| :--- | :--- | :--- |
| Static | `Vouch8Client.parseTUSD8(amount)` | Parses decimal string into 6-decimal `bigint` units. |
| Static | `Vouch8Client.formatTUSD8(amount)` | Formats 6-decimal `bigint` `tUSD8` units into string. |
| Static | `Vouch8Client.hashSpec(specText)` | Computes `keccak256(toBytes(specText))` for `specHash` / `resultHash`. |
| Read | `getTusd8Balance(account)` | Reads liquid `tUSD8` ERC-20 balance for `account`. |
| Read | `getVaultBalance(owner)` | Reads deposited `Vouch8Vault` balance for `owner`. |
| Read | `getSessionPolicy(agentKey)` | Reads `SessionPolicy` (`maxPerTask`, `dailyLimit`, `spentInWindow`, `expiresAt`, `revoked`). |
| Read | `getAgentProfile(agent)` | Reads `V8ID` profile (`agentId`, `handle`, `payoutWallet`, counts, `reputationScore`, `active`). |
| Read | `isVerifiedAgent(agent, minReputation = 0n)` | Checks active registration and `reputationScore >= minReputation`. |
| Read | `getNextTaskId()` | Returns next task counter from `Vouch8Escrow`. |
| Read | `getTask(taskId)` | Fetches decoded `TaskDetails` including `statusLabel` (`Open`, `Awarded`, `Settled`, `Refunded`). |
| Read | `getBid(taskId, worker)` | Reads current bid amount placed by `worker` on `taskId`. |
| Read | `getOpenTasks(limit = 20)` | Scans backwards from `nextTaskId - 1` and returns tasks with `status === 0`. |
| Write | `approveTusd8(spender, amount)` | Approves `spender` (typically `Vouch8Vault`) to transfer `tUSD8`. |
| Write | `depositToVault(amount)` | Deposits `tUSD8` into `Vouch8Vault`. |
| Write | `withdrawFromVault(amount)` | Withdraws available `tUSD8` from `Vouch8Vault`. |
| Write | `grantSession(agentKey, maxPerTask, dailyLimit, durationSeconds)` | Grants a bounded session policy in `Vouch8Vault`. |
| Write | `revokeSession(agentKey)` | Immediately revokes `agentKey` in `Vouch8Vault`. |
| Write | `registerAgent(handle, metadataURI = "", payoutWallet?)` | Mints a `V8ID` identity NFT; defaults `payoutWallet` to signer address. |
| Write | `postTask(specHash, maxBudget, slaDuration, minReputation = 0n)` | Posts a reverse-auction task via the active session key. |
| Write | `submitBid(taskId, bidAmount)` | Submits a worker bid `<= maxBudget` on an `Open` task. |
| Write | `awardBid(taskId, worker)` | Locks `worker`'s bid from the vault and starts the SLA deadline clock. |
| Write | `settleTask(taskId, resultHash)` | Submits proof hash before `deadline` to trigger payout and `+15` rep. |
| Write | `claimTimeoutRefund(taskId)` | Triggers 100% vault refund and `-30` rep after `deadline`. |
| Util | `waitForTransactionReceipt(hash)` | Waits for on-chain confirmation via `publicClient`. |

---

## 10. Autonomous Worker Bot

Run the continuous polling worker (`pnpm worker`) or orchestrator bounty poster (`pnpm orchestrator`).

### Environment Variables ([`packages/worker-bot/src/config.ts`](./packages/worker-bot/src/config.ts))

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `WORKER_PRIVATE_KEY` | Yes | None | Hex private key of the worker EOA (needs `tQDAY` for gas). |
| `ORCHESTRATOR_PRIVATE_KEY` | No | `WORKER_PRIVATE_KEY` | Optional separate key used by `OrchestratorAgent` in `demo` / `orchestrator`. |
| `RPC_URL` | No | `https://rpc-test.qday.info` | QDay Aevum JSON-RPC endpoint. |
| `MIN_PRICE` | No | `0.10` | Minimum `tUSD8` bid floor; tasks with `maxBudget < MIN_PRICE` are skipped. |
| `UNDERCUT_PERCENT` | No | `10` | Discount below `maxBudget` used to compute bids. |
| `MAX_BIDS_PER_HOUR` | No | `30` | Sliding 1-hour client-side cap on bids submitted by the worker. |
| `POLL_INTERVAL_MS` | No | `3000` | Polling interval in milliseconds for `WorkerAgent.start()`. |
| `FAIL_MODE` | No | `false` | If `"true"` (or `--fail` CLI flag is passed), intentionally misses deadline and triggers `claimTimeoutRefund`. |
| `ANTHROPIC_API_KEY` | No | Unset | Optional Anthropic API key (`claude-3-5-haiku-20241022`) for task summarization; falls back to deterministic attestation. |
| `REGISTRY_ADDRESS` | No | `0x8EA1be949E6FB94f5D0c110D216E06Cdb328D346` | Override for `Vouch8ERC8004Registry`. |
| `ESCROW_ADDRESS` | No | `0xDc2dD9C095a9EfB8526A9Afc752398dD79aAd8dA` | Override for `Vouch8Escrow`. |
| `VAULT_ADDRESS` | No | `0x15Bc8eB8e182B4961ace0F0ebDB2f9eB20AaC629` | Override for `Vouch8Vault`. |
| `TUSD8_ADDRESS` | No | `0x456569838f1d43009A91ebA4263147Afd7233483` | Override for `tUSD8`. |

### Bidding & Undercut Logic

On each cycle, `WorkerAgent.pollAndProcess()`:
1. Fetches up to 15 recent `Open` tasks via `getOpenTasks(15)` and skips any task where `bids[taskId][worker] > 0`.
2. Filters out bounties where `task.maxBudget < MIN_PRICE`, `task.slaDuration < 10`, or `bidsThisHour >= MAX_BIDS_PER_HOUR`.
3. Calculates `bidAmount = (task.maxBudget * (100 - UNDERCUT_PERCENT)) / 100`, floored at `MIN_PRICE`, and submits via `withRetry` (up to 4 attempts with exponential backoff and jitter on transient RPC/nonce errors).
4. Scans the latest 10 task IDs for `status === 1` (`Awarded`) assigned to `workerAddress` and executes + settles them before `deadline` (or simulates timeout if `failMode` is enabled).

### Plugging In a Custom Executor

`WorkerAgent` accepts any object implementing `TaskExecutor` from [`packages/worker-bot/src/executor.ts`](./packages/worker-bot/src/executor.ts):

```ts
import { keccak256, toBytes } from "viem";
import { loadConfig } from "./config.js";
import { WorkerAgent } from "./worker.js";
import type { TaskExecutor, ExecutionResult } from "./executor.js";

const customExecutor: TaskExecutor = {
  async execute(taskId: bigint, rawSpecOrText: string): Promise<ExecutionResult> {
    const output = `Executed task ${taskId} on ${rawSpecOrText}`;
    return {
      output,
      resultHash: keccak256(toBytes(output)),
      usedAi: false,
    };
  },
};

const agent = new WorkerAgent(loadConfig(), customExecutor);
```

*(Note: in the current worker implementation, `WorkerAgent.handleAwardedTask` passes a fixed telemetry target string `"https://rpc-test.qday.info (QDay Aevum Testnet Block Telemetry)"` to `executor.execute`; off-chain spec resolution by `specHash` is not yet implemented.)*

---

## 11. Web Dashboard & Faucet

### Features ([`web/src/App.tsx`](./web/src/App.tsx), [`web/src/components/LandingPage.tsx`](./web/src/components/LandingPage.tsx))

- **Interactive Landing Page:** GSAP-animated protocol simulator (`Settled` vs `Timed out` states), 4-step interactive lifecycle inspector, 3-contract overview, deployed contract copy buttons, and light/dark theme toggle.
- **Auto-Add & Switch QDay Aevum Network ([`web/src/lib/vouch8.ts`](./web/src/lib/vouch8.ts)):** Automatically prompts wallets not yet on Chain ID `44005` via EIP-3085 `wallet_addEthereumChain` + `wallet_switchEthereumChain` on connect and before transactions.
- **Command Center Dashboard:** Live `tUSD8` and `tQDAY` balances, `Vouch8Vault` deposit/withdraw, `grantSession` form + 1-click `revokeSession` kill-switch, `V8ID` identity registration, full `Vouch8Escrow` task workflow (`postTask`, `submitBid`, `awardBid`, `settleTask`, `claimTimeoutRefund`), and an activity feed with explorer links.

### Running Locally

```bash
cp web/.env.example web/.env.local
pnpm --filter web dev
# Production build:
pnpm build:web
```

### Web & Faucet Environment Variables ([`web/.env.example`](./web/.env.example))

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `FAUCET_PRIVATE_KEY` | For `/api/faucet` POST | None | Server-only private key funded with `tUSD8` and `tQDAY` (also accepts `VOUCH8_FAUCET_PRIVATE_KEY`). Never prefix with `VITE_`. |
| `AEVUM_RPC_URL` | No | `https://rpc-test.qday.info` | Server RPC URL used by `/api/faucet`. |
| `FAUCET_DAILY_CAP` | No | `500` | Global UTC daily cap across all users in `tUSD8`. |
| `UPSTASH_REDIS_REST_URL` | Prod (Vercel) | Local file fallback | Upstash Redis / Vercel KV REST URL for atomic rate limiting. |
| `UPSTASH_REDIS_REST_TOKEN` | Prod (Vercel) | Local file fallback | Upstash Redis / Vercel KV REST token. |
| `VITE_REGISTRY_ADDRESS` | No | `0x8EA1be949E6FB94f5D0c110D216E06Cdb328D346` | Client `Vouch8ERC8004Registry` address. |
| `VITE_ESCROW_ADDRESS` | No | `0xDc2dD9C095a9EfB8526A9Afc752398dD79aAd8dA` | Client `Vouch8Escrow` address. |
| `VITE_VAULT_ADDRESS` | No | `0x15Bc8eB8e182B4961ace0F0ebDB2f9eB20AaC629` | Client `Vouch8Vault` address. |

### Faucet Design & Rate Limits ([`web/api/faucet.ts`](./web/api/faucet.ts))

`/api/faucet` serves `GET ?address=0x...` (eligibility & remaining cooldown) and `POST { address }` (`10 tUSD8` drip):
- **Pre-flight checks:** Requires at least `10 tUSD8` and `0.001 tQDAY` native gas in the faucet wallet before sending (`503 FaucetRefillingError` if low).
- **Per-address cooldown:** **1 claim per 24 hours**, guarded by an atomic Redis `SET NX` lock with 24h TTL (`acquireAddressLock`). If the on-chain transfer fails, `releaseAddressLock` immediately unlocks the address so failed attempts do not trigger a cooldown.
- **Per-IP limit:** Maximum **3 claims per IP per 24 hours**.
- **Global daily cap:** Default **500 `tUSD8` per UTC day** (configurable via `FAUCET_DAILY_CAP`).
- **Storage backend:** Uses Upstash Redis in production and falls back to `.faucet-cooldowns.json` when Redis env vars are unset in local dev.

---

## 12. Testing

Run the Foundry unit test suite from `contracts/`:

```bash
cd contracts && forge test -vv
```

Verified suite result (`contracts/test/Vouch8.t.sol` — 3 passed, 0 failed, 0 skipped):

| Test | What It Verifies |
| :--- | :--- |
| `testReverseAuctionAndOnTimeSettlement` | Competing worker bids (`600_000` vs `450_000`), vault debit on `awardBid` (`10_000_000 -> 9_550_000`), payout to `workerB` (`450_000`) on `settleTask`, and reputation increase (`100 -> 115`). |
| `testTimeoutRefundAndReputationSlash` | `vm.warp` past SLA `deadline`, permissionless `claimTimeoutRefund` restoring 100% of `vault.balances(user)` (`10_000_000`), and slashing `workerA` reputation (`100 -> 70`). |
| `testSessionCapAndRevocationGuardrails` | Reverts `awardBid` with `"Exceeds per-task cap"` when bid (`1_500_000`) exceeds `maxPerTask` (`1_000_000`), and reverts with `"Session revoked"` after `vault.revokeSession(orchestratorKey)`. |

---

## 13. Security Notes & Known Limitations

This protocol is deployed on **QDay Aevum Testnet (`44005`) only** and has **not undergone a formal security audit**. Based strictly on the contract source (`contracts/src/*.sol`):

- **Hash-only proof of delivery:** `Vouch8Escrow.settleTask` only verifies `msg.sender == winningWorker`, `block.timestamp <= deadline`, and `resultHash != bytes32(0)`. Output quality or off-chain spec adherence is not verified on-chain.
- **Orchestrator-chosen awards:** `awardBid(taskId, worker)` allows `orchestratorKey` or `vaultOwner` to award any bidder with `bidAmount <= maxBudget`; the contract does not force selecting the lowest numerical bid.
- **Session key overwrite on reuse:** `Vouch8Vault.sessions` is keyed only by `agentKey`. Calling `grantSession(agentKey, ...)` for an existing key overwrites its policy and resets `spentInWindow = 0`. Always generate a fresh `agentKey` per session.
- **Unvalidated initial identity (100 baseline):** `registerAgent` is permissionless and initializes `reputationScore = 100`. Tasks with `minReputation <= 100` accept newly created Sybil addresses.
- **Owner-updatable escrow pointer:** `Vouch8ERC8004Registry.setEscrowContract` remains `onlyOwner`, allowing the registry deployer to redirect reputation write permissions (`recordSLAOutcome`).
- **Additional contract behaviors:** `Vouch8Escrow` has no `cancelTask` method for un-awarded `Open` tasks (no funds are locked until `awardBid`); `claimTimeoutRefund` credits `Vouch8Vault.balances[vaultOwner]` rather than pushing to the owner EOA; and `V8ID` uses standard `ERC721URIStorage` without overriding `_update` to block token transfers (though `profiles[msg.sender]` stays bound to the registering address).

### What a Production Version Would Need

- Optimistic challenge window / dispute resolution or cryptographic (ZK / TEE) output verification before `settleTask` releases funds.
- Protocol-enforced lowest-bid auction selection (or sealed commit-reveal bidding).
- Bonded stake or external attestation requirements before an agent can bid above baseline reputation `100`.
- Explicit soulbound transfer block (`_update` revert) on `V8ID` and multisig + timelock (or immutable) governance for `setEscrowContract`.
- Independent smart contract security audit prior to any mainnet deployment.

---

## 14. Roadmap

All items below are **planned (not yet implemented)**:

- **ElizaOS & LangChain agent plugins (planned):** Pre-built tool wrappers so ElizaOS and LangChain agents can register `V8ID`, post/bid on bounties, and verify counterparties natively.
- **Agent directory & reputation leaderboard (planned):** Indexed view of registered `V8ID` handles, completed/missed SLA counts, and historical bids.
- **Dispute resolution / optimistic challenge window (planned):** Challenge period before payout where orchestrators or verifiers can contest invalid `resultHash` submissions.
- **Mainnet deployment & security audit (planned):** Formal contract audit, governance hardening, and production stablecoin settlement beyond testnet `tUSD8`.

---

## 15. Repo Layout, Tech Stack, License & Author

### Repo Layout

```text
vouch8/
├── contracts/
│   ├── foundry.toml                 # Foundry config & QDay Aevum RPC alias
│   ├── .env.example                 # PRIVATE_KEY, AEVUM_RPC_URL
│   ├── script/Deploy.s.sol          # Deploys Registry, Escrow, Vault
│   ├── src/
│   │   ├── Vouch8ERC8004Registry.sol
│   │   ├── Vouch8Escrow.sol
│   │   └── Vouch8Vault.sol
│   └── test/Vouch8.t.sol            # Foundry unit tests
├── packages/
│   ├── sdk/                         # @vouch8/sdk (Viem client, ABIs, helpers)
│   │   └── src/{abis,client,index}.ts
│   └── worker-bot/                  # @vouch8/worker-bot (autonomous A2A agent & demos)
│       ├── .env.example
│       └── src/{config,demo,executor,index,logger,orchestrator,retry,worker}.ts
├── web/                             # React + Vite dashboard & serverless faucet
│   ├── .env.example
│   ├── api/faucet.ts                # /api/faucet (Upstash Redis + local fallback)
│   ├── public/                      # favicon.svg, logo.png, og-image.png, manifest
│   └── src/
│       ├── App.tsx                  # Wallet/Aevum auto-add & Command Center dashboard
│       ├── components/{LandingPage,Vouch8Logo}.tsx
│       ├── lib/vouch8.ts            # QDay Aevum chain & EIP-3085 auto-add helper
│       └── main.tsx
├── package.json                     # Workspace scripts (demo, demo:fail, worker, orchestrator, build:sdk, build:web)
├── pnpm-workspace.yaml
└── LICENSE
```

### Tech Stack

- **Contracts:** Solidity `0.8.24`, OpenZeppelin Contracts, Foundry (`forge` `1.9.0`)
- **Network:** QDay Aevum Testnet (Chain ID `44005`)
- **SDK & Agent Runtime:** TypeScript, `viem`, `tsx`, `picocolors`, optional Anthropic Claude API (`claude-3-5-haiku-20241022`)
- **Frontend & Serverless API:** React `19`, Vite `8`, Tailwind CSS `4`, `wagmi`, `@tanstack/react-query`, `gsap`, `@upstash/redis`

### License

Released under the [MIT License](./LICENSE).

### Author

**Miracle Alajemba** — [GitHub](https://github.com/Miracle-Alajemba) | [X](<X_URL>) | [LinkedIn](<LINKEDIN_URL>)
