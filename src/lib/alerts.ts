import { createHmac, randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { promises as fs, constants as fsc } from "node:fs";
import { lookup as dnsLookup } from "node:dns";
import { BlockList, isIP } from "node:net";
import https from "node:https";
import path from "node:path";

/**
 * Qorva Alerts — detectors, delivery helpers and a small JSON-file store.
 *
 * The detectors are pure: they take a snapshot of what the chain (and the replay board)
 * says right now and return typed events, each with a stable dedupe key. Whatever has
 * been delivered once is remembered by that key, so one chain event is one alert.
 *
 * Nothing here signs or sends a transaction. Alerts read public testnet state only.
 */

/* ------------------------------------------------------------------------ */
/* Events                                                                   */
/* ------------------------------------------------------------------------ */

export const ALERT_KINDS = ["divergence", "unanchored", "window-open", "receipt-invalid", "quiet", "fraud-upheld"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export type AlertSeverity = "critical" | "warning" | "info";

export interface AlertKindInfo {
  kind: AlertKind;
  /** Short name used in Telegram /mute and in webhook `kinds`. */
  short: string;
  label: string;
  severity: AlertSeverity;
  rule: string;
}

export const KIND_INFO: Record<AlertKind, AlertKindInfo> = {
  divergence: {
    kind: "divergence",
    short: "divergence",
    label: "Replay divergence",
    severity: "critical",
    rule: "A settled batch of a qledger-v1 rollup re-executes from its L1 inbox to a different state root than the one the chain stored.",
  },
  unanchored: {
    kind: "unanchored",
    short: "unanchored",
    label: "No ML-DSA-87 anchor",
    severity: "warning",
    rule: "The rollup's latest batch is older than the anchor grace period and the chain's latest x/multilayer anchor does not carry its state root (or carries no ML-DSA-87 signature, or there is no anchor at all).",
  },
  "window-open": {
    kind: "window-open",
    short: "window",
    label: "Challenge window opened",
    severity: "info",
    rule: "A new batch settled on an active rollup and its challenge window is open. The alert gives the close time. At most one per rollup per ALERTS_WINDOW_MIN_GAP_SECONDS.",
  },
  "receipt-invalid": {
    kind: "receipt-invalid",
    short: "receipt",
    label: "Receipt fails verification",
    severity: "critical",
    rule: "The post-quantum settlement receipt rebuilt for the rollup's latest batch does not verify against the chain.",
  },
  quiet: {
    kind: "quiet",
    short: "quiet",
    label: "Rollup went quiet",
    severity: "warning",
    rule: "An active rollup with at least one batch has settled nothing for ALERTS_QUIET_HOURS (chain time).",
  },
  "fraud-upheld": {
    kind: "fraud-upheld",
    short: "fraud",
    label: "Fraud challenge upheld",
    severity: "critical",
    rule: "The chain emitted rdk_fraud_upheld: a batch was proven fraudulent, rolled back, and its submitter slashed.",
  },
};

export function kindFromShort(s: string): AlertKind | null {
  const v = s.trim().toLowerCase();
  for (const k of ALERT_KINDS) if (k === v || KIND_INFO[k].short === v) return k;
  return null;
}

export interface AlertLink {
  label: string;
  url: string;
}

export interface AlertEvent {
  /** Stable dedupe key: the same chain fact always yields the same key. */
  key: string;
  /** Further keys this event stands for (coalesced events); all are marked seen with it. */
  covers?: string[];
  kind: AlertKind;
  severity: AlertSeverity;
  rollupId: string;
  batchIndex: number | null;
  title: string;
  summary: string;
  facts: Record<string, string | number | boolean | null>;
  links: AlertLink[];
  chainId: string;
  /** When Qorva observed it (ISO). */
  observedAt: string;
}

/* ------------------------------------------------------------------------ */
/* Snapshot (what the worker reads from chain)                              */
/* ------------------------------------------------------------------------ */

export interface SnapshotWindow {
  open: boolean;
  mode?: "time" | "blocks";
  deadlineSecs?: number;
  secondsRemaining?: number;
  deadlineHeight?: number;
  blocksRemaining?: number;
}

export interface SnapshotRollup {
  rollupId: string;
  status: string;
  executionVm: string;
  challengeWindowSec: number;
  latestBatch: {
    index: number;
    stateRoot: string;
    /** Block height of submission. */
    submittedAt: number;
    /** Block time of submission (Unix s); 0 when the node does not serve it. */
    submittedTime: number;
    status: string;
  } | null;
  /** Same semantics as fetchLiveSentinelOverview's anchorStatus, plus a signature check. */
  anchor: "verified" | "unanchored" | "unknown" | "no-batches";
  anchorReason?: string;
  window: SnapshotWindow | null;
}

export interface SnapshotFraud {
  tx: string;
  height: number;
  rollupId: string;
  batchIndex: string;
  submitter: string;
  challenger: string;
  slashed: string;
}

/** The slice of a health-board row the detectors use. */
export interface SnapshotBoardRow {
  rollupId: string;
  replayable: boolean;
  verdict: string;
  diverged: number | null;
  batchCount: number | null;
  divergedBatches: number[];
  receipt: { status: string; batchIndex: number; reason?: string } | null;
  replayedAt: string | null;
}

export interface ChainSnapshot {
  chainId: string;
  takenAt: string;
  tip: { height: number; timeSecs: number };
  rollups: SnapshotRollup[];
  /** null when the fraud query failed (then no fraud events, rather than false ones). */
  fraud: SnapshotFraud[] | null;
  /** null when no replay board is available. */
  board: { generatedAt: string; rollups: SnapshotBoardRow[] } | null;
  errors: string[];
}

/* ------------------------------------------------------------------------ */
/* Config                                                                   */
/* ------------------------------------------------------------------------ */

export interface AlertsConfig {
  dataDir: string;
  baseUrl: string;
  pollSeconds: number;
  quietHours: number;
  anchorGraceSeconds: number;
  windowMinGapSeconds: number;
  replay: boolean;
  telegramToken: string | null;
  telegramApiBase: string;
  webhookTimeoutMs: number;
  webhookMaxAttempts: number;
  webhookDisableAfter: number;
  maxWebhooks: number;
  feedSize: number;
}

const num = (v: string | undefined, d: number, min = 0) => {
  const n = v === undefined || v.trim() === "" ? NaN : Number(v);
  return Number.isFinite(n) && n >= min ? n : d;
};

export function alertsConfig(env: Record<string, string | undefined> = process.env): AlertsConfig {
  return {
    dataDir: path.resolve(env.ALERTS_DATA_DIR?.trim() || path.join(process.cwd(), ".qorva", "alerts")),
    baseUrl: publicBaseUrl(env),
    pollSeconds: num(env.ALERTS_POLL_SECONDS, 60, 10),
    quietHours: num(env.ALERTS_QUIET_HOURS, 6, 0),
    anchorGraceSeconds: num(env.ALERTS_ANCHOR_GRACE_SECONDS, 120, 0),
    windowMinGapSeconds: num(env.ALERTS_WINDOW_MIN_GAP_SECONDS, 600, 0),
    replay: env.ALERTS_REPLAY !== "0",
    telegramToken: env.TELEGRAM_BOT_TOKEN?.trim() || null,
    telegramApiBase: (env.TELEGRAM_API_BASE?.trim() || "https://api.telegram.org").replace(/\/+$/, ""),
    webhookTimeoutMs: num(env.ALERTS_WEBHOOK_TIMEOUT_MS, 10_000, 1000),
    webhookMaxAttempts: Math.floor(num(env.ALERTS_WEBHOOK_MAX_ATTEMPTS, 6, 1)),
    webhookDisableAfter: Math.floor(num(env.ALERTS_WEBHOOK_DISABLE_AFTER, 25, 1)),
    maxWebhooks: Math.floor(num(env.ALERTS_MAX_WEBHOOKS, 500, 1)),
    feedSize: Math.floor(num(env.ALERTS_FEED_SIZE, 200, 10)),
  };
}

/**
 * The public base URL for links in alerts. Read with a computed key so Next does not inline the
 * build-time value into server code: a deployment can change it with a restart.
 */
export function publicBaseUrl(env: Record<string, string | undefined> = process.env): string {
  const key = "NEXT_PUBLIC_QORVA_URL";
  const v = (env[key] ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\/[^\s/]+/i.test(v) ? v : "http://localhost:3098";
}

/** The Telegram bot's username from NEXT_PUBLIC_TELEGRAM_BOT (with or without "@" or a t.me link), or null. */
export function telegramBotHandle(env: Record<string, string | undefined> = process.env): string | null {
  const key = "NEXT_PUBLIC_TELEGRAM_BOT";
  const raw = (env[key] ?? "").trim().replace(/^https?:\/\/t\.me\//i, "").replace(/^@/, "").replace(/\/.*$/, "");
  return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(raw) ? raw : null;
}

/* ------------------------------------------------------------------------ */
/* Links                                                                    */
/* ------------------------------------------------------------------------ */

const enc = encodeURIComponent;
export const links = {
  replay: (base: string, rollupId: string): AlertLink => ({ label: "Replay", url: `${base}/console?view=replay&rollup=${enc(rollupId)}` }),
  debugger: (base: string, rollupId: string, batch: number): AlertLink => ({
    label: "Debug batch",
    url: `${base}/console?view=debugger&rollup=${enc(rollupId)}&batch=${batch}`,
  }),
  receipt: (base: string, rollupId: string, batch: number): AlertLink => ({ label: "Receipt", url: `${base}/receipt/${enc(rollupId)}/${batch}` }),
  network: (base: string): AlertLink => ({ label: "Network", url: `${base}/network` }),
};

/* ------------------------------------------------------------------------ */
/* Detectors                                                                */
/* ------------------------------------------------------------------------ */

const root16 = (h: string) => String(h ?? "").replace(/^0x/, "").toLowerCase().slice(0, 16);
const iso = (secs: number) => new Date(secs * 1000).toISOString();

export function fmtDuration(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  if (s < 90) return `${s} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 172_800) return `${(s / 3600).toFixed(s < 36_000 ? 1 : 0)} h`;
  return `${Math.round(s / 86_400)} days`;
}

function ev(
  snap: ChainSnapshot,
  base: string,
  e: Omit<AlertEvent, "severity" | "chainId" | "observedAt" | "links"> & { links?: AlertLink[] }
): AlertEvent {
  return {
    ...e,
    severity: KIND_INFO[e.kind].severity,
    chainId: snap.chainId,
    observedAt: snap.takenAt,
    links: [...(e.links ?? []), links.network(base)],
  };
}

/** Replay divergence: one event per diverged batch index (coalesced per rollup later). */
export function detectDivergence(snap: ChainSnapshot, base: string): AlertEvent[] {
  const out: AlertEvent[] = [];
  for (const r of snap.board?.rollups ?? []) {
    if (!r.replayable || !(r.diverged && r.diverged > 0)) continue;
    for (const b of r.divergedBatches) {
      out.push(
        ev(snap, base, {
          key: `divergence:${r.rollupId}:${b}`,
          kind: "divergence",
          rollupId: r.rollupId,
          batchIndex: b,
          title: `Replay divergence on ${r.rollupId}`,
          summary: `Batch #${b} of ${r.rollupId} re-executes from its L1 inbox to a different state root than the one settled on QoreChain. ${r.diverged} of ${r.batchCount ?? "?"} settled batches diverge.`,
          facts: { batch: b, divergedBatches: r.diverged, settledBatches: r.batchCount, replayedAt: r.replayedAt },
          links: [links.replay(base, r.rollupId), links.debugger(base, r.rollupId, b), links.receipt(base, r.rollupId, b)],
        })
      );
    }
  }
  return out;
}

