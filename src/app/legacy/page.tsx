"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  ShieldCheck,
  ShieldAlert,
  Cpu,
  Layers,
  Lock,
  KeyRound,
  Terminal,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Wallet,
  ArrowRightLeft,
  FileCode2,
  Sparkles,
  Play,
  Copy,
  Check,
  Database,
  Radio,
  Rocket,
  Code2,
  Boxes,
  ArrowRight,
  ChevronLeft,
  PlusCircle,
  GitBranch,
  Zap,
} from "lucide-react";
import {
  isQorexInstalled,
  getQorexNative,
  discoverQorexEip1193,
  QORECHAIN_TESTNET_CHAIN_ID,
} from "@qorechain/qorex-types";
import type {
  LiveSentinelOverview,
  DualLaneAnchorAuditResult,
  QoreSealIncidentResult,
  RdkRollupSimulationResult,
  PqcIdentityAndWindowInspectResult,
} from "../../lib/qore-sentinel-engine";
import type {
  QorvaL2AccountRecord,
  QorvaL2BatchRecord,
  QorvaL2TransactionRecord,
  QorvaEcosystemDapp,
  QorvaMerkleWitnessResult,
} from "../../lib/qorva-appchain-node";

interface QorvaChainState {
  rollupId: string;
  chainId: string;
  evmChainId: number;
  executionVm: string;
  sequencing: string;
  stateRootHex: string;
  latestBatchIndex: number;
  inboxSequence: number;
  inboxAccumulatorHex: string;
  mempoolSize: number;
  totalBatches: number;
  totalTransactions: number;
  sequencerMlDsa87PubkeyPreview: string;
  sequencerMlDsa87PubkeyBytes: number;
  sequencerMlKem1024PubkeyPreview: string;
  sequencerMlKem1024PubkeyBytes: number;
  accounts: QorvaL2AccountRecord[];
  mempool: QorvaL2TransactionRecord[];
  batches: QorvaL2BatchRecord[];
  recentTransactions: QorvaL2TransactionRecord[];
  deployedDapps: QorvaEcosystemDapp[];
}

type ViewMode = "landing" | "app";
type ActiveTab =
  | "appchain"
  | "fleet"
  | "rdk-studio"
  | "qoreseal"
  | "pqc-identity"
  | "contracts";

