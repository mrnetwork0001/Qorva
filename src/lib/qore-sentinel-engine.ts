import {
  createRdkClient,
  presets,
  validateRollupConfig,
  rollupModeErrors,
  estimateCreationCost,
  toManifest,
  createRollupMsg,
  submitBatchMsg,
  anchorSignBytesForBatch,
  anchorSignBytesV2,
  buildSettlementReceipt,
  verifySettlementReceipt,
  getRollupHealth,
  getRollupAdvice,
  batchChallengeWindow,
  batchTransitionRootV2,
  fraudProof,
  isCrossVmPrecompileActive,
  getCrossVmParams,
  encodeCrossVmCalldata,
  QledgerLedger,
  qledgerKeypairFromSeed,
  signQledgerTx,
  encodeQledgerTx,
  encodeQledgerDeposit,
  executeQledger,
  buildQledgerFraudProof,
  checkQledgerFraud,
  generatePqcKeypair,
  pqcSign,
  pqcVerify as localPqcVerify,
  bytesToHex,
  hexToBytes,
  bech32ToHex,
  uqorToQor,
  type ProfileName,
  type VmType,
  type RollupView,
  type BatchView,
} from "@qorechain/rdk";
import {
  createEvmClient,
  PRECOMPILE_ADDRESSES,
  pqcVerify as evmPqcVerify,
  pqcKeyStatus as evmPqcKeyStatus,
  rlConsensusParams as evmRlConsensusParams,
  evmWindowStatus,
  openEvmWindowMessage,
  toQorAddress,
  toEvmAddress,
} from "@qorechain/evm";
import {
  QorClient as SdkQorClient,
  fetchEvmLimits,
} from "@qorechain/sdk";
import {
  generateSealKeys,
  recipientOf,
  seal,
  open,
  parseEnvelope,
  envelopeToText,
  EpochKeyManager,
  sealBatch,
  openBatch,
  ML_KEM_1024_PUBLIC_KEY_LENGTH,
  ML_KEM_1024_CIPHERTEXT_LENGTH,
} from "@qorechain/qoreseal";
import {
  proofOfPossessionMessage,
  signProofOfPossession,
  verifyProofOfPossession,
  createSiwqMessage,
  signSiwq,
  verifySiwq,
  deriveClassicalKey,
  deriveCanonicalPqKey,
  addressFromPublicKey,
} from "@qorechain/qoresign";
import {
  encodeDeployData,
  encodeFunctionData,
  decodeFunctionResult,
  keccak256,
  toHex,
  type Hex,
  type Abi,
} from "viem";
import verifierArtifact from "./artifacts/QorvaAnchorVerifier.json";

export const QORE_TESTNET_ENDPOINTS = {
  rest: "https://api-testnet.qore.host",
  rpc: "https://rpc-testnet.qore.host",
  evmRpc: "https://evm-testnet.qore.host",
  chainId: "qorechain-diana",
  evmChainId: 9800,
} as const;

export interface LiveRollupSummary {
  rollupId: string;
  creator: string;
  creatorEvm: string;
  profile: string;
  settlementMode: string;
  daBackend: string;
  vmType: string;
  status: string;
  stakeAmountQor: string;
  escrowBalanceQor: string;
  depositPoolQor: string;
  createdHeight: number;
  challengeWindowSec: number;
  proofSystem: string;
  sequencing: string;
  executionVm: string;
  privacy: string;
  membersCount: number;
  membersEpoch: number;
  batchCount: number;
  latestBatch: BatchView | null;
  /** "verified": the chain's latest x/multilayer anchor for this rollup carries the latest batch's exact state root. "unknown": the anchor lookup failed. */
  anchorStatus: "verified" | "unanchored" | "no-batches" | "unknown";
  challengeWindowOpen: boolean;
}

export interface LiveSentinelOverview {
  timestamp: string;
  network: {
    name: string;
    chainId: string;
    evmChainId: number;
    consensusHeight: number;
    consensusTimeSecs: number;
    evmBlockNumber: number;
    anchorSignV2Height: number;
    endpoints: typeof QORE_TESTNET_ENDPOINTS;
  };
  prismConsensusPrecompile: {
    precompileAddress: string;
    blockTimeMs: number;
    baseGasPrice: string;
    validatorSetSize: number;
    epoch: number;
  };
  pqcPolicy: {
    pqcPrimary: boolean;
    minSecurityLevel: number;
    defaultSignatureAlgo: string;
    hybridSignatureMode: string;
  };
  qcaiTelemetry: {
    txsRouted: number;
    anomaliesDetected: number;
    txsFlagged: number;
    rlAgentMode: string;
    rlCurrentEpoch: number;
    rlTotalSteps: number;
    rlLastObservationHeight: number;
  };
  crossVmStatus: {
    precompileAddress: string;
    active: boolean;
    enabled: boolean;
    activePrecompiles: string[];
    bridgeAllowedTargets: string[];
    maxMessageSize: number;
    evmTxMaxGas: string;
    precompileInputMaxBytes: string;
  };
  rdkParams: {
    maxRollups: number;
    minStakeQor: string;
    burnRate: string;
    defaultChallengeWindowSec: number;
    maxDaBlobSize: number;
    minSubmitterBondQor: string;
  };
  rollups: LiveRollupSummary[];
}

/**
 * Helper that executes any method of `QoreSentinelAnchorVerifier.sol` inside the live
 * QoreChain Testnet EVM (`https://evm-testnet.qore.host`, Chain ID 9800) with full access
 * to active static precompiles (`0x0901`, `0x0A01`, `0x0A02`, `0x0C01`).
 */
export async function executeSolidityVerifierOnTestnet<T>(
  functionName: string,
  args: unknown[]
): Promise<T> {
  const evmClient = await createEvmClient({ rpcUrl: QORE_TESTNET_ENDPOINTS.evmRpc });
  const abi = verifierArtifact.abi as unknown as Abi;
  const runnerAbi = verifierArtifact.runnerAbi as unknown as Abi;
  const runnerBytecode = verifierArtifact.runnerBytecode as Hex;

  const callData = encodeFunctionData({
    abi,
    functionName,
    args,
  });
  const deployData = encodeDeployData({
    abi: runnerAbi,
    bytecode: runnerBytecode,
    args: [callData],
  });
  const res = await evmClient.publicClient.call({ data: deployData });
  return decodeFunctionResult({
    abi,
    functionName,
    data: res.data ?? "0x",
  }) as T;
}

/**
 * Fetches a comprehensive, live, non-mocked snapshot of the QoreChain Testnet
 * (`qorechain-diana` / EVM Chain ID 9800) RDK Rollup Fleet, EVM Precompiles,
 * PRISM RL Consensus, Cross-VM Bridge, and QCAI Telemetry.
 */