/** Latest batch with no ML-DSA-87 anchor carrying its root, past the grace period. */
export function detectUnanchored(snap: ChainSnapshot, base: string, cfg: Pick<AlertsConfig, "anchorGraceSeconds">): AlertEvent[] {
  const out: AlertEvent[] = [];
  for (const r of snap.rollups) {
    const b = r.latestBatch;
    if (!b || r.anchor !== "unanchored") continue;
    const age = b.submittedTime > 0 ? snap.tip.timeSecs - b.submittedTime : Infinity;
    if (age < cfg.anchorGraceSeconds) continue;
    out.push(
      ev(snap, base, {
        key: `unanchored:${r.rollupId}:${b.index}:${root16(b.stateRoot)}`,
        kind: "unanchored",
        rollupId: r.rollupId,
        batchIndex: b.index,
        title: `Latest batch of ${r.rollupId} has no ML-DSA-87 anchor`,
        summary: `Batch #${b.index} (root 0x${root16(b.stateRoot)}…) is not carried by the chain's latest x/multilayer anchor for ${r.rollupId}${
          r.anchorReason ? `: ${r.anchorReason}` : ""
        }. A settlement receipt for it cannot be anchored.`,
        facts: {
          batch: b.index,
          stateRoot: `0x${String(b.stateRoot).replace(/^0x/, "").toLowerCase()}`,
          submittedHeight: b.submittedAt,
          submittedAt: b.submittedTime ? iso(b.submittedTime) : null,
          reason: r.anchorReason ?? null,
        },
        links: [links.receipt(base, r.rollupId, b.index), links.replay(base, r.rollupId)],
      })
    );
  }
  return out;
}

