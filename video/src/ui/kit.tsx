import React from "react";
import { AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame } from "remotion";
import { mono, sans } from "../theme";
import { clamp } from "./motion";

/**
 * Qorva's film kit. Two grounds that cut on the word (Qorva's near-black and an off-white),
 * one short sentence per shot, plain panels, and Qorva's green only where a root is proven.
 * Red appears only on a false root or a failed check.
 */
export const K = {
  black: "#0a0a0a",
  white: "#f3f3f0",
  ink: "#fafafa",
  inkDark: "#111112",
  gray: "#8a8a90",
  grayDark: "#6a6a70",
  panel: "#141415",
  panelLine: "#27272a",
  panelLight: "#ffffff",
  panelLightLine: "#e1e1dc",
  green: "#4ade80",
  greenInk: "#15803d",
  red: "#f87171",
  redInk: "#dc2626",
};
export type Mode = "dark" | "light";
export const ON = (m: Mode) =>
  m === "dark"
    ? { bg: K.black, fg: K.ink, dim: K.gray, panel: K.panel, line: K.panelLine, ok: K.green, bad: K.red }
    : { bg: K.white, fg: K.inkDark, dim: K.grayDark, panel: K.panelLight, line: K.panelLightLine, ok: K.greenInk, bad: K.redInk };

const out4 = (t: number) => 1 - Math.pow(1 - t, 4);
export const ease = (f: number, a: number, d = 18) => interpolate(f, [a, a + d], [0, 1], { ...clamp, easing: out4 });
export const springAt = (f: number, at: number, damping = 16, stiffness = 140) => spring({ frame: f - at, fps: 30, config: { damping, stiffness, mass: 0.8 } });

/** A shot: shown for local frames [from, to). Hard cut. */
export const Shot: React.FC<{ from: number; to?: number; mode: Mode; children: React.ReactNode }> = ({ from, to, mode, children }) => {
  const f = useCurrentFrame();
  if (f < from || (to != null && f >= to)) return null;
  return <AbsoluteFill style={{ background: ON(mode).bg, color: ON(mode).fg, fontFamily: sans, overflow: "hidden" }}>{children}</AbsoluteFill>;
};

