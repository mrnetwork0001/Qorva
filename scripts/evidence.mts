/**
 * npm run qorva:evidence
 *
 * Writes EVIDENCE.md at the repo root: one table per hackathon requirement, built
 * from the testnet sequencer's tx log (.qorva/testnet-<rollup>.json) and re-checked
 * against the chain right now. It never invents a hash: a requirement with no
 * transaction yet reads "pending — not yet run". The settlement receipt and the
 * sealed-post read-back are executed live (read-only).
 */
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRdkClient, signerFromEnv, uqorToQor } from "@qorechain/rdk";
import { loadEnvLocal } from "./_env";

loadEnvLocal();
const lib = await import("../src/lib/testnet-sequencer");
const { fraudUpheldEvents } = await import("../src/lib/watchtower");

const EXPLORER = "https://explore.qore.network/tx/";
const PENDING = "pending — not yet run";
const rdk = createRdkClient({ network: "testnet" });
const rest = rdk.rest;
const rollupId = (process.env.QORVA_ROLLUP_ID || "qorva-l2").trim();
const OUT = process.env.QORVA_EVIDENCE_OUT || path.join(process.cwd(), "EVIDENCE.md");

const hasState = existsSync(path.join(process.cwd(), ".qorva", `testnet-${rollupId}.json`));
const s = hasState ? lib.readStateSummary() : null;
const log = s?.log ?? [];

const esc = (v: unknown) => String(v ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
const link = (h: string) => `[\`${h.slice(0, 10)}…${h.slice(-6)}\`](${EXPLORER}${h}?network=testnet)`;
const short = (h?: string) => (h ? `\`${h.replace(/^0x/, "").slice(0, 16)}…\`` : "—");

/** Re-read a logged tx from the chain: its height and result code. Never trusts the log alone. */
const txCache = new Map<string, { found: boolean; code: number; height: number }>();
async function onChain(hash: string) {
  if (txCache.has(hash)) return txCache.get(hash)!;
  let v = { found: false, code: -1, height: 0 };
  try {
    const raw = (await rest.getTx(hash)) as { tx_response?: { code?: number; height?: string } };
    v = { found: true, code: Number(raw.tx_response?.code ?? 0), height: Number(raw.tx_response?.height ?? 0) };
  } catch {
    /* not found or not indexed */
  }
  txCache.set(hash, v);
  return v;
}
const verdict = (v: { found: boolean; code: number }) => (!v.found ? "not found on chain" : v.code === 0 ? "✓ code 0" : `✗ code ${v.code}`);

async function txTable(rows: typeof log, extra?: (r: (typeof log)[number]) => string, extraHead = "Detail") {
  if (!rows.length) return `_${PENDING}_\n`;
  const lines = [`| Step | Tx hash | Block | On chain | ${extraHead} |`, "|---|---|---|---|---|"];
  for (const r of [...rows].reverse()) {
    const v = await onChain(r.hash);
    lines.push(`| ${esc(r.label)} | ${link(r.hash)} | ${v.height || r.height} | ${verdict(v)} | ${esc(extra ? extra(r) : "")} |`);
  }
  return lines.join("\n") + "\n";
}
const ok = (action: string) => log.filter((r) => r.ok && r.action === action);
const detail = (r: (typeof log)[number], ...keys: string[]) =>
  keys
    .filter((k) => r.detail?.[k] !== undefined)
    .map((k) => `${k} ${String(r.detail![k]).length > 24 ? short(String(r.detail![k])) : r.detail![k]}`)
    .join(", ");

// ------------------------------------------------------------------ addresses
async function addressOf(env: Record<string, string | undefined>) {
  const signer = await signerFromEnv(env);
  return signer ? (await signer.getAccounts())[0].address : null;
}
const operator =
  (await addressOf({ QORE_MNEMONIC: process.env.QORE_MNEMONIC, QORE_OPERATOR_PRIVATE_KEY_HEX: process.env.QORE_OPERATOR_PRIVATE_KEY_HEX })) ??
  s?.addresses.operator ??
  null;
const watcher =
  (process.env.QORVA_WATCHER_MNEMONIC ? await addressOf({ QORE_MNEMONIC: process.env.QORVA_WATCHER_MNEMONIC }) : null) ??
  s?.addresses.watcher ??
  null;

const [height, rollup] = await Promise.all([rest.getLatestHeight(), rest.getRollup(rollupId).catch(() => null)]);
const md: string[] = [];
md.push(
  `# Qorva — on-chain evidence (QoreChain testnet \`${lib.CHAIN_ID}\`)`,
  "",
  `Generated ${new Date().toISOString()} at chain height ${height} by \`npm run qorva:evidence\`. ` +
    `Every hash below comes from Qorva's sequencer log and was re-read from the chain when this file was generated; ` +
    `rows say \`${PENDING}\` where no transaction exists yet. Explorer: ${EXPLORER}<hash>?network=testnet.`,
  "",
  `Rollup: \`${rollupId}\` — ${rollup ? `${rollup.status.replace("ROLLUP_STATUS_", "").toLowerCase()}, ${rollup.executionVm}, sequencing ${rollup.sequencing || "sequencer"}, creator \`${rollup.creator}\`` : "not created yet"}.`,
  ""
);

// ------------------------------------------------------------------ 1. ML-DSA batches
md.push("## 1. ML-DSA-signed batches", "");
md.push("Batches submitted with the rollup creator's **ML-DSA-87** anchor signature (`submitBatch`, `anchor: \"require\"`), every transaction signed hybrid (secp256k1 + ML-DSA-87).", "");
const batchRows = ok("batch");
md.push(
  await txTable(batchRows, (r) => {
    const bi = r.detail?.batchIndex;
    return [bi !== undefined ? `batch ${bi}` : "", detail(r, "stateRoot", "withdrawals")].filter(Boolean).join(", ");
  })
);
if (batchRows.length) {
  const lines = ["| Batch | Status on chain | State root |", "|---|---|---|"];
  for (const r of batchRows) {
    const bi = Number(r.detail?.batchIndex);
    const b = await rest.getBatch(rollupId, bi).catch(() => null);
    lines.push(`| ${bi} | ${b ? esc(b.status) : "not found"} | ${short(b?.stateRoot)} |`);
  }
  md.push(lines.join("\n"), "");
}
md.push("L2 transactions inside those batches, each signed with **ML-DSA-44** and posted to the inbox (`postRollupData`):", "");
md.push(await txTable([...ok("transfer"), ...ok("withdraw")].sort((a, b) => (a.at < b.at ? 1 : -1)), (r) => detail(r, "nonce", "bytes")));