/** A new batch whose challenge window is open. */
export function detectWindowOpen(snap: ChainSnapshot, base: string): AlertEvent[] {
  const out: AlertEvent[] = [];
  for (const r of snap.rollups) {
    const b = r.latestBatch;
    const w = r.window;
    if (!b || !w?.open || r.status !== "active") continue;
    const closes =
      w.deadlineSecs !== undefined
        ? `closes ${iso(w.deadlineSecs).replace("T", " ").replace(/\.\d+Z$/, " UTC")} (in ${fmtDuration(w.secondsRemaining ?? 0)})`
        : w.deadlineHeight !== undefined
          ? `closes at block ${w.deadlineHeight} (in ${w.blocksRemaining ?? "?"} blocks)`
          : "is open";
    out.push(
      ev(snap, base, {
        key: `window-open:${r.rollupId}:${b.index}:${root16(b.stateRoot)}`,
        kind: "window-open",
        rollupId: r.rollupId,
        batchIndex: b.index,
        title: `Challenge window open on ${r.rollupId} #${b.index}`,
        summary: `Batch #${b.index} of ${r.rollupId} settled and its challenge window ${closes}. Replay it before then; a wrong root can be challenged until the window closes.`,
        facts: {
          batch: b.index,
          stateRoot: `0x${String(b.stateRoot).replace(/^0x/, "").toLowerCase()}`,
          windowSec: r.challengeWindowSec,
          closesAt: w.deadlineSecs !== undefined ? iso(w.deadlineSecs) : null,
          closesAtHeight: w.deadlineHeight ?? null,
          secondsRemaining: w.secondsRemaining ?? null,
        },
        links: [links.replay(base, r.rollupId), links.debugger(base, r.rollupId, b.index)],
      })
    );
  }
  return out;
}

/** The latest batch's settlement receipt was rebuilt and did not verify. */
export function detectReceiptInvalid(snap: ChainSnapshot, base: string): AlertEvent[] {
  const out: AlertEvent[] = [];
  for (const r of snap.board?.rollups ?? []) {
    if (r.receipt?.status !== "invalid") continue;
    const b = r.receipt.batchIndex;
    out.push(
      ev(snap, base, {
        key: `receipt-invalid:${r.rollupId}:${b}`,
        kind: "receipt-invalid",
        rollupId: r.rollupId,
        batchIndex: b,
        title: `Settlement receipt for ${r.rollupId} #${b} fails verification`,
        summary: `Qorva rebuilt the post-quantum settlement receipt for batch #${b} of ${r.rollupId} from chain state and it does not verify${
          r.receipt.reason ? ` (${r.receipt.reason})` : ""
        }.`,
        facts: { batch: b, reason: r.receipt.reason ?? null },
        links: [links.receipt(base, r.rollupId, b), links.replay(base, r.rollupId)],
      })
    );
  }
  return out;
}

/** An active rollup with batches has settled nothing for `quietHours`. */
export function detectQuiet(snap: ChainSnapshot, base: string, cfg: Pick<AlertsConfig, "quietHours">): AlertEvent[] {
  if (!(cfg.quietHours > 0)) return [];
  const out: AlertEvent[] = [];
  for (const r of snap.rollups) {
    const b = r.latestBatch;
    if (!b || r.status !== "active" || !(b.submittedTime > 0)) continue;
    const age = snap.tip.timeSecs - b.submittedTime;
    if (age < cfg.quietHours * 3600) continue;
    out.push(
      ev(snap, base, {
        key: `quiet:${r.rollupId}:${b.index}:${root16(b.stateRoot)}`,
        kind: "quiet",
        rollupId: r.rollupId,
        batchIndex: b.index,
        title: `${r.rollupId} went quiet`,
        summary: `${r.rollupId} has settled no batch for ${fmtDuration(age)} (threshold ${cfg.quietHours} h). Its latest batch is #${b.index}, settled ${iso(
          b.submittedTime
        )
          .replace("T", " ")
          .replace(/\.\d+Z$/, " UTC")}.`,
        facts: { batch: b.index, lastBatchAt: iso(b.submittedTime), quietSeconds: age, thresholdHours: cfg.quietHours },
        links: [links.replay(base, r.rollupId)],
      })
    );
  }
  return out;
}

/** Every rdk_fraud_upheld the chain emitted. */
export function detectFraudUpheld(snap: ChainSnapshot, base: string): AlertEvent[] {
  return (snap.fraud ?? []).map((f) => {
    const b = Number(f.batchIndex);
    return ev(snap, base, {
      key: `fraud-upheld:${f.tx.toUpperCase()}`,
      kind: "fraud-upheld",
      rollupId: f.rollupId,
      batchIndex: Number.isFinite(b) ? b : null,
      title: `Fraud challenge upheld on ${f.rollupId} #${f.batchIndex}`,
      summary: `QoreChain upheld a fraud proof against batch #${f.batchIndex} of ${f.rollupId} at height ${f.height}: the batch was removed, its inbox range rolled back, and submitter ${f.submitter} slashed ${f.slashed}.`,
      facts: { batch: f.batchIndex, tx: f.tx, height: f.height, submitter: f.submitter, challenger: f.challenger, slashed: f.slashed },
      links: [links.replay(base, f.rollupId)],
    });
  });
}

/** Run every detector. Events are in a stable order: severity first, then kind and rollup. */
export function detectAll(snap: ChainSnapshot, cfg: Pick<AlertsConfig, "baseUrl" | "quietHours" | "anchorGraceSeconds">): AlertEvent[] {
  const base = cfg.baseUrl;
  const all = [
    ...detectDivergence(snap, base),
    ...detectReceiptInvalid(snap, base),
    ...detectFraudUpheld(snap, base),
    ...detectUnanchored(snap, base, cfg),
    ...detectQuiet(snap, base, cfg),
    ...detectWindowOpen(snap, base),
  ];
  const rank: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 };
  return all.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/* ------------------------------------------------------------------------ */