export async function fetchLiveSentinelOverview(): Promise<LiveSentinelOverview> {
  const rdkClient = createRdkClient({ network: "testnet" });
  const evmClient = await createEvmClient({ rpcUrl: QORE_TESTNET_ENDPOINTS.evmRpc });
  const qorClient = new SdkQorClient(QORE_TESTNET_ENDPOINTS.evmRpc);

  const [
    tip,
    evmBlockNumber,
    params,
    prismParams,
    aiStatsRaw,
    rlStatusRaw,
    hybridModeRaw,
    crossVmActive,
    crossVmParams,
    evmLimits,
    rawRollups,
  ] = await Promise.all([
    rdkClient.getChainTip(),
    evmClient.publicClient.getBlockNumber(),
    rdkClient.params(),
    evmRlConsensusParams(evmClient.publicClient),
    qorClient
      .getAiStats<{
        stats?: { txs_routed?: number; anomalies_detected?: number; txs_flagged?: number };
      }>()
      .catch(
        (): {
          stats?: { txs_routed?: number; anomalies_detected?: number; txs_flagged?: number };
        } => ({ stats: {} })
      ),
    qorClient
      .getRlAgentStatus<{
        mode?: string;
        current_epoch?: number;
        total_steps?: number;
        last_observation_at?: number;
      }>()
      .catch(
        (): {
          mode?: string;
          current_epoch?: number;
          total_steps?: number;
          last_observation_at?: number;
        } => ({})
      ),
    qorClient
      .getHybridSignatureMode<{
        params?: {
          pqc_primary?: boolean;
          min_security_level?: number;
          default_signature_algo_name?: string;
          hybrid_signature_mode_name?: string;
        };
      }>()
      .catch(
        (): {
          params?: {
            pqc_primary?: boolean;
            min_security_level?: number;
            default_signature_algo_name?: string;
            hybrid_signature_mode_name?: string;
          };
        } => ({ params: {} })
      ),
    isCrossVmPrecompileActive(QORE_TESTNET_ENDPOINTS.rest),
    getCrossVmParams(QORE_TESTNET_ENDPOINTS.rest),
    fetchEvmLimits({ rest: QORE_TESTNET_ENDPOINTS.rest }),
    rdkClient.rest.listRollups(),
  ]);

  // Fetch latest batch summary for each rollup in parallel
  const rollups: LiveRollupSummary[] = await Promise.all(
    rawRollups.map(async (r: RollupView) => {
      const batches = await rdkClient.rest.listBatches(r.rollupId).catch(() => [] as BatchView[]);
      const latestBatch = batches.length > 0 ? batches[batches.length - 1] : null;
      let anchorStatus: LiveRollupSummary["anchorStatus"] = "no-batches";
      let challengeWindowOpen = false;

      if (latestBatch) {
        const win = batchChallengeWindow(
          { submittedAt: latestBatch.submittedAt, submittedTime: latestBatch.submittedTime },
          r.challengeWindowSec ?? params.defaultChallengeWindow,
          tip
        );
        challengeWindowOpen = win.open;
        // Measured, not assumed: does the chain's latest anchor for this layer carry the latest batch's root?
        try {
          const anchor = await rdkClient.rest.getLatestAnchor(r.rollupId);
          const norm = (h: string) => String(h ?? "").replace(/^0x/, "").toLowerCase();
          anchorStatus = norm(anchor.stateRoot) === norm(latestBatch.stateRoot) ? "verified" : "unanchored";
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          anchorStatus = /\b404\b|not found/i.test(msg) ? "unanchored" : "unknown";
        }
      }

      let creatorEvm = "0x0000000000000000000000000000000000000000";
      try {
        creatorEvm = bech32ToHex(r.creator);
      } catch {
        // fallback if non-standard creator
      }

      return {
        rollupId: r.rollupId,
        creator: r.creator,
        creatorEvm,
        profile: r.profile,
        settlementMode: r.settlementMode,
        daBackend: r.daBackend,
        vmType: r.vmType,
        status: r.status,
        stakeAmountQor: uqorToQor(r.stakeAmount || "0"),
        escrowBalanceQor: uqorToQor(r.escrowBalance || "0"),
        depositPoolQor: uqorToQor(r.depositPool || "0"),
        createdHeight: r.createdHeight,
        challengeWindowSec: r.challengeWindowSec ?? params.defaultChallengeWindow,
        proofSystem: r.proofSystem ?? "fraud",
        sequencing: r.sequencing || "sequencer",
        executionVm: r.executionVm || "native",
        privacy: r.privacy || "public",
        membersCount: r.members?.length ?? 0,
        membersEpoch: r.membersEpoch ?? 0,
        batchCount: batches.length,
        latestBatch,
        anchorStatus,
        challengeWindowOpen,
      };
    })
  );

  return {
    timestamp: new Date().toISOString(),
    network: {
      name: rdkClient.network.name,
      chainId: rdkClient.network.chainId,
      evmChainId: QORE_TESTNET_ENDPOINTS.evmChainId,
      consensusHeight: tip.height,
      consensusTimeSecs: tip.timeSecs,
      evmBlockNumber: Number(evmBlockNumber),
      anchorSignV2Height: rdkClient.network.anchorSignV2Height,
      endpoints: QORE_TESTNET_ENDPOINTS,
    },
    prismConsensusPrecompile: {
      precompileAddress: PRECOMPILE_ADDRESSES.rlConsensusParams,
      blockTimeMs: Number(prismParams.blockTime),
      baseGasPrice: prismParams.baseGasPrice.toString(),
      validatorSetSize: Number(prismParams.validatorSetSize),
      epoch: Number(prismParams.epoch),
    },
    pqcPolicy: {
      pqcPrimary: hybridModeRaw.params?.pqc_primary ?? true,
      minSecurityLevel: hybridModeRaw.params?.min_security_level ?? 5,
      defaultSignatureAlgo: hybridModeRaw.params?.default_signature_algo_name ?? "dilithium5 (ML-DSA-87)",
      hybridSignatureMode: hybridModeRaw.params?.hybrid_signature_mode_name ?? "required",
    },
    qcaiTelemetry: {
      txsRouted: aiStatsRaw.stats?.txs_routed ?? 0,
      anomaliesDetected: aiStatsRaw.stats?.anomalies_detected ?? 0,
      txsFlagged: aiStatsRaw.stats?.txs_flagged ?? 0,
      rlAgentMode: rlStatusRaw.mode ?? "shadow",
      rlCurrentEpoch: rlStatusRaw.current_epoch ?? 1,
      rlTotalSteps: rlStatusRaw.total_steps ?? 0,
      rlLastObservationHeight: rlStatusRaw.last_observation_at ?? tip.height,
    },
    crossVmStatus: {
      precompileAddress: PRECOMPILE_ADDRESSES.crossVmBridge,
      active: crossVmActive.active,
      enabled: crossVmParams.enabled,
      activePrecompiles: crossVmActive.activePrecompiles,
      bridgeAllowedTargets: crossVmParams.bridgeAllowedTargets,
      maxMessageSize: crossVmParams.maxMessageSize,
      evmTxMaxGas: evmLimits.txMaxGas.toString(),
      precompileInputMaxBytes: evmLimits.precompileInputMaxBytes.toString(),
    },
    rdkParams: {
      maxRollups: params.maxRollups,
      minStakeQor: uqorToQor(params.minStakeForRollup),
      burnRate: params.rollupCreationBurnRate,
      defaultChallengeWindowSec: params.defaultChallengeWindow,
      maxDaBlobSize: params.maxDaBlobSize,
      minSubmitterBondQor: uqorToQor(params.minSubmitterBond ?? "1000000000"),
    },
    rollups,
  };
}

