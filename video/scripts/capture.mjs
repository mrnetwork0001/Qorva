// Records the live Qorva site (https://qorva.dev) and QoreChain's explorer for the demo film.
//   node scripts/capture.mjs                 all clips
//   ONLY=memo,usecases node scripts/capture.mjs   just those (marks/meta are merged)
// Output: .cache/frames/<clip>/ (JPEG screencast + frames.json), .cache/marks.json (event times),
// .cache/meta.json (per clip: element rects in CSS px) and stills in public/stills/.
// scripts/encode.mjs turns the frames into public/footage/<clip>.mp4.
//
// The window is 1600x900 CSS px at device scale 2 (frames 3200x1800). Nothing here writes:
// every clip is a page view, a scroll, a lookup (Exits), or sealing a message in the browser
// with no wallet connected (Inbox: nothing is signed or posted). No transaction is sent.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { launch, sleep } from "./cdp.mjs";

const BASE = process.env.BASE || "https://qorva.dev";
const ROOT = resolve(new URL("..", import.meta.url).pathname);
const FRAMES = join(ROOT, ".cache/frames");
const STILLS = join(ROOT, "public/stills");
const SCALE = 2;
const VIEW = { w: 1600, h: 900 };
const ONLY = process.env.ONLY?.split(",");
const want = (clip) => !ONLY || ONLY.includes(clip);
mkdirSync(FRAMES, { recursive: true });
mkdirSync(STILLS, { recursive: true });

const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {});
const marks = readJson(join(ROOT, ".cache/marks.json"));
const meta = readJson(join(ROOT, ".cache/meta.json"));
const mark = (k) => { marks[k] = Date.now() / 1000; log("mark", k); };
const save = () => {
  writeFileSync(join(ROOT, ".cache/marks.json"), JSON.stringify(marks, null, 1));
  writeFileSync(join(ROOT, ".cache/meta.json"), JSON.stringify(meta, null, 1));
};

// A visible pointer (headless Chrome draws none), a click ring and an eased scroll helper.
const OVERLAY = `(() => {
  window.__ease = (el, prop, to, ms) => new Promise((done) => {
    const from = el[prop]; const start = performance.now();
    const f = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => { const p = Math.min(1, (now - start) / ms); el[prop] = from + (to - from) * f(p); if (p < 1) requestAnimationFrame(step); else done(el[prop]); };
    requestAnimationFrame(step);
  });
  if (document.getElementById('__cur')) return;
  const s = document.createElement('style');
  s.textContent = 'html{scroll-behavior:auto!important}#__cur{position:fixed;left:-40px;top:-40px;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;background:rgba(255,255,255,.96);box-shadow:0 0 0 2px rgba(202,165,61,.85),0 4px 16px rgba(0,0,0,.5);z-index:2147483647;pointer-events:none;opacity:0;transition:opacity .3s ease,transform .12s ease-out,left .8s cubic-bezier(.22,1,.36,1),top .8s cubic-bezier(.22,1,.36,1)}#__cur.down{transform:scale(.7)}.__ring{position:fixed;width:48px;height:48px;margin:-24px 0 0 -24px;border-radius:50%;border:2px solid rgba(227,196,111,.95);z-index:2147483646;pointer-events:none;animation:__r .6s ease-out forwards}@keyframes __r{from{transform:scale(.3);opacity:1}to{transform:scale(1.6);opacity:0}}';
  document.head.appendChild(s);
  const c = document.createElement('div'); c.id = '__cur'; document.body.appendChild(c);
})()`;

