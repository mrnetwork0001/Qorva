/**
 * Qorva alerts worker.
 *
 *   npx tsx workers/alerts.mts            run forever: poll the chain every ALERTS_POLL_SECONDS
 *   npx tsx workers/alerts.mts --once     one cycle (detect, deliver, save), then exit
 *   npx tsx workers/alerts.mts --dry-run  one cycle, print what would be sent; delivers and saves nothing
 *   add --no-replay to skip the replay board (divergence and receipt detectors), --verbose to list baseline events
 *
 * Reads public QoreChain testnet state only. It never signs or sends a transaction and needs
 * no QOR. Telegram is optional (TELEGRAM_BOT_TOKEN); webhooks come from the web app's
 * subscribe API through the shared data dir (ALERTS_DATA_DIR).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { batchChallengeWindow, createRdkClient, isRestNotFound, type RollupView } from "@qorechain/rdk";
import {
  AlertStore,
  KIND_INFO,
  TelegramApiError,
  TelegramClient,
  alertsConfig,
  chatWants,
  deliverWebhook,
  detectAll,
  describeChat,
  escapeHtml,
  fmtDuration,
  handleTelegramUpdate,
  pruneSeen,
  telegramAlertMessage,
  telegramReply,
  triage,
  webhookPayload,
  webhookWants,
  backoffMs,
  type AlertEvent,
  type AlertsConfig,
  type ChainSnapshot,
  type FeedEntry,
  type SnapshotFraud,
  type SnapshotRollup,
  type TelegramChat,
  type TelegramUpdate,
  type WebhookSubscription,
  type WorkerState,
  type WorkerStatus,
} from "../src/lib/alerts";

/* ------------------------------------------------------------------------ */
/* Env: only the keys this worker uses; operator keys are never loaded      */
/* ------------------------------------------------------------------------ */