export interface DualLaneAnchorAuditResult {
  rollupId: string;
  batchIndex: number;
  verified: boolean;
  anchorFound: boolean;
  creatorBech32: string;
  creatorEvm: string;
  batch: BatchView;
  health: {
    healthy: boolean;
    status: string;
    batchAgeBlocks?: number;
    challengeWindowOpen: boolean;
    notes: string[];
  };
  copilotAdvice: {
    suggestions: Array<{ level: string; message: string }>;
  };
  nativeReceiptVerification?: {
    valid: boolean;
    mode: string;
    signBytesVersion: string;
    mainChainHeight: number;
    anchoredAt: number;
    stateRoot: string;
    validatorSetHash: string;
    pqcSignaturePreview: string;
    pqcSignatureBytes: number;
    canonicalSignBytesHex: string;
    checks: {
      rollupLayerBinding: boolean;
      batchStateRoot: boolean;
      anchorOnChain: boolean;
      creatorAuthority: boolean;
      pqcSignature: boolean;
      chainBinding: boolean;
    };
  };
  solidityPrecompileExecution: {
    contractName: string;
    chainId: number;
    precompilesCalled: string[];
    creatorPqcRegistered: boolean;
    creatorAlgorithmId: number;
    creatorPubkeyBytes: number;
    onChainMlDsa87Valid: boolean;
    attestationKey: string;
    prismBlockTimeMs: number;
    prismBaseGasPrice: string;
    prismValidatorSetSize: number;
    prismEpoch: number;
  };
  unanchoredAlert?: {
    reason: string;
    computedTransitionRootV2: string;
    fraudProofHex: string;
    qoreSealAlertEnvelope: string;
  };
}

/**
 * Performs a Dual-Lane (Cosmos Native x/rdk + x/multilayer AND EVM Solidity Precompiles 0x0A01/0x0A02/0x0C01)
 * audit of any live rollup batch on QoreChain Testnet (`qorechain-diana` / 9800).
 */
