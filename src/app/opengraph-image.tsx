import { ImageResponse } from "next/og";

export const alt = "Qorva: every rollup re-executed, every root proven. Rollup devtools for QoreChain.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const INK = "#fafafa";
const DIM = "rgba(250,250,250,0.55)";
const FAINT = "rgba(250,250,250,0.32)";
const OK = "#4ade80";

/** Link preview card: the anchor field, a replay tape whose newest batches are verified, and a settlement receipt. */
export default function OpengraphImage() {
  const cells = Array.from({ length: 34 }, (_, i) => i);
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          position: "relative",
          background: "#0a0a0a",
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.05) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
          fontFamily: "sans-serif",
        }}
      >
        {/* soft light on the desk */}
        <div style={{ position: "absolute", inset: 0, display: "flex", background: "radial-gradient(60% 70% at 78% 30%, rgba(255,255,255,0.07), transparent 70%)" }} />

        {/* the receipt */}
        <div
          style={{
            position: "absolute",
            right: 78,
            top: 92,
            width: 300,
            height: 360,
            display: "flex",
            flexDirection: "column",
            background: "#ecebe6",
            padding: "26px 26px",
            transform: "rotate(-4deg)",
            boxShadow: "0 40px 80px rgba(0,0,0,0.7)",
          }}
        >
          <div style={{ display: "flex", height: 3, background: "#121212" }} />
          {[0, 1, 2, 3, 4, 5, 6].map((r) => (
            <div key={r} style={{ display: "flex", justifyContent: "space-between", marginTop: 22 }}>
              <div style={{ display: "flex", width: 70 + (r % 3) * 22, height: 7, background: "rgba(18,18,18,0.22)" }} />
              <div style={{ display: "flex", width: 52 + ((r + 1) % 3) * 16, height: 7, background: "rgba(18,18,18,0.32)" }} />
            </div>
          ))}
          <div
            style={{
              display: "flex",
              position: "absolute",
              right: 22,
              bottom: 40,
              border: "4px solid #15803d",
              color: "#15803d",
              padding: "6px 14px",
              fontSize: 22,
              letterSpacing: 4,
              transform: "rotate(-8deg)",
            }}
          >
            VALID
          </div>
        </div>

        {/* text */}
        <div style={{ position: "absolute", left: 72, top: 64, display: "flex", flexDirection: "column", width: 720 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <svg width="40" height="40" viewBox="0 0 24 24">
              {[4, 12, 20].flatMap((y) => [4, 12, 20].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r={1.5} fill={INK} fillOpacity={0.45} />))}
              <path d="M4 20 L12 12 L20 12 L20 4" fill="none" stroke={INK} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
              <circle cx={20} cy={4} r={2.4} fill={INK} />
            </svg>
            <div style={{ display: "flex", fontSize: 34, color: INK, letterSpacing: -0.5 }}>Qorva</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", marginTop: 54, fontSize: 74, lineHeight: 1.02, letterSpacing: -2.5, color: INK }}>
            <div style={{ display: "flex" }}>Every rollup,</div>
            <div style={{ display: "flex", color: DIM }}>re-executed.</div>
            <div style={{ display: "flex" }}>
              Every root&nbsp;<span style={{ color: OK }}>proven.</span>
            </div>
          </div>
          <div style={{ display: "flex", marginTop: 30, fontSize: 25, color: DIM }}>Rollup devtools for QoreChain · ML-DSA-87 anchors</div>
        </div>

        {/* the replay tape */}
        <div style={{ position: "absolute", left: 72, bottom: 62, display: "flex", gap: 7, alignItems: "center" }}>
          {cells.map((i) => (
            <div key={i} style={{ display: "flex", width: 16, height: 16, borderRadius: 3, background: i > 27 ? OK : `rgba(250,250,250,${0.18 + (i / 34) * 0.4})` }} />
          ))}
          <div style={{ display: "flex", marginLeft: 16, fontSize: 18, color: FAINT, letterSpacing: 2 }}>REPLAY · MATCH</div>
        </div>
      </div>
    ),
    size
  );
}
