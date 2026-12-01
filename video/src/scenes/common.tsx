import React from "react";
import { useCurrentFrame } from "remotion";
import { scene, wordAt } from "../timing";
import { ease } from "../ui/kit";
import onchain from "../../data/onchain.json";
import live from "../../data/live.json";
import receipt from "../../data/receipt-setoff-1-113.json";

/** Scene-local frame and word cues: rel("word", n) is when the nth "word" is spoken, scene-local. */
export function useCue(id: string) {
  const s = scene(id);
  const f = useCurrentFrame();
  const rel = (w: string, n = 0) => wordAt(id, w, n) - s.from;
  return { s, f, rel, dur: s.durationInFrames };
}

/** A screen that settles: pulls back from a slight 3D tilt, then floats. */
export const Settle: React.FC<{ at?: number; children: React.ReactNode; rot?: number }> = ({ at = 0, children, rot = 10 }) => {
  const f = useCurrentFrame();
  const p = ease(f, at, 34);
  const float = Math.sin((f - at) / 45) * 0.6;
  return (
    <div style={{ position: "absolute", inset: 0, perspective: 2600 }}>
      <div style={{ position: "absolute", inset: 0, transform: `rotateY(${(1 - p) * -rot + float * 0.6}deg) rotateX(${(1 - p) * 6 + float * 0.3}deg) scale(${0.9 + 0.1 * p})`, transformOrigin: "50% 50%", opacity: Math.min(1, p * 2) }}>{children}</div>
    </div>
  );
};

type Tx = { label: string; hash: string; height: number; time: string; type: string; memo: string; from: string | null; rollupId: string | null; batchIndex: number | null; dataBytes: number | null; fraud: Record<string, string> | null; withdrawal: Record<string, string> | null; explorer: string };
export const TX = (onchain as unknown as { txs: Record<string, Tx> }).txs;
export const LIVE = live as unknown as { readAt: string; board: Record<string, number | string>; bounties: Record<string, number | string> };
export const RECEIPT = receipt as unknown as { verification: { checks: Record<string, boolean> }; tampered: { checks: Record<string, boolean> } };

export const n = (v: number | string) => Number(v).toLocaleString("en-US");
export const blk = (h: number) => `block ${n(h)}`;
export const utc = (iso: string) => `${iso.slice(11, 16)} UTC`;
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const short = (h: string, a = 8, b = 6) => `${h.slice(0, a)}…${h.slice(-b)}`;
export const uqor = (s: string) => Number(String(s).replace(/uqor$/, "")) / 1e6;