/** One sentence. Words arrive grey and fill to ink as they are spoken (`times` = local frame per word). */
export const Line: React.FC<{ text: string; at: number; every?: number; times?: number[]; mode: Mode; size?: number; x?: number | "center"; y: number; width?: number; accent?: Record<string, "ok" | "bad">; align?: "left" | "center" }> = ({ text, at, every = 5, times, mode, size = 56, x = "center", y, width = 1500, accent = {}, align }) => {
  const f = useCurrentFrame();
  const c = ON(mode);
  const words = text.split(" ");
  const center = x === "center";
  const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9$%'-]/g, "");
  const acc = Object.fromEntries(Object.entries(accent).map(([k, v]) => [norm(k), v === "ok" ? c.ok : c.bad]));
  return (
    <div style={{ position: "absolute", left: center ? (1920 - width) / 2 : x, top: y, width, textAlign: align ?? (center ? "center" : "left"), fontFamily: sans, fontWeight: 400, fontSize: size, letterSpacing: "-0.03em", lineHeight: 1.14 }}>
      {words.map((w, i) => {
        const t = times?.[i] ?? at + i * every;
        const p = ease(f, t - 6, 10);
        const fill = ease(f, t, 8);
        const a = acc[norm(w)];
        return (
          <span key={i} style={{ display: "inline-block", marginRight: "0.25em", opacity: p, transform: `translateY(${(1 - p) * 10}px)`, color: fill < 1 ? mix(c.dim, a ?? c.fg, fill) : a ?? c.fg }}>{w}</span>
        );
      })}
    </div>
  );
};
export function mix(a: string, b: string, t: number) {
  const h = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const [x, y] = [h(a), h(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(",")})`;
}

/** Small mono label. */
export const Meta: React.FC<{ children: React.ReactNode; mode: Mode; style?: React.CSSProperties; at?: number }> = ({ children, mode, style, at }) => {
  const f = useCurrentFrame();
  const o = at == null ? 1 : ease(f, at, 14);
  return <div style={{ fontFamily: mono, fontSize: 19, letterSpacing: "0.01em", color: ON(mode).dim, opacity: o, ...style }}>{children}</div>;
};

/** A plain panel, like a product window: title, optional meta and progress, rows. */
export const Panel: React.FC<{ mode: Mode; x: number; y: number; w: number; at: number; title: React.ReactNode; meta?: string; progress?: number; children?: React.ReactNode; h?: number }> = ({ mode, x, y, w, at, title, meta, progress, children, h }) => {
  const f = useCurrentFrame();
  const c = ON(mode);
  const p = springAt(f, at, 18, 160);
  return (
    <div style={{ position: "absolute", left: x, top: y, width: w, minHeight: h, borderRadius: 20, background: c.panel, boxShadow: mode === "dark" ? `0 0 0 1px ${c.line}` : `0 0 0 1px ${c.line}, 0 30px 60px rgba(0,0,0,0.06)`, opacity: Math.min(1, p * 1.5), transform: `translateY(${(1 - p) * 24}px) scale(${0.97 + 0.03 * p})`, padding: "24px 30px 20px" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 16 }}>
        <div style={{ fontSize: 25, letterSpacing: "-0.01em", color: c.fg, flex: 1 }}>{title}</div>
        {meta ? <span style={{ fontFamily: mono, fontSize: 17, color: c.dim }}>{meta}</span> : null}
      </div>
      {progress != null ? (
        <div style={{ marginTop: 16, height: 6, borderRadius: 3, background: mode === "dark" ? "#26262a" : "#e9e9e4" }}>
          <div style={{ height: 6, borderRadius: 3, width: `${Math.max(0, Math.min(1, progress)) * 100}%`, background: c.fg }} />
        </div>
      ) : null}
      <div style={{ marginTop: 8 }}>{children}</div>
    </div>
  );
};

export type RowState = "ok" | "no" | "wait" | "none";
/** A checklist row: state icon, label, value. Appears at `at`, its state lands at `done`. */
export const Row: React.FC<{ mode: Mode; at: number; done?: number; state?: RowState; label: React.ReactNode; value?: React.ReactNode; strong?: boolean }> = ({ mode, at, done, state = "ok", label, value, strong }) => {
  const f = useCurrentFrame();
  const c = ON(mode);
  const p = ease(f, at - 4, 12);
  const d = done ?? at + 10;
  const s: RowState = f >= d ? state : "wait";
  const col = s === "ok" ? c.fg : s === "no" ? c.bad : c.dim;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "12px 0", opacity: p, transform: `translateY(${(1 - p) * 8}px)`, borderTop: `1px solid ${c.line}` }}>
      <div style={{ width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center" }}>
        {s === "wait" ? (
          <svg width={24} height={24} viewBox="0 0 24 24" style={{ transform: `rotate(${(f * 12) % 360}deg)` }}><circle cx={12} cy={12} r={9} fill="none" stroke={c.dim} strokeWidth={2.2} strokeDasharray="38 60" strokeLinecap="round" /></svg>
        ) : s === "none" ? null : (
          <svg width={26} height={26} viewBox="0 0 26 26" style={{ transform: `scale(${0.6 + 0.4 * ease(f, d, 8)})` }}>
            <circle cx={13} cy={13} r={12} fill={col} />
            {s === "ok" ? <path d="M7.5 13.5l3.6 3.4L18.8 9" stroke={c.bg} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" /> : null}
            {s === "no" ? <path d="M8.5 8.5l9 9M17.5 8.5l-9 9" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" /> : null}
          </svg>
        )}
      </div>
      <div style={{ flex: 1, fontSize: 23, color: strong ? c.fg : mix(c.dim, c.fg, 0.78) }}>{label}</div>
      {value != null ? <div style={{ fontFamily: mono, fontSize: 19, color: f >= d ? (s === "no" ? c.bad : c.fg) : c.dim }}>{value}</div> : null}
    </div>
  );
};

/** Split-flap counter. Each digit flips through to its target. */
export const Flap: React.FC<{ value: string; at: number; mode: Mode; size?: number; x: number | "center"; y: number; stagger?: number; spinFrames?: number; tone?: "ok" | "bad" }> = ({ value, at, mode, size = 120, x, y, stagger = 2, spinFrames = 18, tone }) => {
  const f = useCurrentFrame();
  const c = ON(mode);
  const chars = value.split("");
  const cw = size * 0.72, chH = size * 1.12, g = size * 0.08;
  const width = chars.reduce((n, ch) => n + (/[0-9A-Z]/.test(ch) ? cw + g : size * 0.3 + g), 0);
  const left = x === "center" ? (1920 - width) / 2 : x;
  const tileBg = tone ? (tone === "ok" ? c.ok : c.bad) : mode === "dark" ? K.ink : K.inkDark;
  const tileFg = tone ? K.black : mode === "dark" ? K.inkDark : K.ink;
  return (
    <div style={{ position: "absolute", left, top: y, height: chH, display: "flex", alignItems: "center" }}>
      {chars.map((ch, i) => {
        const isTile = /[0-9A-Z]/.test(ch);
        const t0 = at + i * stagger;
        const settled = f >= t0 + spinFrames;
        const pool = /[0-9]/.test(ch) ? "0123456789" : "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        const shown = f < t0 ? (isTile ? pool[0] : ch) : settled ? ch : isTile ? pool[Math.floor((f - t0) * 1.6 + i * 3) % pool.length] : ch;
        const flip = isTile && f >= t0 && !settled ? ((f - t0) % 3) / 3 : 0;
        return isTile ? (
          <div key={i} style={{ position: "relative", width: cw, height: chH, marginRight: g, borderRadius: size * 0.1, background: settled ? tileBg : mode === "dark" ? K.ink : K.inkDark, color: settled ? tileFg : mode === "dark" ? K.inkDark : K.ink, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: mono, fontWeight: 500, fontSize: size * 0.8, opacity: ease(f, at - 8 + i * stagger, 10), overflow: "hidden" }}>
            <span style={{ transform: `scaleY(${1 - flip * 0.6})` }}>{shown}</span>
            <div style={{ position: "absolute", left: 0, right: 0, top: "50%", height: Math.max(1, size * 0.022), background: "rgba(0,0,0,0.16)" }} />
          </div>
        ) : (
          <div key={i} style={{ width: size * 0.3, marginRight: g, textAlign: "center", fontFamily: mono, fontSize: size * 0.8, color: c.fg, opacity: ease(f, at + i * stagger, 10) }}>{ch}</div>
        );
      })}
    </div>
  );
};

/** A rubber stamp that comes down, presses and lifts to leave its ink. */
export const StampPress: React.FC<{ at: number; text: string; color: string; x: number; y: number; size?: number; rot?: number }> = ({ at, text, color, x, y, size = 54, rot = -7 }) => {
  const f = useCurrentFrame();
  const down = interpolate(f, [at - 14, at], [1, 0], { ...clamp, easing: (t) => t * t });
  const lift = interpolate(f, [at + 6, at + 22], [0, 1], { ...clamp, easing: out4 });
  const ink = f >= at ? 1 : 0;
  const squash = f >= at && f < at + 6 ? 0.94 : 1;
  const w = text.length * size * 0.72 + size * 1.1, h = size * 1.6;
  const off = (down + lift) * -320;
  const show = f >= at - 14 && lift < 1;
  return (
    <div style={{ position: "absolute", left: x - w / 2, top: y - h / 2, width: w, height: h }}>
      <div style={{ position: "absolute", inset: 0, transform: `rotate(${rot}deg)`, opacity: ink * 0.92, border: `${size * 0.1}px solid ${color}`, borderRadius: size * 0.16, color, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: mono, fontWeight: 600, fontSize: size, letterSpacing: "0.12em" }}>{text}</div>
      {show ? (
        <div style={{ position: "absolute", left: 0, top: off, width: w, height: h, transform: `rotate(${rot}deg) scaleY(${squash})`, transformOrigin: "50% 100%" }}>
          <div style={{ position: "absolute", left: w * 0.38, top: -h * 1.05, width: w * 0.24, height: h * 0.9, borderRadius: 8, background: "#dededa" }} />
          <div style={{ position: "absolute", left: w * 0.3, top: -h * 1.35, width: w * 0.4, height: h * 0.42, borderRadius: h, background: "#f1f1ee" }} />
          <div style={{ position: "absolute", left: -6, top: -h * 0.28, width: w + 12, height: h * 0.42, borderRadius: 10, background: "#ececea", boxShadow: "0 8px 20px rgba(0,0,0,0.35)" }} />
          <div style={{ position: "absolute", inset: 0, borderRadius: size * 0.16, background: color, opacity: 0.85 }} />
        </div>
      ) : null}
    </div>
  );
};

/** A logo in a neutral rounded tile. */
export const Tile: React.FC<{ src: string; size?: number; mode: Mode; style?: React.CSSProperties; logoH?: number }> = ({ src, size = 84, mode, style, logoH }) => (
  <div style={{ width: size, height: size, borderRadius: size * 0.26, background: mode === "dark" ? "#18181a" : "#ffffff", boxShadow: mode === "dark" ? "0 0 0 1px #2a2a2d" : "0 0 0 1px #e1e1dc", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", ...style }}>
    <Img src={staticFile(src)} style={{ height: logoH ?? size, width: "auto", objectFit: "contain" }} />
  </div>
);

/** Pill: a short mono tag. */
export const Pill: React.FC<{ mode: Mode; children: React.ReactNode; style?: React.CSSProperties; tone?: "ok" | "bad" }> = ({ mode, children, style, tone }) => {
  const c = ON(mode);
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 10, padding: "9px 18px", borderRadius: 999, fontFamily: mono, fontSize: 20, background: tone ? (tone === "ok" ? c.ok : c.bad) : c.panel, color: tone ? K.black : c.fg, boxShadow: tone ? "none" : `0 0 0 1px ${c.line}`, ...style }}>{children}</span>
  );
};

/** A label set under an illustration: anything drawn rather than recorded says so. */
export const Illustration: React.FC<{ mode: Mode; x?: number; y?: number }> = ({ mode, x = 60, y = 1020 }) => (
  <div style={{ position: "absolute", left: x, top: y, fontFamily: mono, fontSize: 16, letterSpacing: "0.08em", color: ON(mode).dim, textTransform: "uppercase" }}>illustration</div>
);

/**
 * The character: Qorva's own mark, a 3x3 lattice (ML-DSA and ML-KEM are lattice schemes) with one
 * signed path ending in an anchor point. Dots arrive one by one and breathe; the path traces when a
 * batch is checked; it breaks red when a root is false; it locks into the logo.
 *   at: dots appear · trace: path starts drawing · traceDur · anchor: green when proven ("ok")
 *   breakAt: the last segment snaps and the anchor drops, red · dim: dots only (a question)
 */
export const Lattice: React.FC<{ x: number; y: number; size: number; mode: Mode; at?: number; trace?: number; traceDur?: number; anchorTone?: "ok" | "plain"; breakAt?: number; dim?: boolean; logoAlpha?: boolean }> = ({ x, y, size, mode, at = -100, trace, traceDur = 24, anchorTone = "plain", breakAt, dim, logoAlpha }) => {
  const f = useCurrentFrame();
  const c = ON(mode);
  const u = size / 24; // the mark's own 24-unit grid
  const pts = [4, 12, 20];
  const order = [[0, 2], [1, 2], [0, 1], [2, 2], [1, 1], [0, 0], [2, 1], [1, 0], [2, 0]];
  const breathe = 1 + Math.sin(f / 18) * 0.04;
  const L1 = Math.hypot(8, 8), L2 = 8, L3 = 8, L = L1 + L2 + L3;
  const tp = trace == null ? 0 : ease(f, trace, traceDur);
  const broke = breakAt != null && f >= breakAt;
  const bp = breakAt == null ? 0 : ease(f, breakAt, 16);
  const anchorP = trace == null ? 0 : springAt(f, trace + traceDur - 4, 12, 180);
  const line = broke ? c.bad : c.fg;
  const anchorCol = broke ? c.bad : anchorTone === "ok" && tp >= 1 ? c.ok : c.fg;
  const dotOp = logoAlpha ? 0.45 : dim ? 0.35 : 0.5;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ position: "absolute", left: x - size / 2, top: y - size / 2, overflow: "visible" }}>
      {order.map(([i, j], k) => {
        const p = springAt(f, at + k * 2, 14, 170);
        return <circle key={k} cx={pts[i]} cy={pts[j]} r={1.35 * (k === 8 && trace != null ? 0 : 1) * breathe} fill={c.fg} opacity={Math.min(1, p) * dotOp} />;
      })}
      {trace != null ? (
        <>
          <path d="M4 20 L12 12 L20 12" fill="none" stroke={line} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={`${L * tp} ${L}`} />
          <path d={`M20 12 L${20 + bp * 1.5} ${4 + bp * 3}`} fill="none" stroke={line} strokeWidth={1.6} strokeLinecap="round" strokeDasharray={`${Math.max(0, L * tp - L1 - L2)} ${L}`} opacity={broke ? 1 - bp * 0.85 : 1} />
          <circle cx={20 + bp * 2.5} cy={4 + bp * 11} r={2.2 * Math.min(1.15, anchorP)} fill={anchorCol} opacity={broke ? 1 - bp * 0.7 : 1} />
        </>
      ) : null}
      {u ? null : null}
    </svg>
  );
};

/** The Qorva wordmark next to the mark, as on the site header. */
export const Wordmark: React.FC<{ x: number | "center"; y: number; size: number; mode: Mode; at: number; icon?: boolean }> = ({ x, y, size, mode, at, icon = true }) => {
  const f = useCurrentFrame();
  const p = ease(f, at, 16);
  const w = icon ? size * 3.6 : size * 2.5;
  const left = x === "center" ? 960 - w / 2 : x;
  return (
    <div style={{ position: "absolute", left, top: y, display: "flex", alignItems: "center", gap: size * 0.32, opacity: p, transform: `translateY(${(1 - p) * 12}px)` }}>
      {icon ? <svg width={size} height={size} viewBox="0 0 24 24">
        {[4, 12, 20].flatMap((cy) => [4, 12, 20].map((cx) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1.35} fill={ON(mode).fg} opacity={0.45} />))}
        <path d="M4 20 L12 12 L20 12 L20 4" fill="none" stroke={ON(mode).fg} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={20} cy={4} r={2.2} fill={ON(mode).fg} />
      </svg> : null}
      <span style={{ fontFamily: sans, fontWeight: 500, fontSize: size * 0.92, letterSpacing: "-0.02em", color: ON(mode).fg }}>Qorva</span>
    </div>
  );
};

/**
 * The verdict object: Qorva's own README badge (/badge/<rollup>.svg), a dark label segment and a
 * result segment. The result reads "checking…" in grey, then wipes in its verdict at `at`:
 * green when a root is proven, red when it is false.
 */
export const Badge: React.FC<{ label: string; value: string; tone: "ok" | "bad"; at: number; x: number | "center"; y: number; size?: number }> = ({ label, value, tone, at, x, y, size = 44 }) => {
  const f = useCurrentFrame();
  const appear = springAt(f, at - 20, 16, 150);
  const wipe = ease(f, at, 12);
  const snap = f >= at && f < at + 5 ? 1.035 : 1;
  const h = size * 1.6, pad = size * 0.55;
  const fill = tone === "ok" ? "#1f883d" : "#cf222e";
  const lw = label.length * size * 0.6 + pad * 2;
  const vw = Math.max(value.length, 9) * size * 0.6 + pad * 2;
  const left = x === "center" ? 960 - (lw + vw) / 2 : x;
  const txt: React.CSSProperties = { fontFamily: sans, fontWeight: 500, fontSize: size, color: "#fff", letterSpacing: "-0.005em", whiteSpace: "nowrap" };
  return (
    <div style={{ position: "absolute", left, top: y, height: h, display: "flex", borderRadius: size * 0.16, overflow: "hidden", opacity: Math.min(1, appear * 1.4), transform: `translateY(${(1 - appear) * 20}px) scale(${snap})`, boxShadow: "0 18px 40px rgba(0,0,0,0.25)" }}>
      <div style={{ width: lw, background: "#18181b", display: "flex", alignItems: "center", justifyContent: "center", ...txt }}>{label}</div>
      <div style={{ position: "relative", width: vw, background: "#3f3f46", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <span style={{ ...txt, color: "#d4d4d8" }}>checking…</span>
        <div style={{ position: "absolute", inset: 0, background: fill, clipPath: `inset(0 ${(1 - wipe) * 100}% 0 0)`, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <span style={txt}>{value}</span>
        </div>
      </div>
    </div>
  );
};