/* Dedupe / triage                                                          */
/* ------------------------------------------------------------------------ */

/** Kinds that describe a moment (not a standing condition): on the very first run they are recorded, not sent. */
export const TRANSITION_KINDS: ReadonlySet<AlertKind> = new Set(["window-open", "quiet", "fraud-upheld"]);

export interface TriageState {
  seen: Record<string, string>;
  baselineDone: boolean;
  lastWindowAlertAt: Record<string, string>;
  lastBatchIndex: Record<string, number>;
}

export interface TriageResult {
  /** New events to deliver. */
  send: AlertEvent[];
  /** New, recorded as seen, not sent: the first-run baseline. */
  baseline: AlertEvent[];
  /** New window-open events suppressed by ALERTS_WINDOW_MIN_GAP_SECONDS. */
  throttled: AlertEvent[];
  /** Already seen. */
  duplicate: number;
}

/**
 * Split detected events into what to send now. Divergences on one rollup are coalesced into one
 * event; a window-open event notes how many batches settled since the last one seen. Mutates
 * `state` (marks keys seen) — call `markSeen` semantics are part of this function.
 */
export function triage(
  events: AlertEvent[],
  state: TriageState,
  now: Date,
  cfg: Pick<AlertsConfig, "windowMinGapSeconds">
): TriageResult {
  const res: TriageResult = { send: [], baseline: [], throttled: [], duplicate: 0 };
  const fresh: AlertEvent[] = [];
  const seenNow = new Set<string>();
  for (const e of events) {
    if (state.seen[e.key] || seenNow.has(e.key)) res.duplicate++;
    else {
      seenNow.add(e.key);
      fresh.push(e);
    }
  }

  // Coalesce divergences per rollup.
  const merged: AlertEvent[] = [];
  const div = new Map<string, AlertEvent[]>();
  for (const e of fresh) {
    if (e.kind === "divergence") div.set(e.rollupId, [...(div.get(e.rollupId) ?? []), e]);
    else merged.push(e);
  }
  for (const [, list] of div) {
    list.sort((a, b) => (a.batchIndex ?? 0) - (b.batchIndex ?? 0));
    const first = list[0];
    if (list.length === 1) merged.push(first);
    else {
      const idx = list.map((e) => e.batchIndex);
      merged.push({
        ...first,
        covers: list.slice(1).map((e) => e.key),
        summary: `${first.summary.replace(/^Batch #\d+/, `Batches #${idx.join(", #")}`).replace(" re-executes ", " re-execute ")}`,
        facts: { ...first.facts, batches: idx.join(",") },
      });
    }
  }

  const nowIso = now.toISOString();
  for (const e of merged) {
    for (const k of [e.key, ...(e.covers ?? [])]) state.seen[k] = nowIso;
    if (!state.baselineDone && TRANSITION_KINDS.has(e.kind)) {
      res.baseline.push(e);
      continue;
    }
    if (e.kind === "window-open") {
      const prevIdx = state.lastBatchIndex[e.rollupId];
      if (prevIdx !== undefined && e.batchIndex !== null && e.batchIndex - prevIdx > 1) {
        e.summary += ` ${e.batchIndex - prevIdx} batches settled since the last one Qorva saw.`;
        e.facts.newBatches = e.batchIndex - prevIdx;
      }
      const last = state.lastWindowAlertAt[e.rollupId];
      if (last && now.getTime() - new Date(last).getTime() < cfg.windowMinGapSeconds * 1000) {
        res.throttled.push(e);
        continue;
      }
      state.lastWindowAlertAt[e.rollupId] = nowIso;
    }
    res.send.push(e);
  }
  for (const e of events) {
    if (e.kind === "window-open" && e.batchIndex !== null) {
      state.lastBatchIndex[e.rollupId] = Math.max(state.lastBatchIndex[e.rollupId] ?? -1, e.batchIndex);
    }
  }
  state.baselineDone = true;
  return res;
}

/** Drop dedupe keys older than `maxAgeDays`, keeping at most `max` (newest). */
export function pruneSeen(seen: Record<string, string>, now: Date, maxAgeDays = 45, max = 50_000) {
  const cutoff = now.getTime() - maxAgeDays * 86_400_000;
  let entries = Object.entries(seen).filter(([, at]) => new Date(at).getTime() >= cutoff);
  if (entries.length > max) entries = entries.sort((a, b) => (a[1] < b[1] ? 1 : -1)).slice(0, max);
  return Object.fromEntries(entries);
}

/* ------------------------------------------------------------------------ */
/* Subscriptions and routing                                                */
/* ------------------------------------------------------------------------ */

export interface WebhookSubscription {
  id: string;
  url: string;
  /** Per-subscription HMAC key. Stored so the worker can sign; shown to the subscriber once. */
  secret: string;
  /** A rollup id, or "*" for every rollup. */
  rollup: string;
  kinds: AlertKind[];
  createdAt: string;
}

export interface TelegramChat {
  chatId: number;
  /** Rollup ids, "*" for all. */
  rollups: string[];
  muted: AlertKind[];
  createdAt: string;
}

export function webhookWants(s: Pick<WebhookSubscription, "rollup" | "kinds">, e: Pick<AlertEvent, "rollupId" | "kind">) {
  return (s.rollup === "*" || s.rollup === e.rollupId) && (s.kinds.length === 0 || s.kinds.includes(e.kind));
}

/**
 * Whether a Telegram chat gets an alert. "/watch all" means every warning and critical alert on every
 * rollup; routine challenge-window notices (several an hour on busy rollups) come only for rollups the
 * chat watches by name, so a person watching everything is not flooded.
 */
export function chatWants(c: Pick<TelegramChat, "rollups" | "muted">, e: Pick<AlertEvent, "rollupId" | "kind">) {
  const named = c.rollups.includes(e.rollupId);
  if (!named && !c.rollups.includes("*")) return false;
  if (c.muted.includes(e.kind)) return false;
  if (e.kind === "window-open" && !named) return false;
  return true;
}

export function newWebhookCredentials() {
  return { id: `wh_${randomBytes(8).toString("hex")}`, secret: `qwhsec_${randomBytes(32).toString("base64url")}` };
}

export function sameSecret(a: string, b: string) {
  const x = createHash("sha256").update(a).digest();
  const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y) && a.length === b.length;
}