// ------------------------------------------------------------------ 2. Withdrawal
md.push("## 2. Withdrawal", "");
md.push("An L2 withdrawal request (ML-DSA-44) settles in a batch's withdrawals root; after the challenge window it is paid on L1 with `executeWithdrawal` and a Merkle proof.", "");
md.push("**Requests (L2 → inbox)**", "");
md.push(await txTable(ok("withdraw"), (r) => detail(r, "nonce")));
md.push("**Payouts on L1 (`executeWithdrawal`)**", "");
md.push(await txTable(ok("claim"), (r) => detail(r, "batchIndex", "proofHashes")));

// ------------------------------------------------------------------ 3. Receipt
md.push("## 3. Verified settlement receipt", "");
md.push("Built with `buildSettlementReceipt` and verified live with `verifySettlementReceipt(receipt, { client })` (every field re-read from the chain; only this mode can be valid). The same receipt with one hex digit of the root changed must fail.", "");
const receiptBatches = [...new Set(batchRows.map((r) => Number(r.detail?.batchIndex)).filter((n) => Number.isInteger(n)))];
if (!receiptBatches.length) md.push(`_${PENDING}_`, "");
for (const bi of receiptBatches.sort((a, b) => a - b)) {
  try {
    const { receipt, verification, forgedRejected } = await lib.settlementReceipt(bi);
    md.push(
      `**Batch ${bi}** — ${verification.valid ? "✓ VALID" : "✗ NOT VALID"} (mode \`${verification.mode}\`), ${receipt.algorithm} signature by \`${receipt.creator}\`, anchored at main-chain height ${receipt.mainChainHeight}; root \`${receipt.stateRoot}\`. Forged copy: ${forgedRejected ? "✓ rejected" : "✗ accepted"}.`,
      "",
      "| Check | Result |",
      "|---|---|",
      ...Object.entries(verification.checks).map(([k, v]) => `| ${k} | ${v ? "✓" : "✗"} |`),
      ""
    );
  } catch (e) {
    md.push(`**Batch ${bi}** — receipt not available yet: ${esc(e instanceof Error ? e.message : e)}`, "");
  }
}

// ------------------------------------------------------------------ 4. Watchtower
md.push("## 4. Watchtower challenge", "");
md.push(
  "A deliberate **fault-injection drill**: the operator submits one batch whose state root has one byte flipped (unanchored). Qorva's watchtower — a second account — rebuilds the parent ledger and inbox range from the chain alone, checks the proof with `checkQledgerFraud`, then sends `challengeBatch`. The chain re-executes, removes the batch, rolls the inbox back and slashes the submitter bond (50% burned, 50% to the challenger).",
  ""
);
md.push("**Fault injection (operator)**", "");
md.push(await txTable(ok("cheat"), (r) => detail(r, "batchIndex", "wrongStateRoot", "honestStateRoot")));
md.push("**Challenge (watchtower)**", "");
md.push(await txTable(ok("challenge"), (r) => detail(r, "batchIndex", "proofBytes", "slashed", "challengerReward", "burned")));
const challenges = s?.drill.challenges ?? [];
if (challenges.length) {
  md.push("| Batch | Batch after | Operator bond before → after | Watchtower before → after |", "|---|---|---|---|");
  for (const c of challenges) {
    md.push(
      `| ${c.batchIndex} | ${esc(c.batchAfter)} | ${uqorToQor(c.operatorBondBeforeUqor)} → ${uqorToQor(c.operatorBondAfterUqor)} QOR | ${uqorToQor(c.watcherBeforeUqor)} → ${uqorToQor(c.watcherAfterUqor)} QOR |`
    );
  }
  md.push("");
}
const upheld = rollup ? await fraudUpheldEvents(rest, rollupId).catch(() => []) : [];
if (upheld.length) {
  md.push("`rdk_fraud_upheld` events the chain emitted for this rollup (read from the tx index):", "", "| Tx | Block | Batch | Challenger | Slashed | Reward | Burned |", "|---|---|---|---|---|---|---|");
  for (const u of upheld) md.push(`| ${link(u.tx)} | ${u.height} | ${u.batchIndex} | \`${u.challenger}\` | ${u.slashed} | ${u.challengerReward} | ${u.burned} |`);
  md.push("");
}

