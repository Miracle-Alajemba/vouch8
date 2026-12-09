<p align="left">
  <img src="./web/public/favicon.svg" alt="Vouch8 Logo" width="56" height="56" />
</p>

# Vouch8

**Confirmation of Payee for AI agents: verify who you are paying, cap what an agent can spend, and enforce SLA delivery before tUSD8 leaves escrow.**

[![License: MIT](https://img.shields.io/badge/License-MIT-059669.svg)](./LICENSE)
[![Solidity](https://img.shields.io/badge/Solidity-%5E0.8.24-363636.svg)](./contracts/src)
[![Foundry](https://img.shields.io/badge/Foundry-1.9.0-orange.svg)](./contracts/foundry.toml)
[![TypeScript](https://img.shields.io/badge/TypeScript-%5E7.0.2-3178C6.svg)](./packages/sdk)
[![Network](https://img.shields.io/badge/QDay%20Aevum-44005-059669.svg)](https://explorer-test.qday.info)

[Live App](https://vouch8.vercel.app) | [Deployed Contracts](#7-deployed-contracts) | [TypeScript SDK](#11-sdk-usage) | [Demo Evidence](#10-live-demo-evidence-qday-aevum)
<!-- [Demo Video](VIDEO_URL) -->

### Screenshots

<!-- ![Vouch8 Landing Page](./docs/images/landing.png) -->
<!-- ![Vouch8 Command Center Dashboard](./docs/images/command-center.png) -->
<!-- ![Vouch8 Guardrails Demo Output](./docs/images/guardrails.png) -->

*(Placeholder directory created at [`docs/images/`](./docs/images/README.md) — add `landing.png`, `command-center.png`, and `guardrails.png`, then uncomment the three image tags above.)*

**Why it matters (QDay Aevum Builder Challenge — Confirmation of Payee):**
- **Verify the counterparty before funds lock:** Workers must hold an active ERC-8004 `V8ID` identity NFT and clear the task's on-chain `minReputation` floor inside `Vouch8Escrow.submitBid`.
- **Verify and bound spending authority:** Orchestrator agents operate through revocable `Vouch8Vault` session keys with enforced `maxPerTask` caps, rolling 24-hour `dailyLimit` budgets, and expiry timestamps.
- **Enforce delivery or auto-refund:** Locked `tUSD8` pays out to the registered `payoutWallet` only when `settleTask` submits a non-zero `resultHash` before `deadline`; after `deadline`, anyone can call `claimTimeoutRefund` for a 100% vault refund and `-30` reputation slash.

## Table of Contents

- [1. The Problem](#1-the-problem)
- [2. How Vouch8 Solves It](#2-how-vouch8-solves-it)
- [3. Architecture](#3-architecture)
- [4. The Three Contracts](#4-the-three-contracts)
- [5. How Vouch8 Uses Platform Primitives](#5-how-vouch8-uses-platform-primitives)
- [6. Reputation Model](#6-reputation-model)
- [7. Deployed Contracts](#7-deployed-contracts)
- [8. Quickstart](#8-quickstart)
- [9. Demos](#9-demos)
- [10. Live Demo Evidence (QDay Aevum)](#10-live-demo-evidence-qday-aevum)
- [11. SDK Usage](#11-sdk-usage)
- [12. Autonomous Worker Bot](#12-autonomous-worker-bot)
- [13. Web Dashboard](#13-web-dashboard)
- [14. Testing](#14-testing)
- [15. Safety, Trust and Controls](#15-safety-trust-and-controls)
- [16. Security Notes and Known Limitations](#16-security-notes-and-known-limitations)
- [17. Real-World Utility and Business Model](#17-real-world-utility-and-business-model)
- [18. Judging Criteria Map](#18-judging-criteria-map)
- [19. Roadmap](#19-roadmap)
- [20. Repo Layout, Tech Stack, License and Author](#20-repo-layout-tech-stack-license-and-author)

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

## 5. How Vouch8 Uses Platform Primitives

- **`tUSD8` on QDay Aevum Testnet (`0x456569838f1d43009A91ebA4263147Afd7233483`):** 6-decimal ERC-20 stablecoin used end-to-end for `Vouch8Vault` deposits/withdrawals, `Vouch8Escrow` bid locks, worker `settleTask` payouts, and 100% `creditRefund` recoveries.
- **Scoped session keys & spend caps (`Vouch8Vault`):** `Vouch8Vault` is a non-custodial ERC-20 escrow-treasury and authorization contract (not an ERC-4337 smart account). Principals hold `balances[owner]` inside the vault and authorize orchestrator EOA keys via `sessions[agentKey]`, enforcing `maxPerTask`, a rolling 24-hour `dailyLimit`, `expiresAt`, and 1-click `revokeSession` whenever `Vouch8Escrow` calls `spendForEscrow`.
- **`V8ID` passport (`Vouch8ERC8004Registry`) vs. ERC-8004:**
  - **Implemented:** ERC-721 identity passport (`"V8ID"`) with `ERC721URIStorage` `metadataURI`, unique `handle -> address` resolution, bound `payoutWallet`, `completedTasks` / `missedTasks` counters, `reputationScore` (`0–1000`, `100` start, `+15` / `-30`), `isVerifiedAgent(agent, minReputation)` auction gating, and escrow-only `recordSLAOutcome`.
  - **Not implemented:** Separate Validation Registry (ZK, TEE, or staked re-execution attestation), EIP-712 / ERC-1271 signed feedback-authorization payloads, cross-chain reputation portability, and an `_update` transfer lock preventing ERC-721 `V8ID` transfers (though `profiles[msg.sender]` stays bound to the minter's address).

---

## 6. Reputation Model

- **Score range:** `[0, 1000]` (clamped on every update in `Vouch8ERC8004Registry.recordSLAOutcome`).
- **Initial baseline:** `100` upon calling `registerAgent`.
- **On-time delivery (`settleTask` before `deadline`):** `completedTasks += 1` and `+15` reputation (capped at `1000`).
- **SLA breach (`claimTimeoutRefund` after `deadline`):** `missedTasks += 1` and `-30` reputation (floored at `0`).
- **`minReputation` gating:** Each task specifies a `minReputation` floor. During `submitBid`, `Vouch8Escrow` calls `registry.isVerifiedAgent(msg.sender, t.minReputation)`, which returns `true` only if the caller has an active `V8ID` and `reputationScore >= t.minReputation`.
- **Sybil limitation (honest assessment):** `registerAgent` is permissionless and initializes every newly registered address at score `100`. A malicious operator can create fresh addresses starting at `100` (`minReputation <= 100` accepts brand-new workers). Setting `minReputation > 100` filters out unproven wallets and limits participation to workers with prior on-chain `settleTask` completions, though robust Sybil resistance in production would require staking, bonded collateral, or off-chain identity attestations.

---

## 7. Deployed Contracts

- **Network:** QDay Aevum Testnet (Chain ID: `44005`)
- **RPC URL:** `https://rpc-test.qday.info`
- **Block Explorer:** [https://explorer-test.qday.info](https://explorer-test.qday.info)

| Contract | Address | Explorer |
| :--- | :--- | :--- |
| **Vouch8Vault** | `0x0396009Be3DeD8bE0d95d03bB5F1849CB0A09820` | [View on Explorer](https://explorer-test.qday.info/address/0x0396009Be3DeD8bE0d95d03bB5F1849CB0A09820) |
| **Vouch8ERC8004Registry** | `0x639dceCdEdDa9Ce86C5F6DeEa9E7d78Cf3a45746` | [View on Explorer](https://explorer-test.qday.info/address/0x639dceCdEdDa9Ce86C5F6DeEa9E7d78Cf3a45746) |
| **Vouch8Escrow** | `0xe346d36e1e0ED38A9AEC73103071D1c11C2e83De` | [View on Explorer](https://explorer-test.qday.info/address/0xe346d36e1e0ED38A9AEC73103071D1c11C2e83De) |
| **tUSD8** | `0x456569838f1d43009A91ebA4263147Afd7233483` | [View on Explorer](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |

---

## 8. Quickstart

### Step 1: Prerequisites

- **Node.js** `18+` (verified on `v24.12.0`)
- **pnpm** `9+` (verified on `10.20.0`)
- **Foundry (`forge`)** `1.9.0` for contract builds and unit tests

### Step 2: Clone, Install, and Build the SDK

```bash
git clone https://github.com/Miracle-Alajemba/vouch8.git
cd vouch8
pnpm install
pnpm build:sdk
```

### Step 3: Create Wallets and Configure Environment Files

Use two separate funded wallets (one worker, one orchestrator). This is the tested configuration: the worker needs `tQDAY` only for gas, and the orchestrator needs `tUSD8` (about `0.5`) plus `tQDAY`.

```bash
cp packages/worker-bot/.env.example packages/worker-bot/.env
cp web/.env.example web/.env.local
# Optional — only needed if redeploying contracts:
cp contracts/.env.example contracts/.env
```

All three example templates live at [`contracts/.env.example`](./contracts/.env.example), [`packages/worker-bot/.env.example`](./packages/worker-bot/.env.example), and [`web/.env.example`](./web/.env.example).

### Step 4: Get Testnet Funds

You need testnet `tUSD8` (`0x456569838f1d43009A91ebA4263147Afd7233483`) and a little `tQDAY` for gas on QDay Aevum, available through the QDay Aevum Builder Challenge testnet faucet.

> **No tokens?** You can verify the entire end-to-end transaction lifecycle on-chain without tokens via [`docs/demo-output/TRANSACTIONS.md`](./docs/demo-output/TRANSACTIONS.md) and the QDay Aevum explorer links.

### Step 5: Run the Live Demos

```bash
pnpm demo
pnpm demo:fail
pnpm demo:guardrails
```

- `pnpm demo`: Posts a `0.25 tUSD8` bounty, undercuts at `0.225 tUSD8`, awards, and settles on-time (`+15` rep).
- `pnpm demo:fail`: Deliberately waits past a `15s` SLA deadline and triggers `claimTimeoutRefund` (`100%` refund, `-30` rep).
- `pnpm demo:guardrails`: Exercises per-task cap, rolling 24h daily limit, and `revokeSession` kill-switch reverts on-chain, then restores a clean session.

### Step 6: Run the Contract Tests

```bash
cd contracts && forge test
```

### Step 7: Optional — Run the Web Dashboard Locally

```bash
pnpm --filter web dev
```

---

## 9. Demos

Root `package.json` defines `demo` (`pnpm --filter @vouch8/worker-bot demo`), `demo:fail` (`pnpm --filter @vouch8/worker-bot demo:fail`), and `demo:guardrails` (`pnpm --filter @vouch8/worker-bot demo:guardrails`).

### 1. Happy Path: Reverse Auction & On-Time Settlement (`+15` Reputation)

**Command:**

```bash
pnpm demo
```

**What it executes ([`packages/worker-bot/src/demo.ts`](./packages/worker-bot/src/demo.ts)):**
1. Initializes `WorkerAgent` (reuses existing active `V8ID` or mints one if inactive) and `OrchestratorAgent` (skips or tops up `Vouch8Vault` deposit within wallet balance, and reuses or refreshes a 24h session key with `0.30 tUSD8` per-task cap / `1.0 tUSD8` daily limit).
2. Calls `postTask` with `maxBudget = 0.25 tUSD8`, `slaDuration = 45s`, `minReputation = 0`.
3. `WorkerAgent` polls `getOpenTasks`, computes bid (`0.225 tUSD8` at default `UNDERCUT_PERCENT=10`), and calls `submitBid`.
4. `OrchestratorAgent` detects the bid and calls `awardBid`, locking `0.225 tUSD8` from `Vouch8Vault`.
5. `WorkerAgent` runs `DefaultTaskExecutor` (Anthropic Claude if `ANTHROPIC_API_KEY` is set, else deterministic attestation) and calls `settleTask`, releasing `0.225 tUSD8` and increasing worker reputation by `+15`.

**Captured lifecycle excerpt (see full log in [`docs/demo-output/success-run.txt`](./docs/demo-output/success-run.txt)):**

```text
[21:10:42] [TASK POSTED] Task #3 open for reverse auction!
       ↳ Max Budget: 0.25 tUSD8
       ↳ SLA Duration: 45s
       ↳ Tx: https://explorer-test.qday.info/tx/0xe20952a9fbb55ab9bfc14b986c1b7541d3a6fb9b2c1af9d50c201828116f9ee8
[21:10:44] [WORKER] Task #3: Evaluated bounty. Max: $0.25 · Placing bid: $0.225...
[21:10:46] [BID] Task #3 ← Submitted bid of 0.225 tUSD8 (https://explorer-test.qday.info/tx/0x3a6de5b8395947b6ed442bc9ded102edb20391617acb58dc6d6f3c92ee46a3fd)
[21:10:51] [AWARDED] Task #3 awarded! Locked: 0.225 tUSD8 · SLA Deadline in 45s
       ↳ Tx: https://explorer-test.qday.info/tx/0x52d7ca77bffbe6c4ae758653c732f6a7f52378dec8a3daf35f2d73e42c4a7906
[21:10:58] [SETTLED] Task #3 completed on-time!
       ↳ Payout: 0.225 tUSD8
       ↳ Result Hash: 0x27c775834f9ab27d4f598b37c083e8ae0b58e3013cc923c47244c1a0066c47c7
       ↳ Tx: https://explorer-test.qday.info/tx/0x4a401cbfe4487bd26f63ba02054a4468136b465ce026e24200af43b052d4f337
[21:10:58] [REPUTATION] Score: 85 → 100 (+15) [SLA COMPLETED (+15)]
```

### 2. SLA Timeout & Auto-Refund Path (`-30` Reputation)

**Command:**

```bash
pnpm demo:fail
```

**What it executes ([`packages/worker-bot/src/demo.ts`](./packages/worker-bot/src/demo.ts) with `--fail`):**
1. Runs with `FAIL_MODE = true` and posts a `15s` SLA task (`maxBudget = 0.25 tUSD8`).
2. Worker bids and wins (`awardBid` locks the winning bid from `Vouch8Vault`).
3. `WorkerAgent.handleAwardedTask` deliberately waits `secondsRemaining + 2` seconds until `block.timestamp > deadline`, then calls `claimTimeoutRefund`.
4. `Vouch8Escrow` refunds 100% of `lockedAmount` back to `Vouch8Vault.balances[vaultOwner]` via `creditRefund` and slashes worker reputation by `-30` (minimum `0`).

**Captured lifecycle excerpt (see full log in [`docs/demo-output/failure-run.txt`](./docs/demo-output/failure-run.txt)):**

```text
[21:08:04] [TASK POSTED] Task #2 open for reverse auction!
       ↳ Max Budget: 0.25 tUSD8
       ↳ SLA Duration: 15s
       ↳ Tx: https://explorer-test.qday.info/tx/0x04684ebc7fa67cabeaf6c6c970742d67f96e7aeb24f32101845ce256d374f8c5
[21:08:05] [WORKER] Task #2: Evaluated bounty. Max: $0.25 · Placing bid: $0.225...
[21:08:08] [BID] Task #2 ← Submitted bid of 0.225 tUSD8 (https://explorer-test.qday.info/tx/0x65be2b370056b4e8df7ebbcc417765101e0915be0f60536ed9d0353140d46850)
[21:08:12] [AWARDED] Task #2 awarded! Locked: 0.225 tUSD8 · SLA Deadline in 15s
       ↳ Tx: https://explorer-test.qday.info/tx/0xa41eaac17a6d0706baa2f896a8580a976b24e7010546ffe72da7ee46eff599de
[21:08:30] [WARN] Deadline expired! Calling claimTimeoutRefund(#2) to trigger SLA penalty...
[21:08:33] [TIMEOUT REFUND] Task #2 SLA missed! 100% refunded (0.225 tUSD8) to vault.
       ↳ Tx: https://explorer-test.qday.info/tx/0x4eeda88a7e7025c2cd89939305230f88fa77e6ded71c359e459d03f0f34ad599
[21:08:34] [REPUTATION] Score: 115 → 85 (-30) [SLA DEADLINE BREACH (-30)]
```

### 3. Spend Cap, Daily Limit & Kill-Switch (`pnpm demo:guardrails`)

**Command:**

```bash
pnpm demo:guardrails
```

**What it executes ([`packages/worker-bot/src/guardrails-demo.ts`](./packages/worker-bot/src/guardrails-demo.ts)):**
1. Ensures an active `V8ID`, sufficient vault balance, and a session with `maxPerTask = 0.30 tUSD8`.
2. Posts an oversized `0.50 tUSD8` bounty and attempts to award a `0.45 tUSD8` bid -> reverts (`"Exceeds per-task cap"`, `BLOCKED: exceeds per-task cap (0.30)`) with vault balance unchanged, then posts, awards, and settles a compliant `0.25 tUSD8` (`0.225` bid) bounty.
3. Grants a temporary low daily-limit session (`0.02 tUSD8` per-task and 24h cap), completes one tiny `0.015 tUSD8` award, and attempts a second `0.015 tUSD8` award -> reverts (`"Exceeds 24h daily limit"`, `BLOCKED: daily limit reached`).
4. Triggers the emergency kill-switch (`revokeSession`), logs the explorer link, and attempts `postTask` -> reverts (`"Unauthorized orchestrator session"`, `BLOCKED: session revoked`).
5. Re-grants a fresh 24h default session so `pnpm demo` and `pnpm demo:fail` keep working, then prints a summary box of all blocked amounts and unchanged vault balances during each rejected call.

**Captured lifecycle excerpt (see full log in [`docs/demo-output/guardrails-run.txt`](./docs/demo-output/guardrails-run.txt)):**

```text
[13:25:11] [TASK POSTED] Task #6 open for reverse auction!
       ↳ Max Budget: 0.5 tUSD8
       ↳ Tx: https://explorer-test.qday.info/tx/0x16eda3a9ea609fb8ded847340c3f508c7dcc850615750f78f59406ae54b56cd1
[13:25:19] [BID] Task #6 ← Submitted bid of 0.45 tUSD8 (https://explorer-test.qday.info/tx/0xdbaf5820b0a120000ba29abba10592d7a19773620530a0151b1f37fcf18ed49d)
[13:25:21] [WARN] BLOCKED: exceeds per-task cap (0.3)
[13:25:21] [GUARDRAILS]        ↳ Attempted:       0.45 tUSD8 (allowed maxPerTask: 0.3 tUSD8)
[13:25:21] [GUARDRAILS]        ↳ Decoded revert:  Exceeds per-task cap
[13:25:21] [GUARDRAILS]        ↳ Vault balance:   0.25 tUSD8 (unchanged)
...
[13:26:12] [AWARDED] Task #8 awarded! Locked: 0.015 tUSD8 · SLA Deadline in 45s
       ↳ Tx: https://explorer-test.qday.info/tx/0x5555d5e8f5da3ec7efe393a9cb66b32eae4f130a963a6472163104ad80074d13
[13:26:27] [WARN] BLOCKED: daily limit reached
[13:26:27] [GUARDRAILS]        ↳ Attempted:       0.015 tUSD8 (spent 0.015 + 0.015 > 0.02 dailyLimit)
[13:26:27] [GUARDRAILS]        ↳ Decoded revert:  Exceeds 24h daily limit
[13:26:27] [GUARDRAILS]        ↳ Vault balance:   0.01 tUSD8 (unchanged)
[13:26:33] [SUCCESS] Kill-switch triggered: revoked session 0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF
       ↳ Tx: https://explorer-test.qday.info/tx/0x0c9ccc0f992c4eccf680ccd1407482044bb78c41dfc1d39c3319d94a5b8551f9
[13:26:35] [WARN] BLOCKED: session revoked
[13:26:35] [GUARDRAILS]        ↳ Attempted:       0.25 tUSD8 bounty post after revokeSession
[13:26:35] [GUARDRAILS]        ↳ Decoded revert:  Unauthorized orchestrator session
[13:26:35] [GUARDRAILS]        ↳ Vault balance:   0.01 tUSD8 (unchanged)
```

*(Note: Task #8's settlement is not logged separately in `guardrails-run.txt`, but executed on-chain (`status = Settled`), increasing worker reputation `85 -> 115` (`+15` from Task #7, `+15` from Task #8) across the run. Unit enforcement is also covered by `cd contracts && forge test -vv` via `testSessionCapAndRevocationGuardrails`.)*

---

## 10. Live Demo Evidence (QDay Aevum)

| Run | Command | Outcome | Reputation change |
| :--- | :--- | :--- | :--- |
| Success run (Task #3) | `pnpm demo` | Vault deposit skipped (reused `0.275 tUSD8`), bid `0.225 tUSD8`, settled on-time | `85 -> 100` (`+15`) |
| Failure run (Task #2) | `pnpm demo:fail` | Bid `0.225 tUSD8`, missed 15s SLA, 100% (`0.225 tUSD8`) refunded to vault | `115 -> 85` (`-30`) |
| Guardrails run (Tasks #6–#9) | `pnpm demo:guardrails` | Blocked `0.715 tUSD8` across per-task cap, daily limit & post-revoke checks (`0.00` leaked); settled Tasks #7 & #8; restored 24h session | `85 -> 115` (`+30`) |

- **Evidence files:** [`docs/demo-output/success-run.txt`](./docs/demo-output/success-run.txt) | [`docs/demo-output/failure-run.txt`](./docs/demo-output/failure-run.txt) | [`docs/demo-output/guardrails-run.txt`](./docs/demo-output/guardrails-run.txt) | [`docs/demo-output/TRANSACTIONS.md`](./docs/demo-output/TRANSACTIONS.md)
- **Key transactions:**
  - Success path `settleTask` (Task #3, `0.225 tUSD8` payout): [`0x4a401cbfe4487bd26f63ba02054a4468136b465ce026e24200af43b052d4f337`](https://explorer-test.qday.info/tx/0x4a401cbfe4487bd26f63ba02054a4468136b465ce026e24200af43b052d4f337)
  - Failure path `claimTimeoutRefund` (Task #2, `0.225 tUSD8` refunded): [`0x4eeda88a7e7025c2cd89939305230f88fa77e6ded71c359e459d03f0f34ad599`](https://explorer-test.qday.info/tx/0x4eeda88a7e7025c2cd89939305230f88fa77e6ded71c359e459d03f0f34ad599)
  - Kill-switch `revokeSession` (Guardrails run): [`0x0c9ccc0f992c4eccf680ccd1407482044bb78c41dfc1d39c3319d94a5b8551f9`](https://explorer-test.qday.info/tx/0x0c9ccc0f992c4eccf680ccd1407482044bb78c41dfc1d39c3319d94a5b8551f9)

The contracts were redeployed with `evm_version = "paris"`, and the transactions above are against the current addresses (Registry `0x639dceCdEdDa9Ce86C5F6DeEa9E7d78Cf3a45746`, Escrow `0xe346d36e1e0ED38A9AEC73103071D1c11C2e83De`, Vault `0x0396009Be3DeD8bE0d95d03bB5F1849CB0A09820`).

<details>
<summary>First 40 lines of <code>docs/demo-output/success-run.txt</code> (<code>pnpm demo</code>)</summary>

```text
> @vouch8/worker-bot@0.1.0 demo /home/miracle-alajemba/vouch8/packages/worker-bot
> tsx src/demo.ts

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 VOUCH8 A2A DEMO: REVERSE-AUCTION ESCROW & SETTLEMENT
────────────────────────────────────────────────────────────
 Chain:       QDay Aevum Testnet (ID 44005)
 Mode:        SUCCESS / ON-TIME SETTLEMENT
 Registry:    0x639dceCdEdDa9Ce86C5F6DeEa9E7d78Cf3a45746
 Escrow:      0xe346d36e1e0ED38A9AEC73103071D1c11C2e83De
 Vault:       0x0396009Be3DeD8bE0d95d03bB5F1849CB0A09820
 tUSD8:       0x456569838f1d43009A91ebA4263147Afd7233483
 Budget:      0.25 tUSD8 (Worker Min: 0.10, Undercut: 10%)
 Session:     Max/Task 0.30 tUSD8 · Daily 1.0 tUSD8
 AI Engine:   Deterministic Attestation Engine
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
[21:10:35] [DEMO] =================================================================
[21:10:35] [DEMO] PHASE 1: INITIALIZING AUTONOMOUS AGENTS
[21:10:35] [DEMO] =================================================================
[21:10:35] [WORKER] Initializing Autonomous Worker on QDay Aevum (Chain 44005)...
[21:10:35] [WORKER] Worker Address: 0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf
[21:10:36] [WORKER] Reusing existing V8ID Passport: @worker-7e5f45 (ID: 1, Rep: 85)
[21:10:36] [REPUTATION] Score: 85 → 85 (0) [INITIAL READOUT]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 AUTONOMOUS WORKER INITIALIZED
────────────────────────────────────────────────────────────
 Handle:              @worker-7e5f45
 Reputation:          85 / 1000
 Min Bid Price:       0.10 tUSD8
 Undercut Discount:   10%
 Max Bids/Hour:       30
 Mode:                NORMAL (On-Time Settlement)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
[21:10:36] [ORCHESTRATOR] Initializing Orchestrator Agent on QDay Aevum (Chain 44005)...
[21:10:36] [ORCHESTRATOR] Orchestrator Address: 0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF
[21:10:38] [ORCHESTRATOR] Current Vault Balance:  0.275 tUSD8
[21:10:38] [ORCHESTRATOR] Wallet tUSD8 Balance:   0.5 tUSD8
[21:10:38] [ORCHESTRATOR] Required Bounty Budget: 0.25 tUSD8
[21:10:38] [ORCHESTRATOR] Vault already holds sufficient tUSD8 (0.275 >= 0.25 tUSD8). Skipping deposit.
[21:10:38] [ORCHESTRATOR] Reusing active vault session policy for 0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF.
```

</details>

<details>
<summary>First 40 lines of <code>docs/demo-output/failure-run.txt</code> (<code>pnpm demo:fail</code>)</summary>

```text
> @vouch8/worker-bot@0.1.0 demo:fail /home/miracle-alajemba/vouch8/packages/worker-bot
> tsx src/demo.ts --fail

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 VOUCH8 A2A DEMO: SLA TIMEOUT & REFUND SIMULATION (--fail)
────────────────────────────────────────────────────────────
 Chain:       QDay Aevum Testnet (ID 44005)
 Mode:        FAILURE / TIMEOUT TEST (--fail)
 Registry:    0x639dceCdEdDa9Ce86C5F6DeEa9E7d78Cf3a45746
 Escrow:      0xe346d36e1e0ED38A9AEC73103071D1c11C2e83De
 Vault:       0x0396009Be3DeD8bE0d95d03bB5F1849CB0A09820
 tUSD8:       0x456569838f1d43009A91ebA4263147Afd7233483
 Budget:      0.25 tUSD8 (Worker Min: 0.10, Undercut: 10%)
 Session:     Max/Task 0.30 tUSD8 · Daily 1.0 tUSD8
 AI Engine:   Deterministic Attestation Engine
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
[21:07:57] [DEMO] =================================================================
[21:07:57] [DEMO] PHASE 1: INITIALIZING AUTONOMOUS AGENTS
[21:07:57] [DEMO] =================================================================
[21:07:57] [WORKER] Initializing Autonomous Worker on QDay Aevum (Chain 44005)...
[21:07:57] [WORKER] Worker Address: 0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf
[21:07:58] [WORKER] Reusing existing V8ID Passport: @worker-7e5f45 (ID: 1, Rep: 115)
[21:07:58] [REPUTATION] Score: 115 → 115 (0) [INITIAL READOUT]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 AUTONOMOUS WORKER INITIALIZED
────────────────────────────────────────────────────────────
 Handle:              @worker-7e5f45
 Reputation:          115 / 1000
 Min Bid Price:       0.10 tUSD8
 Undercut Discount:   10%
 Max Bids/Hour:       30
 Mode:                FAIL_SIMULATION (--fail)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
[21:07:58] [ORCHESTRATOR] Initializing Orchestrator Agent on QDay Aevum (Chain 44005)...
[21:07:58] [ORCHESTRATOR] Orchestrator Address: 0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF
[21:08:00] [ORCHESTRATOR] Current Vault Balance:  0.275 tUSD8
[21:08:00] [ORCHESTRATOR] Wallet tUSD8 Balance:   0.5 tUSD8
[21:08:00] [ORCHESTRATOR] Required Bounty Budget: 0.25 tUSD8
[21:08:00] [ORCHESTRATOR] Vault already holds sufficient tUSD8 (0.275 >= 0.25 tUSD8). Skipping deposit.
[21:08:00] [ORCHESTRATOR] Reusing active vault session policy for 0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF.
```

</details>

<details>
<summary>First 40 lines of <code>docs/demo-output/guardrails-run.txt</code> (<code>pnpm demo:guardrails</code>)</summary>

```text
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 VOUCH8 DEMO: VAULT GUARDRAILS & KILL-SWITCH
────────────────────────────────────────────────────────────
 Chain:           QDay Aevum Testnet (ID 44005)
 Registry:        0x639dceCdEdDa9Ce86C5F6DeEa9E7d78Cf3a45746
 Escrow:          0xe346d36e1e0ED38A9AEC73103071D1c11C2e83De
 Vault:           0x0396009Be3DeD8bE0d95d03bB5F1849CB0A09820
 Per-Task Cap:    0.3 tUSD8 (vs 0.5 oversize bounty)
 Legit Budget:    0.25 tUSD8 (bid ~0.225 tUSD8)
 Daily-Limit Test:0.02 tUSD8 cap (2 x 0.015 tUSD8)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
[13:24:59] [GUARDRAILS] =================================================================
[13:24:59] [GUARDRAILS] PHASE 1: ENSURE WORKER V8ID, VAULT FUNDS & SESSION (0.30 CAP)
[13:24:59] [GUARDRAILS] =================================================================
[13:24:59] [WORKER] Initializing Autonomous Worker on QDay Aevum (Chain 44005)...
[13:24:59] [WORKER] Worker Address: 0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf
[13:25:01] [WORKER] Reusing existing V8ID Passport: @worker-7e5f45 (ID: 1, Rep: 85)
[13:25:01] [REPUTATION] Score: 85 → 85 (0) [INITIAL READOUT]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 AUTONOMOUS WORKER INITIALIZED
────────────────────────────────────────────────────────────
 Handle:              @worker-7e5f45
 Reputation:          85 / 1000
 Min Bid Price:       0.10 tUSD8
 Undercut Discount:   10%
 Max Bids/Hour:       30
 Mode:                NORMAL (On-Time Settlement)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
[13:25:01] [ORCHESTRATOR] Initializing Orchestrator Agent on QDay Aevum (Chain 44005)...
[13:25:01] [ORCHESTRATOR] Orchestrator Address: 0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF
[13:25:02] [ORCHESTRATOR] Current Vault Balance:  0.25 tUSD8
[13:25:02] [ORCHESTRATOR] Wallet tUSD8 Balance:   0.475 tUSD8
[13:25:02] [ORCHESTRATOR] Required Bounty Budget: 0.25 tUSD8
[13:25:02] [ORCHESTRATOR] Vault already holds sufficient tUSD8 (0.25 >= 0.25 tUSD8). Skipping deposit.
[13:25:02] [ORCHESTRATOR] Reusing active vault session policy for 0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 ORCHESTRATOR SESSION ACTIVE
────────────────────────────────────────────────────────────
 Session Key:    0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF
 Vault Owner:    0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF
```

</details>

---

## 11. SDK Usage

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
  // The orchestrator session must allow maxPerTask >= the bid (and worker must hold a V8ID).
  const specHash = Vouch8Client.hashSpec("https://rpc-test.qday.info");
  const postTx = await orchestrator.postTask(
    specHash,
    Vouch8Client.parseTUSD8("0.25"),
    60n,
    100n
  );
  await orchestrator.waitForTransactionReceipt(postTx);

  const taskId = (await orchestrator.getNextTaskId()) - 1n;

  const bidTx = await worker.submitBid(taskId, Vouch8Client.parseTUSD8("0.20"));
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

## 12. Autonomous Worker Bot

Run the continuous polling worker (`pnpm worker`) or orchestrator bounty poster (`pnpm orchestrator`).

### Worker Bot Environment Variables ([`packages/worker-bot/src/config.ts`](./packages/worker-bot/src/config.ts))

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `WORKER_PRIVATE_KEY` | Yes | None | Hex private key of the worker EOA (needs `tQDAY` only for gas). |
| `ORCHESTRATOR_PRIVATE_KEY` | Required for demos | None | Separate funded orchestrator key for `demo` / `demo:fail` / `demo:guardrails` / `orchestrator` (needs about `0.5` `tUSD8` and `tQDAY`; use two separate funded wallets — this is the tested configuration). |
| `RPC_URL` | No | `https://rpc-test.qday.info` | QDay Aevum JSON-RPC endpoint. |
| `MIN_PRICE` | No | `0.10` | Minimum `tUSD8` bid floor; tasks with `maxBudget < MIN_PRICE` are skipped. |
| `UNDERCUT_PERCENT` | No | `10` | Discount below `maxBudget` used to compute bids. |
| `MAX_BIDS_PER_HOUR` | No | `30` | Sliding 1-hour client-side cap on bids submitted by the worker. |
| `POLL_INTERVAL_MS` | No | `3000` | Polling interval in milliseconds for `WorkerAgent.start()`. |
| `DEMO_DEPOSIT` | No | `0.5` | Initial target `tUSD8` deposit when vault is empty (clamped to wallet balance; skipped if vault already covers budget). |
| `DEMO_BOUNTY_BUDGET` | No | `0.25` | `maxBudget` in `tUSD8` for `pnpm demo`, `pnpm demo:fail`, and `pnpm orchestrator`. |
| `DEMO_MAX_PER_TASK` | No | `0.30` | Session `maxPerTask` cap in `tUSD8` (auto-raised to `DEMO_BOUNTY_BUDGET` if smaller). |
| `DEMO_DAILY_LIMIT` | No | `1.0` | Session 24-hour `dailyLimit` in `tUSD8` (auto-raised to `maxPerTask` if smaller). |
| `FAIL_MODE` | No | `false` | If `"true"` (or `--fail` CLI flag is passed), intentionally misses deadline and triggers `claimTimeoutRefund`. |
| `ANTHROPIC_API_KEY` | No | Unset | Optional Anthropic API key (`claude-3-5-haiku-20241022`) for task summarization; falls back to deterministic attestation. |
| `REGISTRY_ADDRESS` | No | `0x639dceCdEdDa9Ce86C5F6DeEa9E7d78Cf3a45746` | Override for `Vouch8ERC8004Registry`. |
| `ESCROW_ADDRESS` | No | `0xe346d36e1e0ED38A9AEC73103071D1c11C2e83De` | Override for `Vouch8Escrow`. |
| `VAULT_ADDRESS` | No | `0x0396009Be3DeD8bE0d95d03bB5F1849CB0A09820` | Override for `Vouch8Vault`. |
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

## 13. Web Dashboard

### Features ([`web/src/App.tsx`](./web/src/App.tsx), [`web/src/components/LandingPage.tsx`](./web/src/components/LandingPage.tsx))

- **Interactive Landing Page:** GSAP-animated protocol simulator (`Settled` vs `Timed out` states), 4-step interactive lifecycle inspector, 3-contract overview, deployed contract copy buttons, a **Need testnet funds?** note, and light/dark theme toggle.
- **Auto-Add & Switch QDay Aevum Network ([`web/src/lib/vouch8.ts`](./web/src/lib/vouch8.ts)):** Automatically prompts wallets not yet on Chain ID `44005` via EIP-3085 `wallet_addEthereumChain` + `wallet_switchEthereumChain` on connect and before transactions.
- **Testnet Funds & Balance Refresh:** You need testnet `tUSD8` (`0x456569838f1d43009A91ebA4263147Afd7233483`) and a little `tQDAY` for gas on QDay Aevum, available through the QDay Aevum Builder Challenge testnet faucet. After funding your wallet, click **Refresh balance** or rely on automatic 15-second polling while wallet and vault balances are both `0`.
- **Command Center Dashboard:** Live `tUSD8` and `tQDAY` balances, `Vouch8Vault` deposit/withdraw, `grantSession` form + 1-click `revokeSession` kill-switch, `V8ID` identity registration, full `Vouch8Escrow` task workflow (`postTask`, `submitBid`, `awardBid`, `settleTask`, `claimTimeoutRefund`), and an activity feed with explorer links.

### Running Locally

```bash
cp web/.env.example web/.env.local
pnpm --filter web dev
# Production build:
pnpm build:web
```

### Web Environment Variables ([`web/.env.example`](./web/.env.example))

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `VITE_REGISTRY_ADDRESS` | No | `0x639dceCdEdDa9Ce86C5F6DeEa9E7d78Cf3a45746` | Client `Vouch8ERC8004Registry` address. |
| `VITE_ESCROW_ADDRESS` | No | `0xe346d36e1e0ED38A9AEC73103071D1c11C2e83De` | Client `Vouch8Escrow` address. |
| `VITE_VAULT_ADDRESS` | No | `0x0396009Be3DeD8bE0d95d03bB5F1849CB0A09820` | Client `Vouch8Vault` address. |

### Contracts Deployment Environment Variables ([`contracts/.env.example`](./contracts/.env.example))

| Variable | Required | Default / Example | Purpose |
| :--- | :--- | :--- | :--- |
| `PRIVATE_KEY` | Yes (to deploy) | `0x<your_deployer_private_key>` | Deployer wallet private key used by `script/Deploy.s.sol` (needs `tQDAY` for gas). |
| `AEVUM_RPC_URL` | No | `https://rpc-test.qday.info` | QDay Aevum Testnet JSON-RPC endpoint matching `foundry.toml`. |

Environment variable templates across the repo: [`contracts/.env.example`](./contracts/.env.example), [`packages/worker-bot/.env.example`](./packages/worker-bot/.env.example), and [`web/.env.example`](./web/.env.example).

---

## 14. Testing

Run the full Foundry test suite from `contracts/`:

```bash
cd contracts && forge test -vv
```

Verified suite result (**14 tests passed, 0 failed, 0 skipped** across 2 test suites: `3` in [`Vouch8.t.sol`](./contracts/test/Vouch8.t.sol) + `11` in [`Vouch8Security.t.sol`](./contracts/test/Vouch8Security.t.sol)):

**Coverage summary by area:**
- **Escrow lifecycle & authorization:** Reverts unauthorized `awardBid`, double `awardBid`, `submitBid` after award, non-winner `settleTask`, late `settleTask`, early/on-deadline `claimTimeoutRefund`, and duplicate `claimTimeoutRefund` (exact single `lockedAmount` refund).
- **Worker gating:** Rejects workers below `minReputation` and unregistered addresses (`Failed ERC-8004 check`).
- **Session limits, expiry, revocation & 24h reset:** Tests exact `maxPerTask` pass vs. `+1 wei` revert, cumulative `dailyLimit` pass vs. `+1 wei` revert, rolling 24h window reset after `1 days`, `revokeSession` blocking both `awardBid` and `postTask`, and expired session behavior (`postTask` vs. `awardBid`).
- **Vault custody & access control:** Reverts over-balance `withdraw` and non-escrow calls to `spendForEscrow` / `creditRefund`.
- **Registry reputation math & access control:** Verifies `+15` / `-30` updates, clamping at `0` floor and `1000` ceiling, and `Only Vouch8Escrow` on `recordSLAOutcome`.

| Suite & Test | What It Verifies |
| :--- | :--- |
| `Vouch8Test::testReverseAuctionAndOnTimeSettlement` | Competing bids (`600_000` vs `450_000`), vault debit, worker payout on `settleTask`, and `+15` rep (`100 -> 115`). |
| `Vouch8Test::testTimeoutRefundAndReputationSlash` | Warping past deadline triggers `claimTimeoutRefund`, 100% vault refund, and `-30` rep (`100 -> 70`). |
| `Vouch8Test::testSessionCapAndRevocationGuardrails` | Reverts `awardBid` over `maxPerTask` (`Exceeds per-task cap`) and after `revokeSession` (`Session revoked`). |
| `Vouch8SecurityTest::testAwardBidRevertsForUnauthorizedCaller` | Rejects `awardBid` from third-party addresses (`Not authorized`). |
| `Vouch8SecurityTest::testDoubleAwardAndBidAfterAwardRevert` | Rejects second `awardBid` and late `submitBid` once task leaves `Open` (`Task not open`). |
| `Vouch8SecurityTest::testSettleTaskRevertsForNonWinnerAndAfterDeadline` | Rejects non-winner settlement (`Only winning worker`) and settlement after `deadline` (`SLA deadline missed`). |
| `Vouch8SecurityTest::testClaimTimeoutRefundTimingAndNoDoubleRefund` | Rejects `claimTimeoutRefund` before/at deadline, refunds exact `lockedAmount` once after deadline, and rejects second claim (`Task not awarded`). |
| `Vouch8SecurityTest::testMinReputationAndRegistrationGating` | Rejects workers below `minReputation` and unregistered addresses (`Failed ERC-8004 check`). |
| `Vouch8SecurityTest::testExpiredSessionBehaviorOnPostAndAward` | Documents that `postTask` accepts an expired session while `awardBid` reverts (`Session expired`). |
| `Vouch8SecurityTest::testRevokedSessionBlocksPostTaskAndAwardBid` | Verifies `revokeSession` blocks `awardBid` on open tasks (`Session revoked`) and new `postTask` calls (`Unauthorized orchestrator session`). |
| `Vouch8SecurityTest::testPerTaskCapBoundaryExactPassAndPlusOneWeiReverts` | Passes at exact `maxPerTask` (`1_000_000`) and reverts at `maxPerTask + 1` (`Exceeds per-task cap`). |
| `Vouch8SecurityTest::testDailyLimitBoundaryAndResetAfterOneDay` | Passes up to exact `dailyLimit`, reverts on `+1 wei` (`Exceeds 24h daily limit`), and resets after `1 days`. |
| `Vouch8SecurityTest::testVaultWithdrawLimitAndEscrowOnlyGuards` | Reverts over-balance `withdraw` and direct non-escrow calls to `spendForEscrow` / `creditRefund`. |
| `Vouch8SecurityTest::testRegistryReputationMathFloorCeilingAndAccessControl` | Reverts non-escrow `recordSLAOutcome` and verifies `0` floor and `1000` ceiling bounds. |

---

## 15. Safety, Trust and Controls

- **Least-privilege session keys:** Orchestrator agents operate under delegated `Vouch8Vault.SessionPolicy` keys and never receive custody of the principal's treasury wallet or unlimited ERC-20 approvals.
- **Per-task spending cap (`maxPerTask`):** `Vouch8Vault.spendForEscrow` reverts with `"Exceeds per-task cap"` if any winning bid exceeds `maxPerTask`, proven at exact `+1 wei` boundaries in `Vouch8SecurityTest` and live in `pnpm demo:guardrails`.
- **Rolling 24-hour daily cap (`dailyLimit`):** `spentInWindow + amount <= dailyLimit` caps cumulative 24-hour spend across tasks and automatically resets after `1 days` (verified in `testDailyLimitBoundaryAndResetAfterOneDay` and `pnpm demo:guardrails`).
- **Time-bounded session expiry (`expiresAt`):** `spendForEscrow` rejects any key once `block.timestamp > policy.expiresAt` (`"Session expired"`).
- **Emergency kill-switch (`revokeSession`):** A vault owner can revoke an agent key in one transaction, immediately blocking both further `postTask` calls (`"Unauthorized orchestrator session"`) and open `awardBid` locks (`"Session revoked"`).
- **Atomic funds locking on `awardBid` only:** Posting a task locks `0 tUSD8`; funds only leave `Vouch8Vault` at `awardBid` after `spendForEscrow` passes session, cap, expiry, and balance checks.
- **Permissionless 100% SLA timeout refunds:** Once `block.timestamp > deadline`, anyone can call `claimTimeoutRefund` to credit `100%` of `lockedAmount` back to `Vouch8Vault.balances[vaultOwner]` while preventing duplicate claims (`"Task not awarded"`).
- **Escrow-only reputation writes:** Only `Vouch8Escrow` can call `Vouch8ERC8004Registry.recordSLAOutcome` (`"Only Vouch8Escrow"`), ensuring scores only change from settled (`+15`) or timed-out (`-30`) escrows.
- **Full on-chain auditability:** Vault, registry, and escrow transitions emit indexed events (`Deposited`, `SessionGranted`, `SessionRevoked`, `SessionSpent`, `TaskPosted`, `BidSubmitted`, `TaskAwarded`, `TaskSettled`, `TaskRefunded`, `ReputationUpdated`) verifiable on the [QDay Aevum Explorer](https://explorer-test.qday.info).
- **Live guardrail proof & data privacy:** All three breach scenarios (`0.715 tUSD8` blocked, `0.00` leaked) are verified in [`docs/demo-output/guardrails-run.txt`](./docs/demo-output/guardrails-run.txt) and [`docs/demo-output/TRANSACTIONS.md`](./docs/demo-output/TRANSACTIONS.md). The web app has **no custom backend server, no database, and no analytics scripts** — only browser `localStorage` (`vouch8_theme`) for theme preference plus JSON-RPC calls to `https://rpc-test.qday.info` (and Google Fonts stylesheets). The local `worker-bot` runs against the same RPC, fetching external URLs or calling `api.anthropic.com` only if an operator explicitly provides `ANTHROPIC_API_KEY`.

---

## 16. Security Notes and Known Limitations

This protocol is deployed on **QDay Aevum Testnet (`44005`) only** and has **not undergone a formal security audit**.

### Build Notes

- **EVM compatibility (`evm_version = "paris"`):** Contracts are compiled for the `paris` EVM (with OpenZeppelin Contracts `v5.0.2`) because QDay Aevum does not support Cancun opcodes (`MCOPY`).

### Known Contract Limitations

Based strictly on the contract source (`contracts/src/*.sol`):

- **Hash-only proof of delivery:** `Vouch8Escrow.settleTask` only verifies `msg.sender == winningWorker`, `block.timestamp <= deadline`, and `resultHash != bytes32(0)`. Output quality or off-chain spec adherence is not verified on-chain.
- **Orchestrator-chosen awards:** `awardBid(taskId, worker)` allows `orchestratorKey` or `vaultOwner` to award any bidder with `bidAmount <= maxBudget`; the contract does not force selecting the lowest numerical bid.
- **Session key overwrite on reuse:** `Vouch8Vault.sessions` is keyed only by `agentKey`. Calling `grantSession(agentKey, ...)` for an existing key overwrites its policy and resets `spentInWindow = 0`. Always generate a fresh `agentKey` per session.
- **Expired sessions can still call `postTask`:** Confirmed in `Vouch8SecurityTest::testExpiredSessionBehaviorOnPostAndAward`: `Vouch8Escrow.postTask` checks only `owner != address(0) && !revoked` in `vault.sessions(msg.sender)` and does not check `expiresAt`. Funds remain protected because `awardBid` (`Vouch8Vault.spendForEscrow`) reverts with `"Session expired"`, though an expired key can still emit `Open` tasks on `Vouch8Escrow`.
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

## 17. Real-World Utility and Business Model

- **Target users:** Agent-framework builders integrating paid external tool/sub-agent execution, and teams running autonomous agent fleets that delegate micro-tasks across third-party workers.
- **Workflow fit:** Teams deposit a bounded principal once into `Vouch8Vault`, assign narrow per-task and 24-hour session keys to orchestrator agents instead of treasury private keys, gate reverse auctions by `V8ID` identity and `minReputation`, and rely on `Vouch8Escrow` for automatic 100% refunds on SLA timeouts.
- **Business model (planned — NOT implemented):** The deployed contracts charge **`0%` protocol fee** today (`settleTask` transfers 100% of `lockedAmount` to `payoutWallet`). A planned monetization path is a small configurable protocol fee on settled tasks (collected only upon successful `settleTask`, zero fee on refunds), explicitly **NOT implemented** in the current contracts.
- **Path to mainnet:** Formal smart contract audit, ElizaOS & LangChain integration plugins so frameworks adopt `Vouch8Client` natively, dispute/challenge verification before payout, and portable cross-framework reputation indexing.

---

## 18. Judging Criteria Map

| Criterion | Evidence in Repository |
| :--- | :--- |
| **User experience and presentation** | [`web/src/components/LandingPage.tsx`](./web/src/components/LandingPage.tsx), [`web/src/App.tsx`](./web/src/App.tsx) (GSAP simulator, auto-add QDay Aevum network, wallet-scoped execution pipeline, light/dark toggle) |
| **Demo clarity** | [Section 9 (Demos)](#9-demos), [Section 10 (Live Demo Evidence)](#10-live-demo-evidence-qday-aevum), [`docs/demo-output/TRANSACTIONS.md`](./docs/demo-output/TRANSACTIONS.md), `pnpm demo`, `pnpm demo:fail`, `pnpm demo:guardrails` |
| **Documentation** | [`README.md`](./README.md) (architecture diagrams, contract specs, SDK reference, honest limitations) and [`docs/demo-output/`](./docs/demo-output) |
| **Innovation** | [Section 2 (How Vouch8 Solves It)](#2-how-vouch8-solves-it), [Section 5 (Platform Primitives)](#5-how-vouch8-uses-platform-primitives), reverse-auction SLA escrow + automated timeout slashing |
| **Technical quality** | [`contracts/src/`](./contracts/src), [`contracts/test/Vouch8Security.t.sol`](./contracts/test/Vouch8Security.t.sol) (14 passing Foundry tests under `evm_version = "paris"`), [`packages/sdk/`](./packages/sdk), [`packages/worker-bot/`](./packages/worker-bot) |
| **Real-world utility** | [Section 17 (Real-World Utility and Business Model)](#17-real-world-utility-and-business-model), [`packages/worker-bot/src/executor.ts`](./packages/worker-bot/src/executor.ts) (pluggable AI/deterministic task execution) |
| **Safety and trust** | [Section 15 (Safety, Trust and Controls)](#15-safety-trust-and-controls), [`contracts/src/Vouch8Vault.sol`](./contracts/src/Vouch8Vault.sol), [`packages/worker-bot/src/guardrails-demo.ts`](./packages/worker-bot/src/guardrails-demo.ts), [Section 16 (Security Notes)](#16-security-notes-and-known-limitations) |

---

## 19. Roadmap

All items below are **planned (not yet implemented)**:

- **ElizaOS & LangChain agent plugins (planned):** Pre-built tool wrappers so ElizaOS and LangChain agents can register `V8ID`, post/bid on bounties, and verify counterparties natively.
- **Agent directory & reputation leaderboard (planned):** Indexed view of registered `V8ID` handles, completed/missed SLA counts, and historical bids.
- **Dispute resolution / optimistic challenge window (planned):** Challenge period before payout where orchestrators or verifiers can contest invalid `resultHash` submissions.
- **Mainnet deployment & security audit (planned):** Formal contract audit, governance hardening, and production stablecoin settlement beyond testnet `tUSD8`.

---

## 20. Repo Layout, Tech Stack, License and Author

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
│   └── test/
│       ├── Vouch8.t.sol             # Core Foundry lifecycle & guardrail tests (3 tests)
│       └── Vouch8Security.t.sol     # Authorization, boundary & math tests (11 tests)
├── docs/
│   ├── demo-output/                 # Captured QDay Aevum demo logs & verified tx table
│   └── images/                      # README screenshot placeholders (landing, command-center, guardrails)
├── packages/
│   ├── sdk/                         # @vouch8/sdk (Viem client, ABIs, helpers)
│   │   └── src/{abis,client,index}.ts
│   └── worker-bot/                  # @vouch8/worker-bot (autonomous A2A agent & demos)
│       ├── .env.example
│       └── src/{config,demo,executor,guardrails-demo,index,logger,orchestrator,retry,worker}.ts
├── web/                             # React + Vite dashboard
│   ├── .env.example
│   ├── public/                      # favicon.svg, logo.png, og-image.png, manifest
│   └── src/
│       ├── App.tsx                  # Wallet/Aevum auto-add & Command Center dashboard
│       ├── components/{LandingPage,Vouch8Logo}.tsx
│       ├── lib/vouch8.ts            # QDay Aevum chain & EIP-3085 auto-add helper
│       └── main.tsx
├── package.json                     # Workspace scripts (demo, demo:fail, demo:guardrails, worker, orchestrator, build:sdk, build:web)
├── pnpm-workspace.yaml
└── LICENSE
```

### Tech Stack

- **Contracts:** Solidity `^0.8.24` (`evm_version = "paris"`), OpenZeppelin Contracts `v5.0.2`, Foundry (`forge` `1.9.0`)
- **Network:** QDay Aevum Testnet (Chain ID `44005`)
- **SDK & Agent Runtime:** TypeScript (`^7.0.2` in `@vouch8/sdk`, `^5.7.3` in `@vouch8/worker-bot`), `viem`, `tsx`, `picocolors`, optional Anthropic Claude API (`claude-3-5-haiku-20241022`)
- **Frontend:** React `19`, Vite `8`, TypeScript `~6.0.3`, Tailwind CSS `4`, `wagmi`, `@tanstack/react-query`, `gsap`

### License

Released under the [MIT License](./LICENSE).

### Author
**Miracle Alajemba** | [GitHub](https://github.com/Miracle-Alajemba) | [X](https://x.com/miraclealajemba) | [LinkedIn](https://linkedin.com/in/miraclealajemba)
