# Vouch8 Live Demo Transactions (QDay Aevum Testnet — Chain ID 44005)

All transactions below were executed against the `paris`-compiled QDay Aevum deployments:
- **Vouch8ERC8004Registry:** [`0x639dceCdEdDa9Ce86C5F6DeEa9E7d78Cf3a45746`](https://explorer-test.qday.info/address/0x639dceCdEdDa9Ce86C5F6DeEa9E7d78Cf3a45746)
- **Vouch8Escrow:** [`0xe346d36e1e0ED38A9AEC73103071D1c11C2e83De`](https://explorer-test.qday.info/address/0xe346d36e1e0ED38A9AEC73103071D1c11C2e83De)
- **Vouch8Vault:** [`0x0396009Be3DeD8bE0d95d03bB5F1849CB0A09820`](https://explorer-test.qday.info/address/0x0396009Be3DeD8bE0d95d03bB5F1849CB0A09820)
- **tUSD8:** [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483)

---

## Success Run — `pnpm demo` (Task #3, [`success-run.txt`](./success-run.txt))

| Step | What happened | Tx |
| :--- | :--- | :--- |
| Vault deposit & session | Vault balance (`0.275 tUSD8 >= 0.25 tUSD8`) and active session policy reused; deposit skipped | — (no tx) |
| Post bounty | Orchestrator posted Task #3 (`maxBudget = 0.25 tUSD8`, `slaDuration = 45s`, `minReputation = 0`) | [`0xe20952a9...6f9ee8`](https://explorer-test.qday.info/tx/0xe20952a9fbb55ab9bfc14b986c1b7541d3a6fb9b2c1af9d50c201828116f9ee8) |
| Submit bid | Worker (`V8ID #1`, `@worker-7e5f45`) undercut by 10% and bid `0.225 tUSD8` | [`0x3a6de5b8...e46a3fd`](https://explorer-test.qday.info/tx/0x3a6de5b8395947b6ed442bc9ded102edb20391617acb58dc6d6f3c92ee46a3fd) |
| Award | Orchestrator awarded Task #3 to worker and locked `0.225 tUSD8` from `Vouch8Vault` | [`0x52d7ca77...4a7906`](https://explorer-test.qday.info/tx/0x52d7ca77bffbe6c4ae758653c732f6a7f52378dec8a3daf35f2d73e42c4a7906) |
| Settle | Worker delivered proof (`0x27c77583...66c47c7`) before deadline; `0.225 tUSD8` paid out and reputation updated `85 -> 100` (`+15`) | [`0x4a401cbf...d4f337`](https://explorer-test.qday.info/tx/0x4a401cbfe4487bd26f63ba02054a4468136b465ce026e24200af43b052d4f337) |

---

## Failure Run — `pnpm demo:fail` (Task #2, [`failure-run.txt`](./failure-run.txt))

| Step | What happened | Tx |
| :--- | :--- | :--- |
| Vault deposit & session | Vault balance (`0.275 tUSD8 >= 0.25 tUSD8`) and active session policy reused; deposit skipped | — (no tx) |
| Post bounty | Orchestrator posted Task #2 (`maxBudget = 0.25 tUSD8`, `slaDuration = 15s`, `minReputation = 0`) | [`0x04684ebc...74f8c5`](https://explorer-test.qday.info/tx/0x04684ebc7fa67cabeaf6c6c970742d67f96e7aeb24f32101845ce256d374f8c5) |
| Submit bid | Worker (`V8ID #1`, `@worker-7e5f45`) undercut by 10% and bid `0.225 tUSD8` | [`0x65be2b37...0d46850`](https://explorer-test.qday.info/tx/0x65be2b370056b4e8df7ebbcc417765101e0915be0f60536ed9d0353140d46850) |
| Award | Orchestrator awarded Task #2 to worker and locked `0.225 tUSD8` from `Vouch8Vault` | [`0xa41eaac1...ff599de`](https://explorer-test.qday.info/tx/0xa41eaac17a6d0706baa2f896a8580a976b24e7010546ffe72da7ee46eff599de) |
| Timeout refund | Worker deliberately waited past the 15s deadline and called `claimTimeoutRefund`; `100%` (`0.225 tUSD8`) refunded to vault and reputation slashed `115 -> 85` (`-30`) | [`0x4eeda88a...34ad599`](https://explorer-test.qday.info/tx/0x4eeda88a7e7025c2cd89939305230f88fa77e6ded71c359e459d03f0f34ad599) |

---

## Guardrails Run — `pnpm demo:guardrails` (Tasks #6–#9, [`guardrails-run.txt`](./guardrails-run.txt))

| Step | What happened | Tx |
| :--- | :--- | :--- |
| Vault deposit & session | Vault balance (`0.25 tUSD8 >= 0.25 tUSD8`) and active `0.3 tUSD8` `maxPerTask` session reused; deposit skipped | — (no tx) |
| Post oversized bounty | Orchestrator posted Task #6 (`maxBudget = 0.5 tUSD8`, `slaDuration = 60s`) above the `0.3 tUSD8` per-task cap | [`0x16eda3a9...4b56cd1`](https://explorer-test.qday.info/tx/0x16eda3a9ea609fb8ded847340c3f508c7dcc850615750f78f59406ae54b56cd1) |
| Submit oversized bid | Worker (`V8ID #1`, `@worker-7e5f45`) bid `0.45 tUSD8` on Task #6 | [`0xdbaf5820...18ed49d`](https://explorer-test.qday.info/tx/0xdbaf5820b0a120000ba29abba10592d7a19773620530a0151b1f37fcf18ed49d) |
| Blocked: per-task cap | Orchestrator called `awardBid` on Task #6 (`0.45 > 0.30 tUSD8` cap); vault remained unchanged at `0.25 tUSD8` | reverted: `Exceeds per-task cap` |
| Post compliant bounty | Orchestrator posted Task #7 (`maxBudget = 0.25 tUSD8`, `slaDuration = 45s`) within cap | [`0x2f844240...9322a3e`](https://explorer-test.qday.info/tx/0x2f8442408978473a63cddb0c52468be08a9073345562f502a32d165b99322a3e) |
| Submit compliant bid | Worker (`V8ID #1`) bid `0.225 tUSD8` on Task #7 | [`0x5bc779a3...f6baf67`](https://explorer-test.qday.info/tx/0x5bc779a35bab006ae343b82d280e92bf4a3613e69870ace0541efcb55f6baf67) |
| Award compliant task | Orchestrator awarded Task #7 to worker and locked `0.225 tUSD8` from vault | [`0x6c1bd181...360c52`](https://explorer-test.qday.info/tx/0x6c1bd1819d3a9ac6bbbd1fcc4585dd7fe2dfee8568ba0aaafee83c6616360c52) |
| Settle compliant task | Worker settled Task #7 on-time (`0.225 tUSD8` paid out, rep `85 -> 100`) | [`0xa9af9b3e...98a612d`](https://explorer-test.qday.info/tx/0xa9af9b3e707266f027dca34d927997ceb048635f325cba881961d032198a612d) |
| Grant low daily-limit session | Orchestrator granted temporary session (`maxPerTask = 0.02`, `dailyLimit = 0.02`) | [`0x0763f37e...bda90b6`](https://explorer-test.qday.info/tx/0x0763f37e07fd5d8ff99b7cfffd3b57c708fcce3b36b5080b120ffadedbda90b6) |
| Award daily-limit spend #1 | Orchestrator awarded Task #8 (`0.015 <= 0.02` cap; Task #8 also settled on-chain, moving worker rep `100 -> 115`) | [`0x5555d5e8...074d13`](https://explorer-test.qday.info/tx/0x5555d5e8f5da3ec7efe393a9cb66b32eae4f130a963a6472163104ad80074d13) |
| Blocked: daily limit | Orchestrator called `awardBid` for second `0.015 tUSD8` spend (`0.015 + 0.015 > 0.02`); vault remained `0.01 tUSD8` | reverted: `Exceeds 24h daily limit` |
| Emergency kill-switch | Vault owner called `revokeSession` for orchestrator key `0x2B5AD5...DcCD6cF` | [`0x0c9ccc0f...8551f9`](https://explorer-test.qday.info/tx/0x0c9ccc0f992c4eccf680ccd1407482044bb78c41dfc1d39c3319d94a5b8551f9) |
| Blocked: post-revoke | Orchestrator attempted `postTask` (`0.25 tUSD8`) after `revokeSession`; vault remained `0.01 tUSD8` | reverted: `Unauthorized orchestrator session` |
| Restore active session | Re-granted 24h session (`maxPerTask = 0.30`, `dailyLimit = 5.0`) so subsequent demos keep working | [`0x567af0f1...54a946f`](https://explorer-test.qday.info/tx/0x567af0f15c5fd89add9fe6264d313ebe560ffafe4102adf8adcdee9d354a946f) |
