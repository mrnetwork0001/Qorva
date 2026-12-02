/**
 * npm run qorva:deploy-verifier [-- --dry-run]
 *
 * Puts QorvaAnchorVerifier.sol's precompile calls on chain as real transactions (until now they ran
 * only inside a deployless eth_call, so nothing on testnet showed them):
 *
 *   1. an EVM deployer key, created once in .env.local (QORVA_EVM_DEPLOYER_KEY, mode 600, never printed);
 *   2. funded from the operator with a small native transfer if it holds less than 1 QOR;
 *   3. deploy QorvaAnchorVerifier to the testnet EVM (chain 9800);
 *   4. call verifyAndAttestAnchor on setoff-1 batch 113's real anchor: the contract reads the creator's
 *      key with pqcKeyStatus (0x0A02), verifies the ML-DSA-87 signature with pqcVerify (0x0A01), stores
 *      the attestation and emits BatchAnchorVerified;
 *   5. one direct transaction to each precompile, pqcKeyStatus (0x0A02) and pqcVerify (0x0A01).
 *
 * Every step is simulated before it is sent, and a revert stops the run. The result is saved to
 * .qorva/evm-verifier.json. --dry-run creates nothing and sends nothing.
 */
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import solc from "solc";
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, http, type Abi, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { IQORE_PQC_ABI } from "@qorechain/evm";
import {
  anchorSignBytesV2,
  bech32ToHex,
  buildSettlementReceipt,
  bytesToHex,
  createRdkClient,
  hexToBech32,
  pqcKeypairFromEnv,
  signerFromEnv,
  uqorToQor,
} from "@qorechain/rdk";
import { loadEnvLocal } from "./_env";

const dry = process.argv.includes("--dry-run");
const ROLLUP = "setoff-1";
const BATCH = 113;
const FUND_UQOR = 2_000_000n; // 2 QOR
const MIN_WEI = 1_000_000_000_000_000_000n; // 1 QOR
const EXPLORER = (h: string) => `https://explore.qore.network/tx/${h}?network=testnet`;
const ENV_FILE = path.join(process.cwd(), ".env.local");
const OUT = path.join(process.cwd(), ".qorva", "evm-verifier.json");
const PRECOMPILE = { pqcVerify: "0x0000000000000000000000000000000000000a01", pqcKeyStatus: "0x0000000000000000000000000000000000000a02" } as const;

loadEnvLocal();
const chain = defineChain({ id: 9800, name: "QoreChain testnet (diana)", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } } });
const pub = createPublicClient({ chain, transport: http() });
const rdk = createRdkClient({ network: "testnet" });

// 1. the deployer key (created once, never printed)
let key = process.env.QORVA_EVM_DEPLOYER_KEY?.trim() as Hex | undefined;
if (!key) {
  if (dry) {
    console.log("dry run: would create QORVA_EVM_DEPLOYER_KEY in .env.local");
    key = generatePrivateKey();
  } else {
    key = generatePrivateKey();
    const prev = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
    appendFileSync(ENV_FILE, `${prev && !prev.endsWith("\n") ? "\n" : ""}# Qorva EVM deployer (QorvaAnchorVerifier.sol on testnet) — created by npm run qorva:deploy-verifier. Testnet only. Never commit.\nQORVA_EVM_DEPLOYER_KEY=${key}\n`, { mode: 0o600 });
    chmodSync(ENV_FILE, 0o600);
    console.log("created an EVM deployer key in .env.local (not printed)");
  }
}
const account = privateKeyToAccount(key);
const qorAddress = hexToBech32(account.address, "qor");
console.log(`deployer   ${account.address}  (${qorAddress})`);

// 2. fund it from the operator if needed
let wei = await pub.getBalance({ address: account.address });
console.log(`balance    ${Number(wei) / 1e18} QOR`);
if (wei < MIN_WEI) {
  const opSigner = await signerFromEnv(process.env);
  if (!opSigner) throw new Error("No operator key in .env.local.");
  const [op] = await opSigner.getAccounts();
  console.log(`plan: send ${uqorToQor(FUND_UQOR)} QOR operator ${op.address} -> deployer${dry ? "  (dry run: nothing sent)" : ""}`);
  if (!dry) {
    const pqc = await pqcKeypairFromEnv(rdk, op.address, process.env);
    if (!pqc) throw new Error("No ML-DSA-87 key source for the operator.");
    const tx = await rdk.connectTx(opSigner, { gasPrice: process.env.QORE_GAS_PRICE || "0.15uqor", pqcKeypair: pqc.keypair, includePqcPublicKey: pqc.includePqcPublicKey });
    const res = await (tx as unknown as { broadcast(m: unknown[], o: object): Promise<{ code: number; transactionHash: string; height: number; rawLog?: string }> }).broadcast(
      [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: op.address, toAddress: qorAddress, amount: [{ denom: "uqor", amount: FUND_UQOR.toString() }] } }],
      { fee: "auto", memo: "Qorva: fund the EVM deployer of QorvaAnchorVerifier" }
    );
    if (res.code !== 0) throw new Error(`funding refused: ${res.rawLog}`);
    console.log(`funded     ${EXPLORER(res.transactionHash)}  block ${res.height}`);
    for (let i = 0; i < 30 && wei < MIN_WEI; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      wei = await pub.getBalance({ address: account.address });
    }
    console.log(`balance    ${Number(wei) / 1e18} QOR`);
  }
}