/* ------------------------------------------------------------------------ */
/* Webhook signing                                                          */
/* ------------------------------------------------------------------------ */

export const SIGNATURE_HEADER = "x-qorva-signature";

/** `t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>` — the receiver recomputes v1 and checks t is recent. */
export function signWebhook(secret: string, body: string, timestampSecs: number): string {
  const mac = createHmac("sha256", secret).update(`${timestampSecs}.${body}`).digest("hex");
  return `t=${timestampSecs},v1=${mac}`;
}

/** Verify a signature header (for receivers and tests). Rejects timestamps more than `toleranceSecs` away. */
export function verifyWebhookSignature(
  secret: string,
  body: string,
  header: string,
  nowSecs = Math.floor(Date.now() / 1000),
  toleranceSecs = 300
): boolean {
  const parts = Object.fromEntries(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    })
  );
  const t = Number(parts.t);
  if (!Number.isInteger(t) || Math.abs(nowSecs - t) > toleranceSecs || !/^[0-9a-f]{64}$/.test(parts.v1 ?? "")) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(`${t}.${body}`).digest("hex"), "hex");
  return timingSafeEqual(want, Buffer.from(parts.v1, "hex"));
}

export interface WebhookPayload {
  type: "qorva.alert" | "qorva.ping";
  version: 1;
  deliveryId: string;
  subscriptionId: string;
  sentAt: string;
  event: AlertEvent | null;
}

export function webhookPayload(sub: Pick<WebhookSubscription, "id">, event: AlertEvent | null, now = new Date()): WebhookPayload {
  return {
    type: event ? "qorva.alert" : "qorva.ping",
    version: 1,
    deliveryId: `dl_${randomBytes(8).toString("hex")}`,
    subscriptionId: sub.id,
    sentAt: now.toISOString(),
    event,
  };
}

/* ------------------------------------------------------------------------ */
/* SSRF guard                                                               */
/* ------------------------------------------------------------------------ */

const BLOCKED = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  BLOCKED.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const)
  BLOCKED.addSubnet(net, prefix, "ipv6");

/** True for loopback, private, link-local, CGNAT, multicast, documentation and other non-public addresses. */
export function isPrivateAddress(address: string): boolean {
  const a = address.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const fam = isIP(a);
  if (fam === 4) return BLOCKED.check(a, "ipv4");
  if (fam === 6) {
    const lower = a.toLowerCase();
    // IPv4-mapped / -compatible (::ffff:a.b.c.d, ::ffff:7f00:1, ::a.b.c.d): judge the embedded IPv4.
    const mapped = lower.match(/^(?:0*:)*:?(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/) || lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    const hexMapped = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped) {
      const hi = parseInt(hexMapped[1], 16);
      const lo = parseInt(hexMapped[2], 16);
      return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return BLOCKED.check(a, "ipv6");
  }
  return true; // not an IP: never "public"
}

export type Resolver = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export const systemResolver: Resolver = (hostname) =>
  new Promise((resolve, reject) =>
    dnsLookup(hostname, { all: true, verbatim: true }, (err, addrs) => (err ? reject(err) : resolve(addrs)))
  );

const BLOCKED_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|home\.arpa)$/i;

/** Shape-only checks (no DNS): https, no credentials, a public-looking host. Returns an error or null. */
export function webhookUrlShapeError(raw: string): string | null {
  if (typeof raw !== "string" || raw.length === 0) return "Enter a webhook URL.";
  if (raw.length > 2048) return "The URL is too long.";
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "That is not a valid URL.";
  }
  if (u.protocol !== "https:") return "Only https:// webhook URLs are accepted.";
  if (u.username || u.password) return "Credentials in the URL are not allowed; use the signature header to authenticate Qorva.";
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return "The URL has no host.";
  if (isIP(host)) return isPrivateAddress(host) ? "Private, loopback and link-local addresses are not allowed." : null;
  if (!host.includes(".") || BLOCKED_HOST.test(host)) return "The host must be a public domain name.";
  if (/^[\d.]+$/.test(host) || /^0x/i.test(host)) return "That host looks like an encoded IP address.";
  return null;
}

/** Full check: shape, then every address the host resolves to must be public. */
export async function validateWebhookUrl(raw: string, resolver: Resolver = systemResolver): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const shape = webhookUrlShapeError(raw);
  if (shape) return { ok: false, error: shape };
  const u = new URL(raw);
  u.hash = "";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!isIP(host)) {
    let addrs: Array<{ address: string }>;
    try {
      addrs = await resolver(host);
    } catch {
      return { ok: false, error: `Could not resolve ${host}.` };
    }
    if (!addrs.length) return { ok: false, error: `${host} has no address.` };
    if (addrs.some((a) => isPrivateAddress(a.address))) return { ok: false, error: `${host} resolves to a private or loopback address.` };
  }
  return { ok: true, url: u.toString() };
}

/**
 * A `lookup` for node:https that only ever connects to public addresses. Validating at connect
 * time (not only at subscribe time) defeats DNS rebinding between the two.
 */
export function guardedLookup(resolver: Resolver = systemResolver) {
  return (
    hostname: string,
    options: { all?: boolean } | number | undefined,
    cb: (err: NodeJS.ErrnoException | null, address: string | Array<{ address: string; family: number }>, family?: number) => void
  ) => {
    resolver(hostname).then(
      (addrs) => {
        const bad = addrs.find((a) => isPrivateAddress(a.address));
        if (!addrs.length || bad) {
          const err = Object.assign(new Error(`Refused to connect to ${hostname}: ${bad ? `private address ${bad.address}` : "no address"}`), {
            code: "EQORVASSRF",
          });
          cb(err, "", 0);
          return;
        }
        if (typeof options === "object" && options?.all) cb(null, addrs);
        else cb(null, addrs[0].address, addrs[0].family);
      },
      (err) => cb(err, "", 0)
    );
  };
}

export interface HttpResult {
  status: number;
  error?: string;
}

export type WebhookTransport = (url: string, body: string, headers: Record<string, string>, timeoutMs: number) => Promise<HttpResult>;

