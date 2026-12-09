import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { formatUnits } from "viem";
import { TUSD8_ADDRESS, TUSD8_FAUCET_URL, VOUCH8_ADDRESSES } from "../lib/vouch8";
import { Vouch8Monogram } from "./Vouch8Logo";

gsap.registerPlugin(ScrollTrigger);

interface LandingPageProps {
  vaultBal: bigint | undefined;
  profile: readonly [bigint, string, string, bigint, bigint, bigint, boolean] | undefined;
  copiedKey: string | null;
  copyToClipboard: (key: string, text: string) => void;
  onLaunchApp: () => void;
}

const LIFECYCLE_STEPS = [
  {
    num: "01",
    title: "Fund vault & scope key",
    contract: "Vouch8Vault.sol",
    signature: "grantSession(agentKey, 1.00 tUSD8, 10.00 tUSD8, 86400)",
    summary: "Deposit tUSD8 and issue an agent session key with a per-task limit, 24h cap, and expiry.",
    check: "amount <= maxPerTask && spentInWindow + amount <= dailyLimit",
    stateRows: [
      { label: "Vault Balance", value: "10.00 tUSD8", tone: "default" },
      { label: "Max Per Task", value: "1.00 tUSD8", tone: "emerald" },
      { label: "24h Rolling Cap", value: "10.00 tUSD8", tone: "default" },
      { label: "Session Status", value: "Active (Revocable)", tone: "emerald" },
    ],
  },
  {
    num: "02",
    title: "Post task bounty",
    contract: "Vouch8Escrow.sol",
    signature: "postTask(specHash, 0.50 tUSD8, 45, 100)",
    summary: "Orchestrator publishes a hashed spec, max tUSD8 budget, SLA window, and min worker reputation.",
    check: "session.owner != address(0) && !session.revoked",
    stateRows: [
      { label: "Task ID", value: "#14", tone: "default" },
      { label: "Max Budget", value: "0.50 tUSD8", tone: "default" },
      { label: "SLA Window", value: "45 seconds", tone: "default" },
      { label: "Min Reputation", value: "100 / 1000", tone: "emerald" },
    ],
  },
  {
    num: "03",
    title: "Reverse auction & lock",
    contract: "Vouch8Escrow.sol",
    signature: "submitBid(14, 0.35 tUSD8) -> awardBid(14, worker)",
    summary: "Registered workers bid below the ceiling. Awarding locks only the winning bid from your vault.",
    check: "registry.isVerifiedAgent(worker, minReputation) == true",
    stateRows: [
      { label: "Winning Bid", value: "0.35 tUSD8 (-30%)", tone: "emerald" },
      { label: "Vault Debited", value: "0.35 tUSD8", tone: "default" },
      { label: "Escrow Status", value: "Awarded & Locked", tone: "emerald" },
      { label: "Deadline Clock", value: "Started (45s)", tone: "default" },
    ],
  },
  {
    num: "04",
    title: "Settle or auto-refund",
    contract: "Vouch8Escrow + Registry",
    signature: "settleTask(14, resultHash) | claimTimeoutRefund(14)",
    summary: "On-time delivery pays the worker and adds +15 rep. Missed deadlines refund 100% and slash -30.",
    check: "block.timestamp <= deadline ? payout(+15) : refund(-30)",
    stateRows: [
      { label: "On-Time Path", value: "0.35 tUSD8 to Worker", tone: "emerald" },
      { label: "On-Time Score", value: "100 -> 115 (+15)", tone: "emerald" },
      { label: "Timeout Path", value: "0.35 tUSD8 to Vault", tone: "rose" },
      { label: "Timeout Score", value: "100 -> 70 (-30)", tone: "rose" },
    ],
  },
] as const;

const DEPLOYED_CONTRACTS = [
  {
    name: "Vouch8Vault",
    role: "Spend Caps",
    desc: "Deposits, per-task caps, 24h rolling limits, and session revocation.",
    address: VOUCH8_ADDRESSES.vault,
  },
  {
    name: "Vouch8ERC8004Registry",
    role: "Identity",
    desc: "ERC-721 V8ID agent profiles, payout wallets, and SLA reputation.",
    address: VOUCH8_ADDRESSES.registry,
  },
  {
    name: "Vouch8Escrow",
    role: "Escrow",
    desc: "Bounty posting, reverse-auction bids, settlement, and timeout refunds.",
    address: VOUCH8_ADDRESSES.escrow,
  },
  {
    name: "tUSD8",
    role: "Asset",
    desc: "QDay Aevum Testnet stablecoin (6 decimals) for task payouts.",
    address: TUSD8_ADDRESS,
  },
] as const;

