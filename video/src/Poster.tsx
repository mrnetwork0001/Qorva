import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { Badge, K, Lattice } from "./ui/kit";
import { mono, sans } from "./theme";
import live from "../data/live.json";

/** The 1920x1080 thumbnail, in the film's look: the lattice with its proven anchor, the name, one badge. */
export const Poster: React.FC = () => {
  const b = (live as unknown as { board: { matched: number; diverged: number; qledgerRollups: number } }).board;
  return (
    <AbsoluteFill style={{ background: K.black, fontFamily: sans, color: K.ink }}>
      <Lattice x={420} y={470} size={420} mode="dark" at={-200} trace={-200} traceDur={2} anchorTone="ok" logoAlpha />
      <div style={{ position: "absolute", left: 760, top: 250, fontSize: 150, fontWeight: 500, letterSpacing: "-0.04em", lineHeight: 1 }}>Qorva</div>
      <div style={{ position: "absolute", left: 764, top: 430, width: 1050, fontSize: 60, letterSpacing: "-0.03em", lineHeight: 1.12 }}>
        Every rollup re-executed. Every root <span style={{ color: K.green }}>proven.</span>
      </div>
      <Badge label="qorva replay" value={`${b.matched.toLocaleString("en-US")} reproduced · ${b.diverged} diverged`} tone="ok" at={-100} x={764} y={640} size={36} />
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 70, display: "flex", justifyContent: "center", alignItems: "center", gap: 26 }}>
        <Img src={staticFile("brand/qorechain-logo-white.png")} style={{ height: 30, width: "auto", opacity: 0.9 }} />
        <span style={{ fontFamily: mono, fontSize: 22, color: K.gray }}>rollup devtools · Build Before Q-Day · qorva.dev</span>
      </div>
    </AbsoluteFill>
  );
};
