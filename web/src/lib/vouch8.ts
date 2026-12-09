import { defineChain } from "viem";

export const qdayAevum = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://rpc-test.qday.info"] },
  },
  blockExplorers: {
    default: { name: "QDay Explorer", url: "https://explorer-test.qday.info" },
  },
});

export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

export const QDAY_AEVUM_HEX_CHAIN_ID = `0x${qdayAevum.id.toString(16)}`;

export const QDAY_AEVUM_NETWORK_PARAMS = {
  chainId: QDAY_AEVUM_HEX_CHAIN_ID,
  chainName: qdayAevum.name,
  nativeCurrency: qdayAevum.nativeCurrency,
  rpcUrls: [...qdayAevum.rpcUrls.default.http],
  blockExplorerUrls: [qdayAevum.blockExplorers.default.url],
};

/**
 * Switches an EIP-1193 wallet to QDay Aevum Testnet (44005), automatically
 * calling `wallet_addEthereumChain` when the network is not yet configured.
 */
export async function addOrSwitchQDayAevum(provider?: Eip1193Provider | null): Promise<void> {
  const eth =
    provider ??
    (typeof window !== "undefined" ? (window as { ethereum?: Eip1193Provider }).ethereum : undefined);
  if (!eth?.request) {
    throw new Error("No EVM wallet provider detected.");
  }

  try {
    await eth.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: QDAY_AEVUM_HEX_CHAIN_ID }],
    });
  } catch (err: unknown) {
    const e = err as { code?: number; data?: { originalError?: { code?: number } } };
    const code = e?.code ?? e?.data?.originalError?.code;
    if (code === 4001) {
      throw err;
    }

    await eth.request({
      method: "wallet_addEthereumChain",
      params: [QDAY_AEVUM_NETWORK_PARAMS],
    });

    try {
      await eth.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: QDAY_AEVUM_HEX_CHAIN_ID }],
      });
    } catch {
      // Many wallets automatically switch right after wallet_addEthereumChain.
    }
  }
}

export const TUSD8_ADDRESS = "0x456569838f1d43009A91ebA4263147Afd7233483" as const;

export const TUSD8_FAUCET_URL: string =
  import.meta.env.VITE_TUSD8_FAUCET_URL || "<QDAY_FAUCET_URL>";

export const VOUCH8_ADDRESSES = {
  registry: (import.meta.env.VITE_REGISTRY_ADDRESS || "0x639dceCdEdDa9Ce86C5F6DeEa9E7d78Cf3a45746") as `0x${string}`,
  escrow: (import.meta.env.VITE_ESCROW_ADDRESS || "0xe346d36e1e0ED38A9AEC73103071D1c11C2e83De") as `0x${string}`,
  vault: (import.meta.env.VITE_VAULT_ADDRESS || "0x0396009Be3DeD8bE0d95d03bB5F1849CB0A09820") as `0x${string}`,
};

export const ERC20_ABI = [
  { name: "approve", type: "function", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
  { name: "balanceOf", type: "function", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "uint256" }] },
  { name: "decimals", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
] as const;

export const VAULT_ABI = [
  { name: "deposit", type: "function", stateMutability: "nonpayable", inputs: [{ name: "amount", type: "uint256" }], outputs: [] },
  { name: "withdraw", type: "function", stateMutability: "nonpayable", inputs: [{ name: "amount", type: "uint256" }], outputs: [] },
  { name: "grantSession", type: "function", stateMutability: "nonpayable", inputs: [{ name: "agentKey", type: "address" }, { name: "maxPerTask", type: "uint256" }, { name: "dailyLimit", type: "uint256" }, { name: "durationSeconds", type: "uint64" }], outputs: [] },
  { name: "revokeSession", type: "function", stateMutability: "nonpayable", inputs: [{ name: "agentKey", type: "address" }], outputs: [] },
  { name: "balances", type: "function", stateMutability: "view", inputs: [{ name: "owner", type: "address" }], outputs: [{ type: "uint256" }] },
  { name: "sessions", type: "function", stateMutability: "view", inputs: [{ name: "agentKey", type: "address" }], outputs: [
    { name: "owner", type: "address" },
    { name: "maxPerTask", type: "uint256" },
    { name: "dailyLimit", type: "uint256" },
    { name: "spentInWindow", type: "uint256" },
    { name: "windowStart", type: "uint64" },
    { name: "expiresAt", type: "uint64" },
    { name: "revoked", type: "bool" }
  ]},
] as const;

export const REGISTRY_ABI = [
  { name: "registerAgent", type: "function", stateMutability: "nonpayable", inputs: [{ name: "handle", type: "string" }, { name: "metadataURI", type: "string" }, { name: "payoutWallet", type: "address" }], outputs: [{ type: "uint256" }] },
  { name: "isVerifiedAgent", type: "function", stateMutability: "view", inputs: [{ name: "agent", type: "address" }, { name: "minReputation", type: "uint256" }], outputs: [{ type: "bool" }] },
  { name: "profiles", type: "function", stateMutability: "view", inputs: [{ name: "agent", type: "address" }], outputs: [
    { name: "agentId", type: "uint256" },
    { name: "handle", type: "string" },
    { name: "payoutWallet", type: "address" },
    { name: "completedTasks", type: "uint256" },
    { name: "missedTasks", type: "uint256" },
    { name: "reputationScore", type: "uint256" },
    { name: "active", type: "bool" }
  ]},
] as const;

export const ESCROW_ABI = [
  { name: "postTask", type: "function", stateMutability: "nonpayable", inputs: [{ name: "specHash", type: "bytes32" }, { name: "maxBudget", type: "uint256" }, { name: "slaDuration", type: "uint64" }, { name: "minReputation", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { name: "submitBid", type: "function", stateMutability: "nonpayable", inputs: [{ name: "taskId", type: "uint256" }, { name: "bidAmount", type: "uint256" }], outputs: [] },
  { name: "awardBid", type: "function", stateMutability: "nonpayable", inputs: [{ name: "taskId", type: "uint256" }, { name: "worker", type: "address" }], outputs: [] },
  { name: "settleTask", type: "function", stateMutability: "nonpayable", inputs: [{ name: "taskId", type: "uint256" }, { name: "resultHash", type: "bytes32" }], outputs: [] },
  { name: "claimTimeoutRefund", type: "function", stateMutability: "nonpayable", inputs: [{ name: "taskId", type: "uint256" }], outputs: [] },
  { name: "nextTaskId", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { name: "tasks", type: "function", stateMutability: "view", inputs: [{ name: "taskId", type: "uint256" }], outputs: [
    { name: "id", type: "uint256" },
    { name: "orchestratorKey", type: "address" },
    { name: "vaultOwner", type: "address" },
    { name: "specHash", type: "bytes32" },
    { name: "maxBudget", type: "uint256" },
    { name: "slaDuration", type: "uint64" },
    { name: "minReputation", type: "uint256" },
    { name: "winningWorker", type: "address" },
    { name: "lockedAmount", type: "uint256" },
    { name: "deadline", type: "uint64" },
    { name: "resultHash", type: "bytes32" },
    { name: "status", type: "uint8" }
  ]},
] as const;