let b;
const js = (e) => b.js(e);
async function overlay() { await js(OVERLAY); }
async function glide(x, y, settle = 900) {
  await js(`(() => { const k = document.getElementById('__cur'); if (k) { k.style.opacity = '1'; k.style.left = '${x}px'; k.style.top = '${y}px'; } })()`);
  await sleep(820);
  await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await sleep(Math.max(0, settle - 820));
}
async function cursorAt(x, y) {
  await js(`(() => { const k = document.getElementById('__cur'); if (!k) return; const t = k.style.transition; k.style.transition = 'opacity .3s ease'; k.style.left = '${x}px'; k.style.top = '${y}px'; k.offsetWidth; k.style.transition = t; k.style.opacity = '1'; })()`);
}
async function cursorHide() { await js(`(() => { const k = document.getElementById('__cur'); if (k) k.style.opacity = '0'; })()`); }
async function clickAt(x, y) {
  await js(`(() => { const k = document.getElementById('__cur'); k?.classList.add('down'); const r = document.createElement('div'); r.className = '__ring'; r.style.left = '${x}px'; r.style.top = '${y}px'; document.body.appendChild(r); setTimeout(() => { k?.classList.remove('down'); r.remove(); }, 650); })()`);
  await b.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await sleep(90);
  await b.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
}
const centerOf = (finder) => js(`(() => { const e = ${finder}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
const rectOf = async (finder) => { const r = await b.rectOf(finder); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; };
/** Absolute document y of an element's top. */
const docY = (finder) => js(`(() => { const e = ${finder}; return e ? Math.round(e.getBoundingClientRect().top + scrollY) : null; })()`);
const scrollTo = (y, ms) => js(`window.__ease(document.scrollingElement, 'scrollTop', ${y}, ${ms})`);
const parkMouse = () => b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: VIEW.w - 4, y: VIEW.h - 4 });
/** Glide to an element and click it (real mouse events). */
async function press(finder, settle = 700) {
  const p = await centerOf(finder);
  if (!p) throw new Error("press: not found " + finder.slice(0, 90));
  await glide(p.x, p.y, 1000);
  await clickAt(p.x, p.y);
  await sleep(settle);
  return p;
}
/** Types text into the focused field, a key at a time, like a person. */
async function typeText(text, cps = 16) {
  for (const ch of text) {
    await b.send("Input.insertText", { text: ch });
    await sleep(1000 / cps + Math.random() * 30);
  }
}
const byText = (sel, text) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim().replace(/\\s+/g, ' ').startsWith(${JSON.stringify(text)}))`;
const byAria = (sel, label) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => (e.getAttribute('aria-label') || '').startsWith(${JSON.stringify(label)}))`;
const heading = (text) => byText("h1,h2,h3", text);
async function waitFor(cond, ms = 30000, what = cond) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await js(`!!(${cond})`).catch(() => false)) return true; await sleep(400); }
  throw new Error("timed out waiting for " + String(what).slice(0, 120));
}

let stopRec = null;
async function rec(name) {
  const dir = join(FRAMES, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  stopRec = await b.screencast(dir);
  if (meta[name]) meta[name].rects = {};
  mark(`${name}:start`);
}
async function endRec(name) {
  if (!stopRec) return;
  mark(`${name}:end`);
  const frames = await stopRec();
  stopRec = null;
  const span = frames.length > 1 ? frames[frames.length - 1].t - frames[0].t : 0;
  log(`${name}: ${frames.length} frames over ${span.toFixed(1)}s (${(frames.length / Math.max(span, 0.001)).toFixed(1)} fps)`);
}
function setMeta(clip, data) {
  const prev = meta[clip] || {};
  meta[clip] = { deviceScale: SCALE, viewport: VIEW, ...prev, ...data, rects: { ...(prev.rects || {}), ...(data.rects || {}) } };
}
async function still(name, finder) { await b.shot(join(STILLS, `${name}.png`), finder); log("still", name); }

/** Opens a route, waits for it to settle, adds the pointer. */
async function open(url, { settle = 5000 } = {}) {
  await b.goto(url.startsWith("http") ? url : BASE + url, settle);
  await overlay();
  await parkMouse();
}

const secTop = (id) => docY(`document.getElementById(${JSON.stringify(id)})`);
const dismiss = async (...labels) => { for (const l of labels) await js(`(() => { const e = [...document.querySelectorAll('button,a')].find((x) => x.textContent.trim() === ${JSON.stringify(l)}); if (e) e.click(); })()`).catch(() => {}); };

// ---------------------------------------------------------------- clips
const CLIPS = {};
const bodyHas = (re) => `${re}.test(document.body.innerText)`;

/** The landing hero. */
CLIPS.hero = async () => {
  await open("/", { settle: 6000 });
  setMeta("hero", { url: "qorva.dev" });
  await rec("hero");
  await sleep(6000);
  await scrollTo(420, 3000);
  await sleep(2500);
  await endRec("hero");
  await still("hero");
};

/** The network board: every qledger-v1 rollup re-executed. */
CLIPS.network = async () => {
  await open("/network", { settle: 4000 });
  await waitFor(bodyHas("/SWEPT|Reproduced/"), 60000);
  await sleep(3000);
  setMeta("network", { url: "qorva.dev/network" });
  await rec("network");
  await sleep(3500);
  mark("network.table");
  await scrollTo(520, 3500);
  await sleep(4500);
  await endRec("network");
  await still("network");
};

/** Replay of veil-pay-1: batches stream in and reproduce. */
CLIPS.replay = async () => {
  await open("/console?view=replay&rollup=bergwacht-1", { settle: 2500 });
  setMeta("replay", { url: "qorva.dev/console?view=replay" });
  await b.goto(BASE + "/console?view=replay&rollup=setoff-1", 200);
  await rec("replay");
  await overlay();
  await waitFor(bodyHas("/Select a batch/"), 20000).catch(() => {});
  await sleep(12000);
  mark("replay.done");
  await sleep(4000);
  await endRec("replay");
  await still("replay");
};

/** A settlement receipt: six checks VALID, the tampered copy NOT VALID. */
CLIPS.receipt = async () => {
  await open("/receipt/setoff-1/113", { settle: 3000 });
  await waitFor(bodyHas("/Valid on QoreChain|NOT VALID/"), 60000);
  await sleep(1500);
  setMeta("receipt", { url: "qorva.dev/receipt/setoff-1/113" });
  await rec("receipt");
  await sleep(3500);
  const y = await docY(heading("Six checks"));
  mark("receipt.checks");
  await scrollTo(Math.max(0, (y ?? 700) - 90), 3000);
  await sleep(5000);
  mark("receipt.tampered");
  await scrollTo(Math.max(0, (y ?? 700) + 260), 2500);
  await sleep(3500);
  await endRec("receipt");
  await still("receipt");
};

/** Bounties: every upheld fraud proof, read from chain events. */
CLIPS.bounties = async () => {
  await open("/bounties", { settle: 4000 });
  await waitFor(bodyHas("/VERIFIED ON CHAIN/"), 60000);
  await sleep(1500);
  setMeta("bounties", { url: "qorva.dev/bounties" });
  await rec("bounties");
  await sleep(4000);
  const y = await docY(heading("Every slash"));
  mark("bounties.list");
  await scrollTo(Math.max(0, (y ?? 900) - 80), 3200);
  await sleep(4500);
  await endRec("bounties");
  await still("bounties");
};

/** Alerts: what triggers one. */
CLIPS.alerts = async () => {
  await open("/alerts", { settle: 4000 });
  setMeta("alerts", { url: "qorva.dev/alerts" });
  await rec("alerts");
  await sleep(3500);
  const y = await docY(heading("What triggers"));
  await scrollTo(Math.max(0, (y ?? 700) - 80), 3000);
  await sleep(4000);
  await endRec("alerts");
  await still("alerts");
};

/** Exits: look up qorva-l2's operator, both withdrawals claimed with Merkle proofs. */
CLIPS.exits = async () => {
  await open("/console?view=exits", { settle: 4000 });
  setMeta("exits", { url: "qorva.dev/console?view=exits" });
  await rec("exits");
  await sleep(1500);
  await press(`document.getElementById('exits-address')`, 300);
  await typeText("qor1f0fwer29dy4naxpe88xpannuzfxe0hkzan5tdg", 30);
  await sleep(500);
  mark("exits.lookup");
  await press(byText("button", "Look up"), 300);
  await cursorHide();
  await waitFor(bodyHas("/Withdrawals to/"), 90000).catch(() => {});
  mark("exits.result");
  await sleep(2500);
  await scrollTo(380, 2500);
  await sleep(4000);
  await endRec("exits");
  await still("exits");
};

/** Inbox: seal a message to the watchtower in the browser (no wallet: nothing is signed or sent). */
CLIPS.inbox = async () => {
  await open("/console?view=inbox", { settle: 4000 });
  setMeta("inbox", { url: "qorva.dev/console?view=inbox" });
  await rec("inbox");
  await sleep(1200);
  await press(byAria("input", "Recipient qor1 address"), 300);
  await typeText("qor1vtsjg0qamfdhsutvh6saf9tt94nzp75xk0vh5m", 30);
  await sleep(1800);
  mark("inbox.key");
  await sleep(1200);
  await press(byAria("textarea", "Message"), 300);
  await typeText("Batch 2 of bergwacht-1 does not re-execute.", 18);
  await sleep(600);
  mark("inbox.seal");
  const sy = await docY(byText("button", "Seal in this browser"));
  if (sy) await scrollTo(Math.max(0, sy - 560), 1400);
  await sleep(500);
  await press(byText("button", "Seal in this browser"), 300);
  await cursorHide();
  await sleep(2200);
  mark("inbox.sealed");
  await sleep(1500);
  const y = await docY(byText("span", "Sealed. Review"));
  if (y) await scrollTo(Math.max(0, y - 300), 2200);
  await sleep(3500);
  await endRec("inbox");
  await still("inbox");
};

/** qorva-l2's own page: every step a transaction. */
CLIPS.testnet = async () => {
  await open("/console?view=testnet", { settle: 6000 });
  setMeta("testnet", { url: "qorva.dev/console?view=testnet" });
  await rec("testnet");
  await sleep(3000);
  const y = await docY(heading("Transaction log"));
  await scrollTo(Math.max(0, (y ?? 1500) - 90), 4000);
  await sleep(4000);
  await endRec("testnet");
  await still("testnet");
};

/** Explorer pages for the key transactions (testnet). */
const scan = (clip, hash, hold = 5000) => async () => {
  const url = `https://explore.qore.network/tx/${hash}?network=testnet`;
  await open(url, { settle: 7000 });
  await waitFor(bodyHas("/success|Status/"), 30000).catch(() => {});
  await sleep(1000);
  setMeta(clip, { url: `explore.qore.network/tx/${hash.slice(0, 10)}…` });
  await rec(clip);
  await sleep(2500);
  await scrollTo(260, 2200);
  await sleep(hold);
  await endRec(clip);
  await still(clip);
};
CLIPS.tx_challenge = scan("tx_challenge", "A07740C72BE7687A070F5B94B1FDA10AE667BB32F05C48823D82DFA56C7DAC24");
CLIPS.tx_batch0 = scan("tx_batch0", "5FFEAC8521852639637212EFEF3CA704879C7A5522120C9F19E146FCA80CEEAD");
CLIPS.tx_claim = scan("tx_claim", "C8A55DEDA04E5A9B85EB2F52E63ABB2F7277D5F52F7FA0042E468BA5F0E047A3");
CLIPS.tx_post = scan("tx_post", "A4F7629C4E38C1FF7D44362C3DC399AFBDA89FC8FBC5670F72D981E4864FA548");
CLIPS.tx_kem = scan("tx_kem", "474C6EC03CF0C5612FA0B55280BD19B4E157244391DAD830C8A1F853CD9523A7");
CLIPS.tx_sealed = scan("tx_sealed", "D9526CA05E0496D1D4103E99114E5B41428A9AFEB642FCE37EADE4146DA04802");

