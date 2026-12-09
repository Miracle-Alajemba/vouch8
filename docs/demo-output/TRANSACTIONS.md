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