/** POST over https with the SSRF-guarded lookup, no redirects followed, response body discarded. */
export const httpsTransport: WebhookTransport = (url, body, headers, timeoutMs) =>
  new Promise((resolve) => {
    const shape = webhookUrlShapeError(url);
    if (shape) return resolve({ status: 0, error: shape });
    let done = false;
    const finish = (r: HttpResult) => {
      if (!done) {
        done = true;
        resolve(r);
      }
    };
    const req = https.request(
      url,
      {
        method: "POST",
        headers: { ...headers, "content-length": String(Buffer.byteLength(body)) },
        lookup: guardedLookup() as never,
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        res.on("end", () => finish({ status: res.statusCode ?? 0 }));
        res.on("error", (e) => finish({ status: res.statusCode ?? 0, error: e.message }));
      }
    );
    req.on("timeout", () => req.destroy(new Error(`timed out after ${timeoutMs} ms`)));
    req.on("error", (e) => finish({ status: 0, error: e.message }));
    req.end(body);
  });

/** Whether a failed delivery is worth retrying. */
export function retryable(r: HttpResult) {
  if (r.status === 0) return !/private address|Only https|not allowed|public domain/i.test(r.error ?? "");
  return r.status === 408 || r.status === 429 || r.status >= 500;
}

/** Backoff before attempt `n + 1` after `n` failed attempts: 30 s, 2 min, 8 min, 32 min, then hourly. */
export function backoffMs(attempts: number) {
  return Math.min(30_000 * 4 ** Math.max(0, attempts - 1), 3_600_000);
}

export interface OutboxItem {
  deliveryId: string;
  subscriptionId: string;
  eventKey: string;
  kind: AlertKind | "ping";
  body: string;
  attempts: number;
  nextAt: string;
  lastError?: string;
}

/**
 * Deliver one webhook body. Returns whether it is done (delivered or given up) and the outcome.
 */
export async function deliverWebhook(
  sub: Pick<WebhookSubscription, "id" | "url" | "secret">,
  item: Pick<OutboxItem, "deliveryId" | "kind" | "body" | "attempts">,
  opts: { transport?: WebhookTransport; timeoutMs?: number; maxAttempts?: number; now?: Date } = {}
): Promise<{ delivered: boolean; giveUp: boolean; result: HttpResult; attempts: number }> {
  const now = opts.now ?? new Date();
  const t = Math.floor(now.getTime() / 1000);
  const headers = {
    "content-type": "application/json",
    "user-agent": "Qorva-Alerts/1.0",
    "x-qorva-event": item.kind,
    "x-qorva-delivery": item.deliveryId,
    "x-qorva-subscription": sub.id,
    [SIGNATURE_HEADER]: signWebhook(sub.secret, item.body, t),
  };
  const result = await (opts.transport ?? httpsTransport)(sub.url, item.body, headers, opts.timeoutMs ?? 10_000);
  const attempts = item.attempts + 1;
  const delivered = result.status >= 200 && result.status < 300;
  const giveUp = !delivered && (!retryable(result) || attempts >= (opts.maxAttempts ?? 6));
  return { delivered, giveUp, result, attempts };
}

/* ------------------------------------------------------------------------ */
/* Telegram                                                                 */
/* ------------------------------------------------------------------------ */

export interface ParsedCommand {
  cmd: "start" | "watch" | "unwatch" | "list" | "status" | "help" | "mute" | "unmute" | "unknown";
  raw: string;
  args: string[];
}

const COMMANDS = new Set(["start", "watch", "unwatch", "list", "status", "help", "mute", "unmute"]);

/**
 * Parse a Telegram message into a command. `/watch@QorvaBot veil-pay-1` in a group is accepted
 * only when the @-suffix names this bot (when the bot's username is known). Non-commands: null.
 */
export function parseCommand(text: string | undefined, botUsername?: string | null): ParsedCommand | null {
  const t = (text ?? "").trim();
  const m = t.match(/^\/([A-Za-z_]+)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const [, name, at, rest] = m;
  if (at && botUsername && at.toLowerCase() !== botUsername.toLowerCase()) return null;
  const lower = name.toLowerCase();
  const args = (rest ?? "")
    .split(/[\s,]+/)
    .map((a) => a.trim())
    .filter(Boolean)
    .slice(0, 20);
  return { cmd: (COMMANDS.has(lower) ? lower : "unknown") as ParsedCommand["cmd"], raw: lower, args };
}

export function escapeHtml(s: string) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const SEVERITY_TAG: Record<AlertSeverity, string> = { critical: "CRITICAL", warning: "WARNING", info: "INFO" };

/** Whether Telegram will accept this URL on an inline button (it refuses localhost and plain IPs). */
export function buttonableUrl(url: string) {
  try {
    const u = new URL(url);
    const h = u.hostname;
    return (u.protocol === "https:" || u.protocol === "http:") && h.includes(".") && !isIP(h.replace(/^\[|\]$/g, "")) && !BLOCKED_HOST.test(h);
  } catch {
    return false;
  }
}

/** A Telegram sendMessage body (HTML parse mode) for an alert. */
export function telegramAlertMessage(chatId: number, e: AlertEvent) {
  const lines = [
    `<b>[${SEVERITY_TAG[e.severity]}] ${escapeHtml(KIND_INFO[e.kind].label)}</b>`,
    `<b>${escapeHtml(e.title)}</b>`,
    "",
    escapeHtml(e.summary),
    "",
    e.links.map((l) => `<a href="${escapeHtml(l.url)}">${escapeHtml(l.label)}</a>`).join("  ·  "),
    `<i>${escapeHtml(e.chainId)} · ${escapeHtml(e.observedAt.replace("T", " ").replace(/\.\d+Z$/, " UTC"))}</i>`,
  ];
  const buttons = e.links.filter((l) => buttonableUrl(l.url)).map((l) => ({ text: l.label, url: l.url }));
  return {
    chat_id: chatId,
    text: lines.join("\n"),
    parse_mode: "HTML" as const,
    link_preview_options: { is_disabled: true },
    ...(buttons.length ? { reply_markup: { inline_keyboard: [buttons.slice(0, 4)] } } : {}),
  };
}

export class TelegramApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryAfter?: number,
    public description?: string
  ) {
    super(message);
  }
}

/** Minimal Bot API client over fetch. The token never appears in errors or logs. */
export class TelegramClient {
  constructor(
    private token: string,
    private apiBase = "https://api.telegram.org",
    private fetchImpl: typeof fetch = fetch
  ) {}