// ------------------------------------------------------------------ 5. ML-KEM
md.push("## 5. ML-KEM data protection", "");
md.push(
  "ML-KEM-1024 encapsulation keys published in the chain's KEM registry (`registerKemKey`); a batch manifest sealed to the registered keys (`sealEnvelope`) and posted to the rollup inbox (`postRollupData`; qledger-v1 executes it as a no-op entry). The read-back fetches the post from the chain and opens it with a recipient's key; a fresh key must fail.",
  ""
);
md.push("**Key registration**", "");
md.push(await txTable(ok("kem-register"), (r) => detail(r, "address", "fingerprint")));
for (const [who, addr, fp] of [
  ["operator", operator, s?.kem.operatorFingerprint],
  ["watchtower", watcher, s?.kem.watcherFingerprint],
] as const) {
  if (!addr) continue;
  const k = await rest.getKemKey(addr).catch(() => undefined);
  md.push(`- ${who} \`${addr}\`: ${k ? `${k.algorithmName} key on chain since block ${k.registeredHeight}` : "no KEM key on chain"}${fp ? ` (local key fingerprint \`${fp.slice(0, 16)}…\`)` : ""}`);
}
md.push("", "**Sealed posts**", "");
md.push(await txTable(ok("sealed-post"), (r) => detail(r, "bytes", "recipients", "sequence", "plaintextSha256")));
if (s?.kem.posts.length) {
  try {
    const out = await lib.runAction({ action: "kem-open" }); // read-only
    md.push(`**Read-back of the latest sealed post** — ${out.data?.ok ? "✓" : "✗"}`, "", ...out.report.map((l) => `- ${l}`), "");
  } catch (e) {
    md.push(`**Read-back** failed: ${esc(e instanceof Error ? e.message : e)}`, "");
  }
}

// ------------------------------------------------------------------ 6. PQC registration
md.push("## 6. PQC key registration (ML-DSA-87)", "");
md.push("Each account's first hybrid transaction registers its ML-DSA-87 public key with a proof of possession (`MsgRegisterPQCKeyV2`). Found through the chain's `pqc_key_registered` event:", "");
const pqcRows: string[] = [];
for (const [who, addr] of [
  ["operator", operator],
  ["watchtower", watcher],
] as const) {
  if (!addr) continue;
  const [txs, acct] = await Promise.all([
    rest.searchTxs(`pqc_key_registered.address='${addr}'`).catch(() => []) as Promise<Array<{ txhash?: string; height?: string }>>,
    rest.getPqcAccount(addr).catch(() => null),
  ]);
  for (const t of txs) pqcRows.push(`| ${who} | \`${addr}\` | ${link(String(t.txhash))} | ${t.height} | ${esc(acct?.algorithmName ?? "")} |`);
}
md.push(pqcRows.length ? ["| Account | Address | Tx hash | Block | Algorithm on chain |", "|---|---|---|---|---|", ...pqcRows].join("\n") : `_${PENDING}_`, "");

// ------------------------------------------------------------------ addresses
md.push("## Addresses used", "");
md.push(`- Operator (rollup creator, sequencer, submitter): ${operator ? `\`${operator}\`` : "not configured"}`);
md.push(`- Watchtower (challenger, second account): ${watcher ? `\`${watcher}\`` : "not configured"}`);
md.push(`- Rollup: \`${rollupId}\``);
for (const a of s?.l2 ?? []) md.push(`- L2 account ${a.label} (ML-DSA-44 account id): \`${a.accountIdHex}\``);
md.push("");
if (existsSync(path.join(process.cwd(), "THREAT_MODEL.md"))) md.push("Threat model: see [THREAT_MODEL.md](THREAT_MODEL.md).", "");

writeFileSync(OUT, md.join("\n"));
const pendingCount = md.filter((l) => l.includes(PENDING)).length;
console.log(`Wrote ${OUT} (${pendingCount} section${pendingCount === 1 ? "" : "s"} still pending).`);
