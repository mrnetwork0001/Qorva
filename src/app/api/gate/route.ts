import { NextRequest, NextResponse } from "next/server";
import { GATE_COOKIE, GATE_MAX_AGE, gatePassword, gateToken, sameString } from "@/lib/gate";

export const dynamic = "force-dynamic";

/** POST { password }: sets the preview cookie when the password matches. Rate-limited by the middleware. */
export async function POST(req: NextRequest) {
  const expected = gatePassword();
  if (!expected) return NextResponse.json({ ok: true, open: true });

  let password = "";
  try {
    const body = (await req.json()) as { password?: unknown };
    password = typeof body.password === "string" ? body.password : "";
  } catch {
    return NextResponse.json({ ok: false, error: "Send JSON: { password }." }, { status: 400 });
  }

  const [given, want] = await Promise.all([gateToken(password), gateToken(expected)]);
  if (!sameString(given, want)) {
    return NextResponse.json({ ok: false, error: "That password is not right." }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(GATE_COOKIE, want, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: GATE_MAX_AGE,
  });
  return res;
}