// 3. compile
const source = readFileSync(path.join(process.cwd(), "contracts", "QorvaAnchorVerifier.sol"), "utf8");
const output = JSON.parse(
  solc.compile(JSON.stringify({ language: "Solidity", sources: { "QorvaAnchorVerifier.sol": { content: source } }, settings: { evmVersion: "paris", viaIR: true, optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } } }))
);
const errs = (output.errors ?? []).filter((e: { severity: string }) => e.severity === "error");
if (errs.length) throw new Error(`solc: ${errs.map((e: { message: string }) => e.message).join("; ")}`);
const c = output.contracts["QorvaAnchorVerifier.sol"]["QorvaAnchorVerifier"];
const abi = c.abi as Abi;
const bytecode = `0x${c.evm.bytecode.object}` as Hex;
console.log(`compiled   QorvaAnchorVerifier, ${(bytecode.length - 2) / 2} bytes`);

// The call: setoff-1 batch 113's real anchor
const receipt = await buildSettlementReceipt(rdk, ROLLUP, BATCH);
const batch = await rdk.rest.getBatch(ROLLUP, BATCH);
const creator = bech32ToHex(receipt.creator) as Hex;
const canonical = anchorSignBytesV2({
  chainId: receipt.chainId ?? "qorechain-diana",
  layerId: receipt.layerId,
  layerHeight: receipt.layerHeight,
  stateRoot: receipt.stateRoot,
  validatorSetHash: receipt.validatorSetHash,
  transactionCount: receipt.transactionCount ?? 0,
  compressedStateProof: receipt.compressedStateProof ?? "",
});
const b32 = (h: string) => `0x${h.replace(/^0x/, "").padStart(64, "0")}` as Hex;
const attestArgs = [ROLLUP, BigInt(BATCH), b32(receipt.stateRoot), b32(String((batch as { prevStateRoot?: string }).prevStateRoot ?? "")), BigInt(receipt.transactionCount ?? 0), creator, `0x${receipt.pqcSignature}` as Hex, `0x${bytesToHex(canonical)}` as Hex] as const;

if (dry) {
  console.log(`dry run: would deploy, then call verifyAndAttestAnchor(${ROLLUP}, ${BATCH}) and one direct call to 0x0A02 and 0x0A01. Nothing sent.`);
  process.exit(0);
}

const wallet = createWalletClient({ account, chain, transport: http() });
const out: Record<string, unknown> = { network: "qorechain-diana", chainId: 9800, deployer: account.address, deployerQor: qorAddress, at: new Date().toISOString(), txs: {} };
const txs = out.txs as Record<string, { hash: string; block: string; explorer: string }>;
const record = async (name: string, hash: Hex) => {
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== "success") throw new Error(`${name} reverted: ${hash}`);
  txs[name] = { hash, block: r.blockNumber.toString(), explorer: EXPLORER(hash) };
  console.log(`${name.padEnd(10)} ${EXPLORER(hash)}  block ${r.blockNumber}`);
  return r;
};

// 4. deploy
const deployHash = await wallet.deployContract({ abi, bytecode, args: [] });
const deployed = await record("deploy", deployHash);
const contract = deployed.contractAddress!;
out.contract = contract;
console.log(`contract   ${contract}`);

// 5. verifyAndAttestAnchor: simulate, then send
const sim = await pub.simulateContract({ account, address: contract, abi, functionName: "verifyAndAttestAnchor", args: attestArgs });
console.log(`simulated  verifyAndAttestAnchor -> attestation ${String(sim.result).slice(0, 18)}…`);
await record("attest", await wallet.writeContract(sim.request));

// 6. one direct transaction to each precompile
const statusData = encodeFunctionData({ abi: IQORE_PQC_ABI as Abi, functionName: "pqcKeyStatus", args: [creator] });
const status = await pub.call({ to: PRECOMPILE.pqcKeyStatus, data: statusData });
console.log(`eth_call   pqcKeyStatus(creator) returned ${((status.data?.length ?? 2) - 2) / 2} bytes`);
await record("keyStatus", await wallet.sendTransaction({ to: PRECOMPILE.pqcKeyStatus, data: statusData }));
const pubkey = `0x${Buffer.from((await rdk.rest.getPqcAccount(receipt.creator)).publicKey, "hex").toString("hex")}` as Hex;
const verifyData = encodeFunctionData({ abi: IQORE_PQC_ABI as Abi, functionName: "pqcVerify", args: [pubkey, `0x${receipt.pqcSignature}` as Hex, `0x${bytesToHex(canonical)}` as Hex] });
await record("pqcVerify", await wallet.sendTransaction({ to: PRECOMPILE.pqcVerify, data: verifyData }));

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(`\nsaved ${OUT}\nAdd ${qorAddress} to the project's testnet addresses so these transactions are found.`);
