/**
 * npm run qorva:crosscheck [-- <rollup>:<batch> ...]
 *
 * A second opinion on Qorva's settlement receipts from QoreChain's own tool. For each batch it runs:
 *
 *   1. Qorva's verifier: buildSettlementReceipt + verifySettlementReceipt against chain state (what
 *      /api/receipt and the receipt page use);
 *   2. QoreChain's official CLI, `qorollup receipt <rollup> <batch> --verify --json` (@qorechain/rdk-cli),
 *      as a separate process;
 *   3. the ML-DSA-87 signature alone, with @qorechain/pqc and the creator key read from chain (what
 *      the receipt page re-checks in the visitor's browser).
 *
 * The three must agree: the same receipt fields, the same verdict on all six checks, and a valid
 * signature. A copy with one digit of the state root changed must fail Qorva's verifier. Read-only:
 * nothing is signed or sent. Exit 0 when every batch agrees, 1 on any disagreement, 2 on an error.
 */
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { buildSettlementReceipt, createRdkClient, verifySettlementReceipt, type SettlementReceipt } from "@qorechain/rdk";
import { fetchCreatorKey, verifyAnchorSignature, type ReceiptForSignature } from "../src/lib/receipt-browser-verify";
import { plainChainError } from "../src/lib/chain-errors";

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const QOROLLUP = path.join(path.dirname(require.resolve("@qorechain/rdk-cli/package.json")), "dist/index.js");
const DEFAULTS = ["setoff-1:113", "qorva-l2:0"];
const FIELDS = ["chainId", "rollupId", "layerId", "batchIndex", "creator", "stateRoot", "layerHeight", "mainChainHeight", "anchoredAt", "pqcSignature"] as const;
const CHECKS = ["rollupLayerBinding", "batchStateRoot", "anchorOnChain", "creatorAuthority", "pqcSignature", "chainBinding"] as const;

const c = { g: (s: string) => `\x1b[32m${s}\x1b[0m`, r: (s: string) => `\x1b[31m${s}\x1b[0m`, d: (s: string) => `\x1b[2m${s}\x1b[0m` };
const targets = (process.argv.slice(2).filter((a) => a.includes(":")).length ? process.argv.slice(2) : DEFAULTS).map((t) => {
  const [rollup, batch] = t.split(":");
  if (!rollup || !/^\d+$/.test(batch ?? "")) throw new Error(`Use <rollup>:<batch>, got "${t}"`);
  return { rollup, batch: Number(batch) };
});

const rdk = createRdkClient({ network: "testnet" });
let disagreements = 0;
let errors = 0;

for (const { rollup, batch } of targets) {
  console.log(`\n${rollup} batch ${batch}`);
  try {
    // 1. Qorva
    const mine = await buildSettlementReceipt(rdk, rollup, batch);
    const mineV = await verifySettlementReceipt(mine, { client: rdk });
    const flipped = { ...mine, stateRoot: mine.stateRoot.slice(0, -1) + (mine.stateRoot.endsWith("0") ? "1" : "0") } as SettlementReceipt;
    const tamperedV = await verifySettlementReceipt(flipped, { client: rdk });

    // 2. qorollup, QoreChain's CLI, in its own process
    const { stdout } = await run(process.execPath, [QOROLLUP, "receipt", rollup, String(batch), "--verify", "--json"], { maxBuffer: 1 << 24, timeout: 120_000 });
    let theirs: { receipt: SettlementReceipt; verification: { valid: boolean; checks: Record<string, boolean> } };
    try {
      theirs = JSON.parse(stdout);
    } catch {
      throw new Error(`qorollup printed no JSON for ${rollup} ${batch}`);
    }

    // 3. the signature alone, @qorechain/pqc
    const key = await fetchCreatorKey(mine.creator);
    const sig = verifyAnchorSignature(mine as unknown as ReceiptForSignature, key.publicKey);

    const rows: [string, boolean, string][] = [];
    const diff = FIELDS.filter((f) => String(mine[f]) !== String(theirs.receipt[f]));
    rows.push(["same receipt from Qorva and qorollup", diff.length === 0, diff.length ? `differs: ${diff.join(", ")}` : `${FIELDS.length} fields identical`]);
    const checkDiff = CHECKS.filter((k) => mineV.checks[k] !== theirs.verification.checks[k]);
    rows.push(["same verdict on all six checks", checkDiff.length === 0 && mineV.valid === theirs.verification.valid, `Qorva ${mineV.valid ? "valid" : "NOT valid"} · qorollup ${theirs.verification.valid ? "valid" : "NOT valid"}${checkDiff.length ? ` · differ: ${checkDiff.join(", ")}` : ""}`]);
    rows.push(["ML-DSA-87 signature, @qorechain/pqc", sig.ok === Boolean(mineV.checks.pqcSignature), `${sig.ok ? `valid (${sig.version})` : "invalid"} · key ${key.publicKey.length} bytes from chain`]);
    rows.push(["tampered copy rejected by Qorva", !tamperedV.valid, tamperedV.valid ? "ACCEPTED" : `rejected (${CHECKS.filter((k) => !tamperedV.checks[k]).length} checks fail)`]);
    for (const [what, ok, note] of rows) {
      console.log(`  ${ok ? c.g("✓") : c.r("✗")} ${what.padEnd(40)} ${c.d(note)}`);
      if (!ok) disagreements++;
    }
  } catch (e) {
    errors++;
    console.log(`  ${c.r("!")} ${plainChainError(e).message}`);
  }
}

console.log(
  disagreements || errors
    ? c.r(`\n${disagreements} disagreement(s), ${errors} error(s)`)
    : c.g(`\nQorva, qorollup and @qorechain/pqc agree on ${targets.length} receipt(s).`)
);
process.exit(errors ? 2 : disagreements ? 1 : 0);
