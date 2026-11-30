// qorva — Rollup CI for QoreChain.
//
// Re-executes every settled batch of a qledger-v1 rollup from its L1 inbox and fails
// when a state root does not reproduce. The replay core is the Qorva app's own
// src/lib/replay-engine.ts, bundled in at build time (see build.mjs), so the CLI,
// the GitHub Action and the web console all run exactly the same code.
import { parseArgs } from "node:util";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import {
  NETWORKS,
  buildSettlementReceipt,
  createRdkClient,
  isValidRollupId,
  receiptSchemaError,
  verifySettlementReceipt,
  type ReceiptVerification,
  type SettlementReceipt,
} from "@qorechain/rdk";
import { REPLAY_CHAIN_ID, replayRollup, type ReplayEvent } from "../../../src/lib/replay-engine";

declare const __QORVA_VERSION__: string;
const VERSION = typeof __QORVA_VERSION__ === "string" ? __QORVA_VERSION__ : "dev";
const DEFAULT_REST = NETWORKS.testnet.endpoints.rest.replace(/\/+$/, "");

/** Exit codes. Documented in README.md; CI depends on them, so do not renumber. */
const EXIT = { OK: 0, DIVERGE: 1, INBOX: 2, ERROR: 3 } as const;
type ExitCode = (typeof EXIT)[keyof typeof EXIT];

class UsageError extends Error {}

type StartEv = Extract<ReplayEvent, { type: "start" }>;
type BatchEv = Extract<ReplayEvent, { type: "batch" }>;
type SkipEv = Extract<ReplayEvent, { type: "skip" }>;
type DoneEv = Extract<ReplayEvent, { type: "done" }>;

const HELP = `qorva ${VERSION} — Rollup CI for QoreChain (${REPLAY_CHAIN_ID})

Usage
  qorva replay <rollupId...> [--max N] [--from-batch N] [--json] [--report FILE]
                             [--allow-skip] [--github] [--rest URL]
  qorva receipt <rollupId> <batch> [--json] [--out FILE] [--github] [--rest URL]
  qorva verify-receipt <file.json> [--json] [--github] [--rest URL]

replay          Re-execute every batch of a qledger-v1 rollup from the L1 inbox and
                compare each replayed state root with the one the chain settled.
                Several rollup ids may be given; each is replayed in turn.
receipt         Build a settlement receipt for one batch from chain state, verify it
                against the chain, and show that a tampered copy is rejected.
verify-receipt  Verify a receipt file someone handed you. Every field is re-read
                from the chain; nothing in the file is trusted.

Options
  --max N          Replay at most N batches per rollup (default: all).
  --from-batch N   Only list batches >= N. State is cumulative, so replay still starts
                   at genesis, and a failure before N still fails the run.
  --json           Machine-readable output on stdout (annotations go to stderr).
  --report FILE    Also write the JSON result to FILE.
  --allow-skip     Do not fail (exit 2) when batches cannot be replayed because the
                   inbox is no longer fully indexed. Inbox/dataHash mismatches still fail.
  --out FILE       receipt: write the receipt JSON to FILE.
  --github         Emit GitHub annotations and a job summary. Automatic when
                   GITHUB_ACTIONS=true; disable with --no-github.
  --rest URL       QoreChain REST (LCD) endpoint. Default ${DEFAULT_REST},
                   or $QORVA_REST_URL. Must serve chain ${REPLAY_CHAIN_ID}.
  --timeout SEC    Per-request network timeout (default 90).
  -h, --help       Show this help.   -v, --version   Show the version.

Exit codes
  0  every replayed state root matches (receipt: valid)
  1  a replayed state root diverges from the settled one (receipt: not valid)
  2  an inbox range does not hash to the batch's committed dataHash, or batches
     were skipped because their inbox can no longer be read (see --allow-skip)
  3  usage, network, or unsupported-rollup error
`;

// ---------- output helpers ----------

const useColor = () => process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (useColor() ? `\x1b[${code}m${s}\x1b[0m` : s);
const green = paint("32");
const red = paint("31");
const yellow = paint("33");
const dim = paint("2");
const bold = paint("1");

const short = (h: string) => (h.length > 22 ? `${h.slice(0, 12)}…${h.slice(-8)}` : h);
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** GitHub workflow-command escaping. */
const escData = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escProp = (s: string) => escData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

