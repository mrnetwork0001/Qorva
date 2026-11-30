/**
 * npm run qorva:watcher
 *
 * Shows the address of Qorva's testnet WATCHTOWER: a second account, separate from
 * the operator, that challenges fraudulent batches. If .env.local has no
 * QORVA_WATCHER_MNEMONIC yet, `--new` creates a fresh testnet-only mnemonic and
 * APPENDS it to .env.local (mode 600, git-ignored). Existing lines are never
 * rewritten, and the mnemonic is never printed: only the address.
 *
 *   npm run qorva:watcher            address + balance + what the challenge drill needs
 *   npm run qorva:watcher -- --new   create a watchtower key if none exists (never overwrites)
 */
import { appendFileSync, chmodSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Bip39, Random } from "@cosmjs/crypto";
import { createRdkClient, signerFromEnv, uqorToQor } from "@qorechain/rdk";

const ENV_FILE = path.join(process.cwd(), ".env.local");

function readEnv(): Record<string, string> {
  if (!existsSync(ENV_FILE)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(ENV_FILE, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const wantNew = process.argv.includes("--new");
let env = readEnv();

if (!env.QORVA_WATCHER_MNEMONIC) {
  if (!wantNew) {
    console.log("No watchtower key in .env.local. Run  npm run qorva:watcher -- --new  to create a testnet-only one.");
    process.exit(0);
  }
  const mnemonic = Bip39.encode(Random.getBytes(32)).toString();
  const prev = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
  const block =
    (prev && !prev.endsWith("\n") ? "\n" : "") +
    [
      "# Qorva watchtower (second account, challenges fraudulent batches) — created by `npm run qorva:watcher -- --new`. Testnet only. Never commit.",
      `QORVA_WATCHER_MNEMONIC=${mnemonic}`,
    ].join("\n") +
    "\n";
  appendFileSync(ENV_FILE, block, { mode: 0o600 });
  chmodSync(ENV_FILE, 0o600);
  env = readEnv();
  console.log("Created a testnet watchtower key in .env.local (appended; readable only by you; not printed).");
}

const signer = await signerFromEnv({ QORE_MNEMONIC: env.QORVA_WATCHER_MNEMONIC });
if (!signer) throw new Error("QORVA_WATCHER_MNEMONIC in .env.local is not a valid mnemonic.");
const [acct] = await signer.getAccounts();

const opSigner = await signerFromEnv({
  QORE_MNEMONIC: env.QORE_MNEMONIC,
  QORE_OPERATOR_PRIVATE_KEY_HEX: env.QORE_OPERATOR_PRIVATE_KEY_HEX,
});
const op = opSigner ? (await opSigner.getAccounts())[0].address : null;

const rdk = createRdkClient({ network: "testnet" });
const [bal, pqc, kem] = await Promise.all([
  rdk.rest.getBalance(acct.address),
  rdk.rest.getPqcAccount(acct.address).catch(() => null),
  rdk.rest.getKemKey(acct.address).catch(() => undefined),
]);
// A qledger-v1 challenge escrows no bond: the challenger pays gas only (~0.5–0.7 QOR on
// diana, measured on past MsgChallengeBatch txs), plus ~0.09 QOR for the first tx's
// ML-DSA-87 key registration, and ~0.5 QOR if it also registers an ML-KEM key.
const need = 2_000_000n;

console.log(`\nWatchtower address  ${acct.address}`);
console.log(`Balance             ${uqorToQor(bal)} QOR`);
console.log(`ML-DSA-87 key       ${pqc?.publicKey ? `registered (${pqc.algorithmName})` : "registered automatically by its first transaction"}`);
console.log(`ML-KEM-1024 key     ${kem ? `registered at block ${kem.registeredHeight}` : "not yet (kem-register does it)"}`);
if (op && op === acct.address) console.log("\nWARNING: the watchtower is the operator's own account. Use a separate key.");
console.log(
  BigInt(bal) >= need
    ? "\nFunded for the challenge drill. Restart `npm run dev` so the console sees QORVA_WATCHER_MNEMONIC."
    : `\nSend at least ${uqorToQor(need)} QOR (5 recommended) to the address above, then restart \`npm run dev\`.`
);
