import {
  fetchLiveSentinelOverview,
  verifyRollupBatchOnChain,
  runQoreSealWatchtowerWorkflow,
  simulateRdkRollupAndQledgerBatch,
  inspectPqcIdentityAndEvmWindow,
} from "../src/lib/qore-sentinel-engine";

async function main() {
  const cmd = process.argv[2] ?? "status";
  console.log(`\n================================================================`);
  console.log(`  QoreSentinel CLI — RDK Operator & PQC State-Anchor Watchtower`);
  console.log(`  Network: qorechain-diana | EVM Chain ID: 9800`);
  console.log(`================================================================\n`);

  if (cmd === "status") {
    const overview = await fetchLiveSentinelOverview();
    console.log(`Consensus Height : #${overview.network.consensusHeight} | EVM Block: #${overview.network.evmBlockNumber}`);
    console.log(`PRISM RL (0x0C01): Epoch ${overview.prismConsensusPrecompile.epoch} | BlockTime ${overview.prismConsensusPrecompile.blockTimeMs}ms | Validators ${overview.prismConsensusPrecompile.validatorSetSize}`);
    console.log(`QCAI Engine      : ${overview.qcaiTelemetry.txsRouted} txs routed | ${overview.qcaiTelemetry.anomaliesDetected} anomalies | RL Steps ${overview.qcaiTelemetry.rlTotalSteps}`);
    console.log(`Cross-VM (0x0901): Active=${overview.crossVmStatus.active} | Targets=${overview.crossVmStatus.bridgeAllowedTargets.length}`);
    console.log(`Active Rollups   : ${overview.rollups.length} rollups registered on qorechain-diana\n`);
    for (const r of overview.rollups.slice(0, 8)) {
      console.log(
        `  - ${r.rollupId.padEnd(22)} | ${r.settlementMode.padEnd(10)} | VM: ${r.vmType.padEnd(8)} | Batches: ${String(r.batchCount).padEnd(3)} | Anchor: ${r.anchorStatus}`
      );
    }
    return;
  }

  if (cmd === "audit") {
    const rollupId = process.argv[3] ?? "ledgerpump";
    const batchIdx = process.argv[4] ? Number(process.argv[4]) : undefined;
    const res = await verifyRollupBatchOnChain(rollupId, batchIdx);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "seal") {
    const rollupId = process.argv[3] ?? "quill-ledger-1";
    const res = await runQoreSealWatchtowerWorkflow({
      rollupId,
      batchIndex: 2,
      severity: "CRITICAL",
      incidentSummary: "Unanchored settlement batch detected on qorechain-diana",
    });
    console.log(`Sealed QoreSeal Envelope (${res.envelopeByteLength} bytes, mode=${res.mode}):`);
    console.log(`  Preview          : ${res.envelopeTextPreview}`);
    console.log(`  On-Chain AlertKey: ${res.solidityWatchtowerAlertKey}`);
    return;
  }

  if (cmd === "simulate") {
    const rollupId = process.argv[3] ?? "qore-sentinel-l2";
    const res = await simulateRdkRollupAndQledgerBatch({
      rollupId,
      profile: "custom",
      vmType: "evm",
      stakeQor: "10000",
      depositAmountUqor: "50000000",
      transferAmountUqor: "15000000",
      withdrawAmountUqor: "10000000",
    });
    console.log(`Simulated RDK Rollup '${res.config.rollupId}' (${res.config.settlement} / ${res.config.executionVm}):`);
    console.log(`  qledger-v1 State Root       : ${res.qledgerExecution.postExecutionStateRootHex}`);
    console.log(`  ML-DSA-87 Anchor Verified   : ${res.pqcAnchorAttestation.onChainPrecompile0x0A01Verified} (Precompile 0x0A01)`);
    console.log(`  Fraud Proof Challenge Upheld: ${res.fraudProofSimulation.fraudUpheldByQledgerVerifier}`);
    return;
  }

  if (cmd === "identity") {
    const addr = process.argv[3];
    const res = await inspectPqcIdentityAndEvmWindow(addr);
    console.log(JSON.stringify(res, null, 2));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