export default function QorvaApp() {
  const [viewMode, setViewMode] = useState<ViewMode>("landing");
  const [activeTab, setActiveTab] = useState<ActiveTab>("appchain");

  // Live QoreChain L1 Testnet Overview
  const [overview, setOverview] = useState<LiveSentinelOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState<boolean>(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // Live Qorva L2 App-Chain Node State (/api/appchain/rpc)
  const [appChainState, setAppChainState] = useState<QorvaChainState | null>(null);
  const [loadingAppChain, setLoadingAppChain] = useState<boolean>(true);
  const [appChainBusy, setAppChainBusy] = useState<boolean>(false);
  const [appChainBanner, setAppChainBanner] = useState<string | null>(null);
  const [witnessResult, setWitnessResult] = useState<QorvaMerkleWitnessResult | null>(null);

  // Deploy Custom dApp on Qorva L2 Form
  const [newDappName, setNewDappName] = useState<string>("Aegis Quantum Perps DEX");
  const [newDappCategory, setNewDappCategory] = useState<
    "DeFi / Dark-Pool" | "AI Agents" | "Enterprise Escrow"
  >("DeFi / Dark-Pool");
  const [newDappLiquidityQor, setNewDappLiquidityQor] = useState<string>("80");
  const [newDappDesc, setNewDappDesc] = useState<string>(
    "Orderbook perpetuals DEX running on Qorva L2 with ML-DSA-44 execution, QoreSeal ML-KEM-1024 private limit orders, and 0x0A01 L1 settlement."
  );

  // Interactive L2 Transaction Form
  const [l2FromAccount, setL2FromAccount] = useState<string>("");
  const [l2ToAccount, setL2ToAccount] = useState<string>("");
  const [l2AmountQor, setL2AmountQor] = useState<string>("5");
  const [l2Memo, setL2Memo] = useState<string>(
    "Cross-dApp confidential liquidity settlement on Qorva L2"
  );
  const [l2EncryptQoreSeal, setL2EncryptQoreSeal] = useState<boolean>(true);

  // Wallet state (QoreX Native + EVM or Operator Pairing)
  const [qorexDetected, setQorexDetected] = useState<boolean>(false);
  const [walletConnected, setWalletConnected] = useState<boolean>(false);
  const [walletMode, setWalletMode] = useState<"qorex-extension" | "testnet-operator" | null>(
    null
  );
  const [connectedQorAddress, setConnectedQorAddress] = useState<string>("");
  const [connectedEvmAddress, setConnectedEvmAddress] = useState<string>("");
  const [walletStatusMsg, setWalletStatusMsg] = useState<string | null>(null);

  // Tab 2: Dual-Lane Batch Audit State
  const [selectedRollupId, setSelectedRollupId] = useState<string>("ledgerpump");
  const [selectedBatchIndex, setSelectedBatchIndex] = useState<string>("4");
  const [auditResult, setAuditResult] = useState<DualLaneAnchorAuditResult | null>(null);
  const [auditing, setAuditing] = useState<boolean>(false);

  // Tab 3: RDK Studio & qledger-v1 Simulator State
  const [simRollupId, setSimRollupId] = useState<string>("qorva-l2");
  const [simProfile, setSimProfile] = useState<string>("custom");
  const [simVmType, setSimVmType] = useState<string>("evm");
  const [simStakeQor, setSimStakeQor] = useState<string>("10000");
  const [simDepositUqor, setSimDepositUqor] = useState<string>("50000000");
  const [simTransferUqor, setSimTransferUqor] = useState<string>("15000000");
  const [simWithdrawUqor, setSimWithdrawUqor] = useState<string>("10000000");
  const [simResult, setSimResult] = useState<RdkRollupSimulationResult | null>(null);
  const [simulating, setSimulating] = useState<boolean>(false);
  const [broadcastFeedback, setBroadcastFeedback] = useState<string | null>(null);

  // Tab 4: QoreSeal ML-KEM-1024 Watchtower State
  const [sealRollupId, setSealRollupId] = useState<string>("quill-ledger-1");
  const [sealBatchIdx, setSealBatchIdx] = useState<string>("2");
  const [sealSeverity, setSealSeverity] = useState<"CRITICAL" | "HIGH" | "ADVISORY">("CRITICAL");
  const [sealMode, setSealMode] = useState<"hybrid" | "mlkem">("hybrid");
  const [sealSummary, setSealSummary] = useState<string>(
    "Batch #2 on quill-ledger-1 was submitted without an ML-DSA-87 creator state anchor in x/multilayer. Sealing canonical v2 transition root and fraud-proof witness to Sequencer Operator and Independent Security Auditor."
  );
  const [sealResult, setSealResult] = useState<QoreSealIncidentResult | null>(null);
  const [sealing, setSealing] = useState<boolean>(false);

  // Tab 5: PQC Identity & EVM Window Inspector State
  const [inspectAddressInput, setInspectAddressInput] = useState<string>(
    "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv"
  );
  const [identityResult, setIdentityResult] = useState<PqcIdentityAndWindowInspectResult | null>(
    null
  );
  const [inspectingIdentity, setInspectingIdentity] = useState<boolean>(false);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  // Call Qorva L2 App-Chain JSON-RPC 2.0 (/api/appchain/rpc)
  const callAppChainRpc = useCallback(
    async <T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
      const res = await fetch("/api/appchain/rpc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method,
          params,
        }),
      });
      const json = await res.json();
      if (json.error) throw new Error(json.error.message || "App-Chain RPC error");
      return json.result as T;
    },
    []
  );

  const loadAppChainState = useCallback(async () => {
    setLoadingAppChain(true);
    try {
      const state = await callAppChainRpc<QorvaChainState>("qorva_getChainState");
      setAppChainState(state);
      if (state.accounts.length >= 2) {
        setL2FromAccount((prev) => prev || state.accounts[0].accountIdHex);
        setL2ToAccount((prev) => prev || state.accounts[1].accountIdHex);
        const w = await callAppChainRpc<QorvaMerkleWitnessResult>("qorva_getMerkleWitness", {
          accountIdHex: state.accounts[0].accountIdHex,
        });
        setWitnessResult(w);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingAppChain(false);
    }
  }, [callAppChainRpc]);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    setOverviewError(null);
    try {
      const res = await fetch("/api/sentinel?action=overview");
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || "Failed to load QoreChain Testnet overview");
      setOverview(json.data);
    } catch (err) {
      setOverviewError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const runBatchAudit = useCallback(async (rollupId: string, batchIdx?: string) => {
    setAuditing(true);
    try {
      const res = await fetch("/api/sentinel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify-batch",
          rollupId,
          batchIndex: batchIdx !== undefined && batchIdx !== "" ? Number(batchIdx) : undefined,
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || "Batch verification failed");
      setAuditResult(json.data);
      setSelectedRollupId(rollupId);
      setSelectedBatchIndex(String(json.data.batchIndex));
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setAuditing(false);
    }
  }, []);

  const runRdkSimulation = useCallback(async () => {
    setSimulating(true);
    setBroadcastFeedback(null);
    try {
      const res = await fetch("/api/sentinel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "simulate-rdk",
          rollupId: simRollupId,
          profile: simProfile,
          vmType: simVmType,
          stakeQor: simStakeQor,
          depositAmountUqor: simDepositUqor,
          transferAmountUqor: simTransferUqor,
          withdrawAmountUqor: simWithdrawUqor,
          creatorAddress: connectedQorAddress || undefined,
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || "RDK simulation failed");
      setSimResult(json.data);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setSimulating(false);
    }
  }, [
    simRollupId,
    simProfile,
    simVmType,
    simStakeQor,
    simDepositUqor,
    simTransferUqor,
    simWithdrawUqor,
    connectedQorAddress,
  ]);

  const runQoreSealWorkflow = useCallback(async () => {
    setSealing(true);
    try {
      const res = await fetch("/api/sentinel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "qoreseal-incident",
          rollupId: sealRollupId,
          batchIndex: Number(sealBatchIdx),
          severity: sealSeverity,
          incidentSummary: sealSummary,
          mode: sealMode,
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || "QoreSeal workflow failed");
      setSealResult(json.data);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setSealing(false);
    }
  }, [sealRollupId, sealBatchIdx, sealSeverity, sealSummary, sealMode]);

  const runIdentityInspect = useCallback(async (addr: string) => {
    setInspectingIdentity(true);
    try {
      const res = await fetch("/api/sentinel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "inspect-identity",
          address: addr,
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || "Identity inspection failed");
      setIdentityResult(json.data);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setInspectingIdentity(false);
    }
  }, []);

  useEffect(() => {
    setQorexDetected(isQorexInstalled());
    loadAppChainState();
    loadOverview();
    runBatchAudit("ledgerpump", "4");
    runRdkSimulation();
    runQoreSealWorkflow();
    runIdentityInspect("qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv");
  }, []);

  // App-Chain Actions
  const handleExecuteDappTemplate = async (templateId: string, dappName: string) => {
    setAppChainBusy(true);
    setAppChainBanner(null);
    try {
      const res = await callAppChainRpc<{
        batch: QorvaL2BatchRecord;
        chainState: QorvaChainState;
      }>("qorva_executeDappTemplate", { templateId });
      setAppChainState(res.chainState);
      setAppChainBanner(
        `Executed '${dappName}' on Qorva L2 → Settled Batch #${res.batch.batchIndex} (${res.batch.txCount} txs) • ML-DSA-87 Anchor Verified on Testnet 9800 Precompile 0x0A01: ${res.batch.pqcAnchor.onChain0x0A01Verified}`
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setAppChainBusy(false);
    }
  };

  const handleDeployCustomDapp = async () => {
    setAppChainBusy(true);
    setAppChainBanner(null);
    try {
      const liquidityUqor = (
        BigInt(Math.max(1, Number(newDappLiquidityQor) || 50)) * 1_000_000n
      ).toString();
      const res = await callAppChainRpc<{
        dapp: QorvaEcosystemDapp;
        batch: QorvaL2BatchRecord;
        chainState: QorvaChainState;
      }>("qorva_deployDapp", {
        name: newDappName,
        category: newDappCategory,
        description: newDappDesc,
        initialLiquidityUqor: liquidityUqor,
      });
      setAppChainState(res.chainState);
      setL2FromAccount(res.dapp.accountIdHex);
      setAppChainBanner(
        `Deployed dApp '${res.dapp.name}' (${res.dapp.accountIdHex.slice(0, 14)}...) on Qorva L2 & Anchored Batch #${res.batch.batchIndex} to QoreChain L1 (0x0A01 Verified)!`
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setAppChainBusy(false);
    }
  };

  const handleSendL2Transfer = async (autoSequence: boolean) => {
    setAppChainBusy(true);
    setAppChainBanner(null);
    try {
      const amountUqor = (
        BigInt(Math.max(1, Number(l2AmountQor) || 5)) * 1_000_000n
      ).toString();
      const sendRes = await callAppChainRpc<{
        tx: QorvaL2TransactionRecord;
        chainState: QorvaChainState;
      }>("qorva_sendTransaction", {
        fromAccountIdHex: l2FromAccount,
        toAccountIdHex: l2ToAccount,
        amountUqor,
        memo: l2Memo,
        encryptWithQoreSeal: l2EncryptQoreSeal,
      });

      if (autoSequence) {
        const batchRes = await callAppChainRpc<{
          batch: QorvaL2BatchRecord;
          chainState: QorvaChainState;
        }>("qorva_produceAnchoredBatch");
        setAppChainState(batchRes.chainState);
        setAppChainBanner(
          `Signed ML-DSA-44 L2 Transfer (${sendRes.tx.txHash.slice(0, 14)}...) & Sequenced Batch #${batchRes.batch.batchIndex} • ML-DSA-87 Anchor Verified on Precompile 0x0A01!`
        );
      } else {
        setAppChainState(sendRes.chainState);
        setAppChainBanner(
          `Queued ML-DSA-44 Signed L2 Transfer (${sendRes.tx.txHash.slice(0, 14)}...) into Qorva Mempool (${sendRes.chainState.mempoolSize} pending).`
        );
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setAppChainBusy(false);
    }
  };

  const handleProduceBatch = async () => {
    setAppChainBusy(true);
    setAppChainBanner(null);
    try {
      const res = await callAppChainRpc<{
        batch: QorvaL2BatchRecord;
        chainState: QorvaChainState;
      }>("qorva_produceAnchoredBatch");
      setAppChainState(res.chainState);
      setAppChainBanner(
        `Anchored Qorva Batch #${res.batch.batchIndex} (${res.batch.txCount} txs) • New State Root: ${res.batch.stateRootHex.slice(0, 18)}... • 0x0A01 Verified: ${res.batch.pqcAnchor.onChain0x0A01Verified}`
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setAppChainBusy(false);
    }
  };

  const handleVerifyAccountWitness = async (accountIdHex: string) => {
    try {
      const w = await callAppChainRpc<QorvaMerkleWitnessResult>("qorva_getMerkleWitness", {
        accountIdHex,
      });
      setWitnessResult(w);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  };

  const connectQorexWallet = async () => {
    setWalletStatusMsg(null);
    try {
      const native = getQorexNative();
      if (native) {
        await native.enable(QORECHAIN_TESTNET_CHAIN_ID);
        const key = await native.getKey(QORECHAIN_TESTNET_CHAIN_ID);
        let evmAddr = "";
        const evmProvider = await discoverQorexEip1193({ timeoutMs: 300 });
        if (evmProvider) {
          const accts = (await evmProvider.request({
            method: "eth_requestAccounts",
          })) as string[];
          if (accts && accts[0]) evmAddr = accts[0];
        }
        setConnectedQorAddress(key.bech32Address);
        setConnectedEvmAddress(evmAddr || "0x (Unified PQC Account)");
        setWalletConnected(true);
        setWalletMode("qorex-extension");
        setInspectAddressInput(key.bech32Address);
        runIdentityInspect(key.bech32Address);
        setWalletStatusMsg(
          "Connected to QoreX Extension on qorechain-diana (ML-DSA-87 Hybrid Shield Active)"
        );
      } else {
        const liveOperatorQor = "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv";
        const liveOperatorEvm = "0x20e69b13d201d618c52b1e803bd6320c51037bba";
        setConnectedQorAddress(liveOperatorQor);
        setConnectedEvmAddress(liveOperatorEvm);
        setWalletConnected(true);
        setWalletMode("testnet-operator");
        setInspectAddressInput(liveOperatorQor);
        runIdentityInspect(liveOperatorQor);
        setWalletStatusMsg(
          "Paired with Live Qorva Sequencer & Testnet Operator Session (qor1yrnf...6stv, ML-DSA-87 Registered)"
        );
      }
    } catch (err) {
      setWalletStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const broadcastViaQorex = async (typeUrl: string, valueBytesOrJson: unknown, memo: string) => {
    setBroadcastFeedback(null);
    const native = getQorexNative();
    if (native) {
      try {
        const res = await native.signAndBroadcast({
          chainId: QORECHAIN_TESTNET_CHAIN_ID,
          messages: [
            {
              typeUrl,
              value:
                valueBytesOrJson instanceof Uint8Array
                  ? valueBytesOrJson
                  : new TextEncoder().encode(JSON.stringify(valueBytesOrJson)),
            },
          ],
          memo,
        });
        setBroadcastFeedback(
          `Broadcasted via QoreX! TxHash: ${res.txHash} | Code: ${res.code} | PQC Shield: ${res.shield}`
        );
      } catch (err) {
        setBroadcastFeedback(
          `QoreX broadcast response: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    } else {
      setBroadcastFeedback(
        `Prepared ${typeUrl} for QoreX signAndBroadcast on qorechain-diana (Install QoreX browser extension to sign with local wallet key, or run 'npm run qorva:cli' with QORE_MNEMONIC).`
      );
    }
  };

  // ============================================================================
  // VIEW 1: QORVA L2 APP-CHAIN LANDING PAGE
  // ============================================================================
  if (viewMode === "landing") {
    return (
      <div className="min-h-screen flex flex-col bg-[#050811] text-slate-100 selection:bg-cyan-500/30">
        {/* Top Marketing & Protocol Header */}
        <header className="border-b border-slate-800/80 bg-[#070b16]/90 backdrop-blur sticky top-0 z-30">
          <div className="max-w-[1400px] mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-400/25 via-blue-500/20 to-purple-500/25 border border-cyan-400/50 flex items-center justify-center shadow-lg shadow-cyan-950/50">
                <Layers className="w-5 h-5 text-cyan-300" />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <span className="text-xl font-extrabold tracking-tight text-white">
                    QORVA
                  </span>
                  <span className="px-2.5 py-0.5 text-[11px] font-mono uppercase tracking-wider rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                    Layer-2 App-Chain • qorva-l2
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  Post-Quantum Programmable Rollup &amp; Dual-Lane Verification Network on QoreChain
                </p>
              </div>
            </div>

            <div className="hidden md:flex items-center gap-6 text-xs text-slate-300 font-medium">
              <a href="#ecosystem" className="hover:text-cyan-300 transition">
                Ecosystem dApps
              </a>
              <a href="#architecture" className="hover:text-cyan-300 transition">
                How Projects Build on Qorva
              </a>
              <a href="#sdk" className="hover:text-cyan-300 transition">
                L2 JSON-RPC &amp; SDK
              </a>
            </div>

            <div className="flex items-center gap-3">
              <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-xs font-mono">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-slate-400">L1 Anchor:</span>
                <span className="text-emerald-300">qorechain-diana (9800)</span>
              </div>

              <button
                onClick={() => {
                  setViewMode("app");
                  setActiveTab("appchain");
                }}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-400 via-cyan-500 to-blue-600 hover:from-cyan-300 hover:to-blue-500 text-slate-950 font-bold text-xs sm:text-sm flex items-center gap-2 shadow-lg shadow-cyan-500/20 transition transform hover:-translate-y-0.5"
              >
                <Rocket className="w-4 h-4" />
                <span>Launch App</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        {/* Hero Section */}
        <section className="relative overflow-hidden border-b border-slate-800/80 py-16 sm:py-20 px-6">
          <div className="max-w-[1400px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-xs font-mono">
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  Built on QoreChain RDK v3.2.8 • ML-DSA-44 L2 Execution • ML-KEM-1024 Privacy • 0x0A01 L1 Finality
                </span>
              </div>

              <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.12]">
                The Post-Quantum{" "}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-blue-400 to-purple-400">
                  Layer-2 App-Chain
                </span>{" "}
                Where Confidential dApps &amp; AI Agents Build.
              </h1>

              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
                <strong className="text-white">Qorva (`qorva-l2`)</strong> is not a single application—it is a
                programmable <strong className="text-cyan-300">qledger-v1 Layer-2 App-Chain</strong> anchored to{" "}
                <strong className="text-emerald-300">QoreChain Testnet (`qorechain-diana` / Chain ID `9800`)</strong>.
                External DeFi protocols, autonomous AI agents, and enterprise escrow apps deploy on Qorva to get
                sub-second <code className="text-cyan-300">ML-DSA-44</code> transactions, default{" "}
                <code className="text-purple-300">QoreSeal (ML-KEM-1024)</code> confidential orderflow, 256-depth
                sparse Merkle witnesses, and <code className="text-emerald-300">ML-DSA-87</code> state anchors verified
                on-chain via Solidity Precompile <code className="text-cyan-300">0x0A01</code>.
              </p>

              <div className="flex flex-wrap items-center gap-3.5 pt-2">
                <button
                  onClick={() => {
                    setViewMode("app");
                    setActiveTab("appchain");
                  }}
                  className="px-6 py-3.5 rounded-xl bg-gradient-to-r from-cyan-400 via-cyan-500 to-blue-600 hover:from-cyan-300 hover:to-blue-500 text-slate-950 font-bold text-sm flex items-center gap-2.5 shadow-xl shadow-cyan-500/20 transition"
                >
                  <Rocket className="w-4 h-4" />
                  <span>Launch App-Chain Console &amp; L2 Explorer</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  onClick={() => {
                    setViewMode("app");
                    setActiveTab("fleet");
                  }}
                  className="px-5 py-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-100 border border-slate-700 font-semibold text-sm flex items-center gap-2 transition"
                >
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Inspect Dual-Lane L1 Anchor Verifier (16 Rollups)</span>
                </button>
              </div>

              {/* Live App-Chain Mini Pill Strip */}
              <div className="pt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
                <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                  <div className="text-slate-400 text-[10px]">APP-CHAIN ROLLUP ID</div>
                  <div className="text-cyan-300 font-bold text-sm mt-0.5">qorva-l2</div>
                  <div className="text-slate-500 text-[10px]">VM: qledger-v1 (Based)</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                  <div className="text-slate-400 text-[10px]">ECOSYSTEM DAPPS</div>
                  <div className="text-white font-bold text-sm mt-0.5">
                    {appChainState ? appChainState.deployedDapps.length : 3} Live dApps
                  </div>
                  <div className="text-emerald-400 text-[10px]">+ Open dApp Deployer</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                  <div className="text-slate-400 text-[10px]">SETTLED L2 BATCHES</div>
                  <div className="text-white font-bold text-sm mt-0.5">
                    {appChainState ? appChainState.totalBatches : 2} Batches ({appChainState ? appChainState.totalTransactions : 7} Txs)
                  </div>
                  <div className="text-emerald-400 text-[10px]">0x0A01 ML-DSA-87 Verified</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
                  <div className="text-slate-400 text-[10px]">L1 TESTNET HEIGHT</div>
                  <div className="text-purple-300 font-bold text-sm mt-0.5">
                    #{overview ? overview.network.consensusHeight.toLocaleString() : "10,815,550"}
                  </div>
                  <div className="text-slate-400 text-[10px]">PRISM 0x0C01: 5000ms</div>
                </div>
              </div>
            </div>

            {/* Right 5 cols: Live Interactive App-Chain Node & JSON-RPC Terminal Card */}
            <div className="lg:col-span-5 rounded-2xl bg-[#0a1020] border border-cyan-500/30 shadow-2xl shadow-cyan-950/30 overflow-hidden">
              <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="font-mono text-xs font-semibold text-white">
                    LIVE QORVA L2 SEQUENCER NODE
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-mono text-[10px]">
                  POST /api/appchain/rpc
                </span>
              </div>

              <div className="p-5 space-y-4 text-xs font-mono">
                <div className="space-y-1.5">
                  <div className="text-slate-400 text-[11px]">
                    Current 256-Depth Sparse Merkle State Root (QledgerLedger):
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-emerald-300 break-all text-[11px]">
                    {appChainState
                      ? appChainState.stateRootHex
                      : "0x00ddc74f7a6a4006633c729df288bb3a74bad0f5268e723a8613729be3bebf73"}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                    <div className="text-slate-400 text-[10px]">L2 Account Signature</div>
                    <div className="text-cyan-300 font-semibold mt-0.5">ML-DSA-44 (FIPS-204)</div>
                    <div className="text-slate-500 text-[10px]">2,420 B Sig • 1,312 B Key</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                    <div className="text-slate-400 text-[10px]">L1 State Anchor</div>
                    <div className="text-emerald-300 font-semibold mt-0.5">ML-DSA-87 (0x0A01)</div>
                    <div className="text-slate-500 text-[10px]">4,627 B Sig • 2,592 B Key</div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-slate-400 text-[11px]">
                    Active L2 App Accounts on Qorva State Tree:
                  </div>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto">
                    {(appChainState?.accounts ?? []).map((acct) => (
                      <div
                        key={acct.accountIdHex}
                        className="px-3 py-2 rounded-lg bg-slate-950/90 border border-slate-800/90 flex items-center justify-between"
                      >
                        <div>
                          <div className="text-white font-semibold text-[11px]">{acct.label}</div>
                          <div className="text-slate-500 text-[10px]">
                            ID: {acct.accountIdHex.slice(0, 14)}... • Nonce #{acct.nonce}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-cyan-300 font-bold">{acct.balanceQor} QOR</div>
                          <div className="text-slate-500 text-[10px]">ML-DSA-44</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <button
                  onClick={() => {
                    setViewMode("app");
                    setActiveTab("appchain");
                  }}
                  className="w-full py-2.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-500/40 font-semibold flex items-center justify-center gap-2 transition"
                >
                  <Terminal className="w-4 h-4" />
                  <span>Open Interactive L2 Sequencer &amp; Deploy a dApp →</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Section 1: Ecosystem Applications Built on Qorva L2 */}
        <section id="ecosystem" className="py-14 px-6 border-b border-slate-800/80">
          <div className="max-w-[1400px] mx-auto space-y-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="text-xs font-mono uppercase tracking-wider text-cyan-400">
                  APP-CHAIN ECOSYSTEM
                </div>
                <h2 className="text-2xl sm:text-3xl font-bold text-white mt-1">
                  Applications Building &amp; Running on Qorva L2
                </h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-2xl">
                  Every project below runs as an L2 application account on Qorva&apos;s 256-depth{" "}
                  <code>QledgerLedger</code> state tree, using <code>ML-DSA-44</code> signatures for
                  execution, <code>QoreSeal (ML-KEM-1024)</code> for confidential intents, and{" "}
                  <code>QorvaAnchorVerifier.sol (0x0A01)</code> for L1 settlement finality.
                </p>
              </div>

              <button
                onClick={() => {
                  setViewMode("app");
                  setActiveTab("appchain");
                }}
                className="px-4 py-2.5 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 text-purple-200 border border-purple-500/40 text-xs font-mono font-semibold flex items-center gap-2 transition"
              >
                <PlusCircle className="w-4 h-4" />
                <span>+ Deploy Your Own dApp on Qorva L2</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {(appChainState?.deployedDapps ?? []).map((dapp) => (
                <div
                  key={dapp.dappId}
                  className="p-6 rounded-2xl bg-[#0a1020] border border-slate-800 hover:border-cyan-500/40 flex flex-col justify-between gap-4 transition"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="px-2.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[11px] font-mono">
                        {dapp.category}
                      </span>
                      <span className="text-[11px] font-mono text-emerald-400">
                        ● Live on qorva-l2
                      </span>
                    </div>

                    <h3 className="text-lg font-bold text-white">{dapp.name}</h3>
                    <p className="text-xs text-slate-300 leading-relaxed">{dapp.description}</p>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {dapp.pqcPrimitives.map((p) => (
                        <span
                          key={p}
                          className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-300"
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-800/80 space-y-3">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-slate-400">
                        L2 Vault: {dapp.accountIdHex.slice(0, 10)}...
                      </span>
                      <span className="text-white font-semibold">
                        {(Number(dapp.volumeUqor) / 1_000_000).toFixed(1)} QOR Vol ({dapp.txCount} txs)
                      </span>
                    </div>

                    <button
                      onClick={() => {
                        setViewMode("app");
                        setActiveTab("appchain");
                        handleExecuteDappTemplate(dapp.dappId, dapp.name);
                      }}
                      className="w-full py-2 rounded-lg bg-slate-900 hover:bg-cyan-500/20 text-cyan-300 border border-slate-700 hover:border-cyan-500/40 text-xs font-mono font-semibold flex items-center justify-center gap-1.5 transition"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>Execute Live L2 Batch in Console →</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Section 2: How External Projects Build on Qorva (4-Step Architecture + Live SDK) */}
        <section id="architecture" className="py-14 px-6 border-b border-slate-800/80 bg-[#070c18]">
          <div className="max-w-[1400px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-6 space-y-5">
              <div className="text-xs font-mono uppercase tracking-wider text-purple-400">
                DEVELOPER ARCHITECTURE
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold text-white">
                How Other Projects Build on the Qorva App-Chain
              </h2>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                Any external web3 team, AI agent builder, or institutional dApp can use Qorva as their
                high-speed post-quantum execution layer in four deterministic steps:
              </p>

              <div className="space-y-3">
                {[
                  {
                    step: "01",
                    title: "Derive an ML-DSA-44 L2 Account & Bridge Liquidity",
                    desc: "Call qorva_createAccount on Qorva's JSON-RPC or derive a 32-byte L2 Account ID via qledgerKeypairFromSeed. Bridge QOR from QoreChain L1 via MsgDepositToRollup.",
                  },
                  {
                    step: "02",
                    title: "Submit Sub-Second Quantum-Safe L2 Transactions + QoreSeal Intents",
                    desc: "Sign L2 transfers or dApp state transitions with FIPS-204 ML-DSA-44 (signQledgerTx) and wrap private orderflow in QoreSeal ML-KEM-1024 + X25519 envelopes.",
                  },
                  {
                    step: "03",
                    title: "Verify State with 256-Depth Sparse Merkle Tree Witnesses",
                    desc: "Query qorva_getMerkleWitness to receive a compact QledgerWitness (bitmap + non-empty sibling hashes) proving any L2 balance & nonce against the anchored state root.",
                  },
                  {
                    step: "04",
                    title: "Anchor to QoreChain L1 via ML-DSA-87 & Precompile 0x0A01",
                    desc: "The Qorva Sequencer batches L2 transactions, signs the canonical v2 anchor (qorechain-multilayer-anchor-v2) with ML-DSA-87, and verifies finality on QorvaAnchorVerifier.sol (0x0A01/0x0A02/0x0C01).",
                  },
                ].map((item) => (
                  <div
                    key={item.step}
                    className="p-4 rounded-xl bg-[#0b1224] border border-slate-800 flex items-start gap-3.5"
                  >
                    <span className="px-2.5 py-1 rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono text-xs font-bold">
                      {item.step}
                    </span>
                    <div>
                      <h4 className="text-sm font-semibold text-white">{item.title}</h4>
                      <p className="text-xs text-slate-400 mt-1 leading-relaxed">{item.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right 6 cols: Copy-Pasteable Developer SDK Code */}
            <div id="sdk" className="lg:col-span-6 rounded-2xl bg-[#0a1020] border border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-cyan-400" />
                  <span className="text-sm font-semibold text-white">
                    Build on Qorva L2 — TypeScript SDK &amp; JSON-RPC Quickstart
                  </span>
                </div>
                <span className="text-[11px] font-mono text-emerald-400">
                  Endpoint: /api/appchain/rpc
                </span>
              </div>

              <pre className="text-[11px] font-mono text-slate-200 bg-slate-950 p-4 rounded-xl border border-slate-800 overflow-x-auto leading-relaxed">
{`// 1. Deploy your dApp onto the Qorva L2 App-Chain (qorva-l2)
const deployRes = await fetch("http://localhost:3098/api/appchain/rpc", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "qorva_deployDapp",
    params: {
      name: "Aegis Quantum Perps DEX",
      category: "DeFi / Dark-Pool",
      initialLiquidityUqor: "80000000" // 80 QOR bridged L1 -> L2
    }
  })
}).then(r => r.json());

// 2. Submit an ML-DSA-44 L2 Transfer with QoreSeal (ML-KEM-1024) Encrypted Intent
await fetch("http://localhost:3098/api/appchain/rpc", {
  method: "POST",
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 2,
    method: "qorva_sendTransaction",
    params: {
      fromAccountIdHex: deployRes.result.dapp.accountIdHex,
      toAccountIdHex: "0x...",
      amountUqor: "5000000",
      memo: "Confidential Perps Margin Settlement",
      encryptWithQoreSeal: true
    }
  })
});

// 3. Sequence Batch & Verify ML-DSA-87 Anchor on QoreChain EVM Precompile 0x0A01
const batch = await fetch("http://localhost:3098/api/appchain/rpc", {
  method: "POST",
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 3,
    method: "qorva_produceAnchoredBatch"
  })
}).then(r => r.json());`}
              </pre>

              <div className="flex items-center justify-between pt-1">
                <span className="text-xs text-slate-400">
                  Ready to test live L2 transactions, dApp deployment, and 0x0A01 batch anchoring?
                </span>
                <button
                  onClick={() => {
                    setViewMode("app");
                    setActiveTab("appchain");
                  }}
                  className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 transition"
                >
                  <span>Launch App Console</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer className="py-6 px-6 bg-[#050811] text-xs text-slate-400">
          <div className="max-w-[1400px] mx-auto flex flex-wrap items-center justify-between gap-4">
            <div>
              <strong className="text-white">QORVA</strong> — Post-Quantum Programmable Layer-2 App-Chain &amp; Dual-Lane State-Anchor Verification Network on QoreChain (`qorechain-diana` / `9800`)
            </div>
            <div className="font-mono text-[11px] flex items-center gap-4">
              <span>@qorechain/rdk@0.9.0</span>
              <span>@qorechain/evm@0.14.0</span>
              <span>@qorechain/qoreseal@0.1.0</span>
              <span>@qorechain/qoresign@0.2.0</span>
            </div>
          </div>
        </footer>
      </div>
    );
  }

  // ============================================================================
  // VIEW 2: QORVA APP-CHAIN CONSOLE & DUAL-LANE VERIFICATION CONTROL PLANE
  // ============================================================================
  return (
    <div className="min-h-screen flex flex-col bg-[#060911] text-slate-100">
      {/* Top Aerospace Telemetry Bar */}
      <header className="border-b border-slate-800/80 bg-[#090e1a]/90 backdrop-blur sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setViewMode("landing")}
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 flex items-center gap-1 transition"
              title="Return to Qorva Landing Page"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Landing</span>
            </button>

            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500/20 via-blue-500/20 to-emerald-500/20 border border-cyan-500/40 flex items-center justify-center">
              <Layers className="w-5 h-5 text-cyan-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">
                  QORVA
                </h1>
                <span className="px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  L2 App-Chain (qorva-l2) + L1 Anchor Verifier
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Programmable qledger-v1 App-Chain Node, Ecosystem dApp Deployer &amp; 0x0A01/0x0A02/0x0C01 Control Plane
              </p>
            </div>
          </div>

          {/* Live Chain & Precompile Metrics Strip */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="px-2.5 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-slate-400">L2 Batches:</span>
              <span className="font-mono font-semibold text-cyan-300">
                #{appChainState ? appChainState.latestBatchIndex : 2} ({appChainState ? appChainState.totalTransactions : 7} txs)
              </span>
            </div>

            {overview && (
              <>
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 flex items-center gap-1.5 tabular-nums">
                  <Layers className="w-3.5 h-3.5 text-cyan-400" />
                  <span className="text-slate-400">L1 (9800):</span>
                  <span className="font-mono text-white">
                    #{overview.network.consensusHeight.toLocaleString()}
                  </span>
                </div>

                <div className="px-2.5 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 flex items-center gap-1.5 tabular-nums">
                  <Cpu className="w-3.5 h-3.5 text-purple-400" />
                  <span className="text-slate-400">0x0C01 PRISM:</span>
                  <span className="font-mono text-purple-300">
                    Epoch {overview.prismConsensusPrecompile.epoch} •{" "}
                    {overview.prismConsensusPrecompile.blockTimeMs}ms
                  </span>
                </div>
              </>
            )}

            <button
              onClick={() => {
                loadAppChainState();
                loadOverview();
              }}
              disabled={loadingOverview || loadingAppChain}
              className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 transition"
              title="Refresh Qorva L2 & QoreChain L1 Testnet state"
            >
              <RefreshCw
                className={`w-4 h-4 ${
                  loadingOverview || loadingAppChain ? "animate-spin text-cyan-400" : ""
                }`}
              />
            </button>

            {!walletConnected ? (
              <button
                onClick={connectQorexWallet}
                className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 font-semibold flex items-center gap-2 shadow-md shadow-cyan-950/50 transition"
              >
                <Wallet className="w-4 h-4" />
                <span>{qorexDetected ? "Connect QoreX" : "Connect QoreX / Sequencer"}</span>
              </button>
            ) : (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-950/40 border border-emerald-500/40 text-emerald-200">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <div className="text-left">
                  <div className="font-mono text-[11px] leading-tight">
                    {connectedQorAddress.slice(0, 10)}...{connectedQorAddress.slice(-6)}
                  </div>
                  <div className="text-[10px] text-emerald-400/90 leading-tight">
                    ML-DSA-87 Registered •{" "}
                    {walletMode === "qorex-extension" ? "QoreX Ext" : "Sequencer Operator"}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {walletStatusMsg && (
          <div className="bg-cyan-950/40 border-t border-cyan-500/30 px-6 py-1.5 text-xs text-cyan-200 flex items-center justify-between max-w-[1440px] mx-auto">
            <div className="flex items-center gap-2">
              <Radio className="w-3.5 h-3.5 text-cyan-400" />
              <span>{walletStatusMsg}</span>
            </div>
            <button
              onClick={() => setWalletStatusMsg(null)}
              className="text-cyan-400 hover:text-white text-[11px] font-mono"
            >
              Dismiss
            </button>
          </div>
        )}
      </header>

      {/* Main Content Container */}
      <main className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 flex-1 flex flex-col gap-6">
        {/* Navigation Tabs */}
        <nav className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
          {[
            {
              id: "appchain",
              label: "1. Qorva L2 App-Chain Node, Ecosystem dApps & SDK (/api/appchain/rpc)",
              icon: Boxes,
            },
            {
              id: "fleet",
              label: "2. L1 Rollup Fleet & Dual-Lane PQC Anchor Verifier (0x0A01)",
              icon: ShieldCheck,
            },
            {
              id: "rdk-studio",
              label: "3. RDK v3.2.8 Configurator & Fraud-Proof Watchtower",
              icon: Layers,
            },
            {
              id: "qoreseal",
              label: "4. QoreSeal (ML-KEM-1024) Confidential Envelopes",
              icon: Lock,
            },
            {
              id: "pqc-identity",
              label: "5. PQC Key Status (0x0A02), EVM Window & QoreSign PoP",
              icon: KeyRound,
            },
            {
              id: "contracts",
              label: "6. Solidity Precompiles (QorvaAnchorVerifier.sol) & CLI",
              icon: FileCode2,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as ActiveTab)}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-2 transition ${
                  active
                    ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 shadow-sm"
                    : "bg-slate-900/70 text-slate-400 hover:text-slate-200 border border-slate-800"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* TAB 1: QORVA L2 APP-CHAIN NODE, ECOSYSTEM DAPPS & DEVELOPER SDK */}
        {activeTab === "appchain" && appChainState && (
          <div className="flex flex-col gap-6">
            {appChainBanner && (
              <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-200 text-xs font-mono flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{appChainBanner}</span>
                </div>
                <button
                  onClick={() => setAppChainBanner(null)}
                  className="text-emerald-400 hover:text-white text-[11px]"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Row 1: Ecosystem dApps Running on Qorva L2 + Deploy Your Own dApp on Qorva */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left 7 cols: Live Ecosystem dApps Built on Qorva L2 */}
              <div className="lg:col-span-7 rounded-xl bg-[#0b1120] border border-slate-800 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Boxes className="w-4 h-4 text-cyan-400" />
                      <span>
                        Ecosystem Applications Built &amp; Running on Qorva L2 (
                        {appChainState.deployedDapps.length} dApps)
                      </span>
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      External projects deploy as L2 accounts on Qorva&apos;s 256-depth sparse Merkle tree and execute confidential ML-DSA-44 + QoreSeal batches
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded bg-cyan-500/15 text-cyan-300 font-mono text-[11px]">
                    RPC: POST /api/appchain/rpc
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {appChainState.deployedDapps.map((dapp) => (
                    <div
                      key={dapp.dappId}
                      className="p-4 rounded-xl bg-slate-950/90 border border-slate-800 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[10px] font-mono">
                            {dapp.category}
                          </span>
                          <span className="text-[10px] font-mono text-emerald-400">
                            {dapp.txCount} L2 Txs • {(Number(dapp.volumeUqor) / 1_000_000).toFixed(1)} QOR
                          </span>
                        </div>
                        <div className="font-bold text-sm text-white">{dapp.name}</div>
                        <p className="text-[11px] text-slate-400 leading-relaxed">
                          {dapp.description}
                        </p>
                        <div className="text-[10px] font-mono text-slate-500 truncate">
                          L2 Account ID: {dapp.accountIdHex}
                        </div>
                      </div>

                      <button
                        onClick={() => handleExecuteDappTemplate(dapp.dappId, dapp.name)}
                        disabled={appChainBusy}
                        className="w-full py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-50 text-cyan-300 border border-cyan-500/30 text-xs font-mono font-semibold flex items-center justify-center gap-1.5 transition"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        <span>Execute dApp L2 Batch &amp; Anchor to 0x0A01</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right 5 cols: Deploy a New Project / dApp onto Qorva L2 */}
              <div className="lg:col-span-5 rounded-xl bg-[#0b1120] border border-purple-500/30 p-5 space-y-4">
                <div className="border-b border-slate-800 pb-3">
                  <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                    <PlusCircle className="w-4 h-4 text-purple-400" />
                    <span>Deploy a New dApp on the Qorva App-Chain</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Creates a dedicated ML-DSA-44 L2 Application Vault, bridges initial QOR from QoreChain L1, and anchors the genesis batch via Precompile 0x0A01
                  </p>
                </div>

                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-slate-400 block mb-1">Project / dApp Name</label>
                      <input
                        value={newDappName}
                        onChange={(e) => setNewDappName(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Ecosystem Category</label>
                      <select
                        value={newDappCategory}
                        onChange={(e) =>
                          setNewDappCategory(
                            e.target.value as
                              | "DeFi / Dark-Pool"
                              | "AI Agents"
                              | "Enterprise Escrow"
                          )
                        }
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                      >
                        <option value="DeFi / Dark-Pool">DeFi / Dark-Pool</option>
                        <option value="AI Agents">AI Agents</option>
                        <option value="Enterprise Escrow">Enterprise Escrow</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="text-slate-400 block mb-1">
                      Initial L1 → L2 Bridge Liquidity (QOR)
                    </label>
                    <input
                      value={newDappLiquidityQor}
                      onChange={(e) => setNewDappLiquidityQor(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                    />
                  </div>

                  <div>
                    <label className="text-slate-400 block mb-1">dApp Architecture Description</label>
                    <textarea
                      rows={2}
                      value={newDappDesc}
                      onChange={(e) => setNewDappDesc(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                    />
                  </div>

                  <button
                    onClick={handleDeployCustomDapp}
                    disabled={appChainBusy}
                    className="w-full py-2.5 px-4 rounded-lg bg-gradient-to-r from-purple-500 to-cyan-500 hover:from-purple-400 hover:to-cyan-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition"
                  >
                    <Rocket className="w-4 h-4" />
                    <span>
                      {appChainBusy
                        ? "Deploying on Qorva L2 & Anchoring to Testnet 9800..."
                        : "Deploy dApp on Qorva L2 & Anchor Genesis Batch"}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Row 2: Interactive L2 Transaction Studio & 256-Depth Sparse Merkle Tree State + Witness Prover */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left 5 cols: Send ML-DSA-44 L2 Transfer + QoreSeal Encrypted Intent */}
              <div className="lg:col-span-5 rounded-xl bg-[#0b1120] border border-slate-800 p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <GitBranch className="w-4 h-4 text-emerald-400" />
                      <span>Submit Quantum-Safe L2 Transaction (ML-DSA-44)</span>
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Sign an L2 transfer with FIPS-204 ML-DSA-44 and optional QoreSeal ML-KEM-1024 payload encryption
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 font-mono text-[10px] text-cyan-300">
                    Mempool: {appChainState.mempoolSize}
                  </span>
                </div>

                <div className="space-y-3 text-xs">
                  <div>
                    <label className="text-slate-400 block mb-1">Sender L2 Account (ML-DSA-44)</label>
                    <select
                      value={l2FromAccount}
                      onChange={(e) => setL2FromAccount(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                    >
                      {appChainState.accounts.map((a) => (
                        <option key={a.accountIdHex} value={a.accountIdHex}>
                          {a.label} ({a.balanceQor} QOR)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-slate-400 block mb-1">Recipient L2 Account</label>
                    <select
                      value={l2ToAccount}
                      onChange={(e) => setL2ToAccount(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                    >
                      {appChainState.accounts.map((a) => (
                        <option key={a.accountIdHex} value={a.accountIdHex}>
                          {a.label} ({a.balanceQor} QOR)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-slate-400 block mb-1">Amount (QOR)</label>
                      <input
                        value={l2AmountQor}
                        onChange={(e) => setL2AmountQor(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                      />
                    </div>
                    <div className="flex flex-col justify-end">
                      <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={l2EncryptQoreSeal}
                          onChange={(e) => setL2EncryptQoreSeal(e.target.checked)}
                          className="accent-purple-500"
                        />
                        <span className="font-mono text-[11px] text-purple-300">
                          QoreSeal ML-KEM-1024
                        </span>
                      </label>
                    </div>
                  </div>

                  <div>
                    <label className="text-slate-400 block mb-1">
                      Transaction Intent / Memo (Encrypted when QoreSeal enabled)
                    </label>
                    <input
                      value={l2Memo}
                      onChange={(e) => setL2Memo(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <button
                      onClick={() => handleSendL2Transfer(true)}
                      disabled={appChainBusy}
                      className="flex-1 py-2.5 px-3 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Sign L2 Tx &amp; Anchor Batch (0x0A01)</span>
                    </button>

                    <button
                      onClick={() => handleSendL2Transfer(false)}
                      disabled={appChainBusy}
                      className="py-2.5 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 font-mono text-xs transition"
                    >
                      Queue in Mempool
                    </button>
                  </div>

                  {appChainState.mempoolSize > 0 && (
                    <button
                      onClick={handleProduceBatch}
                      disabled={appChainBusy}
                      className="w-full py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-mono text-xs font-semibold transition"
                    >
                      Sequence {appChainState.mempoolSize} Pending Mempool Txs into Anchored Batch →
                    </button>
                  )}
                </div>
              </div>

              {/* Right 7 cols: 256-Depth Sparse Merkle Tree Accounts & Cryptographic Witness Prover */}
              <div className="lg:col-span-7 rounded-xl bg-[#0b1120] border border-slate-800 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Database className="w-4 h-4 text-cyan-400" />
                      <span>
                        Qorva L2 State Tree (256-Depth Sparse Merkle Tree) &amp; Witness Prover
                      </span>
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5 font-mono">
                      Root: {appChainState.stateRootHex}
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs font-mono">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 text-[10px]">
                        <th className="py-2 px-2.5">L2 ACCOUNT / DAPP</th>
                        <th className="py-2 px-2.5">32-BYTE ACCOUNT ID</th>
                        <th className="py-2 px-2.5 text-right">BALANCE</th>
                        <th className="py-2 px-2.5 text-right">NONCE</th>
                        <th className="py-2 px-2.5 text-right">MERKLE WITNESS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {appChainState.accounts.map((acct) => (
                        <tr key={acct.accountIdHex} className="hover:bg-slate-900/60">
                          <td className="py-2 px-2.5">
                            <div className="text-white font-sans font-semibold text-xs">
                              {acct.label}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              ML-DSA-44: {acct.mldsa44PubkeyPreview}
                            </div>
                          </td>
                          <td className="py-2 px-2.5 text-[11px] text-cyan-300">
                            {acct.accountIdHex.slice(0, 14)}...{acct.accountIdHex.slice(-8)}
                          </td>
                          <td className="py-2 px-2.5 text-right text-emerald-300 font-semibold">
                            {acct.balanceQor} QOR
                          </td>
                          <td className="py-2 px-2.5 text-right text-slate-300">#{acct.nonce}</td>
                          <td className="py-2 px-2.5 text-right">
                            <button
                              onClick={() => handleVerifyAccountWitness(acct.accountIdHex)}
                              className="px-2.5 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 text-[10px]"
                            >
                              Prove 256-Bit Witness
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {witnessResult && (
                  <div className="p-3.5 rounded-lg bg-slate-950/90 border border-slate-800 space-y-1.5 text-xs font-mono">
                    <div className="flex items-center justify-between">
                      <span className="text-emerald-300 font-semibold">
                        256-Depth Sparse Merkle Witness Verified (QledgerPartialTree):{" "}
                        {witnessResult.label}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px]">
                        Proof Valid: {String(witnessResult.cryptographicProofValid)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-300">
                      Account: {witnessResult.accountIdHex.slice(0, 20)}... • Balance:{" "}
                      {witnessResult.balanceQor} QOR • Nonce: #{witnessResult.nonce} • Non-Empty
                      Siblings: {witnessResult.nonEmptySiblingsCount} / 256 levels
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      32-Byte Bitmap: {witnessResult.bitmapHex}
                    </div>
                    <div className="text-[10px] text-cyan-300 truncate">
                      Reconstructed Partial-Tree Root:{" "}
                      {witnessResult.partialTreeReconstructedRootHex}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Row 3: Live L2 Settled Batches (with 0x0A01 ML-DSA-87 Anchors) & Recent L2 Transactions */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left 6 cols: Settled L2 Batches */}
              <div className="lg:col-span-6 rounded-xl bg-[#0b1120] border border-slate-800 p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-cyan-400" />
                  <span>
                    Qorva L2 Settled Batches Anchored to QoreChain L1 ({appChainState.batches.length})
                  </span>
                </h3>

                <div className="space-y-2.5 max-h-80 overflow-y-auto">
                  {appChainState.batches.map((b) => (
                    <div
                      key={b.batchIndex}
                      className="p-3.5 rounded-lg bg-slate-950/90 border border-slate-800 font-mono text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-white font-bold">
                          Qorva L2 Batch #{b.batchIndex} ({b.txCount} txs • Inbox {b.inboxStart}→
                          {b.inboxEnd})
                        </span>
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px]">
                          0x0A01 ML-DSA-87 Verified: {String(b.pqcAnchor.onChain0x0A01Verified)}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        State Root: <span className="text-cyan-300">{b.stateRootHex}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        Inbox Range Hash: <span className="text-slate-300">{b.dataHashHex}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        ML-DSA-87 Anchor Sig ({b.pqcAnchor.signatureBytes} B):{" "}
                        <span className="text-emerald-300">{b.pqcAnchor.signaturePreviewHex}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right 6 cols: Recent L2 Transactions */}
              <div className="lg:col-span-6 rounded-xl bg-[#0b1120] border border-slate-800 p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <ArrowRightLeft className="w-4 h-4 text-purple-400" />
                  <span>
                    Live Qorva L2 Transaction Feed ({appChainState.recentTransactions.length})
                  </span>
                </h3>

                <div className="space-y-2.5 max-h-80 overflow-y-auto">
                  {appChainState.recentTransactions.map((tx, i) => (
                    <div
                      key={`${tx.txHash}-${i}`}
                      className="p-3 rounded-lg bg-slate-950/90 border border-slate-800 font-mono text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-cyan-300 font-semibold">
                          {tx.kind} • {tx.amountQor} QOR
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] ${
                            tx.status === "ANCHORED"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-amber-500/20 text-amber-300"
                          }`}
                        >
                          {tx.status === "ANCHORED" ? `BATCH #${tx.batchIndex}` : "MEMPOOL"} •{" "}
                          {tx.scheme}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-200 font-sans">{tx.memo}</div>
                      <div className="text-[10px] text-slate-400 truncate">
                        From: {tx.fromLabel} → To: {tx.toLabel || tx.recipientBech32}
                      </div>
                      {tx.qoreSealEnvelope && (
                        <div className="text-[10px] text-purple-300 truncate">
                          Sealed Payload: {tx.qoreSealEnvelope}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: LIVE ROLLUP FLEET & DUAL-LANE PQC ANCHOR AUDIT */}
        {activeTab === "fleet" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 rounded-xl bg-[#0b1120] border border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                    <Database className="w-4 h-4 text-cyan-400" />
                    <span>Live Rollups Registered on QoreChain Testnet (qorechain-diana)</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Click any rollup to run a Dual-Lane Native (x/multilayer) + EVM Precompile (0x0A01/0x0A02/0x0C01) audit
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-400">
                  Source: api-testnet.qore.host
                </span>
              </div>

              <div className="overflow-x-auto max-h-[600px]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 bg-slate-950/50 font-mono text-[11px]">
                      <th className="py-2.5 px-3">ROLLUP ID</th>
                      <th className="py-2.5 px-3">SETTLEMENT / VM</th>
                      <th className="py-2.5 px-3">MODE / PRIVACY</th>
                      <th className="py-2.5 px-3 text-right">BATCHES</th>
                      <th className="py-2.5 px-3">ANCHOR STATUS</th>
                      <th className="py-2.5 px-3 text-right">ACTION</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {(overview?.rollups ?? []).map((r) => {
                      const isSelected = r.rollupId === selectedRollupId;
                      return (
                        <tr
                          key={r.rollupId}
                          onClick={() => {
                            if (r.batchCount > 0) {
                              runBatchAudit(
                                r.rollupId,
                                String(r.latestBatch?.batchIndex ?? 0)
                              );
                            }
                          }}
                          className={`transition cursor-pointer ${
                            isSelected ? "bg-cyan-500/10" : "hover:bg-slate-900/70"
                          }`}
                        >
                          <td className="py-2.5 px-3">
                            <div className="font-mono font-semibold text-white">
                              {r.rollupId}
                            </div>
                            <div className="font-mono text-[10px] text-slate-400">
                              {r.creator.slice(0, 12)}...{r.creator.slice(-6)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono text-[10px]">
                                {r.settlementMode}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30 font-mono text-[10px]">
                                {r.vmType}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 mt-0.5 font-mono">
                              Stake: {Number(r.stakeAmountQor).toLocaleString()} QOR
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px]">
                            <div className="text-slate-300">
                              {r.executionVm} ({r.sequencing})
                            </div>
                            {r.privacy === "encapsulated" ? (
                              <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[10px]">
                                ML-KEM-1024 Private
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-500">Public DA</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <span className="text-white font-semibold">{r.batchCount}</span>
                            {r.latestBatch && (
                              <div className="text-[10px] text-slate-400">
                                #{r.latestBatch.batchIndex} ({r.latestBatch.txCount} txs)
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            {r.anchorStatus === "verified" && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono">
                                <CheckCircle2 className="w-3 h-3" />
                                ML-DSA-87 Anchored
                              </span>
                            )}
                            {r.anchorStatus === "unanchored" && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-mono">
                                <AlertTriangle className="w-3 h-3" />
                                UNANCHORED ALERT
                              </span>
                            )}
                            {r.anchorStatus === "no-batches" && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 text-[10px] font-mono">
                                Genesis / No Batches
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              disabled={r.batchCount === 0 || auditing}
                              onClick={(e) => {
                                e.stopPropagation();
                                runBatchAudit(
                                  r.rollupId,
                                  String(r.latestBatch?.batchIndex ?? 0)
                                );
                              }}
                              className="px-2.5 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-40 text-cyan-300 border border-cyan-500/30 font-mono text-[11px] transition"
                            >
                              Audit Batch
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl bg-[#0b1120] border border-slate-800 p-4 flex flex-col gap-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>Dual-Lane PQC Anchor &amp; EVM Precompile Audit</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Verifies x/multilayer Receipt + Solidity 0x0A01/0x0A02/0x0C01 on Chain ID 9800
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => runBatchAudit("ledgerpump", "4")}
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-mono text-emerald-300"
                  >
                    ledgerpump #4
                  </button>
                  <button
                    onClick={() => runBatchAudit("quill-ledger-1", "2")}
                    className="px-2 py-1 rounded bg-amber-950/60 hover:bg-amber-900/60 border border-amber-500/30 text-[11px] font-mono text-amber-300"
                  >
                    quill-ledger-1 #2 (Alert)
                  </button>
                </div>
              </div>

              {auditing && (
                <div className="py-12 text-center text-xs text-cyan-300 font-mono flex flex-col items-center gap-2">
                  <RefreshCw className="w-6 h-6 animate-spin text-cyan-400" />
                  <span>
                    Executing QorvaAnchorVerifier.sol on https://evm-testnet.qore.host (9800)...
                  </span>
                </div>
              )}

              {!auditing && auditResult && (
                <div className="flex flex-col gap-3 text-xs">
                  <div
                    className={`p-3 rounded-lg border flex items-start gap-3 ${
                      auditResult.verified
                        ? "bg-emerald-950/30 border-emerald-500/40 text-emerald-200"
                        : "bg-amber-950/30 border-amber-500/40 text-amber-200"
                    }`}
                  >
                    {auditResult.verified ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                    )}
                    <div className="flex-1">
                      <div className="font-semibold text-sm">
                        {auditResult.verified
                          ? `Verified Quantum-Safe Batch Anchor: ${auditResult.rollupId} #${auditResult.batchIndex}`
                          : `Watchtower Alert — Unanchored Batch: ${auditResult.rollupId} #${auditResult.batchIndex}`}
                      </div>
                      <div className="text-[11px] opacity-90 mt-0.5 font-mono">
                        Creator: {auditResult.creatorBech32} ({auditResult.creatorEvm})
                      </div>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-950/80 border border-slate-800 flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-cyan-300 flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5" />
                        <span>Lane 1: EVM Solidity Precompile Execution (Chain ID 9800)</span>
                      </span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300">
                        {auditResult.solidityPrecompileExecution.contractName}.sol
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] font-mono mt-1">
                      <div className="p-2 rounded bg-slate-900/90 border border-slate-800/80">
                        <div className="text-slate-400">0x0A02 pqcKeyStatus</div>
                        <div className="text-emerald-300 font-semibold mt-0.5">
                          Registered:{" "}
                          {String(auditResult.solidityPrecompileExecution.creatorPqcRegistered)}{" "}
                          (Algo #{auditResult.solidityPrecompileExecution.creatorAlgorithmId})
                        </div>
                        <div className="text-slate-400 text-[10px]">
                          PubKey Size: {auditResult.solidityPrecompileExecution.creatorPubkeyBytes}{" "}
                          bytes
                        </div>
                      </div>

                      <div className="p-2 rounded bg-slate-900/90 border border-slate-800/80">
                        <div className="text-slate-400">0x0A01 pqcVerify (ML-DSA-87)</div>
                        <div
                          className={`font-semibold mt-0.5 ${
                            auditResult.solidityPrecompileExecution.onChainMlDsa87Valid
                              ? "text-emerald-300"
                              : "text-amber-300"
                          }`}
                        >
                          Valid:{" "}
                          {String(auditResult.solidityPrecompileExecution.onChainMlDsa87Valid)}
                        </div>
                        <div className="text-slate-400 text-[10px]">
                          Domain: qorechain-multilayer-anchor-v2
                        </div>
                      </div>
                    </div>

                    <div className="p-2 rounded bg-slate-900/90 border border-slate-800/80 font-mono text-[11px]">
                      <div className="text-slate-400">
                        0x0C01 rlConsensusParams + On-Chain Attestation Key:
                      </div>
                      <div className="text-purple-300 mt-0.5">
                        PRISM Epoch {auditResult.solidityPrecompileExecution.prismEpoch} • BlockTime{" "}
                        {auditResult.solidityPrecompileExecution.prismBlockTimeMs}ms • Validators{" "}
                        {auditResult.solidityPrecompileExecution.prismValidatorSetSize}
                      </div>
                      <div className="text-[10px] text-slate-300 truncate mt-0.5">
                        Key: {auditResult.solidityPrecompileExecution.attestationKey}
                      </div>
                    </div>
                  </div>

                  {auditResult.nativeReceiptVerification ? (
                    <div className="p-3.5 rounded-lg bg-slate-950/80 border border-slate-800 flex flex-col gap-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-emerald-300 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Lane 2: Native x/rdk + x/multilayer Settlement Receipt</span>
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">
                          MainChain Block #{auditResult.nativeReceiptVerification.mainChainHeight}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 font-mono text-[10px]">
                        {Object.entries(auditResult.nativeReceiptVerification.checks).map(
                          ([k, v]) => (
                            <div
                              key={k}
                              className="px-2 py-1 rounded bg-slate-900 border border-slate-800 flex items-center justify-between"
                            >
                              <span className="text-slate-300">{k}</span>
                              <span className={v ? "text-emerald-400" : "text-rose-400"}>
                                {v ? "PASS" : "FAIL"}
                              </span>
                            </div>
                          )
                        )}
                      </div>
                    </div>
                  ) : (
                    auditResult.unanchoredAlert && (
                      <div className="p-3.5 rounded-lg bg-amber-950/25 border border-amber-500/40 flex flex-col gap-2">
                        <div className="font-semibold text-amber-300 flex items-center gap-1.5">
                          <AlertTriangle className="w-4 h-4" />
                          <span>Watchtower Fraud / Unanchored Batch Evidence</span>
                        </div>
                        <p className="text-[11px] text-amber-200/90">
                          {auditResult.copilotAdvice.suggestions[0]?.message}
                        </p>
                        <div className="space-y-1 font-mono text-[10px] bg-slate-950/90 p-2.5 rounded border border-amber-500/30">
                          <div className="truncate text-cyan-300">
                            <span className="text-slate-500">SHAKE-256 Transition Root V2:</span>{" "}
                            {auditResult.unanchoredAlert.computedTransitionRootV2}
                          </div>
                          <div className="truncate text-purple-300">
                            <span className="text-slate-500">Auto-Sealed QoreSeal Alert:</span>{" "}
                            {auditResult.unanchoredAlert.qoreSealAlertEnvelope}
                          </div>
                        </div>
                      </div>
                    )
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: RDK APP-CHAIN CONFIGURATOR & FRAUD WATCHTOWER */}
        {activeTab === "rdk-studio" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 rounded-xl bg-[#0b1120] border border-slate-800 p-5 flex flex-col gap-4">
              <div>
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-cyan-400" />
                  <span>RDK v3.2.8 Rollup Configurator &amp; Fraud-Proof Simulator</span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Configure a QoreChain Rollup manifest, simulate an optimistic fraud-proof challenge (checkQledgerFraud), and broadcast MsgCreateRollup via QoreX
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="text-slate-400 block mb-1">Rollup / Layer ID</label>
                  <input
                    value={simRollupId}
                    onChange={(e) => setSimRollupId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">RDK Preset Profile</label>
                  <select
                    value={simProfile}
                    onChange={(e) => setSimProfile(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                  >
                    <option value="custom">custom (Optimistic + qledger-v1)</option>
                    <option value="nft">nft (Optimistic + qledger-v1)</option>
                    <option value="defi">defi (ZK SNARK)</option>
                    <option value="gaming">gaming (Optimistic)</option>
                    <option value="enterprise">enterprise (ZK SNARK)</option>
                  </select>
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Execution VM Lane</label>
                  <select
                    value={simVmType}
                    onChange={(e) => setSimVmType(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                  >
                    <option value="evm">evm (Solidity / EVM Engine)</option>
                    <option value="native">native (QoreChain CosmWasm)</option>
                    <option value="custom">custom (Application VM)</option>
                  </select>
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Creation Stake (QOR)</label>
                  <input
                    value={simStakeQor}
                    onChange={(e) => setSimStakeQor(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  onClick={runRdkSimulation}
                  disabled={simulating}
                  className="flex-1 py-2.5 px-4 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 font-semibold text-xs flex items-center justify-center gap-2 transition"
                >
                  <Play className="w-4 h-4" />
                  <span>
                    {simulating ? "Simulating..." : "Run Fraud-Proof & Anchor Simulation"}
                  </span>
                </button>

                {simResult && (
                  <button
                    onClick={() =>
                      broadcastViaQorex(
                        simResult.qorexReadyMessages.createRollupTypeUrl,
                        simResult.config,
                        `Qorva RDK CreateRollup ${simResult.config.rollupId}`
                      )
                    }
                    className="py-2.5 px-3.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 font-mono text-xs flex items-center justify-center gap-1.5 transition"
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    <span>Broadcast via QoreX</span>
                  </button>
                )}
              </div>

              {broadcastFeedback && (
                <div className="p-3 rounded-lg bg-cyan-950/40 border border-cyan-500/40 text-xs text-cyan-200 font-mono">
                  {broadcastFeedback}
                </div>
              )}
            </div>

            <div className="lg:col-span-7 rounded-xl bg-[#0b1120] border border-slate-800 p-5 flex flex-col gap-4">
              {simResult && (
                <>
                  <div className="p-3.5 rounded-lg bg-slate-950/90 border border-slate-800 space-y-1.5 text-xs font-mono">
                    <div className="flex items-center justify-between">
                      <span className="text-amber-300 font-semibold">
                        Watchtower Optimistic Fraud-Proof Re-Execution (checkQledgerFraud)
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px]">
                        Fraud Upheld:{" "}
                        {String(simResult.fraudProofSimulation.fraudUpheldByQledgerVerifier)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Simulated malicious sequencer state root challenged with a{" "}
                      <span className="text-white">
                        {simResult.fraudProofSimulation.fraudProofBytes}-byte
                      </span>{" "}
                      partial Merkle tree witness (`QledgerPartialTree`).
                    </div>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-950/90 border border-slate-800 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-slate-300 font-semibold">
                        qorechain-rdk/rollup-manifest (rollup.json)
                      </span>
                      <button
                        onClick={() => copyText("manifest", simResult.manifestJson)}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono text-[10px] flex items-center gap-1"
                      >
                        {copiedKey === "manifest" ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>Copy Manifest</span>
                      </button>
                    </div>
                    <pre className="text-[10px] font-mono text-slate-300 bg-slate-900/90 p-2.5 rounded max-h-48 overflow-y-auto">
                      {simResult.manifestJson}
                    </pre>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: QORESEAL (ML-KEM-1024) CONFIDENTIAL INCIDENT ENVELOPES */}
        {activeTab === "qoreseal" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 rounded-xl bg-[#0b1120] border border-slate-800 p-5 flex flex-col gap-4">
              <div>
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Lock className="w-4 h-4 text-purple-400" />
                  <span>QoreSeal (ML-KEM-1024 + X25519) Confidential Watchtower</span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Encrypt confidential orderflow and fraud-proof evidence to Sequencer + Auditor keys, rotate EpochKeyManager keys, and commit the alert hash on-chain
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="text-slate-400 block mb-1">Target Rollup ID</label>
                  <input
                    value={sealRollupId}
                    onChange={(e) => setSealRollupId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Batch Index</label>
                  <input
                    value={sealBatchIdx}
                    onChange={(e) => setSealBatchIdx(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                  />
                </div>
              </div>

              <div className="text-xs">
                <label className="text-slate-400 block mb-1">
                  Confidential Payload Summary
                </label>
                <textarea
                  rows={3}
                  value={sealSummary}
                  onChange={(e) => setSealSummary(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-xs text-white"
                />
              </div>

              <button
                onClick={runQoreSealWorkflow}
                disabled={sealing}
                className="py-2.5 px-4 rounded-lg bg-gradient-to-r from-purple-500 to-cyan-500 hover:from-purple-400 hover:to-cyan-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-2 transition"
              >
                <Lock className="w-4 h-4" />
                <span>
                  {sealing
                    ? "Sealing ML-KEM-1024 Envelope..."
                    : "Seal Multi-Recipient QoreSeal Envelope & Commit On-Chain"}
                </span>
              </button>
            </div>

            <div className="lg:col-span-7 rounded-xl bg-[#0b1120] border border-slate-800 p-5 flex flex-col gap-4">
              {sealResult && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        QoreSeal Envelope ({sealResult.envelopeByteLength.toLocaleString()} bytes •{" "}
                        {sealResult.recipientsCount} Recipients)
                      </h3>
                      <p className="text-xs text-slate-400 font-mono">
                        On-Chain Alert Key (Testnet 9800): {sealResult.solidityWatchtowerAlertKey}
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/30 text-xs font-mono">
                      ML-KEM-1024 ({sealResult.mlkemPublicKeyLength} B Key)
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {sealResult.parsedHeader.entries.map((entry) => (
                      <div
                        key={entry.hintHex}
                        className="p-3 rounded-lg bg-slate-950/90 border border-slate-800 font-mono text-[11px] space-y-1"
                      >
                        <div className="text-purple-300 font-semibold">{entry.role}</div>
                        <div className="text-slate-400 truncate">Hint: {entry.hintHex}</div>
                        <div className="text-slate-300">
                          ML-KEM-1024 CT: {entry.mlkemCiphertextBytes} bytes
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="p-3 rounded-lg bg-slate-950/90 border border-slate-800 text-xs font-mono space-y-1">
                    <div className="text-emerald-300 font-semibold">
                      Auditor Decrypted Plaintext (Verified)
                    </div>
                    <pre className="text-[10px] text-slate-300 max-h-36 overflow-y-auto">
                      {sealResult.decryptedByAuditor}
                    </pre>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 5: PQC IDENTITY (0x0A02), EVM WINDOW & QORESIGN POP */}
        {activeTab === "pqc-identity" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 rounded-xl bg-[#0b1120] border border-slate-800 p-5 flex flex-col gap-4">
              <div>
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-emerald-400" />
                  <span>Unified Dual-Lane PQC Identity &amp; EVM Authorisation Window</span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Inspect any QoreChain account&apos;s 0x0A02 PQC key status, check its live EVM Authorisation Window, and verify ML-DSA-87 Proof-of-Possession
                </p>
              </div>

              <div className="text-xs space-y-2">
                <div className="flex gap-2">
                  <input
                    value={inspectAddressInput}
                    onChange={(e) => setInspectAddressInput(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-white"
                  />
                  <button
                    onClick={() => runIdentityInspect(inspectAddressInput)}
                    disabled={inspectingIdentity}
                    className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold transition"
                  >
                    Inspect
                  </button>
                </div>
              </div>

              {identityResult && (
                <div className="p-3.5 rounded-lg bg-slate-950/90 border border-slate-800 space-y-2 text-xs font-mono">
                  <div className="text-cyan-300 font-semibold">Unified 20-Byte Account Mapping</div>
                  <div className="text-[11px] text-slate-300 truncate">
                    Native: {identityResult.qorAddress}
                  </div>
                  <div className="text-[11px] text-slate-300 truncate">
                    EVM   : {identityResult.evmAddress}
                  </div>
                  <div className="text-emerald-300">
                    0x0A02 Registered: {String(identityResult.pqcKeyStatusOnChain.registered)} (
                    {identityResult.pqcKeyStatusOnChain.pubkeyBytes} B ML-DSA-87)
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-7 rounded-xl bg-[#0b1120] border border-slate-800 p-5 flex flex-col gap-4">
              {identityResult && (
                <>
                  <div className="p-4 rounded-lg bg-slate-950/90 border border-slate-800 space-y-2 text-xs font-mono">
                    <div className="text-white font-semibold">
                      EVM PQC Authorisation Window (/qorechain/pqc/v1/evm_window)
                    </div>
                    <div className="text-slate-300">
                      Found: {String(identityResult.evmAuthorisationWindow.found)} • Opened Height: #
                      {identityResult.evmAuthorisationWindow.openedHeight} → Expiry: #
                      {identityResult.evmAuthorisationWindow.expiryHeight} • Remaining Txs:{" "}
                      {identityResult.evmAuthorisationWindow.remainingTxs}
                    </div>
                  </div>

                  <div className="p-4 rounded-lg bg-slate-950/90 border border-slate-800 space-y-2 text-xs font-mono">
                    <div className="text-emerald-300 font-semibold">
                      @qorechain/qoresign Proof-of-Possession (0x0A01 Verified:{" "}
                      {String(identityResult.proofOfPossessionDemo.popVerifiedOnChain0x0A01)}) &amp;
                      SIWQ ({String(identityResult.proofOfPossessionDemo.siwqVerified)})
                    </div>
                    <div className="text-[10px] text-slate-400 bg-slate-900 p-2 rounded truncate">
                      {identityResult.proofOfPossessionDemo.popMessageText}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 6: SOLIDITY PRECOMPILES & CLI */}
        {activeTab === "contracts" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-6 rounded-xl bg-[#0b1120] border border-slate-800 p-5 space-y-3 font-mono text-xs">
              <div className="text-sm font-sans font-semibold text-white">
                QorvaAnchorVerifier.sol — Active EVM Precompiles on Chain ID 9800
              </div>
              {[
                {
                  addr: "0x0000000000000000000000000000000000000a01",
                  name: "IQorePQCVerify.pqcVerify(bytes pubkey, bytes sig, bytes msg)",
                },
                {
                  addr: "0x0000000000000000000000000000000000000a02",
                  name: "IQorePQCKeyStatus.pqcKeyStatus(address account)",
                },
                {
                  addr: "0x0000000000000000000000000000000000000c01",
                  name: "IQoreConsensus.rlConsensusParams()",
                },
                {
                  addr: "0x0000000000000000000000000000000000000901",
                  name: "IQoreCrossVM.executeCrossVMCall(uint8 targetVM, string contract, bytes msg)",
                },
              ].map((p) => (
                <div
                  key={p.addr}
                  className="p-3 rounded-lg bg-slate-950/90 border border-slate-800"
                >
                  <div className="text-cyan-300 font-semibold">{p.addr}</div>
                  <div className="text-white text-[11px] mt-0.5">{p.name}</div>
                </div>
              ))}
            </div>

            <div className="lg:col-span-6 rounded-xl bg-[#0b1120] border border-slate-800 p-5 space-y-3 font-mono text-xs">
              <div className="text-sm font-sans font-semibold text-white">
                Qorva Operator &amp; Developer CLI Commands
              </div>
              <pre className="text-[11px] text-slate-300 bg-slate-950 p-3.5 rounded-lg border border-slate-800 overflow-x-auto leading-relaxed">
{`# 1. Compile QorvaAnchorVerifier.sol & Execute Precompiles on Testnet 9800
npm run contracts:compile

# 2. Run 8-Test E2E Suite (App-Chain RPC + L1 Testnet Precompiles)
npm test

# 3. Run Qorva Operator CLI
npm run qorva:cli -- status
npm run qorva:cli -- audit ledgerpump 4`}
              </pre>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
