import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen icon: the Qorva mark, white on the app's black. */
export default function AppleIcon() {
  const dots = [4, 12, 20].flatMap((y) => [4, 12, 20].map((x) => [x, y] as const)).filter(([x, y]) => !(x === 20 && y === 4));
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#0a0a0a" }}>
        <svg width="120" height="120" viewBox="0 0 24 24">
          {dots.map(([x, y]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r={1.5} fill="#fafafa" fillOpacity={0.5} />
          ))}
          <path d="M4 20 L12 12 L20 12 L20 4" fill="none" stroke="#fafafa" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          <circle cx={20} cy={4} r={2.6} fill="#fafafa" />
        </svg>
      </div>
    ),
    size
  );
}