const ENV_KEYS = /^(ALERTS_[A-Z0-9_]+|QORVA_GATE_PASSWORD|TELEGRAM_BOT_TOKEN|TELEGRAM_API_BASE|NEXT_PUBLIC_QORVA_URL|NEXT_PUBLIC_TELEGRAM_BOT)$/;
for (const f of [".env.production.local", ".env.local", ".env.production", ".env"]) {
  const file = path.join(process.cwd(), f);
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || !ENV_KEYS.test(m[1]) || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const argv = new Set(process.argv.slice(2));
const DRY = argv.has("--dry-run");
const ONCE = argv.has("--once") || DRY;
const cfg: AlertsConfig = { ...alertsConfig(), replay: alertsConfig().replay && !argv.has("--no-replay") };
const store = new AlertStore(cfg.dataDir);
const log = (...a: unknown[]) => console.log(`[alerts ${new Date().toISOString().slice(11, 19)}]`, ...a);

/* ------------------------------------------------------------------------ */
/* Chain snapshot                                                           */
/* ------------------------------------------------------------------------ */

const norm = (h: string | undefined) => String(h ?? "").replace(/^0x/, "").toLowerCase();

async function pool<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

type RawTx = { txhash?: string; height?: string | number; events?: Array<{ type: string; attributes?: Array<{ key: string; value?: string }> }> };

async function collectSnapshot(state: WorkerState): Promise<{ snap: ChainSnapshot; fraudMaxHeight: number }> {
  const c = createRdkClient({ network: "testnet" });
  const errors: string[] = [];
  const [tip, params, views] = await Promise.all([c.getChainTip(), c.params(), c.rest.listRollups()]);

  const rollups: SnapshotRollup[] = await pool(views, 4, async (v: RollupView) => {
    const windowSec = v.challengeWindowSec ?? params.defaultChallengeWindow;
    const r: SnapshotRollup = {
      rollupId: v.rollupId,
      status: v.status,
      executionVm: v.executionVm || "",
      challengeWindowSec: windowSec,
      latestBatch: null,
      anchor: "no-batches",
      window: null,
    };
    try {
      const b = await c.rest.getLatestBatch(v.rollupId);
      r.latestBatch = {
        index: b.batchIndex,
        stateRoot: norm(b.stateRoot),
        submittedAt: b.submittedAt,
        submittedTime: b.submittedTime || 0,
        status: b.status,
      };
      const w = batchChallengeWindow({ submittedAt: b.submittedAt, submittedTime: b.submittedTime }, windowSec, tip);
      r.window = {
        open: w.open,
        mode: w.deadlineSecs !== undefined ? "time" : "blocks",
        deadlineSecs: w.deadlineSecs,
        secondsRemaining: w.secondsRemaining,
        deadlineHeight: w.deadlineHeight,
        blocksRemaining: w.blocksRemaining,
      };
    } catch (e) {
      if (!isRestNotFound(e)) {
        errors.push(`${v.rollupId}: latest batch: ${e instanceof Error ? e.message : e}`);
        r.anchor = "unknown";
      }
      return r;
    }
    // Same rule as fetchLiveSentinelOverview: the chain's latest anchor must carry the latest batch's
    // exact root. Stricter here: it must also carry an ML-DSA-87 signature.
    try {
      const a = await c.rest.getLatestAnchor(v.layerId || v.rollupId);
      if (norm(a.stateRoot) !== r.latestBatch.stateRoot) {
        r.anchor = "unanchored";
        r.anchorReason = `the latest anchor is for layer height ${a.layerHeight} (root 0x${norm(a.stateRoot).slice(0, 16)}…)`;
      } else if (!norm(a.pqcSignature)) {
        r.anchor = "unanchored";
        r.anchorReason = "the anchor carries no ML-DSA-87 signature";
      } else r.anchor = "verified";
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (isRestNotFound(e) || /\b404\b|not found/i.test(msg)) {
        r.anchor = "unanchored";
        r.anchorReason = "the chain has no anchor for this layer";
      } else {
        r.anchor = "unknown";
        errors.push(`${v.rollupId}: anchor: ${msg}`);
      }
    }
    return r;
  });

  // Fraud upheld: one global query, from the last height seen (inclusive; keys dedupe).
  let fraud: SnapshotFraud[] | null = null;
  let fraudMaxHeight = state.fraudHeight;
  try {
    const q = `rdk_fraud_upheld.rollup_id EXISTS${state.fraudHeight > 0 ? ` AND tx.height>=${state.fraudHeight}` : ""}`;
    const txs = (await c.rest.searchTxs(q)) as unknown as RawTx[];
    fraud = [];
    for (const t of txs) {
      for (const e of t.events ?? []) {
        if (e.type !== "rdk_fraud_upheld") continue;
        const a = Object.fromEntries((e.attributes ?? []).map((x) => [x.key, String(x.value ?? "")]));
        const height = Number(t.height ?? 0);
        fraudMaxHeight = Math.max(fraudMaxHeight, height);
        fraud.push({
          tx: String(t.txhash ?? ""),
          height,
          rollupId: a.rollup_id,
          batchIndex: a.batch_index,
          submitter: a.submitter,
          challenger: a.challenger,
          slashed: a.slashed,
        });
      }
    }
  } catch (e) {
    errors.push(`fraud query: ${e instanceof Error ? e.message : e}`);
  }

  let board: ChainSnapshot["board"] = null;
  if (cfg.replay) {
    try {
      const nh = await import("../src/lib/network-health");
      let b: Awaited<ReturnType<typeof nh.readSavedHealthBoard>>;
      if (process.env.ALERTS_REPLAY === "shared") {
        // Reuse the web app's board: ask it to refresh in the background (its own sweep, under its
        // own memory cap), then read what it saved. The worker itself replays nothing.
        const web = (process.env.ALERTS_WEB_ORIGIN || "http://127.0.0.1:3098").replace(/\/+$/, "");
        // Behind the private-preview gate the worker signs in like a visitor, with the same cookie.
        const { GATE_COOKIE, gateToken } = await import("../src/lib/gate");
        const pw = (process.env.QORVA_GATE_PASSWORD ?? "").trim();
        const headers: Record<string, string> = pw ? { cookie: `${GATE_COOKIE}=${await gateToken(pw)}` } : {};
        await fetch(`${web}/api/health-board?wait=0`, { headers, signal: AbortSignal.timeout(15_000) }).catch(() => {});
        b = await nh.readSavedHealthBoard();
      } else {
        let res = await nh.getHealthBoard({ wait: true });
        if (ONCE && (res.stale || !res.board)) res = await nh.getHealthBoard({ fresh: true });
        b = res.board;
      }
      // A board older than an hour says nothing about now; skip rather than alert on stale data.
      if (b && Date.now() - new Date(b.generatedAt).getTime() < 3_600_000) {
        board = {
          generatedAt: b.generatedAt,
          rollups: b.rollups.map((r) => ({
            rollupId: r.rollupId,
            replayable: r.replayable,
            verdict: r.verdict,
            diverged: r.diverged,
            batchCount: r.batchCount,
            divergedBatches: r.divergedBatches,
            receipt: r.receipt ? { status: r.receipt.status, batchIndex: r.receipt.batchIndex, reason: r.receipt.reason } : null,
            replayedAt: r.replayedAt,
          })),
        };
      } else if (b) errors.push(`replay board is ${fmtDuration((Date.now() - new Date(b.generatedAt).getTime()) / 1000)} old; skipped`);
    } catch (e) {
      errors.push(`replay board: ${e instanceof Error ? e.message : e}`);
    }
  }

  return {
    snap: { chainId: "qorechain-diana", takenAt: new Date().toISOString(), tip, rollups, fraud, board, errors },
    fraudMaxHeight,
  };
}

/* ------------------------------------------------------------------------ */
/* State                                                                    */
/* ------------------------------------------------------------------------ */

let state: WorkerState;
let lastSnap: ChainSnapshot | null = null;
let lastEvents: AlertEvent[] = [];
let botUsername: string | null = null;
let saving: Promise<void> = Promise.resolve();
const startedAt = new Date().toISOString();

/** Saves are chained so the Telegram loop and the poll loop never interleave writes. */
function save() {
  if (DRY) return Promise.resolve();
  saving = saving.then(() => store.saveState(state)).catch((e) => log("could not save state:", e instanceof Error ? e.message : e));
  return saving;
}

/* ------------------------------------------------------------------------ */
/* Telegram                                                                 */
/* ------------------------------------------------------------------------ */

const bot = cfg.telegramToken ? new TelegramClient(cfg.telegramToken, cfg.telegramApiBase) : null;
let botEnabled = !!bot;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Send with up to 3 tries (429 waits retry_after). A chat that blocked or removed the bot is dropped. */
async function tgSend(body: Record<string, unknown>): Promise<boolean> {
  if (!bot || !botEnabled) return false;
  for (let i = 0; i < 3; i++) {
    try {
      await bot.sendMessage(body);
      return true;
    } catch (e) {
      const err = e as TelegramApiError;
      if (err.status === 403 || (err.status === 400 && /chat not found|group chat was upgraded/i.test(err.description ?? ""))) {
        delete state.chats[String(body.chat_id)];
        await save();
        log(`telegram: dropped chat (bot removed or blocked)`);
        return false;
      }
      if (err.status === 429) await sleep(((err.retryAfter ?? 3) + 1) * 1000);
      else if (err.status >= 500 || err.status === 0) await sleep(1000 * 2 ** i);
      else {
        log("telegram send failed:", err.message);
        return false;
      }
    }
  }
  return false;
}

function knownRollups(): string[] | null {
  return lastSnap ? lastSnap.rollups.map((r) => r.rollupId) : null;
}

function statusText(c: TelegramChat | undefined) {
  if (!lastSnap) return "No check has finished yet; try again in a minute.";
  const snap = lastSnap;
  const ago = (iso: string) => fmtDuration((Date.now() - new Date(iso).getTime()) / 1000);
  const lines = [
    `<b>Qorva alerts · ${escapeHtml(snap.chainId)}</b>`,
    `Last check ${ago(snap.takenAt)} ago · ${snap.rollups.length} rollups · poll every ${cfg.pollSeconds} s`,
    snap.board ? `Replay board swept ${ago(snap.board.generatedAt)} ago` : "Replay board: not available",
    "",
    describeChat(c),
  ];
  const watched = !c || c.rollups.includes("*") ? null : new Set(c.rollups);
  if (watched) {
    lines.push("");
    for (const id of [...watched].slice(0, 25)) {
      const r = snap.rollups.find((x) => x.rollupId === id);
      if (!r) {
        lines.push(`<code>${escapeHtml(id)}</code>: not on chain`);
        continue;
      }
      const b = r.latestBatch;
      const win =
        r.window?.open && r.window.secondsRemaining !== undefined ? `window open for ${fmtDuration(r.window.secondsRemaining)}` : "no open window";
      const verdict = snap.board?.rollups.find((x) => x.rollupId === id)?.verdict;
      lines.push(`<code>${escapeHtml(id)}</code>: ${b ? `batch #${b.index}, anchor ${r.anchor}, ${win}` : "no batches"}${verdict ? `, replay ${verdict}` : ""}`);
    }
  }
  // Standing conditions (window-open is routine and fraud-upheld a one-off, so neither is listed).
  const issues = lastEvents.filter((e) => e.kind !== "window-open" && e.kind !== "fraud-upheld" && (!watched || watched.has(e.rollupId)));
  lines.push("");
  lines.push(
    issues.length
      ? `Open issues (${issues.length}):\n` +
          issues
            .slice(0, 15)
            .map((e) => `· ${escapeHtml(KIND_INFO[e.kind].label)}: <code>${escapeHtml(e.rollupId)}</code>${e.batchIndex !== null ? ` #${e.batchIndex}` : ""}`)
            .join("\n")
      : "No open issues."
  );
  lines.push("", `<a href="${escapeHtml(cfg.baseUrl)}/alerts">${escapeHtml(cfg.baseUrl.replace(/^https?:\/\//, ""))}/alerts</a>`);
  return lines.join("\n");
}

async function onUpdate(u: TelegramUpdate) {
  const r = handleTelegramUpdate(u, state.chats, { botUsername, knownRollups: knownRollups(), status: statusText });
  if (r.changed) await save();
  if (r.chatId !== null && r.reply) await tgSend(telegramReply(r.chatId, r.reply));
}

let stopping = false;

async function telegramLoop(onceOnly: boolean) {
  if (!bot) return;
  while (!stopping && botEnabled) {
    try {
      const updates = await bot.getUpdates(state.telegramOffset, onceOnly ? 0 : 25);
      for (const u of updates) {
        state.telegramOffset = Math.max(state.telegramOffset, u.update_id + 1);
        try {
          await onUpdate(u);
        } catch (e) {
          log("telegram update failed:", e instanceof Error ? e.message : e);
        }
      }
      if (updates.length) await save();
    } catch (e) {
      const err = e as TelegramApiError;
      if (err.status === 401 || err.status === 404) {
        log("telegram: the bot token was rejected; Telegram is disabled until restart.");
        botEnabled = false;
        return;
      }
      if (err.status === 409) {
        log("telegram: another getUpdates consumer or a webhook is set for this bot (409). Retrying in 30 s.");
        await sleep(30_000);
      } else {
        log("telegram poll error:", err.message);
        await sleep(5_000);
      }
    }
    if (onceOnly) return;
  }
}

/* ------------------------------------------------------------------------ */
/* Webhooks                                                                 */
/* ------------------------------------------------------------------------ */

function enqueue(sub: WebhookSubscription, e: AlertEvent | null) {
  const p = webhookPayload(sub, e);
  state.outbox.push({
    deliveryId: p.deliveryId,
    subscriptionId: sub.id,
    eventKey: e?.key ?? "ping",
    kind: e?.kind ?? "ping",
    body: JSON.stringify(p),
    attempts: 0,
    nextAt: new Date().toISOString(),
  });
}

async function flushOutbox(subs: WebhookSubscription[]) {
  const byId = new Map(subs.map((s) => [s.id, s]));
  state.outbox = state.outbox.filter((i) => byId.has(i.subscriptionId)); // unsubscribed: drop
  const due = state.outbox.filter((i) => new Date(i.nextAt).getTime() <= Date.now());
  let ok = 0;
  let failed = 0;
  await pool(due, 5, async (item) => {
    const sub = byId.get(item.subscriptionId)!;
    const h = (state.webhookHealth[sub.id] ??= { consecutiveFailures: 0 });
    const r = await deliverWebhook(sub, item, { timeoutMs: cfg.webhookTimeoutMs, maxAttempts: cfg.webhookMaxAttempts });
    if (r.delivered) {
      ok++;
      h.consecutiveFailures = 0;
      h.lastSuccessAt = new Date().toISOString();
      delete h.lastError;
      state.outbox = state.outbox.filter((x) => x !== item);
      return;
    }
    failed++;
    h.consecutiveFailures++;
    h.lastError = r.result.error ?? `HTTP ${r.result.status}`;
    if (h.consecutiveFailures >= cfg.webhookDisableAfter && !h.disabledAt) {
      h.disabledAt = new Date().toISOString();
      log(`webhook ${sub.id}: disabled after ${h.consecutiveFailures} consecutive failures (${h.lastError})`);
    }
    if (r.giveUp || h.disabledAt) state.outbox = state.outbox.filter((x) => x !== item);
    else {
      item.attempts = r.attempts;
      item.lastError = h.lastError;
      item.nextAt = new Date(Date.now() + backoffMs(r.attempts)).toISOString();
    }
  });
  if (due.length) log(`webhooks: ${ok} delivered, ${failed} failed, ${state.outbox.length} pending retry`);
}

/* ------------------------------------------------------------------------ */
/* Cycle                                                                    */
/* ------------------------------------------------------------------------ */

function fmtEvent(e: AlertEvent) {
  return `[${e.severity.toUpperCase()}] ${e.kind.padEnd(15)} ${e.rollupId}${e.batchIndex !== null ? ` #${e.batchIndex}` : ""}`;
}

async function cycle() {
  const t0 = Date.now();
  const { snap, fraudMaxHeight } = await collectSnapshot(state);
  const events = detectAll(snap, cfg);
  lastSnap = snap;
  lastEvents = events;

  const now = new Date();
  const working: WorkerState = DRY ? structuredClone(state) : state;
  const res = triage(events, working, now, cfg);
  if (!DRY) {
    state.fraudHeight = fraudMaxHeight;
    state.seen = pruneSeen(state.seen, now);
  }

  const allSubs = await store.webhooks();
  if (!DRY) {
    // Forget delivery health of subscriptions that were removed.
    const live = new Set(allSubs.map((s) => s.id));
    for (const id of Object.keys(state.webhookHealth)) if (!live.has(id)) delete state.webhookHealth[id];
  }
  const subs = allSubs.filter((s) => !state.webhookHealth[s.id]?.disabledAt);
  const chats = Object.values(state.chats);

  log(
    `check: ${snap.rollups.length} rollups at height ${snap.tip.height}` +
      `${snap.board ? `, replay board ${fmtDuration((Date.now() - new Date(snap.board.generatedAt).getTime()) / 1000)} old` : ", no replay board"}` +
      `, ${snap.fraud ? `${snap.fraud.length} fraud events read` : "fraud query failed"}` +
      ` → ${events.length} detected: ${res.send.length} new, ${res.baseline.length} baseline, ${res.throttled.length} throttled, ${res.duplicate} already sent` +
      ` · ${chats.length} Telegram chats, ${subs.length} webhooks${DRY ? " · DRY RUN" : ""}`
  );
  for (const err of snap.errors) log("  warning:", err);

  // New webhook subscriptions get a signed ping first, so receivers can check their verifier.
  if (!DRY)
    for (const s of subs)
      if (!state.webhookHealth[s.id]) {
        state.webhookHealth[s.id] = { consecutiveFailures: 0 };
        enqueue(s, null);
      }

  const feed: FeedEntry[] = [];
  for (const e of res.send) {
    const tg = chats.filter((c) => chatWants(c, e));
    const wh = subs.filter((s) => webhookWants(s, e));
    console.log(`  ${DRY ? "WOULD SEND" : "SEND"} ${fmtEvent(e)}  → ${tg.length} Telegram, ${wh.length} webhooks`);
    console.log(`       ${e.title}\n       ${e.summary}\n       key=${e.key}${e.covers?.length ? ` (+${e.covers.length} covered)` : ""}`);
    console.log(`       ${e.links.map((l) => l.url).join("  ")}`);
    if (DRY) continue;
    for (const c of tg) await tgSend(telegramAlertMessage(c.chatId, e));
    for (const s of wh) enqueue(s, e);
    feed.push({ ...e, sentAt: new Date().toISOString() });
  }
  if (res.baseline.length) {
    const by: Record<string, number> = {};
    for (const e of res.baseline) by[e.kind] = (by[e.kind] ?? 0) + 1;
    console.log(`  BASELINE (recorded, not sent): ${Object.entries(by).map(([k, n]) => `${n} ${k}`).join(", ")}`);
    if (argv.has("--verbose")) for (const e of res.baseline) console.log(`    ${fmtEvent(e)}  key=${e.key}`);
  }
  for (const e of res.throttled) console.log(`  THROTTLED ${fmtEvent(e)}  key=${e.key}`);

  if (!DRY) {
    await flushOutbox(subs);
    await store.appendFeed(feed, cfg.feedSize);
    await save();
  }

  // Standing conditions only: window-open is routine and fraud-upheld is a one-off moment.
  const open: WorkerStatus["open"] = {};
  for (const e of events) if (e.kind !== "window-open" && e.kind !== "fraud-upheld") open[e.kind] = (open[e.kind] ?? 0) + 1;
  if (!DRY)
    await store.saveStatus({
      pid: process.pid,
      startedAt,
      lastCycleAt: snap.takenAt,
      lastCycleMs: Date.now() - t0,
      lastError: snap.errors.length ? snap.errors.slice(0, 3).join("; ") : null,
      pollSeconds: cfg.pollSeconds,
      quietHours: cfg.quietHours,
      telegram: botEnabled,
      replay: cfg.replay,
      rollups: snap.rollups.length,
      boardGeneratedAt: snap.board?.generatedAt ?? null,
      open,
    });
}

/* ------------------------------------------------------------------------ */
/* Main                                                                     */
/* ------------------------------------------------------------------------ */

async function main() {
  await store.ensure();
  state = await store.state();
  log(
    `Qorva alerts worker · data ${cfg.dataDir} · links ${cfg.baseUrl} · poll ${cfg.pollSeconds} s · quiet ${cfg.quietHours} h · ` +
      `replay ${cfg.replay ? "on" : "off"} · Telegram ${bot ? "on" : "off (TELEGRAM_BOT_TOKEN unset)"}${ONCE ? " · single cycle" : ""}${DRY ? " · dry run" : ""}`
  );
  if (!state.baselineDone) log("first run: window-open, quiet and fraud-upheld events already on chain are recorded as a baseline, not sent.");

  if (bot) {
    try {
      const me = await bot.getMe();
      botUsername = me.username ?? null;
      log(`telegram: connected as @${botUsername}`);
    } catch (e) {
      log("telegram: getMe failed; Telegram disabled:", (e as Error).message);
      botEnabled = false;
    }
  }

  if (ONCE) {
    if (!DRY) await telegramLoop(true);
    await cycle();
    await saving;
    return;
  }

  const stop = () => {
    if (stopping) process.exit(0);
    stopping = true;
    log("stopping…");
    saving.finally(() => process.exit(0));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  void telegramLoop(false);
  while (!stopping) {
    try {
      await cycle();
    } catch (e) {
      log("cycle failed:", e instanceof Error ? e.message : e);
      try {
        const prev = await store.status();
        if (prev) await store.saveStatus({ ...prev, lastError: e instanceof Error ? e.message : String(e) });
      } catch {
        /* ignore */
      }
    }
    for (let waited = 0; waited < cfg.pollSeconds * 1000 && !stopping; waited += 1000) await sleep(1000);
  }
}

await main().catch((e) => {
  console.error("[alerts] fatal:", e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
if (ONCE) process.exit(0);