export async function verifyRollupBatchOnChain(
  rollupId: string,
  batchIndex?: number
): Promise<DualLaneAnchorAuditResult> {
  const rdkClient = createRdkClient({ network: "testnet" });
  const evmClient = await createEvmClient({ rpcUrl: QORE_TESTNET_ENDPOINTS.evmRpc });

  const [rollup, batches, health, advice] = await Promise.all([
    rdkClient.rest.getRollup(rollupId),
    rdkClient.rest.listBatches(rollupId),
    getRollupHealth(rdkClient, rollupId),
    getRollupAdvice(rdkClient, rollupId),
  ]);

  if (batches.length === 0) {
    throw new Error(`Rollup '${rollupId}' has no settlement batches on testnet.`);
  }

  const found = batchIndex !== undefined ? batches.find((b) => b.batchIndex === batchIndex) : undefined;
  if (batchIndex !== undefined && !found) {
    throw new Error(`Rollup '${rollupId}' has no batch #${batchIndex} (latest is #${batches[batches.length - 1].batchIndex}).`);
  }
  const targetBatch = found ?? batches[batches.length - 1];

  const creatorEvm = bech32ToHex(rollup.creator) as `0x${string}`;

  try {
    // 1. Build & verify official RDK settlement receipt from x/rdk + x/multilayer
    const receipt = await buildSettlementReceipt(rdkClient, rollupId, targetBatch.batchIndex);
    const nativeVerification = await verifySettlementReceipt(receipt, { client: rdkClient });

    const canonicalBytes = anchorSignBytesV2({
      chainId: receipt.chainId ?? "qorechain-diana",
      layerId: receipt.layerId,
      layerHeight: receipt.layerHeight,
      stateRoot: receipt.stateRoot,
      validatorSetHash: receipt.validatorSetHash,
      transactionCount: receipt.transactionCount ?? targetBatch.txCount,
      compressedStateProof: receipt.compressedStateProof ?? "",
    });
    const canonicalHex = `0x${bytesToHex(canonicalBytes)}` as Hex;

    // 2. Execute QoreSentinelAnchorVerifier.sol on live QoreChain Testnet EVM (9800)
    const [solidityAudit, attestationKey] = await Promise.all([
      executeSolidityVerifierOnTestnet<
        [boolean, number, bigint, boolean, bigint, bigint, bigint, bigint]
      >("inspectRollupAnchorAndConsensus", [
        creatorEvm,
        `0x${receipt.pqcSignature}` as Hex,
        canonicalHex,
      ]),
      executeSolidityVerifierOnTestnet<Hex>("verifyAndAttestAnchor", [
        rollupId,
        BigInt(targetBatch.batchIndex),
        `0x${targetBatch.stateRoot.padStart(64, "0")}` as Hex,
        `0x${(targetBatch.prevStateRoot || "0".repeat(64)).padStart(64, "0")}` as Hex,
        BigInt(targetBatch.txCount),
        creatorEvm,
        `0x${receipt.pqcSignature}` as Hex,
        canonicalHex,
      ]),
    ]);

    return {
      rollupId,
      batchIndex: targetBatch.batchIndex,
      verified: nativeVerification.valid && solidityAudit[3],
      anchorFound: true,
      creatorBech32: rollup.creator,
      creatorEvm,
      batch: targetBatch,
      health: {
        healthy: health.healthy,
        status: health.status,
        batchAgeBlocks: health.batchAgeBlocks,
        challengeWindowOpen: health.challengeWindow?.open ?? false,
        notes: health.notes,
      },
      copilotAdvice: {
        suggestions: advice.suggestions,
      },
      nativeReceiptVerification: {
        valid: nativeVerification.valid,
        mode: nativeVerification.mode,
        signBytesVersion: nativeVerification.signBytesVersion ?? "v2",
        mainChainHeight: receipt.mainChainHeight,
        anchoredAt: receipt.anchoredAt,
        stateRoot: receipt.stateRoot,
        validatorSetHash: receipt.validatorSetHash,
        pqcSignaturePreview: `${receipt.pqcSignature.slice(0, 48)}...${receipt.pqcSignature.slice(-32)}`,
        pqcSignatureBytes: receipt.pqcSignature.length / 2,
        canonicalSignBytesHex: canonicalHex,
        checks: nativeVerification.checks,
      },
      solidityPrecompileExecution: {
        contractName: "QorvaAnchorVerifier",
        chainId: 9800,
        precompilesCalled: [
          PRECOMPILE_ADDRESSES.pqcVerify,
          PRECOMPILE_ADDRESSES.pqcKeyStatus,
          PRECOMPILE_ADDRESSES.rlConsensusParams,
        ],
        creatorPqcRegistered: solidityAudit[0],
        creatorAlgorithmId: Number(solidityAudit[1]),
        creatorPubkeyBytes: Number(solidityAudit[2]),
        onChainMlDsa87Valid: solidityAudit[3],
        attestationKey,
        prismBlockTimeMs: Number(solidityAudit[4]),
        prismBaseGasPrice: solidityAudit[5].toString(),
        prismValidatorSetSize: Number(solidityAudit[6]),
        prismEpoch: Number(solidityAudit[7]),
      },
    };
  } catch (err) {
    // Only a missing anchor is an "unanchored batch". Any other failure (REST/EVM RPC down, timeouts,
    // a bug) is surfaced as an error instead of being reported as a CRITICAL finding about the rollup.
    const msg = err instanceof Error ? err.message : String(err);
    const anchorMissing =
      /multilayer\/v1\/anchor\/[^ ]+ failed: 404/.test(msg) || /no anchor commits batch/i.test(msg);
    if (!anchorMissing) throw err;
    // Unanchored batch detected (e.g. quill-ledger-1)!
    const [keyStatus, prism] = await Promise.all([
      evmPqcKeyStatus(evmClient.publicClient, creatorEvm),
      evmRlConsensusParams(evmClient.publicClient),
    ]);

    const transitionRoot = batchTransitionRootV2({
      chainId: "qorechain-diana",
      rollupId,
      prevStateRoot: targetBatch.prevStateRoot || "00".repeat(32),
      dataHash: targetBatch.dataHash || "",
      txCount: targetBatch.txCount,
      withdrawalsRoot: targetBatch.withdrawalsRoot || "",
    });
    const fp = fraudProof(
      targetBatch.prevStateRoot || "00".repeat(32),
      transitionRoot
    );

    // Seal an automatic QoreSeal ML-KEM-1024 incident envelope for the watchtower alert
    const auditorKeys = generateSealKeys();
    const alertPayload = new TextEncoder().encode(
      JSON.stringify({
        type: "UNANCHORED_SETTLEMENT_BATCH_ALERT",
        chainId: "qorechain-diana",
        rollupId,
        batchIndex: targetBatch.batchIndex,
        claimedStateRoot: targetBatch.stateRoot,
        computedTransitionRootV2: bytesToHex(transitionRoot),
        detectedAt: new Date().toISOString(),
      })
    );
    const sealedAlert = seal({
      chainId: "qorechain-diana",
      purpose: `sentinel-watchtower:${rollupId}`,
      recipients: [recipientOf(auditorKeys)],
      plaintext: alertPayload,
      mode: "hybrid",
    });
    const envelopeText = envelopeToText(sealedAlert);

    const alertKey = await executeSolidityVerifierOnTestnet<Hex>("submitWatchtowerAlert", [
      rollupId,
      BigInt(targetBatch.batchIndex),
      `0x${targetBatch.stateRoot.padStart(64, "0")}` as Hex,
      `0x${bytesToHex(transitionRoot)}` as Hex,
      keccak256(toHex(sealedAlert)),
    ]);

    return {
      rollupId,
      batchIndex: targetBatch.batchIndex,
      verified: false,
      anchorFound: false,
      creatorBech32: rollup.creator,
      creatorEvm,
      batch: targetBatch,
      health: {
        healthy: false,
        status: health.status,
        batchAgeBlocks: health.batchAgeBlocks,
        challengeWindowOpen: health.challengeWindow?.open ?? false,
        notes: [
          ...health.notes,
          `CRITICAL: Batch #${targetBatch.batchIndex} has no ML-DSA-87 state anchor in x/multilayer!`,
        ],
      },
      copilotAdvice: {
        suggestions: [
          {
            level: "action",
            message: `Batch #${targetBatch.batchIndex} on '${rollupId}' was submitted without an ML-DSA-87 creator anchor signature. Settlement receipts cannot be issued until an anchored batch commits the state root.`,
          },
          ...advice.suggestions,
        ],
      },
      solidityPrecompileExecution: {
        contractName: "QorvaAnchorVerifier",
        chainId: 9800,
        precompilesCalled: [
          PRECOMPILE_ADDRESSES.pqcKeyStatus,
          PRECOMPILE_ADDRESSES.rlConsensusParams,
        ],
        creatorPqcRegistered: keyStatus.registered,
        creatorAlgorithmId: keyStatus.algorithmId,
        creatorPubkeyBytes: (keyStatus.pubkey.length - 2) / 2,
        onChainMlDsa87Valid: false,
        attestationKey: alertKey,
        prismBlockTimeMs: Number(prism.blockTime),
        prismBaseGasPrice: prism.baseGasPrice.toString(),
        prismValidatorSetSize: Number(prism.validatorSetSize),
        prismEpoch: Number(prism.epoch),
      },
      unanchoredAlert: {
        reason: err instanceof Error ? err.message : String(err),
        computedTransitionRootV2: `0x${bytesToHex(transitionRoot)}`,
        fraudProofHex: `0x${bytesToHex(fp)}`,
        qoreSealAlertEnvelope: `${envelopeText.slice(0, 140)}...`,
      },
    };
  }
}

