/**
 * npm run qorva:deploy-verifier [-- --dry-run]
 *
 * Puts QorvaAnchorVerifier.sol's precompile calls on chain as real transactions (until now they ran
 * only inside a deployless eth_call, so nothing on testnet showed them):
 *
 *   1. an EVM deployer key, created once in .env.local (QORVA_EVM_DEPLOYER_KEY, mode 600, never printed);
 *   2. funded from the operator with a small native transfer if it holds less than 1 QOR, then (QoreChain's
 *      EVM lane requires both) its ML-DSA-87 key registered with proof of possession and an EVM
 *      authorisation window opened, as native transactions it signs itself;
 *   3. deploy QorvaAnchorVerifier to the testnet EVM (chain 9800);
 *   4. call verifyAndAttestAnchor on setoff-1 batch 113's real anchor: the contract reads the creator's
 *      key with pqcKeyStatus (0x0A02), verifies the ML-DSA-87 signature with pqcVerify (0x0A01), stores
 *      the attestation and emits BatchAnchorVerified;
 *   5. one direct transaction to each precompile, pqcKeyStatus (0x0A02) and pqcVerify (0x0A01).
 *
 * Every step is simulated before it is sent, and a revert stops the run. The result is saved to
 * .qorva/evm-verifier.json. --dry-run creates nothing and sends nothing.
 */
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import solc from "solc";
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, http, type Abi, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { IQORE_PQC_ABI } from "@qorechain/evm";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, buildRegisterPqcKeyMsg, generatePqcKeypair, openEvmWindowMsg, signProofOfPossession, type UnifiedAccount } from "@qorechain/sdk";
import {
  anchorSignBytesV2,
  bech32ToHex,
  buildSettlementReceipt,
  bytesToHex,
  createRdkClient,
  hexToBech32,
  hexToBytes,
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

// 2b. QoreChain's EVM lane needs the account's ML-DSA-87 key registered and an EVM authorisation window
//     open. The deployer's 0x… and qor1… are one account (one eth_secp256k1 key), so both are native
//     transactions it signs itself with the SDK's EthNativeSigner: the registration classically (the
//     chain exempts that one-time message), the window with the hybrid ML-DSA-87 signature.
//     Its ML-DSA-87 key is derived from the deployer key, so nothing new is stored.
const REST = "https://api-testnet.qore.host";
const RPC = "https://rpc-testnet.qore.host";
const pqc = generatePqcKeypair(new Uint8Array(createHash("sha256").update("qorva-evm-deployer-mldsa87:").update(key.slice(2), "hex").digest()));
const compressed = secp256k1.getPublicKey(hexToBytes(key.slice(2)), true);
const unified = { addressBytes: hexToBytes(account.address.slice(2)), cosmos: qorAddress, evm: account.address, svm: "", privateKey: key, publicKey: `0x${bytesToHex(compressed)}`, pqc } as unknown as UnifiedAccount;
const authOf = async () => {
  const j = (await (await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${qorAddress}`)).json()) as { account?: { account_number?: string; sequence?: string } };
  if (!j.account?.account_number) throw new Error("the deployer account is not on chain yet (fund it first)");
  return { accountNumber: BigInt(j.account.account_number), sequence: BigInt(j.account.sequence ?? "0") };
};
const pqcRegistered = async () => {
  try {
    return (await rdk.rest.getPqcAccount(qorAddress)).publicKey.toLowerCase() === bytesToHex(pqc.publicKey);
  } catch {
    return false;
  }
};
const windowLive = async () => {
  const w = (await (await fetch(`${REST}/qorechain/pqc/v1/evm_window/${qorAddress}`)).json()) as { live?: boolean; remaining_txs?: string };
  return Boolean(w.live) && Number(w.remaining_txs ?? 0) >= 4;
};
if (dry) {
  console.log(`dry run: ML-DSA-87 key ${await pqcRegistered() ? "already registered" : "would be registered (MsgRegisterPQCKeyV2, proof of possession)"}; EVM window ${await windowLive() ? "already open" : "would be opened (MsgOpenEVMWindow)"}`);
} else {
  const stargate = await StargateClient.connect(RPC);
  const send = async (label: string, mode: "classical" | "hybrid", msg: Parameters<EthNativeSigner["sign"]>[0]["messages"][number], gas: number) => {
    const signer = new EthNativeSigner(unified, mode === "hybrid" ? { signMode: "hybrid", signBytesVersion: "auto", rest: REST } : { signMode: "classical" });
    const res = await signer.signAndBroadcast(stargate, {
      chainId: "qorechain-diana",
      ...(await authOf()),
      messages: [msg],
      fee: { amount: [{ denom: "uqor", amount: String(Math.ceil(gas * 0.15)) }], gas: String(gas) },
      memo: `Qorva: ${label}`,
    });
    if (res.code !== 0) throw new Error(`${label} refused (code ${res.code}): ${res.rawLog}`);
    console.log(`${label.padEnd(10)} ${EXPLORER(res.transactionHash)}  block ${res.height ?? "?"}`);
    return res.transactionHash;
  };
  if (!(await pqcRegistered())) {
    const proofOfPossession = signProofOfPossession({ chainId: "qorechain-diana", account: qorAddress, algorithmId: 1, keypair: pqc });
    await send("register ML-DSA-87 key", "classical", buildRegisterPqcKeyMsg(qorAddress, { pqcKeypair: pqc, ecdsaPubkey: compressed, keyType: "hybrid", proofOfPossession }), 1_200_000);
    for (let i = 0; i < 20 && !(await pqcRegistered()); i++) await new Promise((r) => setTimeout(r, 2000));
    if (!(await pqcRegistered())) throw new Error("the ML-DSA-87 key did not show up as registered");
  } else console.log("ML-DSA-87 key already registered");
  if (!(await windowLive())) {
    // 1,200 blocks, 8 EVM transactions, at most 1.5 QOR of value plus fees through the window.
    await send("open EVM window", "hybrid", openEvmWindowMsg({ sender: qorAddress, blocks: 1200, maxTxs: 8, maxValue: "1500000" }), 600_000);
    for (let i = 0; i < 20 && !(await windowLive()); i++) await new Promise((r) => setTimeout(r, 2000));
    if (!(await windowLive())) throw new Error("the EVM window did not open");
  } else console.log("EVM window already open");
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
