/**
 * npm run qorva:register-kem -- <key-file.json> [--dry-run] [--replace]
 *
 * Publishes the public half of an ML-KEM-1024 key made in Qorva's My account (the saved
 * "qorva-ml-kem-1024-key" file) in QoreChain's KEM registry, signed with the SDK.
 *
 * Why this is a command and not a button: QoreX keeps MsgRegisterKEMKey for itself ("managed by
 * the wallet itself, not by a website") and does not register KEM keys yet. QoreChain's advice for
 * the hackathon is to register the key once with the SDK and keep rollup actions in QoreX.
 *
 * The recovery phrase of the account is read from QORVA_KEM_MNEMONIC, or asked for with hidden
 * input. It is never taken from the command line (shell history), never written anywhere, never
 * printed. Use a testnet account. The SDK checks that the phrase produces the ML-DSA-87 key the
 * chain holds for the account and refuses otherwise, so a mismatch costs nothing.
 *
 *   --dry-run   simulate on the chain (checks account, keys, fee) and send nothing
 *   --replace   allow replacing a different ML-KEM key already registered for the account
 */
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import {
  bytesToHex,
  createRdkClient,
  hexToBytes,
  kemKeyFingerprint,
  pqcKeypairFromEnv,
  registerKemKeyMsg,
  signerFromEnv,
  uqorToQor,
} from "@qorechain/rdk";

const EXPLORER = "https://explore.qore.network/tx/";
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const replace = args.includes("--replace");
const file = args.find((a) => !a.startsWith("--"));

function fail(msg: string): never {
  console.error(`\n  ✗ ${msg}\n`);
  process.exit(1);
}

if (!file) fail("Usage: npm run qorva:register-kem -- <qorva-ml-kem-1024-….json> [--dry-run] [--replace]");

// ---------------------------------------------------------------- the key file
let key: { kind?: string; seedHex?: string; publicKeyHex?: string; address?: string };
try {
  key = JSON.parse(readFileSync(file, "utf8"));
} catch (e) {
  fail(`Could not read ${file} as JSON (${e instanceof Error ? e.message : e}).`);
}
if (key.kind !== "qorva-ml-kem-1024-key" || typeof key.seedHex !== "string") {
  fail('Not a Qorva ML-KEM key file (expected kind "qorva-ml-kem-1024-key" with seedHex). Save it from My account → ML-KEM-1024 → Create.');
}
const seed = hexToBytes(key.seedHex);
if (seed.length !== 64) fail(`The seed is ${seed.length} bytes; an ML-KEM-1024 seed is 64.`);
const publicKey = ml_kem1024.keygen(seed).publicKey;
if (key.publicKeyHex && bytesToHex(publicKey) !== key.publicKeyHex.replace(/^0x/i, "").toLowerCase()) {
  fail("The key file is damaged: its seed does not produce the public key saved with it.");
}
const fingerprint = bytesToHex(kemKeyFingerprint(bytesToHex(publicKey)));

// ---------------------------------------------------------------- the account
async function askHidden(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) fail("Set QORVA_KEM_MNEMONIC, or run this in a terminal to type the recovery phrase.");
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
  let muted = false;
  out._writeToOutput = (s: string) => {
    if (!muted) out.output.write(s);
  };
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer.trim());
    });
    muted = true;
  });
}

const mnemonic =
  process.env.QORVA_KEM_MNEMONIC?.trim() || (await askHidden("  Recovery phrase of the testnet account (hidden, not saved): "));
const env = { QORE_MNEMONIC: mnemonic };
const signer = await signerFromEnv(env).catch(() => undefined);
if (!signer) fail("That is not a valid recovery phrase.");
const [acct] = await signer.getAccounts();
const address = acct.address;

console.log(`\n  Account      ${address}`);
console.log(`  ML-KEM key   ${fingerprint.slice(0, 16)}… (${publicKey.length} bytes)${key.address ? `, made for ${key.address}` : ""}`);
if (key.address && key.address !== address) {
  fail(`This key file was made in My account for ${key.address}, but the phrase opens ${address}. Use the matching phrase or key file.`);
}

const rdk = createRdkClient({ network: "testnet" });
const balance = await rdk.rest.getBalance(address).catch(() => undefined);
if (balance !== undefined) {
  console.log(`  Balance      ${uqorToQor(balance)} QOR`);
  if (balance === "0" && !dryRun) fail(`${address} has no QOR for the fee. Get testnet QOR from the faucet first.`);
}

const existing = await rdk.rest.getKemKey(address).catch(() => undefined);
if (existing) {
  const same = String(existing.publicKey).replace(/^0x/i, "").toLowerCase() === bytesToHex(publicKey);
  if (same) {
    console.log(`\n  ✓ Already registered at block ${existing.registeredHeight}. Nothing to do.\n`);
    process.exit(0);
  }
  if (!replace) fail(`${address} already has a different ML-KEM key (block ${existing.registeredHeight}). Re-run with --replace to replace it; messages sealed to the old key still need the old key file.`);
  console.log(`  Replacing    the key registered at block ${existing.registeredHeight}`);
}

// ---------------------------------------------------------------- sign (hybrid: classical + ML-DSA-87)
let pqc;
try {
  pqc = await pqcKeypairFromEnv(rdk, address, env);
} catch (e) {
  fail(
    `${e instanceof Error ? e.message : e}\n    QoreX may derive its ML-DSA-87 key differently from the SDK; in that case this account can only sign through QoreX.`
  );
}
if (!pqc) fail("Could not derive an ML-DSA-87 key from the recovery phrase.");
console.log(`  ML-DSA-87    ${pqc.registered ? `registered on chain, matches this phrase (${pqc.derivation})` : "not registered yet: this transaction registers it too"}`);

const client = await rdk.connectTx(signer, {
  gasPrice: process.env.QORE_GAS_PRICE || "0.15uqor",
  pqcKeypair: pqc.keypair,
  includePqcPublicKey: pqc.includePqcPublicKey,
});

if (dryRun) {
  const msg = registerKemKeyMsg({ sender: address, publicKey: bytesToHex(publicKey) });
  try {
    const gas = await client.simulate([msg as never], "Qorva: register ML-KEM-1024 key");
    console.log(`\n  ✓ Dry run passed: the chain would accept it (about ${gas.toLocaleString()} gas). Nothing was sent.\n`);
  } catch (e) {
    fail(`The chain would refuse it: ${e instanceof Error ? e.message : e}`);
  }
  process.exit(0);
}

try {
  const res = await client.registerKemKey({ publicKey }, { fee: "auto", memo: "Qorva: register ML-KEM-1024 key" });
  if (res.code !== 0) fail(`Refused by the chain (code ${res.code}): ${res.rawLog}`);
  console.log(`\n  ✓ Registered at block ${res.height}`);
  console.log(`    ${EXPLORER}${res.transactionHash}?network=testnet`);
  console.log("    Re-check My account in Qorva: the ML-KEM-1024 row turns green. Keep the key file: it opens your Inbox.\n");
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
