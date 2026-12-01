/**
 * npm run qorva:fund-watcher [-- --dry-run]
 *
 * Sends 5 QOR from the operator to the watchtower configured in .env.local, so the watchtower can
 * pay for its fraud challenge. Refuses if the watchtower already holds 2 QOR or more. The operator's
 * first transaction also registers its ML-DSA-87 key (the SDK does that automatically).
 */
import { createRdkClient, decodeRdkTxError, pqcKeypairFromEnv, signerFromEnv, uqorToQor } from "@qorechain/rdk";
import { loadEnvLocal } from "./_env";

const AMOUNT_UQOR = 5_000_000n;
const ENOUGH_UQOR = 2_000_000n;
const dry = process.argv.includes("--dry-run");

loadEnvLocal();
const rdk = createRdkClient({ network: "testnet" });

const opSigner = await signerFromEnv(process.env);
if (!opSigner) throw new Error("No operator key in .env.local.");
const [op] = await opSigner.getAccounts();
if (!process.env.QORVA_WATCHER_MNEMONIC) throw new Error("No watchtower key in .env.local.");
const wSigner = await signerFromEnv({ QORE_MNEMONIC: process.env.QORVA_WATCHER_MNEMONIC });
const [watcher] = await wSigner!.getAccounts();
if (watcher.address === op.address) throw new Error("Operator and watchtower are the same account; refusing.");

const before = { op: BigInt(await rdk.rest.getBalance(op.address)), w: BigInt(await rdk.rest.getBalance(watcher.address)) };
console.log(`operator   ${op.address}  ${uqorToQor(before.op)} QOR`);
console.log(`watchtower ${watcher.address}  ${uqorToQor(before.w)} QOR`);
if (before.w >= ENOUGH_UQOR) {
  console.log("The watchtower already holds enough for its challenge. Nothing sent.");
  process.exit(0);
}
if (before.op < AMOUNT_UQOR + 1_000_000n) throw new Error("The operator cannot cover 5 QOR plus fees.");
console.log(`plan: send ${uqorToQor(AMOUNT_UQOR)} QOR operator -> watchtower${dry ? "  (dry run: nothing sent)" : ""}`);
if (dry) process.exit(0);

const pqc = await pqcKeypairFromEnv(rdk, op.address, process.env);
if (!pqc) throw new Error("No ML-DSA-87 key source for the operator.");
if (pqc.includePqcPublicKey) console.log("first operator transaction: registering its ML-DSA-87 key first (proof of possession)");
const tx = await rdk.connectTx(opSigner, {
  gasPrice: process.env.QORE_GAS_PRICE || "0.15uqor",
  pqcKeypair: pqc.keypair,
  includePqcPublicKey: pqc.includePqcPublicKey,
});
const send = {
  typeUrl: "/cosmos.bank.v1beta1.MsgSend",
  value: { fromAddress: op.address, toAddress: watcher.address, amount: [{ denom: "uqor", amount: AMOUNT_UQOR.toString() }] },
};
// The SDK's hybrid path (ECDSA + ML-DSA-87); the same one every rollup message uses.
const res = await (tx as unknown as { broadcast(m: unknown[], o: object): Promise<{ code: number; transactionHash: string; height: number; rawLog?: string; codespace?: string }> }).broadcast([send], {
  fee: "auto",
  memo: "Qorva: fund watchtower",
});
if (res.code !== 0) {
  const d = decodeRdkTxError({ code: res.code, codespace: res.codespace ?? "", rawLog: res.rawLog });
  throw new Error(`transfer refused: ${d.message}`);
}
console.log(`sent  tx ${res.transactionHash}  block ${res.height}`);
console.log(`      https://explore.qore.network/tx/${res.transactionHash}?network=testnet`);
const after = { op: BigInt(await rdk.rest.getBalance(op.address)), w: BigInt(await rdk.rest.getBalance(watcher.address)) };
console.log(`operator   ${uqorToQor(after.op)} QOR   watchtower ${uqorToQor(after.w)} QOR`);
