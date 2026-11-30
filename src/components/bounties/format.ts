/** uqor integer string → QOR with grouping; trailing zeros trimmed, at most `max` decimals. */
export function qor(uqor: string | null | undefined, max = 2): string {
  if (uqor === null || uqor === undefined || uqor === "") return "—";
  let v: bigint;
  try {
    v = BigInt(uqor);
  } catch {
    return "—";
  }
  const neg = v < 0n;
  if (neg) v = -v;
  const whole = (v / 1_000_000n).toLocaleString("en-US");
  const frac = (v % 1_000_000n).toString().padStart(6, "0").slice(0, max).replace(/0+$/, "");
  return `${neg ? "−" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

export function shortAddr(a: string, head = 10, tail = 6) {
  if (!a) return "—";
  return a.length <= head + tail + 1 ? a : `${a.slice(0, head)}…${a.slice(-tail)}`;
}

export function utc(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}
