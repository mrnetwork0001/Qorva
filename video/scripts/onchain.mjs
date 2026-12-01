// Reads every transaction the film quotes back from QoreChain testnet (public REST, read-only)
// into data/onchain.json, and freezes the live board and bounty totals into data/live.json.
//   node scripts/onchain.mjs
// The figures in script.json and the scenes are quoted from these two files.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "../..");
const REST = "https://api-testnet.qore.host";
const SITE = process.env.QORVA_URL || "https://qorva.dev";
const explorer = (h) => `https://explore.qore.network/tx/${h}?network=testnet`;

const TXS = {
  challenge_bergwacht: ["A07740C72BE7687A070F5B94B1FDA10AE667BB32F05C48823D82DFA56C7DAC24", "Upheld fraud challenge: bergwacht-1 batch 2"],
  l2_batch0: ["5FFEAC8521852639637212EFEF3CA704879C7A5522120C9F19E146FCA80CEEAD", "qorva-l2 batch 0, anchored with ML-DSA-87"],
  l2_claim_a: ["C8A55DEDA04E5A9B85EB2F52E63ABB2F7277D5F52F7FA0042E468BA5F0E047A3", "qorva-l2 withdrawal claimed on L1 (0.3 QOR)"],
  l2_claim_b: ["BB27E4D1158350C2CFABC03D8BA08FB85C92AC8295E8B4E64190F2828A3DD7B8", "qorva-l2 withdrawal claimed on L1 (0.2 QOR)"],
  qorex_post: ["A4F7629C4E38C1FF7D44362C3DC399AFBDA89FC8FBC5670F72D981E4864FA548", "Inbox post signed in QoreX 1.2.6 (Android)"],
  kem_register: ["474C6EC03CF0C5612FA0B55280BD19B4E157244391DAD830C8A1F853CD9523A7", "ML-KEM-1024 key registered for the QoreX account (SDK)"],
  qorex_sealed: ["D9526CA05E0496D1D4103E99114E5B41428A9AFEB642FCE37EADE4146DA04802", "Message sealed to two ML-KEM keys, signed in QoreX"],
  drill_transfer: ["B12FF84DFA5AAED052E8C021817EC81CE00A929F7F2CA16DE35E8181531C8274", "Drill: honest L2 transfer B -> A, 0.1 QOR"],
  drill_batch: ["38B31AEF9F2348C40E21ADC1C4039DEAE47D7B0E3F57A58EC75C8AF7257DF1DD", "Drill: qorva-l2 batch 1 with a deliberately false state root"],
  drill_challenge: ["6B8154A4D27E7FEAB0D73DBC6BE525B81110BBD45D76F57C6BC51AE86C7EC954", "Drill: challenge upheld by an independent watcher, 1 block later"],
};

async function getJson(url, init) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, init);
      if (r.ok) return r.json();
      if (r.status < 500 && r.status !== 429) throw new Error(`${r.status} ${url}`);
    } catch (e) { if (i === 3) throw e; }
    await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
  }
}

const attrs = (ev) => Object.fromEntries((ev.attributes || []).map((a) => [a.key, a.value]));
const out = { readAt: new Date().toISOString(), rest: REST, txs: {} };
for (const [id, [hash, label]] of Object.entries(TXS)) {
  const j = await getJson(`${REST}/cosmos/tx/v1beta1/txs/${hash}`);
  const t = j.tx_response;
  const msgs = j.tx?.body?.messages || [];
  const m0 = msgs[0] || {};
  const evs = t.events || [];
  const find = (type) => evs.filter((e) => e.type === type).map(attrs);
  out.txs[id] = {
    label, hash, height: Number(t.height), time: t.timestamp, code: t.code,
    type: m0["@type"], memo: j.tx?.body?.memo || "",
    from: m0.sender || m0.poster || m0.challenger || m0.submitter || m0.creator || null,
    rollupId: m0.rollup_id || null, batchIndex: m0.batch_index ?? null,
    dataBytes: m0.data ? Buffer.from(m0.data, "base64").length : null,
    fraud: find("rdk_fraud_upheld")[0] || null,
    withdrawal: find("rdk_withdrawal_executed")[0] || null,
    gasUsed: Number(t.gas_used),
    explorer: explorer(hash),
  };
  console.log(`${id}: block ${t.height} ${t.timestamp} code ${t.code} ${m0["@type"]}`);
}
mkdirSync(join(ROOT, "data"), { recursive: true });
writeFileSync(join(ROOT, "data/onchain.json"), JSON.stringify(out, null, 1));

// The live board and bounties (the site is password-gated until judging: send the gate cookie).
const { createHash } = await import("node:crypto");
const cookie = `qorva_gate=${createHash("sha256").update(`qorva-gate:v1:${process.env.QORVA_GATE ?? ""}`).digest("hex")}`;
const board = await getJson(`${SITE}/api/health-board?wait=0`, { headers: { cookie } });
const b = board.board || board.data?.board || board;
const bounty = await getJson(`${SITE}/api/bounties`, { headers: { cookie } });
const bb = (bounty.data || bounty).board;
const live = {
  readAt: new Date().toISOString(),
  board: { generatedAt: b.generatedAt, ...b.totals },
  bounties: { generatedAt: bb.generatedAt, ...bb.totals, slashedQor: Number(bb.totals.slashedUqor) / 1e6, rewardQor: Number(bb.totals.rewardUqor) / 1e6 },
};
writeFileSync(join(ROOT, "data/live.json"), JSON.stringify(live, null, 1));
console.log("board", JSON.stringify(live.board));
console.log("bounties", JSON.stringify(live.bounties));
