/**
 * npm run qorva:operator
 *
 * Shows the address of Qorva's testnet operator. If .env.local has no operator key
 * yet, it creates a fresh testnet-only mnemonic, writes it to .env.local (mode 600,
 * git-ignored) and prints only the address. The mnemonic is never printed.
 *
 *   npm run qorva:operator            address + balance + what the rollup still needs
 *   npm run qorva:operator -- --new   create a key if none exists (never overwrites)
 */
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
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
const hasKey = Boolean(env.QORE_MNEMONIC || env.QORE_OPERATOR_PRIVATE_KEY_HEX);

if (!hasKey) {
  if (!wantNew) {
    console.log("No operator key in .env.local. Run  npm run qorva:operator -- --new  to create a testnet-only one.");
    process.exit(0);
  }
  const mnemonic = Bip39.encode(Random.getBytes(32)).toString();
  const prev = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
  const lines = prev.split("\n").filter((l) => l && !/^\s*QORE_MNEMONIC\s*=/.test(l));
  lines.push(
    "# Qorva testnet operator — created by `npm run qorva:operator -- --new`. Testnet only. Never commit.",
    "QORE_NETWORK=testnet",
    `QORE_MNEMONIC=${mnemonic}`,
    "QORE_GAS_PRICE=0.15uqor",
    "QORVA_ROLLUP_ID=qorva-l2"
  );
  writeFileSync(ENV_FILE, lines.join("\n") + "\n", { mode: 0o600 });
  chmodSync(ENV_FILE, 0o600);
  env = readEnv();
  console.log("Created a testnet operator key in .env.local (readable only by you; not printed).");
}

const signer = await signerFromEnv(env);
if (!signer) throw new Error("Could not build a signer from .env.local.");
const [acct] = await signer.getAccounts();
const rdk = createRdkClient({ network: "testnet" });
const [bal, params] = await Promise.all([rdk.rest.getBalance(acct.address), rdk.rest.getParams()]);
const need = BigInt(params.minStakeForRollup) + BigInt(params.minSubmitterBond ?? "1000000000") + 54_000_000n;

console.log(`\nOperator address  ${acct.address}`);
console.log(`Balance           ${uqorToQor(bal)} QOR`);
console.log(
  `Rollup needs      ~${uqorToQor(need)} QOR  (stake ${uqorToQor(params.minStakeForRollup)}, bond ${uqorToQor(
    params.minSubmitterBond ?? "1000000000"
  )}, deposits + fees ~54)`
);
console.log(BigInt(bal) >= need ? "\nFunded. Restart `npm run dev` and open /console?view=testnet." : "\nSend testnet QOR to the address above (grant or faucet), then open /console?view=testnet.");