class Reporter {
  constructor(
    readonly json: boolean,
    readonly github: boolean
  ) {}
  /** Human-readable line; suppressed in --json mode. */
  log(s = "") {
    if (!this.json) process.stdout.write(`${s}\n`);
  }
  err(s: string) {
    process.stderr.write(`${s}\n`);
  }
  annotate(level: "error" | "warning" | "notice", title: string, message: string) {
    if (!this.github) return;
    const line = `::${level} title=${escProp(title)}::${escData(message)}\n`;
    (this.json ? process.stderr : process.stdout).write(line);
  }
  group(name: string) {
    if (this.github && !this.json) process.stdout.write(`::group::${escData(name)}\n`);
  }
  endGroup() {
    if (this.github && !this.json) process.stdout.write("::endgroup::\n");
  }
  summary(markdown: string) {
    const file = process.env.GITHUB_STEP_SUMMARY;
    if (!this.github || !file) return;
    try {
      appendFileSync(file, `${markdown}\n`);
    } catch (e) {
      this.err(`qorva: could not write job summary to ${file}: ${errMsg(e)}`);
    }
  }
}

function errMsg(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const cause = (e as Error & { cause?: unknown }).cause;
  const c = cause instanceof Error ? cause.message : cause ? String(cause) : "";
  return c && !e.message.includes(c) ? `${e.message} (${c})` : e.message;
}

// ---------- network ----------

/**
 * The replay engine builds its own testnet client, so --rest is applied by routing the
 * testnet REST origin to the chosen endpoint. Every request also gets a timeout and two
 * retries on transient failures, which matters more in CI than anywhere else.
 */
function installFetch(rest: string, timeoutSec: number) {
  const target = rest.replace(/\/+$/, "");
  const orig = globalThis.fetch.bind(globalThis);
  const wrapped = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    let url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (target !== DEFAULT_REST && url.startsWith(DEFAULT_REST)) url = target + url.slice(DEFAULT_REST.length);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const attempts = method === "GET" ? 3 : 1;
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 1000 * 3 ** (i - 1)));
      try {
        const signal = init?.signal ?? AbortSignal.timeout(timeoutSec * 1000);
        const req = input instanceof Request ? new Request(url, input) : url;
        const res = await orig(req, { ...init, signal });
        if ((res.status === 429 || res.status >= 502) && i < attempts - 1) {
          last = new Error(`HTTP ${res.status} from ${url}`);
          continue;
        }
        return res;
      } catch (e) {
        last = e;
      }
    }
    throw last instanceof Error ? last : new Error(String(last));
  };
  globalThis.fetch = wrapped as typeof fetch;
}

// ---------- replay ----------

type ReplayResult = {
  rollupId: string;
  exitCode: ExitCode;
  verdict: "pass" | "diverge" | "inbox-mismatch" | "skip" | "error";
  executionVm?: string;
  sequencing?: string;
  batchCount?: number;
  batchesReplayed?: number;
  matched?: number;
  diverged?: number;
  inboxMismatches?: number;
  skipped?: number;
  limitedByMax?: boolean;
  finalStateRoot?: string;
  ms: number;
  batches?: BatchEv[];
  skips?: Array<{ batchIndex: number; reason: string }>;
  error?: string;
};

type ReplayOpts = { maxBatches: number; fromBatch: number; allowSkip: boolean };

function rangeLabel(b: BatchEv) {
  return b.inboxVerified === null ? "n/a" : b.inboxVerified ? "ok" : "BAD";
}

const COLS = "  BATCH   INBOX            ENTRIES  DEP  XFER  WD  REJ  RANGE  RESULT   REPLAYED STATE ROOT";

function batchRow(b: BatchEv) {
  const result = b.match ? green("MATCH  ") : red("DIVERGE");
  const range = b.inboxVerified === false ? red("BAD  ") : rangeLabel(b).padEnd(5);
  return (
    `  #${String(b.batchIndex).padEnd(6)} ${`(${b.inboxStart},${b.inboxEnd}]`.padEnd(16)} ` +
    `${String(b.entries).padStart(7)}  ${String(b.deposits).padStart(3)}  ${String(b.transfers).padStart(4)}  ` +
    `${String(b.withdrawals).padStart(2)}  ${String(b.rejected).padStart(3)}  ${range}  ${result}  ${short(b.replayedStateRoot)}`
  );
}