  async call<T>(method: string, params: Record<string, unknown> = {}, timeoutMs = 35_000): Promise<T> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.apiBase}/bot${this.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal: ctl.signal,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new TelegramApiError(`Telegram ${method}: ${msg.split(this.token).join("<token>")}`, 0);
    } finally {
      clearTimeout(timer);
    }
    let json: { ok?: boolean; result?: T; description?: string; parameters?: { retry_after?: number } } = {};
    try {
      json = (await res.json()) as typeof json;
    } catch {
      /* non-JSON */
    }
    if (!res.ok || !json.ok) {
      throw new TelegramApiError(
        `Telegram ${method} failed: ${res.status} ${json.description ?? ""}`.trim(),
        res.status,
        json.parameters?.retry_after,
        json.description
      );
    }
    return json.result as T;
  }

  getMe() {
    return this.call<{ id: number; username?: string }>("getMe", {}, 10_000);
  }

  getUpdates(offset: number, timeoutSecs: number) {
    return this.call<TelegramUpdate[]>(
      "getUpdates",
      { offset, timeout: timeoutSecs, allowed_updates: ["message", "my_chat_member"] },
      (timeoutSecs + 10) * 1000
    );
  }

  sendMessage(body: Record<string, unknown>) {
    return this.call<{ message_id: number }>("sendMessage", body, 15_000);
  }
}

export interface TelegramUpdate {
  update_id: number;
  message?: { message_id: number; chat: { id: number; type: string }; text?: string; from?: { id: number; is_bot?: boolean } };
  my_chat_member?: { chat: { id: number; type: string }; new_chat_member?: { status?: string } };
}

export const TELEGRAM_HELP = [
  "<b>Qorva alerts</b> for QoreChain testnet rollups.",
  "",
  "/watch all — warnings and critical alerts for every rollup",
  "/watch &lt;rollup&gt; — everything for one rollup, including each new challenge window",
  "/unwatch &lt;rollup|all&gt; — stop",
  "/list — what this chat watches",
  "/status — the worker's last check and open issues",
  `/mute &lt;kind&gt; · /unmute &lt;kind&gt; — kinds: ${ALERT_KINDS.map((k) => KIND_INFO[k].short).join(", ")}`,
  "/help — this message",
  "",
  "Alerts: replay divergence, missing ML-DSA-87 anchor, new challenge window (with close time), settlement receipt failing verification, rollup gone quiet, fraud challenge upheld. One message per event. No QOR needed.",
].join("\n");

export function describeChat(c: TelegramChat | undefined) {
  if (!c || !c.rollups.length) return "This chat watches nothing yet. Try /watch all or /watch &lt;rollup&gt;.";
  const named = c.rollups.filter((r) => r !== "*");
  const list = named.map((r) => `<code>${escapeHtml(r)}</code>`).join(", ");
  const what = c.rollups.includes("*")
    ? `every rollup (warnings and critical alerts)${named.length ? `, plus challenge-window notices for ${list}` : ". Challenge-window notices come only for rollups you /watch by name"}`
    : list;
  const muted = c.muted.length ? `\nMuted: ${c.muted.map((k) => KIND_INFO[k].short).join(", ")}` : "";
  return `Watching ${what}.${muted}`;
}

export interface TelegramContext {
  botUsername: string | null;
  /** Rollup ids on chain now, or null before the first check (then any well-formed id is accepted). */
  knownRollups: string[] | null;
  status: (chat: TelegramChat | undefined) => string;
  now?: Date;
}

export interface TelegramOutcome {
  chatId: number | null;
  /** HTML reply to send, or null for none. */
  reply: string | null;
  /** Whether `chats` changed (persist it). */
  changed: boolean;
}

const ROLLUP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/;

/**
 * Apply one Telegram update to the chat subscriptions (mutates `chats`) and say what to reply.
 * Only commands are answered; a chat that removes the bot is forgotten.
 */
export function handleTelegramUpdate(u: TelegramUpdate, chats: Record<string, TelegramChat>, ctx: TelegramContext): TelegramOutcome {
  if (u.my_chat_member) {
    const st = u.my_chat_member.new_chat_member?.status;
    const key = String(u.my_chat_member.chat.id);
    if ((st === "kicked" || st === "left") && chats[key]) {
      delete chats[key];
      return { chatId: null, reply: null, changed: true };
    }
    return { chatId: null, reply: null, changed: false };
  }
  const m = u.message;
  if (!m || m.from?.is_bot || m.chat.type === "channel") return { chatId: null, reply: null, changed: false };
  const chatId = m.chat.id;
  const out = (reply: string | null, changed = false): TelegramOutcome => ({ chatId, reply, changed });
  const cmd = parseCommand(m.text, ctx.botUsername);
  if (!cmd) return out(m.chat.type === "private" ? "Send /help to see the commands." : null);

  const key = String(chatId);
  const chat = chats[key];
  const kindsList = ALERT_KINDS.map((k) => KIND_INFO[k].short).join(", ");

  switch (cmd.cmd) {
    case "start":
    case "help":
      return out(TELEGRAM_HELP);
    case "list":
      return out(describeChat(chat));
    case "status":
      return out(ctx.status(chat));
    case "watch":
    case "unwatch": {
      if (!cmd.args.length) return out(`Usage: /${cmd.cmd} &lt;rollup|all&gt;, e.g. /${cmd.cmd} veil-pay-1`);
      const ids = cmd.args.map((a) => (a.toLowerCase() === "all" || a === "*" ? "*" : a));
      const known = ctx.knownRollups;
      const bad = ids.filter((id) => id !== "*" && (!ROLLUP_ID.test(id) || (known && !known.includes(id))));
      if (bad.length)
        return out(
          `Unknown rollup: ${bad.map((b) => `<code>${escapeHtml(b)}</code>`).join(", ")}.` +
            (known?.length ? `\nOn testnet now: ${known.slice(0, 40).map((k) => `<code>${escapeHtml(k)}</code>`).join(", ")}` : "")
        );
      if (cmd.cmd === "watch") {
        const c = (chats[key] ??= { chatId, rollups: [], muted: [], createdAt: (ctx.now ?? new Date()).toISOString() });
        // Named rollups are kept next to "*": they still select challenge-window notices.
        c.rollups = [...new Set([...c.rollups, ...ids])].sort((a, b) => (a === "*" ? -1 : b === "*" ? 1 : a.localeCompare(b)));
        return out(`${describeChat(c)}\nYou will get one message per event. /status shows what is open right now.`, true);
      }
      if (!chat) return out("This chat watches nothing.");
      if (ids.includes("*")) {
        delete chats[key];
        return out("Stopped all alerts for this chat. Nothing about it is kept.", true);
      }
      chat.rollups = chat.rollups.filter((r) => !ids.includes(r));
      if (!chat.rollups.length) delete chats[key];
      return out(describeChat(chats[key]), true);
    }
    case "mute":
    case "unmute": {
      const kinds = cmd.args.map(kindFromShort);
      if (!cmd.args.length || kinds.some((k) => !k)) return out(`Usage: /${cmd.cmd} &lt;kind&gt; — kinds: ${kindsList}`);
      if (!chat) return out("Watch something first: /watch all or /watch &lt;rollup&gt;.");
      const set = new Set(chat.muted);
      for (const k of kinds as AlertKind[]) {
        if (cmd.cmd === "mute") set.add(k);
        else set.delete(k);
      }
      chat.muted = ALERT_KINDS.filter((k) => set.has(k));
      return out(describeChat(chat), true);
    }
    default:
      return out("Unknown command. Send /help.");
  }
}