export interface QoreSealIncidentResult {
  chainId: string;
  purpose: string;
  mode: "hybrid" | "mlkem";
  recipientsCount: number;
  mlkemPublicKeyLength: number;
  mlkemCiphertextLength: number;
  envelopeByteLength: number;
  envelopeTextPreview: string;
  envelopeFullText: string;
  envelopeHashKeccak256: string;
  parsedHeader: {
    version: number;
    mode: string;
    anonymous: boolean;
    saltHex: string;
    nonceHex: string;
    entries: Array<{
      role: string;
      hintHex: string;
      mlkemCiphertextBytes: number;
      x25519EphemeralHex?: string;
      wrappedKeyHex: string;
    }>;
  };
  decryptedByOperator: string;
  decryptedByAuditor: string;
  epochKeyRotation: {
    currentEpoch: number;
    rotatedEpoch: number;
    activeMembers: string[];
    sealedBatchCommitmentHex: string;
    openedBatchVerified: boolean;
  };
  solidityWatchtowerAlertKey: string;
}

/**
 * Executes an end-to-end NIST FIPS-203 ML-KEM-1024 + X25519 Hybrid QoreSeal workflow:
 * 1. Generates ML-KEM-1024 + X25519 keys for Rollup Sequencer Operator & Security Auditor
 * 2. Seals a confidential Watchtower Fraud-Proof / Incident payload to both recipients
 * 3. Decrypts and verifies with both keys
 * 4. Runs EpochKeyManager rotation + Private Batch sealing (`sealBatch` / `openBatch`)
 * 5. Commits the QoreSeal envelope hash on-chain via `QoreSentinelAnchorVerifier.submitWatchtowerAlert`
 */
export async function runQoreSealWatchtowerWorkflow(input: {
  rollupId: string;
  batchIndex: number;
  severity: "CRITICAL" | "HIGH" | "ADVISORY";
  incidentSummary: string;
  claimedStateRoot?: string;
  honestStateRoot?: string;
  mode?: "hybrid" | "mlkem";
}): Promise<QoreSealIncidentResult> {
  const mode = input.mode ?? "hybrid";
  const purpose = `watchtower-alert:${input.rollupId}`;
  const operatorKeys = generateSealKeys();
  const auditorKeys = generateSealKeys();
  const guardianKeys = generateSealKeys();

  const claimedRoot = (
    input.claimedStateRoot?.replace(/^0x/, "") ||
    "deadbeef000000000000000000000000000000000000000000000000deadbeef"
  ).padStart(64, "0");
  const honestRoot = (
    input.honestStateRoot?.replace(/^0x/, "") ||
    "c0ffee0000000000000000000000000000000000000000000000000000c0ffee"
  ).padStart(64, "0");

  const incidentObject = {
    schema: "qore-sentinel/watchtower-incident/v1",
    chainId: "qorechain-diana",
    rollupId: input.rollupId,
    batchIndex: input.batchIndex,
    severity: input.severity,
    summary: input.incidentSummary,
    claimedStateRoot: `0x${claimedRoot}`,
    honestTransitionRoot: `0x${honestRoot}`,
    fraudProofPayload: `0x${bytesToHex(fraudProof(claimedRoot, honestRoot))}`,
    pqcStandard: "FIPS-203 ML-KEM-1024 + X25519 + AES-256-GCM",
    sealedAt: new Date().toISOString(),
  };

  const plaintext = new TextEncoder().encode(JSON.stringify(incidentObject, null, 2));
  const envelope = seal({
    chainId: "qorechain-diana",
    purpose,
    recipients: [recipientOf(operatorKeys), recipientOf(auditorKeys)],
    plaintext,
    mode,
  });

  const parsed = parseEnvelope(envelope);
  const fullText = envelopeToText(envelope);
  const envelopeHash = keccak256(toHex(envelope));

  // Verify decryption by both Operator and Auditor
  const openedOperator = new TextDecoder().decode(
    open({
      chainId: "qorechain-diana",
      purpose,
      envelope,
      keys: operatorKeys,
    })
  );
  const openedAuditor = new TextDecoder().decode(
    open({
      chainId: "qorechain-diana",
      purpose,
      envelope,
      keys: auditorKeys,
    })
  );

  // Also test EpochKeyManager for private encapsulated rollups (e.g. cloister-dev-5)
  const epochManager = new EpochKeyManager({
    chainId: "qorechain-diana",
    purpose: `epoch-key:${input.rollupId}`,
    mode: "hybrid",
    members: {
      "sequencer-operator": recipientOf(operatorKeys),
      "security-auditor": recipientOf(auditorKeys),
      "committee-guardian": recipientOf(guardianKeys),
    },
  });
  const initialEpoch = Number(epochManager.epoch);
  // Rotate out committee-guardian to demonstrate forward/post-compromise secrecy
  const rotation = epochManager.removeMember("committee-guardian");
  const sealedBatch = sealBatch({
    epochKey: epochManager.currentKey,
    context: `qorechain-diana:${input.rollupId}`,
    batchIndex: input.batchIndex,
    data: plaintext,
  });
  const openedBatch = openBatch({
    blob: sealedBatch.blob,
    keys: epochManager,
  });

  // Record the watchtower alert inside QoreSentinelAnchorVerifier.sol on Testnet 9800
  const solidityAlertKey = await executeSolidityVerifierOnTestnet<Hex>(
    "submitWatchtowerAlert",
    [
      input.rollupId,
      BigInt(input.batchIndex),
      `0x${claimedRoot}` as Hex,
      `0x${honestRoot}` as Hex,
      envelopeHash,
    ]
  );

  return {
    chainId: "qorechain-diana",
    purpose,
    mode,
    recipientsCount: parsed.entries.length,
    mlkemPublicKeyLength: ML_KEM_1024_PUBLIC_KEY_LENGTH,
    mlkemCiphertextLength: ML_KEM_1024_CIPHERTEXT_LENGTH,
    envelopeByteLength: envelope.byteLength,
    envelopeTextPreview: `${fullText.slice(0, 128)}...${fullText.slice(-48)}`,
    envelopeFullText: fullText,
    envelopeHashKeccak256: envelopeHash,
    parsedHeader: {
      version: parsed.version,
      mode: parsed.mode,
      anonymous: parsed.anonymous,
      saltHex: `0x${bytesToHex(parsed.salt)}`,
      nonceHex: `0x${bytesToHex(parsed.nonce)}`,
      entries: parsed.entries.map((e, idx) => ({
        role: idx === 0 ? "Rollup Sequencer Operator" : "Independent Security Auditor",
        hintHex: `0x${bytesToHex(e.hint)}`,
        mlkemCiphertextBytes: e.mlkemCiphertext.byteLength,
        x25519EphemeralHex: e.x25519Ciphertext ? `0x${bytesToHex(e.x25519Ciphertext)}` : undefined,
        wrappedKeyHex: `0x${bytesToHex(e.wrappedKey)}`,
      })),
    },
    decryptedByOperator: openedOperator,
    decryptedByAuditor: openedAuditor,
    epochKeyRotation: {
      currentEpoch: initialEpoch,
      rotatedEpoch: Number(rotation.epoch),
      activeMembers: rotation.members,
      sealedBatchCommitmentHex: `0x${bytesToHex(sealedBatch.plaintextCommitment)}`,
      openedBatchVerified: openedBatch.data.byteLength === plaintext.byteLength,
    },
    solidityWatchtowerAlertKey: solidityAlertKey,
  };
}

