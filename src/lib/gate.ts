/**
 * Optional private-preview gate. When QORVA_GATE_PASSWORD is set on the server, every page and API
 * route asks for it first (see src/middleware.ts and /gate). Unset, the site is open. The password
 * lives only in the server's environment, never in the repo or the build.
 */

export const GATE_COOKIE = "qorva_gate";
export const GATE_MAX_AGE = 30 * 24 * 3600; // 30 days

export function gatePassword(): string {
  return (process.env.QORVA_GATE_PASSWORD ?? "").trim();
}

/** The cookie value for a password: a hash, so the cookie never carries the password itself. */
export async function gateToken(password: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`qorva-gate:v1:${password}`));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string comparison. */
export function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Only same-site paths may be a post-sign-in destination. */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/gate") ? next : "/";
}