/** Plain-text reply body for sendMessage. */
export function telegramReply(chatId: number, html: string) {
  return { chat_id: chatId, text: html, parse_mode: "HTML" as const, link_preview_options: { is_disabled: true } };
}

/* ------------------------------------------------------------------------ */
/* Store                                                                    */
/* ------------------------------------------------------------------------ */

export interface WorkerState extends TriageState {
  telegramOffset: number;
  chats: Record<string, TelegramChat>;
  outbox: OutboxItem[];
  webhookHealth: Record<string, { consecutiveFailures: number; lastError?: string; lastSuccessAt?: string; disabledAt?: string }>;
  fraudHeight: number;
}

export interface WorkerStatus {
  pid: number;
  startedAt: string;
  lastCycleAt: string | null;
  lastCycleMs: number | null;
  lastError: string | null;
  pollSeconds: number;
  quietHours: number;
  telegram: boolean;
  replay: boolean;
  rollups: number;
  boardGeneratedAt: string | null;
  /** Standing conditions right now (not deduped): counts by kind. */
  open: Partial<Record<AlertKind, number>>;
}

export interface FeedEntry extends AlertEvent {
  sentAt: string;
}

const emptyState = (): WorkerState => ({
  seen: {},
  baselineDone: false,
  lastWindowAlertAt: {},
  lastBatchIndex: {},
  telegramOffset: 0,
  chats: {},
  outbox: [],
  webhookHealth: {},
  fraudHeight: 0,
});

/**
 * Files in the data dir (0700; files 0600):
 *  - webhooks.json  written by the web app (subscribe/unsubscribe), read by the worker
 *  - worker.json    the worker's own state: dedupe keys, Telegram chats, retry outbox
 *  - feed.json      recent alerts (public; no subscriber data)
 *  - status.json    worker heartbeat (public; aggregate only)
 * Writes are atomic (temp file + rename); webhooks.json writes are also serialized by a lock file.
 */
export class AlertStore {
  constructor(public dir: string) {}

  private p(name: string) {
    return path.join(this.dir, name);
  }

  async ensure() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
  }

  async read<T>(name: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await fs.readFile(this.p(name), "utf8")) as T;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
      if (e instanceof SyntaxError) {
        // Keep the broken file for inspection rather than silently losing it.
        await fs.rename(this.p(name), this.p(`${name}.corrupt-${Date.now()}`)).catch(() => {});
        return fallback;
      }
      throw e;
    }
  }

  async write(name: string, data: unknown) {
    await this.ensure();
    const tmp = this.p(`${name}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    await fs.rename(tmp, this.p(name));
  }

  /** Serialize read-modify-write of `name` across processes with an O_EXCL lock file. */
  async update<T>(name: string, fallback: T, fn: (cur: T) => T | Promise<T>): Promise<T> {
    await this.ensure();
    const lock = this.p(`${name}.lock`);
    const t0 = Date.now();
    for (;;) {
      try {
        const h = await fs.open(lock, fsc.O_CREAT | fsc.O_EXCL | fsc.O_WRONLY, 0o600);
        await h.close();
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        const st = await fs.stat(lock).catch(() => null);
        if (st && Date.now() - st.mtimeMs > 10_000) await fs.rm(lock, { force: true });
        if (Date.now() - t0 > 5_000) throw new Error("Alert store is busy; try again.");
        await new Promise((r) => setTimeout(r, 25 + Math.random() * 50));
      }
    }
    try {
      const next = await fn(await this.read(name, fallback));
      await this.write(name, next);
      return next;
    } finally {
      await fs.rm(lock, { force: true });
    }
  }

  webhooks() {
    return this.read<WebhookSubscription[]>("webhooks.json", []);
  }

  async addWebhook(sub: WebhookSubscription, limits: { maxTotal: number; maxPerHost: number }) {
    await this.update<WebhookSubscription[]>("webhooks.json", [], (cur) => {
      if (cur.length >= limits.maxTotal) throw new Error("This Qorva instance has reached its webhook limit.");
      const host = new URL(sub.url).host;
      if (cur.filter((s) => new URL(s.url).host === host).length >= limits.maxPerHost)
        throw new Error(`Too many subscriptions for ${host}.`);
      return [...cur, sub];
    });
  }

  /** Remove the subscription with this secret. Returns its id, or null. */
  async removeWebhookBySecret(secret: string): Promise<string | null> {
    let removed: string | null = null;
    await this.update<WebhookSubscription[]>("webhooks.json", [], (cur) =>
      cur.filter((s) => {
        if (removed === null && sameSecret(s.secret, secret)) {
          removed = s.id;
          return false;
        }
        return true;
      })
    );
    return removed;
  }

  async state(): Promise<WorkerState> {
    return { ...emptyState(), ...(await this.read<Partial<WorkerState>>("worker.json", {})) };
  }

  saveState(s: WorkerState) {
    return this.write("worker.json", s);
  }

  feed() {
    return this.read<FeedEntry[]>("feed.json", []);
  }

  async appendFeed(entries: FeedEntry[], max: number) {
    if (!entries.length) return;
    const cur = await this.feed();
    await this.write("feed.json", [...entries.slice().reverse(), ...cur].slice(0, max));
  }

  status() {
    return this.read<WorkerStatus | null>("status.json", null);
  }

  saveStatus(s: WorkerStatus) {
    return this.write("status.json", s);
  }
}

/* ------------------------------------------------------------------------ */
/* Public views (safe to serve)                                             */
/* ------------------------------------------------------------------------ */

/** Feed entry as served publicly: the event, nothing about who received it. */
export function publicFeedEntry(e: FeedEntry) {
  const { covers: _covers, ...rest } = e;
  return rest;
}