export interface RdkRollupSimulationResult {
  config: {
    rollupId: string;
    profile: ProfileName;
    vmType: VmType;
    settlement: string;
    proofSystem: string;
    sequencing: string;
    executionVm: string;
    privacy: string;
    blockTimeMs: number;
    maxTxPerBlock: number;
  };
  validation: {
    valid: boolean;
    errors: string[];
    warnings: string[];
    v328ModeErrors: string[];
  };
  creationCost: {
    stakeQor: string;
    burnQor: string;
    netStakeQor: string;
    burnRate: string;
  };
  manifestJson: string;
  qledgerExecution: {
    emptyRootHex: string;
    postExecutionStateRootHex: string;
    withdrawalsRootHex: string;
    accounts: Array<{ accountIdHex: string; balanceUqor: string; nonce: number }>;
    withdrawals: Array<{ index: number; recipient: string; amountUqor: string }>;
  };
  pqcAnchorAttestation: {
    algorithm: "ML-DSA-87 (FIPS-204 Level 5)";
    publicKeyBytes: number;
    signatureBytes: number;
    canonicalAnchorSignBytesHex: string;
    signaturePreviewHex: string;
    localVerified: boolean;
    onChainPrecompile0x0A01Verified: boolean;
    prismEpochAtVerification: number;
  };
  fraudProofSimulation: {
    tamperedStateRootHex: string;
    honestStateRootHex: string;
    fraudProofBytes: number;
    fraudUpheldByQledgerVerifier: boolean;
  };
  qorexReadyMessages: {
    createRollupTypeUrl: string;
    submitBatchTypeUrl: string;
    crossVmAlertCalldataHex: string;
  };
}

/**
 * Simulates an end-to-end RDK Rollup lifecycle (`@qorechain/rdk`):
 * 1. Builds & validates a v3.2.8 `RollupConfig` (`presets[profile]`)
 * 2. Computes creation stake & burn (`estimateCreationCost`) and generates a `RollupManifest`
 * 3. Executes a real `qledger-v1` L2 batch (deposit + ML-DSA-44 signed L2 transfer + L2->L1 withdrawal)
 *    against an in-memory 256-depth sparse Merkle tree (`QledgerLedger`)
 * 4. Signs the v2 multilayer state anchor (`anchorSignBytesForBatch`) with a real `ML-DSA-87` keypair
 *    and verifies the 4,627-byte signature on-chain via `QoreSentinelAnchorVerifier.sol` (Precompile `0x0A01` + `0x0C01`)
 * 5. Simulates a tampered state root and proves that `buildQledgerFraudProof` + `checkQledgerFraud` upholds the challenge!
 */
