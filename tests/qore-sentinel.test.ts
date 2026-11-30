import { describe, it, expect } from "vitest";
import {
  fetchLiveSentinelOverview,
  verifyRollupBatchOnChain,
  runQoreSealWatchtowerWorkflow,
  simulateRdkRollupAndQledgerBatch,
  inspectPqcIdentityAndEvmWindow,
} from "../src/lib/qore-sentinel-engine";
import { getQorvaAppChainNode } from "../src/lib/qorva-appchain-node";

describe("Qorva — Post-Quantum L2 App-Chain & Dual-Lane Verifier Live E2E Suite", () => {
  it("1. Boots Qorva L2 App-Chain Node (qorva-l2) with ecosystem dApps, ML-DSA-44 state tree, and 256-depth Merkle witnesses", async () => {
    const node = getQorvaAppChainNode();
    const state = node.getChainState();
    expect(state.rollupId).toBe("qorva-l2");
    expect(state.executionVm).toBe("qledger-v1");
    expect(state.accounts.length).toBeGreaterThanOrEqual(4);
    expect(state.deployedDapps.length).toBeGreaterThanOrEqual(3);
    expect(state.batches.length).toBeGreaterThanOrEqual(2);

    const witness = node.getMerkleWitness(state.accounts[0].accountIdHex);
    expect(witness.treeDepth).toBe(256);
    expect(witness.cryptographicProofValid).toBe(true);
    expect(witness.partialTreeReconstructedRootHex).toBe(state.stateRootHex);
  }, 30000);

  it("2. Deploys a new external dApp onto Qorva L2, executes ML-DSA-44 + QoreSeal transfers, and anchors batch on Testnet 9800 (0x0A01)", async () => {
    const node = getQorvaAppChainNode();
    const deployed = await node.deployCustomDapp({
      name: "Vitest Quantum Perps DEX",
      category: "DeFi / Dark-Pool",
      description: "Automated test dApp deployed on Qorva L2",
      initialLiquidityUqor: "60000000",
    });
    expect(deployed.dapp.accountIdHex).toMatch(/^0x[0-9a-f]{64}$/);
    expect(deployed.batch.pqcAnchor.onChain0x0A01Verified).toBe(true);

    const accounts = deployed.chainState.accounts;
    node.submitTransfer({
      fromAccountIdHex: deployed.dapp.accountIdHex,
      toAccountIdHex: accounts[0].accountIdHex,
      amountUqor: "5000000",
      memo: "Quantum Perps Margin Settlement",
      encryptWithQoreSeal: true,
    });
    const settled = await node.produceAnchoredBatch();
    expect(settled.batch.pqcAnchor.onChain0x0A01Verified).toBe(true);
  }, 30000);

  it("3. Fetches live QoreChain Testnet overview, PRISM RL 0x0C01, Cross-VM 0x0901, and RDK Rollups", async () => {
    const overview = await fetchLiveSentinelOverview();
    expect(overview.network.chainId).toBe("qorechain-diana");
    expect(overview.network.evmChainId).toBe(9800);
    expect(overview.network.consensusHeight).toBeGreaterThan(10_000_000);
    expect(overview.prismConsensusPrecompile.blockTimeMs).toBeGreaterThan(0);
    expect(overview.crossVmStatus.active).toBe(true);
    expect(overview.rollups.length).toBeGreaterThan(0);
  }, 30000);

  it("4. Performs Dual-Lane PQC Anchor Verification on live anchored rollup (ledgerpump #4)", async () => {
    const audit = await verifyRollupBatchOnChain("ledgerpump", 4);
    expect(audit.verified).toBe(true);
    expect(audit.anchorFound).toBe(true);
    expect(audit.nativeReceiptVerification?.valid).toBe(true);
    expect(audit.solidityPrecompileExecution.contractName).toBe("QorvaAnchorVerifier");
    expect(audit.solidityPrecompileExecution.onChainMlDsa87Valid).toBe(true);
  }, 30000);

  it("5. Detects live unanchored batch on testnet (quill-ledger-1 #2) and generates watchtower alert", async () => {
    const audit = await verifyRollupBatchOnChain("quill-ledger-1", 2);
    expect(audit.verified).toBe(false);
    expect(audit.anchorFound).toBe(false);
    expect(audit.unanchoredAlert?.qoreSealAlertEnvelope).toMatch(/^qoreseal:/);
  }, 30000);

  it("6. Seals & opens multi-recipient QoreSeal (ML-KEM-1024 + X25519) envelope & rotates EpochKeyManager", async () => {
    const res = await runQoreSealWatchtowerWorkflow({
      rollupId: "quill-ledger-1",
      batchIndex: 2,
      severity: "CRITICAL",
      incidentSummary: "Vitest automated ML-KEM-1024 watchtower envelope verification",
      mode: "hybrid",
    });
    expect(res.recipientsCount).toBe(2);
    expect(res.mlkemPublicKeyLength).toBe(1568);
    expect(res.decryptedByOperator).toEqual(res.decryptedByAuditor);
    expect(res.epochKeyRotation.openedBatchVerified).toBe(true);
  }, 30000);

  it("7. Simulates RDK v3.2.8 rollup, verifies ML-DSA-87 anchor on 0x0A01, and upholds fraud proof", async () => {
    const sim = await simulateRdkRollupAndQledgerBatch({
      rollupId: "qorva-l2",
      profile: "custom",
      vmType: "evm",
      stakeQor: "10000",
      depositAmountUqor: "50000000",
      transferAmountUqor: "15000000",
      withdrawAmountUqor: "10000000",
    });
    expect(sim.validation.valid).toBe(true);
    expect(sim.pqcAnchorAttestation.onChainPrecompile0x0A01Verified).toBe(true);
    expect(sim.fraudProofSimulation.fraudUpheldByQledgerVerifier).toBe(true);
  }, 30000);

  it("8. Inspects unified PQC identity (0x0A02), EVM Authorisation Window, and verifies ML-DSA-87 PoP + SIWQ on 0x0A01", async () => {
    const id = await inspectPqcIdentityAndEvmWindow("qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv");
    expect(id.pqcKeyStatusOnChain.registered).toBe(true);
    expect(id.evmAuthorisationWindow.found).toBe(true);
    expect(id.proofOfPossessionDemo.popVerifiedOnChain0x0A01).toBe(true);
    expect(id.proofOfPossessionDemo.siwqVerified).toBe(true);
  }, 30000);
});