/**
 * The replay core reads the inbox through the SDK's searchTxs with up to 1,000 pages of 100
 * transactions (src/lib/replay-engine.ts). A rollup with more posts than that would report its
 * later batches as "not in the transaction index", which is misleading, so say what happened.
 */
const SEARCH_CAP = 1000 * 100;
async function indexCapNote(rollupId: string, rest: string): Promise<string | null> {
  try {
    const q = encodeURIComponent(`rdk_data_posted.rollup_id='${rollupId}'`);
    const res = await fetch(`${rest.replace(/\/+$/, "")}/cosmos/tx/v1beta1/txs?query=${q}&limit=1`);
    const total = Number(((await res.json()) as { total?: string }).total ?? 0);
    if (total <= SEARCH_CAP) return null;
    return (
      `Note: this rollup has ${total} posting transactions and the replay core reads the first ${SEARCH_CAP} ` +
      `(the replay core's page cap), so later batches were not replayed. Use --max to verify a prefix.`
    );
  } catch {
    return null;
  }
}

async function replayOne(rollupId: string, opts: ReplayOpts, r: Reporter, rest: string): Promise<ReplayResult> {
  const t0 = Date.now();
  let start: StartEv | undefined;
  let done: DoneEv | undefined;
  const batches: BatchEv[] = [];
  const skips: SkipEv[] = [];
  const shown = (b: BatchEv) => b.batchIndex >= opts.fromBatch || !b.match || b.inboxVerified === false;
  let hidden = 0;

  r.group(`qorva replay ${rollupId}`);
  try {
    await replayRollup(
      rollupId,
      (e) => {
        if (e.type === "start") {
          start = e;
          r.log(
            `${bold(`Replaying ${e.rollupId}`)} on ${REPLAY_CHAIN_ID}  ${dim(
              `${e.executionVm}, ${e.sequencing} sequencing, ${e.batchCount} batches, creator ${e.creator}`
            )}`
          );
          if (e.batchCount > 0) r.log(dim(COLS));
        } else if (e.type === "batch") {
          batches.push(e);
          if (!shown(e)) {
            hidden++;
            return;
          }
          r.log(batchRow(e));
          if (!e.match) {
            r.log(red(`          chain settled   ${e.chainStateRoot}`));
            r.log(red(`          replay computes ${e.replayedStateRoot}`));
          }
          if (e.inboxVerified === false)
            r.log(red(`          inbox range (${e.inboxStart},${e.inboxEnd}] does not hash to the batch's committed dataHash`));
        } else if (e.type === "skip") {
          skips.push(e);
          r.log(yellow(`  SKIP #${e.batchIndex}: ${e.reason}`));
        } else if (e.type === "done") {
          done = e;
        } else if (e.type === "error") {
          throw new Error(e.message);
        }
      },
      { maxBatches: opts.maxBatches }
    );
  } catch (e) {
    r.endGroup();
    let msg = errMsg(e);
    if (/\/(rollup|batches)\/[^ ]+ failed: 404/.test(msg)) msg = `Rollup "${rollupId}" was not found on ${REPLAY_CHAIN_ID}. (${msg.trim()})`;
    return { rollupId, exitCode: EXIT.ERROR, verdict: "error", error: msg, ms: Date.now() - t0 };
  }
  r.endGroup();
  if (!start || !done) {
    return { rollupId, exitCode: EXIT.ERROR, verdict: "error", error: "Replay ended without a result.", ms: Date.now() - t0 };
  }

  if (skips.length) {
    const note = await indexCapNote(rollupId, rest);
    if (note) {
      for (const s of skips) s.reason = `${s.reason} ${note}`;
      r.log(yellow(`  ${note}`));
    }
  }
  const diverged = batches.filter((b) => !b.match);
  const inboxBad = batches.filter((b) => b.inboxVerified === false);
  let exitCode: ExitCode = EXIT.OK;
  let verdict: ReplayResult["verdict"] = "pass";
  if (diverged.length) {
    exitCode = EXIT.DIVERGE;
    verdict = "diverge";
  } else if (inboxBad.length) {
    exitCode = EXIT.INBOX;
    verdict = "inbox-mismatch";
  } else if (done.skipped > 0 && !opts.allowSkip) {
    exitCode = EXIT.INBOX;
    verdict = "skip";
  }
  const limitedByMax = start.batchCount > done.batchesReplayed + done.skipped;

  if (hidden) r.log(dim(`  … ${hidden} matching batches below #${opts.fromBatch} not listed (--from-batch)`));
  return {
    rollupId,
    exitCode,
    verdict,
    executionVm: start.executionVm,
    sequencing: start.sequencing,
    batchCount: start.batchCount,
    batchesReplayed: done.batchesReplayed,
    matched: done.matched,
    diverged: done.diverged,
    inboxMismatches: inboxBad.length,
    skipped: done.skipped,
    limitedByMax,
    finalStateRoot: done.finalStateRoot,
    ms: done.ms,
    batches: batches.filter(shown),
    skips: skips.map((s) => ({ batchIndex: s.batchIndex, reason: s.reason })),
  };
}