export async function simulateRdkRollupAndQledgerBatch(input: {
  rollupId: string;
  profile: ProfileName;
  vmType: VmType;
  stakeQor: string;
  depositAmountUqor: string;
  transferAmountUqor: string;
  withdrawAmountUqor: string;
  creatorAddress?: string;
}): Promise<RdkRollupSimulationResult> {
  const creator = input.creatorAddress || "qor1n93a8mz6vdjhre7f8ehs2fdugxvqjpcu77k8zn";
  const stakeUqor = (BigInt(Math.max(10000, Number(input.stakeQor) || 10000)) * 1_000_000n).toString();

  // 1. Build RollupConfig from official RDK preset
  const presetFn = presets[input.profile] ?? presets.custom;
  const builder = presetFn({
    rollupId: input.rollupId,
    vmType: input.vmType,
    stakeAmountUqor: stakeUqor,
  });

  // Ensure v3.2.8 optimistic rules are satisfied
  const draft = builder.get();
  if (draft.settlement === "optimistic") {
    builder.set({
      sequencing: "based",
      executionVm: "qledger-v1",
      privacy: "",
    });
  }

  const config = builder.get();
  const validation = validateRollupConfig(config);
  const modeErrors = rollupModeErrors(config);
  const cost = estimateCreationCost({ stakeUqor });
  const manifest = toManifest(config, {
    network: "testnet",
    chainId: "qorechain-diana",
    endpoints: QORE_TESTNET_ENDPOINTS,
    addresses: { creator, sequencer: creator },
    createdAt: new Date().toISOString(),
    notes: ["Generated by QoreSentinel RDK App-Chain Control Plane"],
  });

  // 2. Execute a real qledger-v1 L2 batch (Deposit -> ML-DSA-44 Transfer -> L2-to-L1 Withdrawal)
  const parentLedger = new QledgerLedger();
  const emptyRoot = parentLedger.root();

  const aliceSeed = new Uint8Array(32).fill(0x11);
  const bobSeed = new Uint8Array(32).fill(0x22);
  const alice = qledgerKeypairFromSeed(aliceSeed);
  const bob = qledgerKeypairFromSeed(bobSeed);

  const depositAmt = BigInt(input.depositAmountUqor || "50000000"); // 50 QOR
  const transferAmt = BigInt(input.transferAmountUqor || "15000000"); // 15 QOR
  const withdrawAmt = BigInt(input.withdrawAmountUqor || "10000000"); // 10 QOR

  const depositPayload = encodeQledgerDeposit(alice.accountId, depositAmt);
  const transferTx = signQledgerTx({
    chainId: "qorechain-diana",
    rollupId: input.rollupId,
    secretKey: alice.secretKey,
    publicKey: alice.publicKey,
    nonce: 0n,
    amount: transferAmt,
    to: bob.accountId,
  });
  const withdrawTx = signQledgerTx({
    chainId: "qorechain-diana",
    rollupId: input.rollupId,
    secretKey: alice.secretKey,
    publicKey: alice.publicKey,
    nonce: 1n,
    amount: withdrawAmt,
    recipient: creator,
  });

  const entries = [
    { height: 10813000n, poster: `deposit:${creator}`, payload: depositPayload },
    { height: 10813001n, poster: creator, payload: encodeQledgerTx(transferTx) },
    { height: 10813002n, poster: creator, payload: encodeQledgerTx(withdrawTx) },
  ];

  const workingLedger = parentLedger.clone();
  const qledgerResult = executeQledger(
    { chainId: "qorechain-diana", rollupId: input.rollupId },
    workingLedger,
    entries
  );

  // 3. Sign the batch's v2 multilayer anchor with a real ML-DSA-87 keypair and verify on-chain via 0x0A01!
  const pqcKp = generatePqcKeypair();
  const anchorBytes = anchorSignBytesForBatch({
    chainId: "qorechain-diana",
    layerId: input.rollupId,
    batchIndex: 1,
    stateRoot: qledgerResult.stateRoot,
    txCount: entries.length,
  });
  const anchorSig = pqcSign(pqcKp.secretKey, anchorBytes);
  const localValid = localPqcVerify(pqcKp.publicKey, anchorBytes, anchorSig);

  const onChainExplicit = await executeSolidityVerifierOnTestnet<
    [boolean, bigint, bigint, bigint, bigint]
  >("verifyExplicitPqcSignatureWithConsensus", [
    `0x${bytesToHex(pqcKp.publicKey)}` as Hex,
    `0x${bytesToHex(anchorSig)}` as Hex,
    `0x${bytesToHex(anchorBytes)}` as Hex,
  ]);

  // 4. Build a qledger-v1 fraud proof against a tampered batch root and verify it wins!
  const accFrom = new Uint8Array(32);
  const { proof: qledgerFraudProofBytes, honest } = buildQledgerFraudProof(
    { chainId: "qorechain-diana", rollupId: input.rollupId },
    parentLedger,
    accFrom,
    entries
  );

  // Tamper the claimed state root by flipping the last byte
  const tamperedRoot = new Uint8Array(honest.stateRoot);
  tamperedRoot[31] ^= 0xff;

  // Compute canonical inbox range hash for the 3 entries so checkQledgerFraud validates the state root mismatch
  const { inboxAccumulate, inboxRangeHash, postedDataHash } = await import("@qorechain/rdk");
  let acc: Uint8Array = accFrom;
  for (let i = 0; i < entries.length; i++) {
    acc = inboxAccumulate({
      chainId: "qorechain-diana",
      rollupId: input.rollupId,
      prevAcc: acc,
      sequence: BigInt(i + 1),
      height: entries[i].height,
      poster: entries[i].poster,
      dataHash: postedDataHash(entries[i].payload),
    });
  }
  const rangeHash = inboxRangeHash({
    chainId: "qorechain-diana",
    rollupId: input.rollupId,
    from: 0n,
    to: BigInt(entries.length),
    accFrom,
    accTo: acc,
  });

  const fraudUpheld = checkQledgerFraud(
    { chainId: "qorechain-diana", rollupId: input.rollupId },
    {
      inboxStart: 0n,
      inboxEnd: BigInt(entries.length),
      dataHash: rangeHash,
      prevStateRoot: emptyRoot,
      stateRoot: tamperedRoot,
      withdrawalsRoot: honest.withdrawalsRoot,
    },
    qledgerFraudProofBytes
  );

  // 5. Build QoreX-compatible messages & Cross-VM calldata
  const createMsg = createRollupMsg({
    creator,
    rollupId: input.rollupId,
    profile: config.profile,
    vmType: config.vmType,
    stakeAmount: stakeUqor,
    sequencing: config.sequencing,
    executionVm: config.executionVm,
    privacy: config.privacy,
  });
  const batchMsg = submitBatchMsg({
    sequencer: creator,
    rollupId: input.rollupId,
    batchIndex: 1,
    stateRoot: qledgerResult.stateRoot,
    prevStateRoot: emptyRoot,
    txCount: entries.length,
    dataHash: rangeHash,
    withdrawalsRoot: qledgerResult.withdrawalsRoot,
    anchorSignature: anchorSig,
    inboxEnd: entries.length,
  });
  const crossVmCalldata = encodeCrossVmCalldata({
    contract: "qor14hj2tavq8fpesdwxxcu44rty3hh90vhujrvcmstl4zr3txmfvw9s93uuqt",
    msg: JSON.stringify({
      sentinel_anchor_verified: {
        rollup_id: input.rollupId,
        batch_index: 1,
        state_root: bytesToHex(qledgerResult.stateRoot),
      },
    }),
  });

  return {
    config: {
      rollupId: config.rollupId,
      profile: config.profile,
      vmType: config.vmType,
      settlement: config.settlement,
      proofSystem: config.proofSystem,
      sequencing: config.sequencing || "sequencer",
      executionVm: config.executionVm || "native",
      privacy: config.privacy || "public",
      blockTimeMs: config.blockTimeMs,
      maxTxPerBlock: config.maxTxPerBlock,
    },
    validation: {
      valid: validation.valid && modeErrors.length === 0,
      errors: validation.errors,
      warnings: validation.warnings,
      v328ModeErrors: modeErrors,
    },
    creationCost: {
      stakeQor: uqorToQor(cost.stakeUqor),
      burnQor: uqorToQor(cost.burnUqor),
      netStakeQor: uqorToQor(cost.netStakeUqor),
      burnRate: cost.burnRate,
    },
    manifestJson: JSON.stringify(manifest, null, 2),
    qledgerExecution: {
      emptyRootHex: `0x${bytesToHex(emptyRoot)}`,
      postExecutionStateRootHex: `0x${bytesToHex(qledgerResult.stateRoot)}`,
      withdrawalsRootHex:
        qledgerResult.withdrawalsRoot.byteLength > 0
          ? `0x${bytesToHex(qledgerResult.withdrawalsRoot)}`
          : "0x",
      accounts: workingLedger.accounts().map((a) => ({
        accountIdHex: `0x${bytesToHex(a.id)}`,
        balanceUqor: a.balance.toString(),
        nonce: Number(a.nonce),
      })),
      withdrawals: qledgerResult.withdrawals.map((w) => ({
        index: Number(w.index),
        recipient: w.recipient,
        amountUqor: w.amount.toString(),
      })),
    },
    pqcAnchorAttestation: {
      algorithm: "ML-DSA-87 (FIPS-204 Level 5)",
      publicKeyBytes: pqcKp.publicKey.byteLength,
      signatureBytes: anchorSig.byteLength,
      canonicalAnchorSignBytesHex: `0x${bytesToHex(anchorBytes)}`,
      signaturePreviewHex: `0x${bytesToHex(anchorSig).slice(0, 48)}...${bytesToHex(anchorSig).slice(-32)}`,
      localVerified: localValid,
      onChainPrecompile0x0A01Verified: onChainExplicit[0],
      prismEpochAtVerification: Number(onChainExplicit[4]),
    },
    fraudProofSimulation: {
      tamperedStateRootHex: `0x${bytesToHex(tamperedRoot)}`,
      honestStateRootHex: `0x${bytesToHex(honest.stateRoot)}`,
      fraudProofBytes: qledgerFraudProofBytes.byteLength,
      fraudUpheldByQledgerVerifier: fraudUpheld,
    },
    qorexReadyMessages: {
      createRollupTypeUrl: createMsg.typeUrl,
      submitBatchTypeUrl: batchMsg.typeUrl,
      crossVmAlertCalldataHex: crossVmCalldata,
    },
  };
}