const SDK_SNIPPET = `import { Vouch8Client } from "@vouch8/sdk";

const orchestrator = new Vouch8Client({}, orchestratorWallet);
const worker = new Vouch8Client({}, workerWallet);

// 1. Post a 0.50 tUSD8 bounty (45s SLA, min rep 100)
const specHash = Vouch8Client.hashSpec("https://rpc-test.qday.info");
await orchestrator.postTask(specHash, Vouch8Client.parseTUSD8("0.50"), 45n, 100n);
const taskId = (await orchestrator.getNextTaskId()) - 1n;

// 2. Bid 0.35 tUSD8 and lock funds from the Vault
await worker.submitBid(taskId, Vouch8Client.parseTUSD8("0.35"));
await orchestrator.awardBid(taskId, workerWallet.account.address);

// 3. Submit output hash before deadline (+15 rep)
await worker.settleTask(taskId, Vouch8Client.hashSpec("verified-output"));`;

const CLI_SNIPPET = `pnpm install && pnpm build:sdk

cp packages/worker-bot/.env.example packages/worker-bot/.env

# Run full A2A loop (+15 reputation)
pnpm demo

# Run deadline miss simulation (100% refund & -30 slash)
pnpm demo:fail`;

export function LandingPage({
  vaultBal,
  profile,
  copiedKey,
  copyToClipboard,
  onLaunchApp,
}: LandingPageProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLDivElement>(null);

  const [simMode, setSimMode] = useState<"settle" | "refund">("settle");
  const [replaySeed, setReplaySeed] = useState(0);
  const [activePhase, setActivePhase] = useState(0);
  const [activeStep, setActiveStep] = useState(0);
  const [demoRevoked, setDemoRevoked] = useState(false);
  const [codeTab, setCodeTab] = useState<"sdk" | "cli">("sdk");

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  // Hero entrance & scroll reveals
  useEffect(() => {
    if (!rootRef.current) return;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) return;

    const ctx = gsap.context(() => {
      gsap.from(".hero-stagger", {
        y: 16,
        opacity: 0,
        duration: 0.55,
        stagger: 0.07,
        ease: "power3.out",
        clearProps: "transform,opacity",
      });

      gsap.from(".lifecycle-anim", {
        y: 18,
        opacity: 0,
        duration: 0.55,
        stagger: 0.08,
        ease: "power2.out",
        immediateRender: false,
        clearProps: "transform,opacity",
        scrollTrigger: {
          trigger: "#how-it-works",
          start: "top 86%",
          once: true,
        },
      });

      gsap.from(".pillar-card", {
        y: 18,
        opacity: 0,
        duration: 0.55,
        stagger: 0.1,
        ease: "power2.out",
        immediateRender: false,
        clearProps: "transform,opacity",
        scrollTrigger: {
          trigger: ".pillars-grid",
          start: "top 88%",
          once: true,
        },
      });

      gsap.from(".deploy-card", {
        y: 14,
        opacity: 0,
        duration: 0.45,
        stagger: 0.07,
        ease: "power2.out",
        immediateRender: false,
        clearProps: "transform,opacity",
        scrollTrigger: {
          trigger: ".deploy-grid",
          start: "top 90%",
          once: true,
        },
      });
    }, rootRef);

    return () => ctx.revert();
  }, []);

  // Animate inspector transition when switching lifecycle step
  useEffect(() => {
    if (!inspectorRef.current) return;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".inspector-body",
        { y: 8, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.3, ease: "power2.out", clearProps: "transform,opacity" }
      );
    }, inspectorRef);

    return () => ctx.revert();
  }, [activeStep]);

  // GSAP Live Task Flow Animation
  useEffect(() => {
    if (!stageRef.current) return;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) return;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        repeat: -1,
        repeatDelay: 2.0,
        defaults: { ease: "power2.out" },
      });

      tl.call(() => setActivePhase(0))
        .set(".sim-bid-1, .sim-bid-2, .sim-proof, .sim-outcome-card", {
          opacity: 0,
          y: 8,
        })
        .set(".sim-packet-lock, .sim-packet-out", {
          opacity: 0,
          left: "4%",
          scale: 0.85,
        })
        .set(".sim-vault-bar", { width: "12%" })
        .set(".sim-sla-bar", { width: "100%" })
        .set(".sim-rep-before", { opacity: 1 })
        .set(".sim-rep-after", { opacity: 0, scale: 0.92 })
        .set(".sim-escrow-badge", { opacity: 0.5 });

      // Phase 1: Session cap verification
      tl.to(".sim-vault-card", {
        boxShadow: "0 0 0 1.5px rgba(5,150,105,0.55)",
        duration: 0.3,
      })
        .to(".sim-vault-bar", { width: "36%", duration: 0.55 }, "<")
        .to(".sim-vault-card", { boxShadow: "none", duration: 0.3 }, "+=0.2");

      // Phase 2: Reverse-auction bids
      tl.call(() => setActivePhase(1))
        .to(".sim-bid-1", { opacity: 1, y: 0, duration: 0.35 })
        .to(".sim-bid-2", { opacity: 1, y: 0, duration: 0.4 }, "+=0.3");

      // Phase 3: Award & Escrow Lock
      tl.call(() => setActivePhase(2))
        .to(".sim-packet-lock", { opacity: 1, scale: 1, duration: 0.2 })
        .to(".sim-packet-lock", { left: "86%", duration: 0.7, ease: "power1.inOut" })
        .to(".sim-packet-lock", { opacity: 0, duration: 0.2 })
        .to(".sim-escrow-badge", { opacity: 1, duration: 0.25 }, "<")
        .to(".sim-sla-bar", {
          width: simMode === "settle" ? "46%" : "0%",
          duration: 1.0,
          ease: "none",
        });

      // Phase 4: Settle or Refund
      tl.call(() => setActivePhase(3));

      if (simMode === "settle") {
        tl.to(".sim-proof", { opacity: 1, y: 0, duration: 0.3 })
          .to(".sim-packet-out", { opacity: 1, scale: 1, left: "4%", duration: 0.2 })
          .to(".sim-packet-out", { left: "86%", duration: 0.7, ease: "power1.inOut" })
          .to(".sim-packet-out", { opacity: 0, duration: 0.2 })
          .to(".sim-rep-before", { opacity: 0, duration: 0.2 }, "<")
          .to(".sim-rep-after", { opacity: 1, scale: 1, duration: 0.3 }, "<")
          .to(".sim-outcome-card", { opacity: 1, y: 0, duration: 0.35 }, "-=0.1");
      } else {
        tl.to(".sim-proof", { opacity: 1, y: 0, duration: 0.3 })
          .to(".sim-packet-out", { opacity: 1, scale: 1, left: "86%", duration: 0.2 })
          .to(".sim-packet-out", { left: "4%", duration: 0.7, ease: "power1.inOut" })
          .to(".sim-packet-out", { opacity: 0, duration: 0.2 })
          .to(".sim-vault-bar", { width: "12%", duration: 0.4 }, "<")
          .to(".sim-rep-before", { opacity: 0, duration: 0.2 }, "<")
          .to(".sim-rep-after", { opacity: 1, scale: 1, duration: 0.3 }, "<")
          .to(".sim-outcome-card", { opacity: 1, y: 0, duration: 0.35 }, "-=0.1");
      }
    }, stageRef);

    return () => ctx.revert();
  }, [simMode, replaySeed]);

  const vaultDisplay = vaultBal !== undefined ? parseFloat(formatUnits(vaultBal, 6)).toFixed(2) : "10.00";
  const repDisplay = profile && profile[6] ? profile[5].toString() : "100";
  const currentStep = LIFECYCLE_STEPS[activeStep];

  return (
    <div ref={rootRef} className="relative overflow-x-hidden">
      {/* ================================================================= */}
      {/* ====================== HERO + LIVE TASK FLOW ==================== */}
      {/* ================================================================= */}
      <section className="relative mx-auto max-w-7xl px-4 pt-12 pb-16 sm:px-6 sm:pt-16 sm:pb-24 lg:pt-20">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
          {/* Left Column */}
          <div className="text-center lg:col-span-6 lg:text-left">
            <div className="hero-stagger inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-white px-3 py-1 text-xs font-medium text-gray-600 dark:border-[#1F2937] dark:bg-[#111827] dark:text-gray-300">
              <span className="h-2 w-2 rounded-full bg-emerald-500"></span>
              <span>QDay Aevum Testnet · Chain 44005</span>
            </div>

            <h1 className="hero-stagger font-display mt-5 text-[36px] leading-[1.08] font-bold tracking-[-0.035em] text-gray-900 sm:text-5xl lg:text-[56px] dark:text-white">
              Spend caps and escrow for{" "}
              <span className="text-emerald-600 dark:text-emerald-400">AI agents</span>
            </h1>

            <p className="hero-stagger mx-auto mt-4 max-w-xl text-base leading-relaxed text-gray-600 lg:mx-0 dark:text-gray-400">
              Fund a vault in <span className="font-medium text-gray-900 dark:text-white">tUSD8</span>, assign
              per-task limits to agent keys, let verified workers bid down prices, and recover funds automatically if a
              deadline expires.
            </p>

            <div className="hero-stagger mx-auto mt-7 flex w-full max-w-sm flex-col items-stretch justify-center gap-3 sm:max-w-none sm:flex-row sm:items-center lg:mx-0 lg:justify-start">
              <button
                onClick={onLaunchApp}
                className="flex h-11 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-700 active:scale-[0.98]"
              >
                <span>Launch App</span>
                <span>→</span>
              </button>
              <a
                href={`https://explorer-test.qday.info/address/${VOUCH8_ADDRESSES.escrow}`}
                target="_blank"
                rel="noreferrer"
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-5 text-sm font-medium text-gray-700 transition hover:border-gray-300 hover:bg-gray-50 dark:border-[#1F2937] dark:bg-[#111827] dark:text-gray-300 dark:hover:border-gray-700 dark:hover:bg-gray-800"
              >
                <span>View Contracts</span>
                <span>↗</span>
              </a>
            </div>

            {/* Live Metrics Strip */}
            <div className="hero-stagger mt-8 grid grid-cols-3 divide-x divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] bg-white p-3.5 text-left dark:divide-[#1F2937] dark:border-[#1F2937] dark:bg-[#111827]">
              <div className="pr-3">
                <div className="text-[11px] font-medium text-gray-400">Vault Balance</div>
                <div className="font-mono-num mt-0.5 text-base font-semibold text-gray-900 sm:text-lg dark:text-white">
                  {vaultDisplay} <span className="text-xs font-normal text-emerald-600 dark:text-emerald-400">tUSD8</span>
                </div>
              </div>
              <div className="px-3">
                <div className="text-[11px] font-medium text-gray-400">Agent Rep</div>
                <div className="font-mono-num mt-0.5 text-base font-semibold text-gray-900 sm:text-lg dark:text-white">
                  {repDisplay} <span className="text-xs font-normal text-gray-400">/ 1000</span>
                </div>
              </div>
              <div className="pl-3">
                <div className="text-[11px] font-medium text-gray-400">Timeout Rule</div>
                <div className="font-mono-num mt-0.5 text-base font-semibold text-emerald-600 sm:text-lg dark:text-emerald-400">
                  100% Refund
                </div>
              </div>
            </div>
          </div>

          {/* Right Live Task Flow Stage */}
          <div ref={stageRef} className="hero-stagger lg:col-span-6">
            <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-xs sm:p-6 dark:border-[#1F2937] dark:bg-[#111827]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3.5 dark:border-[#1F2937]">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-emerald-500"></span>
                  <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">Live task flow</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <div className="flex rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-0.5 text-[11px] font-medium dark:border-[#1F2937] dark:bg-[#0B0F17]">
                    <button
                      type="button"
                      onClick={() => setSimMode("settle")}
                      className={`rounded-md px-2.5 py-1 transition ${
                        simMode === "settle"
                          ? "bg-emerald-600 text-white"
                          : "text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                      }`}
                    >
                      Settled (+15 Rep)
                    </button>
                    <button
                      type="button"
                      onClick={() => setSimMode("refund")}
                      className={`rounded-md px-2.5 py-1 transition ${
                        simMode === "refund"
                          ? "bg-rose-600 text-white"
                          : "text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                      }`}
                    >
                      Timed out (-30)
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplaySeed((s) => s + 1)}
                    aria-label="Replay animation"
                    title="Replay"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-xs text-gray-500 transition hover:bg-gray-50 hover:text-gray-900 dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-gray-400 dark:hover:text-white"
                  >
                    ↻
                  </button>
                </div>
              </div>

              {/* Phase Bar */}
              <div className="mt-3.5 grid grid-cols-4 gap-1.5 text-[11px] font-medium">
                {["1. Cap check", "2. Bids", "3. Lock", simMode === "settle" ? "4. Settle" : "4. Refund"].map(
                  (label, idx) => (
                    <div
                      key={label}
                      className={`rounded-md border px-2 py-1 text-center transition-colors ${
                        activePhase === idx
                          ? simMode === "refund" && idx === 3
                            ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
                            : "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                          : "border-[#E5E7EB] bg-[#FAFAFA] text-gray-400 dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-gray-500"
                      }`}
                    >
                      {label}
                    </div>
                  )
                )}
              </div>

              {/* Topology: Vault -> Escrow -> Worker */}
              <div className="mt-4 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3 dark:border-[#1F2937] dark:bg-[#0B0F17]">
                <div className="grid grid-cols-[1fr_24px_1fr_24px_1fr] items-center gap-1 text-center sm:grid-cols-[1fr_42px_1fr_42px_1fr] sm:gap-1.5">
                  <div className="sim-vault-card rounded-lg border border-[#E5E7EB] bg-white p-2 sm:p-2.5 dark:border-[#1F2937] dark:bg-[#111827]">
                    <div className="text-[10px] font-medium text-gray-400">Vault</div>
                    <div className="font-mono-num mt-0.5 text-[11px] font-semibold text-gray-900 sm:text-xs dark:text-white">
                      Cap $1.00
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
                      <div className="sim-vault-bar h-full w-[12%] rounded-full bg-emerald-500" />
                    </div>
                  </div>

                  <div className="relative flex h-6 items-center">
                    <div className="h-0.5 w-full bg-gray-200 dark:bg-gray-800" />
                    <span className="sim-packet-lock absolute top-1/2 left-[4%] h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-emerald-500" />
                  </div>

                  <div className="sim-escrow-badge rounded-lg border border-[#E5E7EB] bg-white p-2 sm:p-2.5 dark:border-[#1F2937] dark:bg-[#111827]">
                    <div className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">Escrow #14</div>
                    <div className="font-mono-num mt-0.5 text-[11px] font-semibold text-gray-900 sm:text-xs dark:text-white">
                      0.35 tUSD8
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
                      <div
                        className={`sim-sla-bar h-full w-full rounded-full ${
                          simMode === "settle" ? "bg-emerald-500" : "bg-rose-500"
                        }`}
                      />
                    </div>
                  </div>

                  <div className="relative flex h-6 items-center">
                    <div className="h-0.5 w-full bg-gray-200 dark:bg-gray-800" />
                    <span
                      className={`sim-packet-out absolute top-1/2 left-[4%] h-2.5 w-2.5 -translate-y-1/2 rounded-full ${
                        simMode === "settle" ? "bg-emerald-500" : "bg-rose-500"
                      }`}
                    />
                  </div>

                  <div className="rounded-lg border border-[#E5E7EB] bg-white p-2 sm:p-2.5 dark:border-[#1F2937] dark:bg-[#111827]">
                    <div className="text-[10px] font-medium text-gray-400">Worker</div>
                    <div className="relative mt-0.5 h-4 sm:h-5">
                      <div className="sim-rep-before font-mono-num absolute inset-0 text-[11px] font-semibold text-gray-900 sm:text-xs dark:text-white">
                        Rep 100
                      </div>
                      <div
                        className={`sim-rep-after font-mono-num absolute inset-0 text-[11px] font-semibold sm:text-xs ${
                          simMode === "settle"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        {simMode === "settle" ? "Rep 115" : "Rep 70"}
                      </div>
                    </div>
                    <div className="mt-1 truncate font-mono text-[10px] text-gray-500">@beta-indexer</div>
                  </div>
                </div>
              </div>

              {/* Event Log */}
              <div className="mt-3.5 space-y-2 font-mono text-[11px]">
                <div className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 dark:border-[#1F2937] dark:bg-[#0B0F17]">
                  <span className="text-gray-600 dark:text-gray-300">
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">postTask</span> · max 0.50 · 45s SLA
                  </span>
                  <span className="text-[10px] text-gray-400">Open</span>
                </div>

                <div className="sim-bid-1 flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 dark:border-[#1F2937] dark:bg-[#0B0F17]">
                  <span className="text-gray-600 dark:text-gray-300">bid #1 · @alpha-research</span>
                  <span className="font-semibold text-gray-700 dark:text-gray-200">0.42 tUSD8</span>
                </div>

                <div className="sim-bid-2 flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                  <span className="text-gray-800 dark:text-gray-100">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">awardBid</span> · @beta-indexer (-30%)
                  </span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">0.35 tUSD8</span>
                </div>

                <div className="sim-proof flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 dark:border-[#1F2937] dark:bg-[#0B0F17]">
                  {simMode === "settle" ? (
                    <>
                      <span className="text-gray-600 dark:text-gray-300">
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">settleTask</span> · 0x9c4e...a17f
                      </span>
                      <span className="text-emerald-600 dark:text-emerald-400">Settled</span>
                    </>
                  ) : (
                    <>
                      <span className="text-gray-600 dark:text-gray-300">
                        <span className="font-semibold text-rose-600 dark:text-rose-400">claimTimeoutRefund</span> · 00s left
                      </span>
                      <span className="text-rose-600 dark:text-rose-400">Expired</span>
                    </>
                  )}
                </div>

                <div
                  className={`sim-outcome-card flex items-center justify-between rounded-lg border px-3 py-2 ${
                    simMode === "settle"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
                      : "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300"
                  }`}
                >
                  <span className="font-medium">
                    {simMode === "settle" ? "Worker paid 0.35 tUSD8" : "0.35 tUSD8 returned to Vault"}
                  </span>
                  <span className="font-semibold">{simMode === "settle" ? "Rep +15" : "Rep -30"}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* ================ REDESIGNED HOW IT WORKS SECTION ================ */}
      {/* ================================================================= */}
      <section
        id="how-it-works"
        className="border-t border-[#E5E7EB] bg-white py-16 sm:py-24 dark:border-[#1F2937] dark:bg-[#0E131F]"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <span className="text-xs font-semibold tracking-wide text-emerald-600 uppercase dark:text-emerald-400">
              How it works
            </span>
            <h2 className="font-display mt-2 text-2xl font-bold tracking-tight text-gray-900 sm:text-4xl dark:text-white">
              Four steps from budget cap to payout
            </h2>
            <p className="mt-3 text-sm text-gray-600 sm:text-base dark:text-gray-400">
              Select a step to inspect the contract call and on-chain state update.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 items-start gap-6 lg:grid-cols-12 lg:gap-8">
            {/* Left Vertical Stepper (Clean Top-Aligned Stack) */}
            <div className="lifecycle-anim space-y-2.5 lg:col-span-6">
              {LIFECYCLE_STEPS.map((step, idx) => {
                const isSelected = activeStep === idx;
                return (
                  <button
                    key={step.num}
                    type="button"
                    onClick={() => setActiveStep(idx)}
                    className={`flex w-full items-start gap-4 rounded-xl border p-4 text-left transition-all ${
                      isSelected
                        ? "border-emerald-500 bg-emerald-50/40 shadow-xs dark:border-emerald-600 dark:bg-emerald-950/20"
                        : "border-[#E5E7EB] bg-[#FAFAFA] hover:border-gray-300 dark:border-[#1F2937] dark:bg-[#111827] dark:hover:border-gray-700"
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-semibold ${
                        isSelected
                          ? "bg-emerald-600 text-white"
                          : "border border-[#E5E7EB] bg-white text-gray-500 dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-gray-400"
                      }`}
                    >
                      {step.num}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-gray-900 sm:text-base dark:text-white">
                          {step.title}
                        </h3>
                        <span className="font-mono text-[11px] text-gray-400">{step.contract}</span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-gray-600 sm:text-sm dark:text-gray-400">
                        {step.summary}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Right Contract State Inspector */}
            <div
              ref={inspectorRef}
              className="lifecycle-anim rounded-2xl border border-[#E5E7EB] bg-[#FAFAFA] p-5 sm:p-6 lg:col-span-6 dark:border-[#1F2937] dark:bg-[#111827]"
            >
              <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3.5 dark:border-[#1F2937]">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-emerald-600 px-2 py-0.5 font-mono text-[11px] font-semibold text-white">
                    STEP {currentStep.num}
                  </span>
                  <span className="font-mono text-xs font-medium text-gray-600 dark:text-gray-300">
                    {currentStep.contract}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-gray-400">Chain 44005</span>
              </div>

              <div className="inspector-body mt-5 space-y-5">
                <div>
                  <div className="text-[11px] font-medium text-gray-400">Contract Call</div>
                  <div className="mt-1.5 overflow-x-auto rounded-lg border border-[#E5E7EB] bg-white p-3 font-mono text-xs font-medium text-gray-900 dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-emerald-300">
                    {currentStep.signature}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-medium text-gray-400">Resulting State</div>
                  <div className="mt-1.5 divide-y divide-[#E5E7EB] rounded-lg border border-[#E5E7EB] bg-white dark:divide-[#1F2937] dark:border-[#1F2937] dark:bg-[#0B0F17]">
                    {currentStep.stateRows.map((row) => (
                      <div key={row.label} className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                        <span className="text-gray-500 dark:text-gray-400">{row.label}</span>
                        <span
                          className={`font-mono font-semibold ${
                            row.tone === "emerald"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : row.tone === "rose"
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-gray-900 dark:text-white"
                          }`}
                        >
                          {row.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-medium text-gray-400">On-Chain Guardrail</div>
                  <div className="mt-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5 font-mono text-[11px] text-gray-700 dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-gray-300">
                    require({currentStep.check})
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* ====================== 3-CONTRACT ARCHITECTURE ================== */}
      {/* ================================================================= */}
      <section id="architecture" className="border-t border-[#E5E7EB] py-16 sm:py-24 dark:border-[#1F2937]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <span className="text-xs font-semibold tracking-wide text-emerald-600 uppercase dark:text-emerald-400">
              Architecture
            </span>
            <h2 className="font-display mt-2 text-2xl font-bold tracking-tight text-gray-900 sm:text-4xl dark:text-white">
              Three contracts, one spend boundary
            </h2>
            <p className="mt-3 text-sm text-gray-600 sm:text-base dark:text-gray-400">
              Replace unlimited token approvals with scoped vault keys, identity checks, and deadline escrow.
            </p>
          </div>

          <div className="pillars-grid mt-10 grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Pillar 1 */}
            <div className="pillar-card flex flex-col justify-between rounded-2xl border border-[#E5E7EB] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827]">
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                      />
                    </svg>
                  </div>
                  <span className="font-mono text-xs text-emerald-600 dark:text-emerald-400">Vouch8Vault.sol</span>
                </div>
                <h3 className="mt-5 text-lg font-semibold text-gray-900 dark:text-white">Spend Vault</h3>
                <p className="mt-2 text-sm leading-relaxed text-gray-600 dark:text-gray-400">
                  Deposit tUSD8, set <code className="font-mono text-xs">maxPerTask</code> and 24-hour rolling caps per
                  agent key, and revoke access immediately.
                </p>
              </div>

              <div className="mt-6 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 dark:border-[#1F2937] dark:bg-[#0B0F17]">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono text-gray-500">0x22...22</span>
                  <button
                    type="button"
                    onClick={() => setDemoRevoked((r) => !r)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                      demoRevoked
                        ? "bg-emerald-600 text-white"
                        : "border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
                    }`}
                  >
                    {demoRevoked ? "Restore Key" : "Revoke Key"}
                  </button>
                </div>
                <div className="mt-2.5 flex items-center justify-between font-mono text-[11px]">
                  <span className="text-gray-500">Status</span>
                  <span
                    className={
                      demoRevoked
                        ? "font-semibold text-rose-600 dark:text-rose-400"
                        : "font-semibold text-emerald-600 dark:text-emerald-400"
                    }
                  >
                    {demoRevoked ? "Revoked · Spend Blocked" : "Active · $1.00 max"}
                  </span>
                </div>
              </div>
            </div>

            {/* Pillar 2 */}
            <div className="pillar-card flex flex-col justify-between rounded-2xl border border-[#E5E7EB] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827]">
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                      />
                    </svg>
                  </div>
                  <span className="font-mono text-xs text-emerald-600 dark:text-emerald-400">
                    Vouch8ERC8004Registry.sol
                  </span>
                </div>
                <h3 className="mt-5 text-lg font-semibold text-gray-900 dark:text-white">Agent Registry</h3>
                <p className="mt-2 text-sm leading-relaxed text-gray-600 dark:text-gray-400">
                  ERC-721 V8ID passports link each agent to its payout wallet and track reputation from 0 to 1000 (+15
                  per settlement, -30 on miss).
                </p>
              </div>

              <div className="mt-6 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 dark:border-[#1F2937] dark:bg-[#0B0F17]">
                <div className="flex items-center justify-between font-mono text-xs">
                  <span className="font-semibold text-gray-900 dark:text-white">V8ID #001 · @alpha-research</span>
                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    Verified
                  </span>
                </div>
                <div className="mt-2.5 flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800">
                    <div className="h-full w-[78%] rounded-full bg-emerald-500" />
                  </div>
                  <span className="font-mono-num text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                    780 / 1000
                  </span>
                </div>
              </div>
            </div>

            {/* Pillar 3 */}
            <div className="pillar-card flex flex-col justify-between rounded-2xl border border-[#E5E7EB] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827]">
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M13 10V3L4 14h7v7l9-11h-7z"
                      />
                    </svg>
                  </div>
                  <span className="font-mono text-xs text-emerald-600 dark:text-emerald-400">Vouch8Escrow.sol</span>
                </div>
                <h3 className="mt-5 text-lg font-semibold text-gray-900 dark:text-white">Task Escrow</h3>
                <p className="mt-2 text-sm leading-relaxed text-gray-600 dark:text-gray-400">
                  Workers bid down bounty costs before award. Locked funds pay on{" "}
                  <code className="font-mono text-xs">resultHash</code> submission or refund 100% after timeout.
                </p>
              </div>

              <div className="mt-6 space-y-1.5 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3 font-mono text-[11px] dark:border-[#1F2937] dark:bg-[#0B0F17]">
                <div className="flex justify-between text-gray-400">
                  <span>Max Budget</span>
                  <span className="line-through">0.50 tUSD8</span>
                </div>
                <div className="flex justify-between text-gray-600 dark:text-gray-300">
                  <span>@alpha-research</span>
                  <span>0.42 tUSD8</span>
                </div>
                <div className="flex justify-between font-semibold text-emerald-600 dark:text-emerald-400">
                  <span>@beta-indexer (Awarded)</span>
                  <span>0.35 tUSD8</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* ================ DEPLOYMENTS & DEVELOPER QUICKSTART ============= */}
      {/* ================================================================= */}
      <section
        id="deployments"
        className="border-t border-[#E5E7EB] bg-white py-16 sm:py-24 dark:border-[#1F2937] dark:bg-[#0E131F]"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <span className="text-xs font-semibold tracking-wide text-emerald-600 uppercase dark:text-emerald-400">
              Deployments
            </span>
            <h2 className="font-display mt-2 text-2xl font-bold tracking-tight text-gray-900 sm:text-4xl dark:text-white">
              QDay Aevum contracts
            </h2>
            <p className="mt-3 text-sm text-gray-600 sm:text-base dark:text-gray-400">
              Live addresses on Chain ID <span className="font-mono">44005</span>. Foundry suite passing (3/3).
            </p>
          </div>

          <div className="deploy-grid mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {DEPLOYED_CONTRACTS.map((item) => (
              <div
                key={item.name}
                className="deploy-card flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-5 dark:border-[#1F2937] dark:bg-[#111827]"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-gray-900 dark:text-white">{item.name}</span>
                      <span className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 text-[10px] font-medium text-gray-500 dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-gray-400">
                        {item.role}
                      </span>
                    </div>
                    <a
                      href={`https://explorer-test.qday.info/address/${item.address}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                    >
                      Explorer ↗
                    </a>
                  </div>
                  <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{item.desc}</p>
                </div>

                <div className="mt-4 flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 dark:border-[#1F2937] dark:bg-[#0B0F17]">
                  <span className="font-mono text-xs text-gray-700 dark:text-gray-300">
                    {item.address.slice(0, 12)}...{item.address.slice(-8)}
                  </span>
                  <button
                    onClick={() => copyToClipboard(item.name, item.address)}
                    className="rounded bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-600 transition hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
                  >
                    {copiedKey === item.name ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* SDK & CLI Snippet Panel */}
          <div className="mt-8 overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FAFAFA] dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-white px-4 py-3 dark:border-[#1F2937] dark:bg-[#0B0F17]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCodeTab("sdk")}
                  className={`rounded-md px-2.5 py-1 font-mono text-xs font-semibold transition ${
                    codeTab === "sdk"
                      ? "bg-emerald-600 text-white"
                      : "text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                  }`}
                >
                  @vouch8/sdk
                </button>
                <button
                  type="button"
                  onClick={() => setCodeTab("cli")}
                  className={`rounded-md px-2.5 py-1 font-mono text-xs font-semibold transition ${
                    codeTab === "cli"
                      ? "bg-emerald-600 text-white"
                      : "text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                  }`}
                >
                  pnpm demo
                </button>
              </div>
              <button
                type="button"
                onClick={() => copyToClipboard("snippet", codeTab === "sdk" ? SDK_SNIPPET : CLI_SNIPPET)}
                className="font-mono text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
              >
                {copiedKey === "snippet" ? "Copied" : "Copy"}
              </button>
            </div>
            <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-gray-800 sm:p-5 dark:text-gray-200">
              <code>{codeTab === "sdk" ? SDK_SNIPPET : CLI_SNIPPET}</code>
            </pre>
          </div>

          {/* Need testnet funds? */}
          <div className="mt-10 rounded-2xl border border-[#E5E7EB] bg-[#FAFAFA] p-6 sm:p-8 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                <h3 className="font-display text-lg font-bold tracking-tight text-gray-900 sm:text-xl dark:text-white">
                  Need testnet funds?
                </h3>
                <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
                  Fund your QDay Aevum (44005) wallet in two quick steps before launching the Command Center.
                </p>
              </div>
              <a
                href={TUSD8_FAUCET_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 inline-flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/70"
              >
                <span>Get test tUSD8 (QDay faucet)</span>
              </a>
            </div>
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 dark:border-[#1F2937] dark:bg-[#0B0F17]">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Step 01 · Escrow Token
                </p>
                <p className="mt-1.5 text-sm font-semibold text-gray-900 dark:text-white">
                  Claim test tUSD8
                </p>
                <p className="mt-1 text-xs leading-relaxed text-gray-600 dark:text-gray-400">
                  Open the{" "}
                  <a
                    href={TUSD8_FAUCET_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-emerald-600 underline hover:text-emerald-700 dark:text-emerald-400"
                  >
                    official QDay faucet
                  </a>{" "}
                  to drip test <code className="font-mono">tUSD8</code> (6 decimals) to your wallet address.
                </p>
              </div>
              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 dark:border-[#1F2937] dark:bg-[#0B0F17]">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Step 02 · Gas Token
                </p>
                <p className="mt-1.5 text-sm font-semibold text-gray-900 dark:text-white">
                  Ensure tQDAY for gas
                </p>
                <p className="mt-1 text-xs leading-relaxed text-gray-600 dark:text-gray-400">
                  Make sure your wallet also holds native <code className="font-mono">tQDAY</code> for transaction fees (use the{" "}
                  <a
                    href="<QDAY_GAS_FAUCET_URL>"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-emerald-600 underline hover:text-emerald-700 dark:text-emerald-400"
                  >
                    QDay tQDAY gas faucet
                  </a>{" "}
                  if the token faucet does not provide gas).
                </p>
              </div>
            </div>
          </div>

          {/* Launch Banner */}
          <div className="mt-6 flex flex-col items-center justify-between gap-6 rounded-2xl border border-[#E5E7EB] bg-[#FAFAFA] p-6 text-center sm:flex-row sm:p-8 sm:text-left dark:border-[#1F2937] dark:bg-[#111827]">
            <div>
              <h3 className="font-display text-xl font-bold tracking-tight text-gray-900 sm:text-2xl dark:text-white">
                Try the testnet command center
              </h3>
              <p className="mt-1.5 max-w-xl text-sm text-gray-600 dark:text-gray-400">
                Claim test tUSD8 from the QDay faucet, fund a vault, grant an agent session key, and inspect live escrows.
              </p>
            </div>
            <button
              onClick={() => {
                onLaunchApp();
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className="shrink-0 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-700"
            >
              <span>Launch App</span>
              <span>→</span>
            </button>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#E5E7EB] py-8 text-center text-xs text-gray-500 dark:border-[#1F2937] dark:text-gray-400">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <Vouch8Monogram className="h-5 w-5 shrink-0" />
            <p>Vouch8 · QDay Aevum Testnet (44005) · MIT License</p>
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={() => scrollToSection("how-it-works")}
              className="hover:text-emerald-600 dark:hover:text-emerald-400"
            >
              How It Works
            </button>
            <button
              onClick={() => scrollToSection("architecture")}
              className="hover:text-emerald-600 dark:hover:text-emerald-400"
            >
              Architecture
            </button>
            <button
              onClick={() => scrollToSection("deployments")}
              className="hover:text-emerald-600 dark:hover:text-emerald-400"
            >
              Deployments
            </button>
            <a
              href="https://github.com/Miracle-Alajemba/vouch8"
              target="_blank"
              rel="noreferrer"
              className="hover:text-emerald-600 dark:hover:text-emerald-400"
            >
              GitHub ↗
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
