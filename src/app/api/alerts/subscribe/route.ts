import { NextRequest, NextResponse } from "next/server";
import {
  ALERT_KINDS,
  AlertStore,
  alertsConfig,
  kindFromShort,
  newWebhookCredentials,
  publicBaseUrl,
  validateWebhookUrl,
  type AlertKind,
} from "../../../../lib/alerts";
import { getHealthBoard } from "../../../../lib/network-health";

export const dynamic = "force-dynamic";

/* ------------------------------------------------------------------------ */
/* Guards                                                                   */
/* ------------------------------------------------------------------------ */

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/**
 * Only this site's own pages may subscribe: a browser always sends Origin on a POST/DELETE, so a
 * missing or foreign Origin is refused. The public URL's host is accepted too (behind a proxy).
 */
function sameOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  let o: URL;
  try {
    o = new URL(origin);
  } catch {
    return false;
  }
  const hosts = new Set([req.headers.get("host") ?? "", req.headers.get("x-forwarded-host") ?? ""].filter(Boolean));
  try {
    hosts.add(new URL(publicBaseUrl()).host);
  } catch {
    /* default base */
  }
  return hosts.has(o.host);
}

/** The client address as seen by the reverse proxy (last X-Forwarded-For hop), else "local". */
function clientIp(req: NextRequest) {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return req.headers.get("x-real-ip") ?? "local";
}

type Bucket = number[];
const G = globalThis as unknown as { __qorvaAlertRate?: Map<string, Bucket> };
const RATE: Map<string, Bucket> = (G.__qorvaAlertRate ??= new Map<string, Bucket>());

/** Sliding-window limit: `max` hits per `windowMs` per key. Returns seconds to wait, or 0. */
function limited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const hits = (RATE.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    RATE.set(key, hits);
    return Math.ceil((windowMs - (now - hits[0])) / 1000);
  }
  hits.push(now);
  RATE.set(key, hits);
  if (RATE.size > 5000) for (const [k, v] of RATE) if (!v.some((t) => now - t < 3_600_000)) RATE.delete(k);
  return 0;
}

function guard(req: NextRequest, op: "sub" | "unsub") {
  if (!sameOrigin(req)) return json({ ok: false, error: "Refused: subscribe from the Qorva alerts page on this host." }, 403);
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
    return json({ ok: false, error: "Body must be JSON." }, 415);
  const ip = clientIp(req);
  const wait =
    limited(`${op}:ip:${ip}`, op === "sub" ? 5 : 10, 10 * 60_000) || limited(`${op}:all`, op === "sub" ? 60 : 120, 60 * 60_000);
  if (wait) return NextResponse.json({ ok: false, error: `Too many requests. Try again in ${wait} s.` }, { status: 429, headers: { "retry-after": String(wait) } });
  return null;
}

async function body(req: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const text = await req.text();
    if (text.length > 4096) return null;
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------ */
/* POST: subscribe a webhook                                                */
/* ------------------------------------------------------------------------ */

/**
 * POST {url, rollup: "<id>" | "all", kinds?: string[]} → {ok, id, secret, ...}.
 * The secret is returned once and signs every delivery (X-Qorva-Signature). Keep it: it is
 * also what unsubscribes.
 */
export async function POST(req: NextRequest) {
  const refused = guard(req, "sub");
  if (refused) return refused;
  const b = await body(req);
  if (!b) return json({ ok: false, error: "Body must be a JSON object." }, 400);

  const rollupRaw = String(b.rollup ?? "").trim();
  const rollup = rollupRaw === "all" || rollupRaw === "*" ? "*" : rollupRaw;
  if (rollup !== "*" && !/^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/.test(rollup)) return json({ ok: false, error: "Pick a rollup or all rollups." }, 400);
  if (rollup !== "*") {
    try {
      const { board } = await getHealthBoard({ wait: false });
      if (board && !board.rollups.some((r) => r.rollupId === rollup)) return json({ ok: false, error: `No rollup ${rollup} on testnet.` }, 400);
    } catch {
      /* board unavailable: accept a well-formed id */
    }
  }

  let kinds: AlertKind[] = [...ALERT_KINDS];
  if (b.kinds !== undefined) {
    if (!Array.isArray(b.kinds) || b.kinds.length > ALERT_KINDS.length) return json({ ok: false, error: "kinds must be a list." }, 400);
    const parsed = b.kinds.map((k) => kindFromShort(String(k)));
    if (parsed.some((k) => !k) || !parsed.length) return json({ ok: false, error: `kinds: use ${ALERT_KINDS.join(", ")}.` }, 400);
    kinds = [...new Set(parsed as AlertKind[])];
  }

  const checked = await validateWebhookUrl(String(b.url ?? "").trim());
  if (!checked.ok) return json({ ok: false, error: checked.error }, 400);

  const cfg = alertsConfig();
  const store = new AlertStore(cfg.dataDir);
  const { id, secret } = newWebhookCredentials();
  const createdAt = new Date().toISOString();
  try {
    await store.addWebhook({ id, url: checked.url, secret, rollup, kinds, createdAt }, { maxTotal: cfg.maxWebhooks, maxPerHost: 10 });
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : "Could not save the subscription." }, 409);
  }
  return json({ ok: true, id, secret, url: checked.url, rollup: rollup === "*" ? "all" : rollup, kinds, createdAt }, 201);
}

/* ------------------------------------------------------------------------ */
/* DELETE: unsubscribe with the secret                                      */
/* ------------------------------------------------------------------------ */

/** DELETE {secret} → {ok, id}. */
export async function DELETE(req: NextRequest) {
  const refused = guard(req, "unsub");
  if (refused) return refused;
  const b = await body(req);
  const secret = String(b?.secret ?? "").trim();
  if (!/^qwhsec_[A-Za-z0-9_-]{43}$/.test(secret)) return json({ ok: false, error: "Paste the secret you were given when subscribing." }, 400);
  const store = new AlertStore(alertsConfig().dataDir);
  try {
    const id = await store.removeWebhookBySecret(secret);
    if (!id) return json({ ok: false, error: "No subscription has that secret." }, 404);
    return json({ ok: true, id });
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : "Could not update subscriptions." }, 500);
  }
}