function printReplaySummary(res: ReplayResult, r: Reporter) {
  if (res.verdict === "error") {
    r.log(red(`${bold("ERROR")} ${res.rollupId}: ${res.error}`));
    return;
  }
  const head =
    res.verdict === "pass"
      ? green(bold("PASS"))
      : res.verdict === "diverge"
        ? red(bold("FAIL  state root divergence"))
        : res.verdict === "inbox-mismatch"
          ? red(bold("FAIL  inbox does not match committed dataHash"))
          : yellow(bold("FAIL  batches skipped"));
  const parts = [
    `${res.matched}/${res.batchesReplayed} state roots reproduce`,
    `${res.diverged} diverge`,
    `${res.inboxMismatches} inbox mismatches`,
    `${res.skipped} skipped`,
  ];
  r.log(`${head}  ${res.rollupId}: ${parts.join(", ")}  ${dim(`(${secs(res.ms)})`)}`);
  if (res.verdict === "pass" && res.skipped) r.log(yellow(`  ${res.skipped} batches were not replayed (--allow-skip); they are not verified`));
  if (res.limitedByMax) r.log(dim(`  replayed the first ${res.batchesReplayed} of ${res.batchCount} batches (--max)`));
  if (res.batchCount === 0) r.log(dim("  the rollup has no batches yet; nothing to verify"));
  if (res.finalStateRoot && res.batchesReplayed) r.log(dim(`  final replayed state root ${res.finalStateRoot}`));
}

function annotateReplay(res: ReplayResult, r: Reporter, allowSkip: boolean) {
  const t = `Qorva replay: ${res.rollupId}`;
  if (res.verdict === "error") {
    r.annotate("error", t, res.error ?? "replay failed");
    return;
  }
  for (const b of res.batches ?? []) {
    if (!b.match)
      r.annotate(
        "error",
        `${t} batch #${b.batchIndex} diverges`,
        `Chain settled state root ${b.chainStateRoot}, but re-executing inbox (${b.inboxStart},${b.inboxEnd}] gives ${b.replayedStateRoot}. This batch is challengeable.`
      );
    if (b.inboxVerified === false)
      r.annotate(
        "error",
        `${t} batch #${b.batchIndex} inbox mismatch`,
        `Inbox range (${b.inboxStart},${b.inboxEnd}] read from L1 does not hash to the batch's committed dataHash.`
      );
  }
  for (const s of res.skips ?? []) r.annotate(allowSkip ? "warning" : "error", `${t} batch #${s.batchIndex} skipped`, s.reason);
  if (res.verdict === "pass")
    r.annotate(
      "notice",
      t,
      `${res.matched}/${res.batchesReplayed} batch state roots reproduce from the L1 inbox on ${REPLAY_CHAIN_ID}.` +
        (res.limitedByMax ? ` (first ${res.batchesReplayed} of ${res.batchCount} batches)` : "")
    );
}

const md = (s: string) => s.replace(/\|/g, "\\|");

