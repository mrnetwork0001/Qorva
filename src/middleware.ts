import { NextResponse, type NextRequest } from "next/server";
import { GATE_COOKIE, gatePassword, gateToken, sameString } from "@/lib/gate";

/**
 * For a public deployment: per-IP rate limits on /api/*, and an optional private-preview password
 * gate (QORVA_GATE_PASSWORD; see src/lib/gate.ts and /gate). Every API route turns into calls to QoreChain's public testnet
 *    endpoints, which rate-limit us in turn, so one busy visitor must not exhaust them for everyone.
 *    Heavy routes (re-execution, forks, transaction building) get a tighter budget than reads.
 * (Early design previews, /legacy and /heroes/*, are hidden in production by their own layouts.)
 *
 * The client IP is the last X-Forwarded-For entry, the one our own reverse proxy (Caddy) appends; an
 * entry the client sent itself comes earlier and is ignored. Without a proxy it falls back to one
 * shared bucket, which is safe (stricter), not open.
 */

type Bucket = { tokens: number; at: number };
const buckets = new Map<string, Bucket>();

// Routes that re-execute rollups or build transactions on every call. The boards (/api/health-board,
// /api/pqc-hygiene, /api/reliability, /api/bounties) serve a cached sweep, so they count as reads
// unless ?fresh=1 forces new work.
const HEAVY = ["/api/replay", "/api/whatif", "/api/debug", "/api/exits", "/api/inbox/build", "/api/wallet/build", "/api/account"];
const HEAVY_POST = ["/api/appchain", "/api/sentinel", "/api/receipt", "/api/alerts/subscribe", "/api/gate"];

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const LIMITS = {
  heavy: { perMinute: num(process.env.QORVA_RATE_HEAVY, 20) },
  read: { perMinute: num(process.env.QORVA_RATE_READ, 120) },
};

function clientIp(req: NextRequest) {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return req.headers.get("x-real-ip") ?? "shared";
}

function take(key: string, perMinute: number): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  const rate = perMinute / 60_000; // tokens per ms
  const b = buckets.get(key) ?? { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + (now - b.at) * rate);
  b.at = now;
  if (b.tokens >= 1) {
    b.tokens -= 1;
    buckets.set(key, b);
    return { ok: true, retryAfter: 0 };
  }
  buckets.set(key, b);
  return { ok: false, retryAfter: Math.ceil((1 - b.tokens) / rate / 1000) };
}

// Forget idle buckets so memory stays bounded.
let lastSweep = 0;
function sweep() {
  const now = Date.now();
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, b] of buckets) if (now - b.at > 10 * 60_000) buckets.delete(k);
  if (buckets.size > 50_000) buckets.clear();
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Qorva defines no Next.js server actions, so a request carrying a Next-Action header is a probe
  // (bots try fake action ids against every Next.js site). Refuse it here instead of letting Next
  // log "The Server Reference ID did not match" for each one.
  if (req.headers.has("next-action")) return new NextResponse(null, { status: 404 });

  if (pathname.startsWith("/api/")) {
    // On in production; QORVA_RATE_LIMIT=1 turns it on in development, =0 turns it off.
    const on = process.env.QORVA_RATE_LIMIT ? process.env.QORVA_RATE_LIMIT === "1" : process.env.NODE_ENV === "production";
    if (on) {
      sweep();
      const under = (list: string[]) => list.some((p) => pathname === p || pathname.startsWith(p + "/"));
      const heavy =
        under(HEAVY) || (req.method !== "GET" && under(HEAVY_POST)) || req.nextUrl.searchParams.get("fresh") === "1";
      const cls = heavy ? "heavy" : "read";
      const r = take(`${cls}:${clientIp(req)}`, LIMITS[cls].perMinute);
      if (!r.ok) {
        return NextResponse.json(
          { error: "Too many requests from your address. Wait a moment and try again.", retryAfterSeconds: r.retryAfter },
          { status: 429, headers: { "retry-after": String(r.retryAfter) } },
        );
      }
    }
  }

  // Private-preview gate (only when QORVA_GATE_PASSWORD is set on the server).
  const password = gatePassword();
  if (password && pathname !== "/gate" && pathname !== "/api/gate") {
    const cookie = req.cookies.get(GATE_COOKIE)?.value ?? "";
    if (!sameString(cookie, await gateToken(password))) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Qorva is in private preview. Sign in at /gate." }, { status: 401 });
      }
      // Behind Caddy, Next's own idea of the URL is http://localhost:3098; the browser's is in the
      // Host and X-Forwarded-Proto headers Caddy passes through.
      const proto = (req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "")).split(",")[0].trim();
      const host = req.headers.get("host") ?? req.nextUrl.host;
      const next = encodeURIComponent(pathname + req.nextUrl.search);
      return NextResponse.redirect(`${proto}://${host}/gate?next=${next}`, 307);
    }
  }
  return NextResponse.next();
}

export const config = {
  // Node.js runtime, so the gate password is read from the server's environment at run time.
  runtime: "nodejs",
  // Everything except build assets and the public images the sign-in page itself needs.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon|images/|brand/).*)"],
};
