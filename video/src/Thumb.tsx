import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { Badge, K, Lattice } from "./ui/kit";
import { mono, sans } from "./theme";
import live from "../data/live.json";
import onchain from "../data/onchain.json";

/**
 * The submission thumbnail: the film's two grounds as one hard cut. Left, off-white: the lattice broken
 * red (qorva-l2's drill, a false root caught one block later). Right, near-black: the lattice proven
 * green, the tagline and the real replay badge. Every figure comes from data/.
 */
export const Thumb: React.FC = () => {
  const b = (live as unknown as { board: { matched: number; diverged: number } }).board;
  const tx = (onchain as unknown as { txs: Record<string, { height: number }> }).txs;
  const gap = tx.drill_challenge.height - tx.drill_batch.height;
  const SPLIT = 760;
  return (
    <AbsoluteFill style={{ background: K.black, fontFamily: sans }}>
      {/* left: the false root */}
      <div style={{ position: "absolute", left: 0, top: 0, width: SPLIT, height: 1080, background: K.white }} />
      <Lattice x={SPLIT / 2} y={470} size={430} mode="light" at={-200} trace={-200} traceDur={1} breakAt={-100} />
      <div style={{ position: "absolute", left: 0, width: SPLIT, top: 770, textAlign: "center", fontFamily: mono, fontSize: 30, letterSpacing: "0.02em", color: K.inkDark }}>
        <span style={{ color: K.redInk }}>false root</span> · caught {gap} block later
      </div>
      <div style={{ position: "absolute", left: 0, width: SPLIT, top: 820, textAlign: "center", fontFamily: mono, fontSize: 22, color: K.grayDark }}>
        qorva-l2 · fault-injection drill
      </div>

      {/* right: every root proven */}
      <div style={{ position: "absolute", left: SPLIT + 110, top: 120, display: "flex", alignItems: "center", gap: 22 }}>
        <svg width={64} height={64} viewBox="0 0 24 24">
          {[4, 12, 20].flatMap((cy) => [4, 12, 20].map((cx) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1.35} fill={K.ink} opacity={0.45} />))}
          <path d="M4 20 L12 12 L20 12 L20 4" fill="none" stroke={K.ink} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
          <circle cx={20} cy={4} r={2.2} fill={K.green} />
        </svg>
        <span style={{ fontSize: 64, fontWeight: 500, letterSpacing: "-0.03em", color: K.ink }}>Qorva</span>
      </div>
      <div style={{ position: "absolute", left: SPLIT + 110, top: 300, width: 1000, fontSize: 104, fontWeight: 400, letterSpacing: "-0.045em", lineHeight: 1.02, color: K.ink }}>
        Every rollup
        <br />
        re-executed.
        <br />
        Every root <span style={{ color: K.green }}>proven.</span>
      </div>
      <Badge label="qorva replay" value={`${b.matched.toLocaleString("en-US")} reproduced · ${b.diverged} diverged`} tone="ok" at={-100} x={SPLIT + 110} y={690} size={34} />
      <div style={{ position: "absolute", left: SPLIT + 110, top: 930, display: "flex", alignItems: "center", gap: 22 }}>
        <Img src={staticFile("brand/qorechain-logo-white.png")} style={{ height: 28, width: "auto", opacity: 0.9 }} />
        <span style={{ fontFamily: mono, fontSize: 22, color: K.gray }}>Build Before Q-Day · qorva.dev</span>
      </div>
    </AbsoluteFill>
  );
};