function replayMarkdown(res: ReplayResult): string {
  const verdictText: Record<ReplayResult["verdict"], string> = {
    pass: "PASS",
    diverge: "FAIL: state root divergence",
    "inbox-mismatch": "FAIL: inbox does not match committed dataHash",
    skip: "FAIL: batches skipped",
    error: "ERROR",
  };
  const out: string[] = [`### Qorva Rollup CI: \`${res.rollupId}\` — ${verdictText[res.verdict]}`, ""];
  if (res.verdict === "error") {
    out.push(`> ${md(res.error ?? "")}`, "");
    return out.join("\n");
  }
  out.push(
    "| | |",
    "|---|---|",
    `| Chain | \`${REPLAY_CHAIN_ID}\` |`,
    `| Rollup | \`${res.rollupId}\` (${res.executionVm}, ${res.sequencing} sequencing) |`,
    `| Batches replayed | ${res.batchesReplayed} of ${res.batchCount}${res.limitedByMax ? " (limited by max-batches)" : ""} |`,
    `| State roots reproduced | **${res.matched}/${res.batchesReplayed}** |`,
    `| Diverged | ${res.diverged} |`,
    `| Inbox range / dataHash mismatches | ${res.inboxMismatches} |`,
    `| Skipped | ${res.skipped} |`,
    `| Final replayed state root | \`${res.finalStateRoot}\` |`,
    `| Time | ${secs(res.ms)} |`,
    ""
  );
  const bad = (res.batches ?? []).filter((b) => !b.match || b.inboxVerified === false);
  const row = (b: BatchEv) =>
    `| #${b.batchIndex} | (${b.inboxStart},${b.inboxEnd}] | ${b.entries} | ${b.deposits}/${b.transfers}/${b.withdrawals}/${b.rejected} | ${rangeLabel(b)} | ${b.match ? "MATCH" : "**DIVERGE**"} | \`${short(b.replayedStateRoot)}\` |`;
  const header = ["| Batch | Inbox | Entries | Dep/Xfer/Wd/Rej | Range | Result | Replayed root |", "|---|---|---|---|---|---|---|"];
  if (bad.length) {
    out.push("**Failing batches**", "", ...header, ...bad.map(row), "");
    for (const b of bad.filter((x) => !x.match))
      out.push(`- #${b.batchIndex}: chain \`${b.chainStateRoot}\`, replay \`${b.replayedStateRoot}\``);
    out.push("");
  }
  for (const s of res.skips ?? []) out.push(`- Skipped #${s.batchIndex}: ${md(s.reason)}`);
  const all = res.batches ?? [];
  if (all.length) {
    const cap = 300;
    out.push(
      "",
      `<details><summary>All ${all.length} listed batches</summary>`,
      "",
      ...header,
      ...all.slice(0, cap).map(row),
      ...(all.length > cap ? [`| … | ${all.length - cap} more | | | | | |`] : []),
      "",
      "</details>",
      ""
    );
  }
  return out.join("\n");
}

const CODE_PRIORITY: ExitCode[] = [EXIT.DIVERGE, EXIT.INBOX, EXIT.ERROR];
function combine(codes: ExitCode[]): ExitCode {
  return CODE_PRIORITY.find((c) => codes.includes(c)) ?? EXIT.OK;
}

function intOpt(v: string | undefined, name: string, min: number): number | undefined {
  if (v === undefined) return undefined;
  if (!/^\d+$/.test(v) || Number(v) < min) throw new UsageError(`--${name} must be an integer >= ${min}, got "${v}".`);
  return Number(v);
}

function checkRollupId(id: string) {
  if (!isValidRollupId(id)) throw new UsageError(`"${id}" is not a valid rollup id.`);
}

