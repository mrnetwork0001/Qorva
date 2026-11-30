import { NextRequest, NextResponse } from "next/server";
import { getRollupHealth, type RollupHealthReport } from "../../../lib/network-health";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Verified README badges, checked live against QoreChain testnet.
 *
 *   /badge/<rollupId>.svg                 replay: "18/18 reproduced"
 *   /badge/<rollupId>.svg?type=receipt    latest batch's settlement receipt
 *   /badge/<rollupId>.json                shields.io endpoint schema (img.shields.io/endpoint?url=…)
 */

const ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const BADGE_BUDGET_MS = 20_000;

type Tone = "ok" | "bad" | "warn" | "idle";
const COLORS: Record<Tone, string> = { ok: "1f883d", bad: "cf222e", warn: "9a6700", idle: "6e7781" };
const LABEL_BG = "18181b";

interface Badge {
  label: string;
  message: string;
  tone: Tone;
  /** Error / not-found states are cached briefly so a fix shows up quickly. */
  shortCache?: boolean;
  status?: number;
}

function replayBadge(r: RollupHealthReport): Badge {
  const label = "qorva replay";
  switch (r.verdict) {
    case "reproduced":
      return { label, message: `${r.matched}/${r.batchCount} reproduced`, tone: "ok" };
    case "diverged":
      return { label, message: `diverged ${r.diverged}`, tone: "bad" };
    case "partial":
      return { label, message: `${r.matched ?? 0}/${r.batchCount ?? "?"} reproduced`, tone: "warn" };
    case "no-batches":
      return { label, message: "no batches", tone: "idle" };
    case "not-replayable":
      return { label, message: "not replayable", tone: "idle" };
    default:
      return { label, message: "unknown", tone: "idle", shortCache: true };
  }
}

function receiptBadge(r: RollupHealthReport): Badge {
  const label = "qorva receipt";
  const rc = r.receipt;
  if (!rc) return { label, message: r.batchCount === 0 ? "no batches" : "unknown", tone: "idle", shortCache: true };
  switch (rc.status) {
    case "valid":
      return { label, message: `receipt valid · batch ${rc.batchIndex}`, tone: "ok" };
    case "invalid":
      return { label, message: `receipt invalid · batch ${rc.batchIndex}`, tone: "bad" };
    case "unanchored":
      return { label, message: `unanchored · batch ${rc.batchIndex}`, tone: "warn", shortCache: true };
    default:
      return { label, message: "unknown", tone: "idle", shortCache: true };
  }
}

/* ------------------------------------------------------------------------ */
/* Shields-style flat SVG                                                   */
/* ------------------------------------------------------------------------ */

// Advance widths of Verdana at 11px (what shields.io measures with), in px.
const W: Record<string, number> = {
  " ": 3.87, "!": 4.33, '"': 5.05, "#": 9.01, $: 7, "%": 11.84, "&": 7.99, "'": 2.95, "(": 4.99, ")": 4.99,
  "*": 7, "+": 9.01, ",": 4, "-": 4.99, ".": 4, "/": 4.99, ":": 4.99, ";": 4.99, "<": 9.01, "=": 9.01,
  ">": 9.01, "?": 6, "@": 11, "[": 4.99, "\\": 4.99, "]": 4.99, _: 7, "·": 4, "|": 4.99, "—": 11, "…": 11,
  A: 7.52, B: 7.54, C: 7.68, D: 8.48, E: 6.96, F: 6.32, G: 8.53, H: 8.27, I: 4.61, J: 5, K: 7.62, L: 6.12,
  M: 9.27, N: 8.23, O: 8.66, P: 6.63, Q: 8.66, R: 7.65, S: 7.52, T: 6.78, U: 8.05, V: 7.52, W: 10.88,
  X: 7.54, Y: 6.77, Z: 7.54, a: 6.61, b: 6.85, c: 5.73, d: 6.85, e: 6.55, f: 3.87, g: 6.85, h: 6.96,
  i: 3.02, j: 3.79, k: 6.51, l: 3.02, m: 10.69, n: 6.96, o: 6.68, p: 6.85, q: 6.85, r: 4.69, s: 5.73,
  t: 4.33, u: 6.96, v: 6.51, w: 9, x: 6.51, y: 6.51, z: 5.79,
};
const textWidth = (s: string) => [...s].reduce((a, ch) => a + (/[0-9]/.test(ch) ? 7 : W[ch] ?? 7), 0);

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