// ---------------------------------------------------------------- run
const order = Object.keys(CLIPS).filter(want);
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
b = await launch({ width: VIEW.w, height: VIEW.h, extraArgs: [`--force-device-scale-factor=${SCALE}`, "--disable-blink-features=AutomationControlled", `--user-agent=${UA}`] });
await b.send("Network.enable");
await b.send("Network.setUserAgentOverride", { userAgent: UA, platform: "MacIntel" });
await b.send("Page.addScriptToEvaluateOnNewDocument", { source: "Object.defineProperty(navigator, 'webdriver', { get: () => undefined })" });
await b.send("Emulation.setDeviceMetricsOverride", { width: VIEW.w, height: VIEW.h, deviceScaleFactor: SCALE, mobile: false });
const hardStop = setTimeout(() => { log("HARD TIMEOUT"); b.close(); process.exit(2); }, 1_800_000);
// The site is behind a password until judging: set its cookie (SHA-256 of the gate string) once.
{
  const { createHash } = await import("node:crypto");
  const pw = process.env.QORVA_GATE ?? "";
  const value = createHash("sha256").update(`qorva-gate:v1:${pw}`).digest("hex");
  await b.send("Network.setCookie", { name: "qorva_gate", value, domain: "qorva.dev", path: "/", secure: true, httpOnly: true });
}
try {
  for (const name of order) {
    log("clip", name);
    try { await CLIPS[name](); } catch (e) { log(`CLIP ${name} FAILED`, e.message); if (stopRec) await endRec(name); }
    save();
  }
} finally {
  save();
  if (b.consoleLines.length) log("console:", b.consoleLines.slice(0, 12).join("\n"));
  clearTimeout(hardStop);
  b.close();
}