async function cmdReplay(pos: string[], o: Opts, r: Reporter): Promise<ExitCode> {
  const ids = pos.flatMap((p) => p.split(/[\s,]+/)).filter(Boolean);
  if (!ids.length) throw new UsageError("replay needs at least one <rollupId>.");
  ids.forEach(checkRollupId);
  const opts: ReplayOpts = {
    // The engine caps at 400 by default; CI should verify everything unless told otherwise.
    maxBatches: intOpt(o.max, "max", 1) ?? Number.MAX_SAFE_INTEGER,
    fromBatch: intOpt(o["from-batch"], "from-batch", 0) ?? 0,
    allowSkip: !!o["allow-skip"],
  };
  const results: ReplayResult[] = [];
  for (const id of ids) {
    if (results.length) r.log();
    const res = await replayOne(id, opts, r, o.rest);
    results.push(res);
    printReplaySummary(res, r);
    annotateReplay(res, r, opts.allowSkip);
    r.summary(replayMarkdown(res));
  }
  const exitCode = combine(results.map((x) => x.exitCode));
  if (ids.length > 1) {
    r.log();
    r.log(
      `${exitCode === 0 ? green(bold("ALL PASS")) : red(bold("FAILED"))}  ` +
        results.map((x) => `${x.rollupId}=${x.verdict}`).join("  ")
    );
  }
  const doc = {
    tool: "qorva",
    version: VERSION,
    command: "replay",
    chainId: REPLAY_CHAIN_ID,
    rest: o.rest,
    ...(ids.length === 1 ? results[0] : { results }),
    exitCode,
  };
  emitJson(doc, o, r);
  return exitCode;
}

function emitJson(doc: unknown, o: Opts, r: Reporter) {
  const text = JSON.stringify(doc, null, 2);
  if (r.json) process.stdout.write(`${text}\n`);
  if (o.report) {
    try {
      writeFileSync(o.report, `${text}\n`);
    } catch (e) {
      r.err(`qorva: could not write report to ${o.report}: ${errMsg(e)}`);
    }
  }
}

// ---------- receipts ----------

function tamper(rc: SettlementReceipt): SettlementReceipt {
  const last = rc.stateRoot.slice(-1);
  return { ...rc, stateRoot: rc.stateRoot.slice(0, -1) + (last === "0" ? "1" : "0") };
}

const CHECK_LABELS: Record<keyof ReceiptVerification["checks"], string> = {
  rollupLayerBinding: "rollup belongs to the receipt's layer",
  batchStateRoot: "batch on chain carries this state root",
  anchorOnChain: "matching anchor exists on the Main Chain",
  creatorAuthority: "signing key resolved from chain",
  pqcSignature: "ML-DSA-87 anchor signature verifies",
  chainBinding: "receipt names the chain queried",
};

const when = (t: number) => {
  const ms = t > 1e12 ? t : t * 1000;
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) && t > 0 ? d.toISOString() : String(t);
};