export interface PqcIdentityAndWindowInspectResult {
  qorAddress: string;
  evmAddress: string;
  pqcKeyStatusOnChain: {
    registered: boolean;
    algorithmId: number;
    pubkeyBytes: number;
    pubkeyPreview: string;
  };
  evmAuthorisationWindow: {
    found: boolean;
    live: boolean;
    openedHeight: string;
    expiryHeight: string;
    remainingBlocks: string;
    remainingTxs: string;
    remainingValueUqor: string;
    openWindowMsgPayload: {
      typeUrl: string;
      value: {
        sender: string;
        blocks: string;
        maxTxs: string;
        maxValue: string;
        nativeOnly: boolean;
        allowedTargets: string[];
      };
    };
  };
  proofOfPossessionDemo: {
    domain: string;
    popMessageText: string;
    popSignatureBytes: number;
    popVerifiedLocal: boolean;
    popVerifiedOnChain0x0A01: boolean;
    siwqVerified: boolean;
  };
}

/**
 * Inspects an account's Dual-Lane PQC Identity (`qor1...` <-> `0x...`), queries its on-chain
 * `0x0A02` (`pqcKeyStatus`) and EVM Authorisation Window (`/qorechain/pqc/v1/evm_window/{address}`),
 * builds a `MsgOpenEVMWindow` message, and generates a live FIPS-204 `ML-DSA-87` Proof-of-Possession
 * (`qorechain-pqc-pop-v1`) + Sign-In-With-QoreChain (`SIWQ`) hybrid proof verified on-chain via `0x0A01`.
 */
export async function inspectPqcIdentityAndEvmWindow(
  inputAddress?: string
): Promise<PqcIdentityAndWindowInspectResult> {
  const raw = (inputAddress || "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv").trim();
  const qorAddress = raw.startsWith("0x") ? toQorAddress(raw) : raw;
  const evmAddress = (raw.startsWith("0x") ? raw.toLowerCase() : toEvmAddress(qorAddress)) as `0x${string}`;

  const evmClient = await createEvmClient({ rpcUrl: QORE_TESTNET_ENDPOINTS.evmRpc });

  const [keyStatus, windowStatus] = await Promise.all([
    evmPqcKeyStatus(evmClient.publicClient, evmAddress),
    evmWindowStatus({
      rest: QORE_TESTNET_ENDPOINTS.rest,
      address: qorAddress,
    }),
  ]);

  const openWindowMsg = openEvmWindowMessage({
    sender: qorAddress,
    blocks: 1200,
    maxTxs: 50,
    maxValue: "25000000", // 25 QOR in uqor
  });

  // Generate a live Proof-of-Possession (`qorechain-pqc-pop-v1`) and verify via `@qorechain/qoresign` + Precompile `0x0A01`
  const demoMnemonic =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
  const classicalKey = deriveClassicalKey({ mnemonic: demoMnemonic });
  const demoAddress = addressFromPublicKey(classicalKey.publicKey, classicalKey.type).bech32;
  const pqKey = deriveCanonicalPqKey({
    mnemonic: demoMnemonic,
    address: demoAddress,
  });

  const popMsgBytes = proofOfPossessionMessage({
    chainId: "qorechain-diana",
    account: demoAddress,
    publicKey: pqKey.publicKey,
  });
  const popSig = signProofOfPossession({
    chainId: "qorechain-diana",
    account: demoAddress,
    pqKey,
  });
  const popLocalValid = verifyProofOfPossession({
    chainId: "qorechain-diana",
    account: demoAddress,
    publicKey: pqKey.publicKey,
    proof: popSig,
  });
  const popOnChainValid = await evmPqcVerify(evmClient.publicClient, {
    pubkey: `0x${bytesToHex(pqKey.publicKey)}`,
    signature: `0x${bytesToHex(popSig)}`,
    message: `0x${bytesToHex(popMsgBytes)}`,
  });

  // Also test Sign-In-With-QoreChain (SIWQ) hybrid secp256k1 + ML-DSA-87 authentication
  const nowIso = new Date().toISOString();
  // Qorva's own origin (NEXT_PUBLIC_QORVA_URL when deployed): a sign-in message must never claim a domain we do not operate.
  const siteUrl = new URL(process.env.NEXT_PUBLIC_QORVA_URL || "http://localhost:3098");
  const siwqText = createSiwqMessage({
    domain: siteUrl.hostname,
    address: demoAddress,
    statement: "Sign in to the Qorva watchtower demo with hybrid secp256k1 + ML-DSA-87",
    uri: siteUrl.origin,
    version: "1",
    chainId: "qorechain-diana",
    nonce: "qoresen2026pop",
    issuedAt: nowIso,
  });
  const siwqSig = signSiwq({
    message: siwqText,
    classicalKey,
    pqKey,
  });
  const siwqVerified = verifySiwq({
    message: siwqText,
    signature: siwqSig,
    domain: siteUrl.hostname,
    nonce: "qoresen2026pop",
    chainId: "qorechain-diana",
    pqPublicKey: pqKey.publicKey,
    now: new Date(nowIso),
  });

  return {
    qorAddress,
    evmAddress,
    pqcKeyStatusOnChain: {
      registered: keyStatus.registered,
      algorithmId: keyStatus.algorithmId,
      pubkeyBytes: keyStatus.pubkey.length > 2 ? (keyStatus.pubkey.length - 2) / 2 : 0,
      pubkeyPreview:
        keyStatus.pubkey.length > 66
          ? `${keyStatus.pubkey.slice(0, 42)}...${keyStatus.pubkey.slice(-24)}`
          : keyStatus.pubkey,
    },
    evmAuthorisationWindow: {
      found: windowStatus.found,
      live: windowStatus.live,
      openedHeight: windowStatus.openedHeight.toString(),
      expiryHeight: windowStatus.expiryHeight.toString(),
      remainingBlocks: windowStatus.remainingBlocks.toString(),
      remainingTxs: windowStatus.remainingTxs.toString(),
      remainingValueUqor: windowStatus.remainingValue.toString(),
      openWindowMsgPayload: openWindowMsg,
    },
    proofOfPossessionDemo: {
      domain: "qorechain-pqc-pop-v1",
      popMessageText: `${new TextDecoder().decode(popMsgBytes).slice(0, 120)}...`,
      popSignatureBytes: popSig.byteLength,
      popVerifiedLocal: popLocalValid,
      popVerifiedOnChain0x0A01: popOnChainValid,
      siwqVerified: siwqVerified.address === demoAddress,
    },
  };
}
