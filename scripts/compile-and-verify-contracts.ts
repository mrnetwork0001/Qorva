import fs from "node:fs";
import path from "node:path";
import solc from "solc";
import {
  createEvmClient,
  PRECOMPILE_ADDRESSES,
} from "@qorechain/evm";
import {
  createRdkClient,
  generatePqcKeypair,
  pqcSign,
  bytesToHex,
  bech32ToHex,
  buildSettlementReceipt,
  anchorSignBytesV2,
} from "@qorechain/rdk";
import {
  encodeDeployData,
  encodeFunctionData,
  decodeFunctionResult,
  type Hex,
  type Abi,
} from "viem";

async function main() {
  console.log("=== Compiling contracts/QorvaAnchorVerifier.sol ===");
  const contractPath = path.join(process.cwd(), "contracts", "QorvaAnchorVerifier.sol");
  const source = fs.readFileSync(contractPath, "utf8");

  const input = {
    language: "Solidity",
    sources: {
      "QorvaAnchorVerifier.sol": { content: source },
    },
    settings: {
      evmVersion: "paris",
      viaIR: true,
      optimizer: { enabled: true, runs: 200 },
      outputSelection: {
        "*": {
          "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"],
        },
      },
    },
  };

  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  if (output.errors) {
    const errors = output.errors.filter((e: { severity: string }) => e.severity === "error");
    if (errors.length > 0) {
      console.error("Solidity compilation errors:", errors);
      process.exit(1);
    }
  }

  const compiled = output.contracts["QorvaAnchorVerifier.sol"]["QorvaAnchorVerifier"];
  const runnerCompiled = output.contracts["QorvaAnchorVerifier.sol"]["QorvaDeploylessRunner"];
  const abi: Abi = compiled.abi;
  const bytecode: Hex = `0x${compiled.evm.bytecode.object}`;
  const deployedBytecode: Hex = `0x${compiled.evm.deployedBytecode.object}`;
  const runnerAbi: Abi = runnerCompiled.abi;
  const runnerBytecode: Hex = `0x${runnerCompiled.evm.bytecode.object}`;

  console.log(
    `Compiled successfully! Verifier Bytecode: ${(bytecode.length - 2) / 2} bytes, Runner Bytecode: ${(runnerBytecode.length - 2) / 2} bytes`
  );

  // Save artifact for the Next.js app and tests (both QorvaAnchorVerifier.json and legacy alias)
  const artifactDir = path.join(process.cwd(), "src", "lib", "artifacts");
  fs.mkdirSync(artifactDir, { recursive: true });
  const payload = JSON.stringify(
    {
      contractName: "QorvaAnchorVerifier",
      chainId: 9800,
      network: "qorechain-diana",
      precompiles: PRECOMPILE_ADDRESSES,
      abi,
      bytecode,
      deployedBytecode,
      runnerAbi,
      runnerBytecode,
    },
    null,
    2
  );
  fs.writeFileSync(path.join(artifactDir, "QorvaAnchorVerifier.json"), payload);
  fs.writeFileSync(path.join(artifactDir, "QoreSentinelAnchorVerifier.json"), payload);
  console.log(`Saved compiled artifact to ${path.join(artifactDir, "QorvaAnchorVerifier.json")}`);

  const evmClient = await createEvmClient({ rpcUrl: "https://evm-testnet.qore.host" });
  async function executeOnLiveTestnetEvm<T>(functionName: string, args: unknown[]): Promise<T> {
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

  console.log("\n=== Executing Live On-Chain Verification on QoreChain Testnet (Chain ID 9800) ===");
  const rdkClient = createRdkClient({ network: "testnet" });

  const receipt = await buildSettlementReceipt(rdkClient, "ledgerpump", 0);
  const creatorEvmAddress = bech32ToHex(receipt.creator) as `0x${string}`;
  const canonicalBytes = anchorSignBytesV2({
    chainId: receipt.chainId ?? "qorechain-diana",
    layerId: receipt.layerId,
    layerHeight: receipt.layerHeight,
    stateRoot: receipt.stateRoot,
    validatorSetHash: receipt.validatorSetHash,
    transactionCount: receipt.transactionCount ?? 0,
    compressedStateProof: receipt.compressedStateProof ?? "",
  });

  const auditResult = await executeOnLiveTestnetEvm<
    [boolean, number, bigint, boolean, bigint, bigint, bigint, bigint]
  >("inspectRollupAnchorAndConsensus", [
    creatorEvmAddress,
    `0x${receipt.pqcSignature}` as Hex,
    `0x${bytesToHex(canonicalBytes)}` as Hex,
  ]);

  console.log("Live QorvaAnchorVerifier.sol Execution (0x0A01, 0x0A02, 0x0C01 on Testnet 9800):");
  console.log(`  creatorRegistered (0x0A02) : ${auditResult[0]} (${auditResult[2]} bytes ML-DSA-87)`);
  console.log(`  signatureValid (0x0A01)    : ${auditResult[3]}`);
  console.log(`  prismEpoch (0x0C01)        : ${auditResult[7]} (${auditResult[4]} ms blockTime)`);

  const kp = generatePqcKeypair();
  const testMessage = new TextEncoder().encode("Qorva RDK App-Chain Anchor & Watchtower Proof");
  const testSig = pqcSign(kp.secretKey, testMessage);

  const explicitResult = await executeOnLiveTestnetEvm<
    [boolean, bigint, bigint, bigint, bigint]
  >("verifyExplicitPqcSignatureWithConsensus", [
    `0x${bytesToHex(kp.publicKey)}` as Hex,
    `0x${bytesToHex(testSig)}` as Hex,
    `0x${bytesToHex(testMessage)}` as Hex,
  ]);

  if (!auditResult[0] || !auditResult[3] || !explicitResult[0]) {
    throw new Error("On-chain precompile verification failed!");
  }
  console.log("ALL QORVA SOLIDITY PRECOMPILE VERIFICATIONS PASSED LIVE ON QORECHAIN TESTNET (9800)!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