function printReceipt(rc: SettlementReceipt, r: Reporter) {
  r.log(`${bold(`Settlement receipt  ${rc.rollupId} batch #${rc.batchIndex}`)}  ${dim(`v${rc.version}, ${rc.chainId ?? "no chain id"}`)}`);
  r.log(`  layer            ${rc.layerId} @ height ${rc.layerHeight}`);
  r.log(`  state root       ${rc.stateRoot}`);
  r.log(`  anchored         main chain height ${rc.mainChainHeight}, ${when(rc.anchoredAt)}`);
  r.log(`  signer           ${rc.creator} (${rc.algorithm})`);
  r.log(`  signature        ${short(rc.pqcSignature)} (${Math.floor(rc.pqcSignature.replace(/^0x/, "").length / 2)} bytes)`);
}

function printVerification(v: ReceiptVerification, r: Reporter) {
  r.log(`${bold("Verification")}  ${dim(`mode ${v.mode}${v.signBytesVersion ? `, sign bytes ${v.signBytesVersion}` : ""}`)}`);
  for (const [k, label] of Object.entries(CHECK_LABELS)) {
    const ok = v.checks[k as keyof ReceiptVerification["checks"]];
    r.log(`  ${ok ? green("ok  ") : red("FAIL")}  ${k.padEnd(19)} ${dim(label)}`);
  }
  r.log(v.valid ? green(bold("VALID")) : red(bold(`NOT VALID${v.reason ? `: ${v.reason}` : ""}`)));
}

function receiptMarkdown(rc: SettlementReceipt, v: ReceiptVerification, title: string) {
  const rows = Object.entries(CHECK_LABELS).map(
    ([k, label]) => `| ${k} | ${label} | ${v.checks[k as keyof ReceiptVerification["checks"]] ? "ok" : "**FAIL**"} |`
  );
  return [
    `### ${title}: \`${rc.rollupId}\` batch #${rc.batchIndex} — ${v.valid ? "VALID" : "NOT VALID"}`,
    "",
    `State root \`${rc.stateRoot}\`, anchored at main chain height ${rc.mainChainHeight} (${rc.algorithm}).`,
    "",
    "| Check | Meaning | Result |",
    "|---|---|---|",
    ...rows,
    ...(v.reason ? ["", `> ${md(v.reason)}`] : []),
    "",
  ].join("\n");
}

function client(o: Opts) {
  return createRdkClient({ network: "testnet", endpoints: { rest: o.rest } });
}

async function cmdReceipt(pos: string[], o: Opts, r: Reporter): Promise<ExitCode> {
  const [rollupId, batchArg, ...extra] = pos;
  if (!rollupId || batchArg === undefined || extra.length) throw new UsageError("receipt needs <rollupId> <batch>.");
  checkRollupId(rollupId);
  const batch = intOpt(batchArg, "batch", 0)!;
  const rdk = client(o);
  const t0 = Date.now();
  let receipt: SettlementReceipt;
  let verification: ReceiptVerification;
  let tampered: ReceiptVerification;
  try {
    receipt = await buildSettlementReceipt(rdk, rollupId, batch);
    [verification, tampered] = await Promise.all([
      verifySettlementReceipt(receipt, { client: rdk }),
      verifySettlementReceipt(tamper(receipt), { client: rdk }),
    ]);
  } catch (e) {
    const msg = errMsg(e);
    r.annotate("error", `Qorva receipt: ${rollupId} #${batch}`, msg);
    if (r.json) emitJson({ tool: "qorva", version: VERSION, command: "receipt", rollupId, batch, exitCode: EXIT.ERROR, error: msg }, o, r);
    else r.err(red(`qorva receipt: ${msg}`));
    return EXIT.ERROR;
  }
  if (o.out) writeFileSync(o.out, `${JSON.stringify(receipt, null, 2)}\n`);
  printReceipt(receipt, r);
  r.log();
  printVerification(verification, r);
  const failed = Object.entries(tampered.checks)
    .filter(([, ok]) => !ok)
    .map(([k]) => k);
  r.log(
    dim(
      `Tamper test: a copy with one flipped state-root digit is ${tampered.valid ? red("ACCEPTED (verifier problem)") : `rejected (${failed.join(", ") || "invalid"})`}`
    )
  );
  if (o.out) r.log(dim(`receipt written to ${o.out}`));
  r.log(dim(`(${secs(Date.now() - t0)})`));

  const ok = verification.valid && !tampered.valid;
  r.annotate(
    ok ? "notice" : "error",
    `Qorva receipt: ${rollupId} #${batch}`,
    ok
      ? `Settlement receipt verified against ${receipt.chainId ?? REPLAY_CHAIN_ID}: state root ${receipt.stateRoot} anchored at main chain height ${receipt.mainChainHeight}.`
      : `Receipt did not verify${verification.reason ? `: ${verification.reason}` : ""}.`
  );
  r.summary(receiptMarkdown(receipt, verification, "Qorva settlement receipt"));
  const exitCode = ok ? EXIT.OK : EXIT.DIVERGE;
  emitJson(
    {
      tool: "qorva",
      version: VERSION,
      command: "receipt",
      exitCode,
      valid: verification.valid,
      receipt,
      verification: { valid: verification.valid, mode: verification.mode, checks: verification.checks, reason: verification.reason, signBytesVersion: verification.signBytesVersion },
      tampered: { valid: tampered.valid, checks: tampered.checks },
      ms: Date.now() - t0,
    },
    o,
    r
  );
  return exitCode;
}

async function cmdVerifyReceipt(pos: string[], o: Opts, r: Reporter): Promise<ExitCode> {
  const [file, ...extra] = pos;
  if (!file || extra.length) throw new UsageError("verify-receipt needs <file.json>.");
  let receipt: SettlementReceipt;
  try {
    const body = JSON.parse(readFileSync(file, "utf8"));
    receipt = (body && typeof body === "object" && "receipt" in body ? body.receipt : body) as SettlementReceipt;
  } catch (e) {
    throw new UsageError(`Could not read ${file} as JSON: ${errMsg(e)}`);
  }
  const schema = receiptSchemaError(receipt);
  if (schema) throw new UsageError(`${file} is not a settlement receipt: ${schema}`);
  const t0 = Date.now();
  let v: ReceiptVerification;
  try {
    v = await verifySettlementReceipt(receipt, { client: client(o) });
  } catch (e) {
    const msg = errMsg(e);
    r.annotate("error", "Qorva verify-receipt", msg);
    if (r.json) emitJson({ tool: "qorva", version: VERSION, command: "verify-receipt", file, exitCode: EXIT.ERROR, error: msg }, o, r);
    else r.err(red(`qorva verify-receipt: ${msg}`));
    return EXIT.ERROR;
  }
  printReceipt(receipt, r);
  r.log();
  printVerification(v, r);
  r.log(dim(`(${secs(Date.now() - t0)})`));
  r.annotate(
    v.valid ? "notice" : "error",
    `Qorva verify-receipt: ${receipt.rollupId} #${receipt.batchIndex}`,
    v.valid ? `Receipt in ${file} reproduces from chain state.` : `Receipt in ${file} is NOT valid${v.reason ? `: ${v.reason}` : ""}.`
  );
  r.summary(receiptMarkdown(receipt, v, "Qorva receipt check"));
  const exitCode = v.valid ? EXIT.OK : EXIT.DIVERGE;
  emitJson(
    {
      tool: "qorva",
      version: VERSION,
      command: "verify-receipt",
      file,
      exitCode,
      valid: v.valid,
      verification: { valid: v.valid, mode: v.mode, checks: v.checks, reason: v.reason, signBytesVersion: v.signBytesVersion },
      ms: Date.now() - t0,
    },
    o,
    r
  );
  return exitCode;
}

// ---------- main ----------

type Opts = {
  max?: string;
  "from-batch"?: string;
  json?: boolean;
  report?: string;
  "allow-skip"?: boolean;
  out?: string;
  github?: boolean;
  "no-github"?: boolean;
  rest: string;
  timeout?: string;
  help?: boolean;
  version?: boolean;
};

async function main(argv: string[]): Promise<ExitCode> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        max: { type: "string" },
        "from-batch": { type: "string" },
        json: { type: "boolean" },
        report: { type: "string" },
        "allow-skip": { type: "boolean" },
        out: { type: "string" },
        github: { type: "boolean" },
        "no-github": { type: "boolean" },
        rest: { type: "string" },
        timeout: { type: "string" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (e) {
    process.stderr.write(`qorva: ${errMsg(e)}\nRun "qorva --help" for usage.\n`);
    return EXIT.ERROR;
  }
  const o: Opts = { ...parsed.values, rest: parsed.values.rest ?? process.env.QORVA_REST_URL ?? DEFAULT_REST };
  const [cmd, ...pos] = parsed.positionals;
  if (o.version) {
    process.stdout.write(`${VERSION}\n`);
    return EXIT.OK;
  }
  if (o.help || cmd === "help") {
    process.stdout.write(HELP);
    return EXIT.OK;
  }
  const github = !o["no-github"] && (!!o.github || process.env.GITHUB_ACTIONS === "true");
  const r = new Reporter(!!o.json, github);
  try {
    if (!/^https?:\/\/\S+$/.test(o.rest)) throw new UsageError(`--rest must be an http(s) URL, got "${o.rest}".`);
    installFetch(o.rest, intOpt(o.timeout, "timeout", 1) ?? 90);
    switch (cmd) {
      case "replay":
        return await cmdReplay(pos, o, r);
      case "receipt":
        return await cmdReceipt(pos, o, r);
      case "verify-receipt":
        return await cmdVerifyReceipt(pos, o, r);
      case undefined:
        throw new UsageError("Missing command.");
      default:
        throw new UsageError(`Unknown command "${cmd}".`);
    }
  } catch (e) {
    const msg = errMsg(e);
    if (e instanceof UsageError) {
      r.err(`qorva: ${msg}\nRun "qorva --help" for usage.`);
      r.annotate("error", "Qorva usage", msg);
    } else {
      r.err(`qorva: ${msg}`);
      r.annotate("error", "Qorva", msg);
    }
    if (r.json) process.stdout.write(`${JSON.stringify({ tool: "qorva", version: VERSION, exitCode: EXIT.ERROR, error: msg }, null, 2)}\n`);
    return EXIT.ERROR;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    process.stderr.write(`qorva: ${errMsg(e)}\n`);
    process.exitCode = EXIT.ERROR;
  }
);