function renderSvg({ label, message, tone }: Badge): string {
  const lw = Math.round(textWidth(label)) + 10;
  const mw = Math.round(textWidth(message)) + 10;
  const w = lw + mw;
  const L = esc(label);
  const M = esc(message);
  const title = `${L}: ${M}`;
  // Text is drawn at 10x and scaled down, as shields does, for sub-pixel placement.
  const text = (x: number, len: number, s: string) =>
    `<text aria-hidden="true" x="${x * 10}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="${len * 10}">${s}</text>` +
    `<text x="${x * 10}" y="140" transform="scale(.1)" fill="#fff" textLength="${len * 10}">${s}</text>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${title}">` +
    `<title>${title}</title>` +
    `<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>` +
    `<clipPath id="r"><rect width="${w}" height="20" rx="3" fill="#fff"/></clipPath>` +
    `<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#${LABEL_BG}"/><rect x="${lw}" width="${mw}" height="20" fill="#${COLORS[tone]}"/><rect width="${w}" height="20" fill="url(#s)"/></g>` +
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">` +
    text(lw / 2, lw - 10, L) +
    text(lw + mw / 2, mw - 10, M) +
    `</g></svg>`
  );
}

/* ------------------------------------------------------------------------ */
/* Route                                                                    */
/* ------------------------------------------------------------------------ */

function respond(kind: "svg" | "json", b: Badge) {
  const headers = {
    "cache-control": b.shortCache ? "public, max-age=60, s-maxage=60" : "public, max-age=300, s-maxage=300",
    "access-control-allow-origin": "*",
  };
  if (kind === "json") {
    return NextResponse.json(
      { schemaVersion: 1, label: b.label, message: b.message, color: COLORS[b.tone] },
      { status: b.status ?? 200, headers }
    );
  }
  return new NextResponse(renderSvg(b), {
    status: b.status ?? 200,
    headers: { ...headers, "content-type": "image/svg+xml; charset=utf-8" },
  });
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const name = decodeURIComponent(file);
  const m = /^(.*)\.(svg|json)$/.exec(name);
  const kind = (m?.[2] ?? "svg") as "svg" | "json";
  const id = m?.[1] ?? "";
  const type = req.nextUrl.searchParams.get("type") === "receipt" ? "receipt" : "replay";
  const label = type === "receipt" ? "qorva receipt" : "qorva replay";

  if (!m) {
    return new NextResponse("Use /badge/<rollupId>.svg or /badge/<rollupId>.json", { status: 404 });
  }
  if (!ID_RE.test(id)) {
    return respond(kind, { label, message: "invalid rollup id", tone: "idle", shortCache: true, status: 400 });
  }

  // A badge must answer quickly. If a first-time check runs long (a rollup with thousands of
  // batches), answer "checking" and let the check finish in the background for the next request.
  let report: RollupHealthReport | null | "timeout";
  try {
    const check = getRollupHealth(id);
    check.catch(() => {});
    report = await Promise.race([
      check,
      new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), BADGE_BUDGET_MS)),
    ]);
  } catch {
    return respond(kind, { label, message: "unknown", tone: "idle", shortCache: true });
  }
  if (report === "timeout") return respond(kind, { label, message: "checking", tone: "idle", shortCache: true });
  if (!report) return respond(kind, { label, message: "rollup not found", tone: "idle", shortCache: true });
  return respond(kind, type === "receipt" ? receiptBadge(report) : replayBadge(report));
}
