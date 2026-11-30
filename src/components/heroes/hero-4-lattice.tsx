"use client";

import React, { useEffect, useRef } from "react";

import { Button } from "../ui";
import { fmt, usePulse } from "../use-network";
import { useReplay } from "./hero-3-tape";
import { Accent, RiseWords } from "./shared";

/**
 * A skewed 3D lattice — the hard problem under ML-DSA and ML-KEM — turning slowly in perspective.
 * Every new QoreChain block (from /api/pulse) sends a wave through it from a random lattice point.
 */
function LatticeCanvas({ height }: { height: number | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const waves = useRef<{ i: number; t0: number }[]>([]);
  const lastH = useRef<number | null>(null);
  const N = 7;

  useEffect(() => {
    if (height === null) return;
    if (lastH.current !== null && height !== lastH.current) waves.current.push({ i: Math.floor(Math.random() * N * N * N), t0: performance.now() });
    lastH.current = height;
  }, [height]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Basis vectors of a skewed lattice.
    const B = [[1, 0.18, 0.05], [0.22, 1, 0.12], [0.1, 0.26, 1]];
    const pts: [number, number, number][] = [];
    const c = (N - 1) / 2;
    for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) for (let d = 0; d < N; d++) {
      const u = a - c, v = b - c, w = d - c;
      pts.push([u * B[0][0] + v * B[1][0] + w * B[2][0], u * B[0][1] + v * B[1][1] + w * B[2][1], u * B[0][2] + v * B[1][2] + w * B[2][2]]);
    }
    const idx = (a: number, b: number, d: number) => (a * N + b) * N + d;
    const edges: [number, number][] = [];
    for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) for (let d = 0; d < N; d++) {
      if (a + 1 < N) edges.push([idx(a, b, d), idx(a + 1, b, d)]);
      if (b + 1 < N) edges.push([idx(a, b, d), idx(a, b + 1, d)]);
      if (d + 1 < N) edges.push([idx(a, b, d), idx(a, b, d + 1)]);
    }
    let W = 0, H = 0, raf = 0;
    const mouse = { x: 0, y: 0 }, tilt = { x: 0, y: 0 };
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = r.width; H = r.height;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = (t: number) => {
      ctx.clearRect(0, 0, W, H);
      tilt.x += (mouse.y * 0.35 - tilt.x) * 0.04;
      tilt.y += (mouse.x * 0.5 - tilt.y) * 0.04;
      const ry = (reduce ? 0.6 : t / 14000) + tilt.y, rx = -0.45 + tilt.x;
      const cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx);
      const S = Math.min(W, H) / 15;
      const proj = pts.map(([x, y, z]) => {
        const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
        const y1 = y * cx - z1 * sx, z2 = y * sx + z1 * cx;
        const p = 9 / (9 + z2);
        return [W * 0.5 + x1 * S * p, H * 0.5 + y1 * S * p, z2, p] as const;
      });
      // wave intensity per point
      const now = performance.now();
      waves.current = waves.current.filter((w) => now - w.t0 < 2600);
      const lit = new Float32Array(pts.length);
      for (const w of waves.current) {
        const r = ((now - w.t0) / 2600) * 9;
        const o = pts[w.i];
        for (let k = 0; k < pts.length; k++) {
          const d = Math.hypot(pts[k][0] - o[0], pts[k][1] - o[1], pts[k][2] - o[2]);
          lit[k] = Math.max(lit[k], Math.max(0, 1 - Math.abs(d - r) / 1.1) * (1 - (now - w.t0) / 2600));
        }
      }
      ctx.lineWidth = 1;
      for (const [i, j] of edges) {
        const a = proj[i], b = proj[j];
        const depth = (a[3] + b[3]) / 2;
        const l = Math.max(lit[i], lit[j]);
        ctx.strokeStyle = l > 0.05 ? `rgba(74,222,128,${0.08 + l * 0.6})` : `rgba(255,255,255,${0.025 + (depth - 0.6) * 0.1})`;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      for (let k = 0; k < proj.length; k++) {
        const [x, y, , p] = proj[k];
        const l = lit[k];
        const s = (1.2 + l * 2.4) * p;
        ctx.fillStyle = l > 0.05 ? `rgba(74,222,128,${0.35 + l * 0.65})` : `rgba(250,250,250,${0.12 + (p - 0.6) * 0.5})`;
        ctx.fillRect(x - s / 2, y - s / 2, s, s);
      }
    };
    const loop = (t: number) => { draw(t); raf = requestAnimationFrame(loop); };
    const onMove = (e: PointerEvent) => { mouse.x = e.clientX / window.innerWidth - 0.5; mouse.y = e.clientY / window.innerHeight - 0.5; };
    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onMove, { passive: true });
    if (reduce) draw(0); else raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", resize); window.removeEventListener("pointermove", onMove); };
  }, []);

  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />;
}

function Terminal({ rollupId }: { rollupId: string }) {
  const { batches, done, error } = useReplay(rollupId);
  const lines = batches.slice(-9);
  return (
    <div className="hx-fig overflow-hidden bg-[#0b0b0c]/90 font-mono text-[12px] shadow-elev-3 backdrop-blur">
      <div className="flex items-center gap-1.5 border-b border-line px-4 py-2.5">
        {[0, 1, 2].map((i) => <span key={i} className="h-2.5 w-2.5 rounded-full bg-surface-muted" />)}
        <span className="ml-3 text-[11px] text-fg-faint">~/my-rollup — CI</span>
      </div>
      <div className="min-h-[300px] space-y-1 p-4 leading-relaxed">
        <div><span className="text-ok">$</span> npx qorva replay {rollupId}</div>
        <div className="text-fg-faint">fetching L1 inbox · verifying ranges against committed dataHash</div>
        {lines.map((b) => (
          <div key={b.batchIndex} className="hx-cell flex gap-3 text-fg-muted">
            <span className="w-[68px] text-fg-faint">batch {String(b.batchIndex).padStart(3, " ")}</span>
            <span className="w-[86px]">({b.inboxStart},{b.inboxEnd}]</span>
            <span className="hidden flex-1 truncate sm:block">{b.replayedStateRoot.slice(0, 18)}…</span>
            <span className={b.match ? "text-ok" : "text-bad"}>{b.match ? "MATCH" : "DIVERGE"}</span>
          </div>
        ))}
        {error && <div className="text-bad">{error}</div>}
        {done ? (
          <div className="pt-2">
            <span className={done.diverged ? "text-bad" : "text-ok"}>
              ✓ {fmt(done.matched)}/{fmt(done.batchesReplayed)} state roots reproduced
            </span>{" "}
            <span className="text-fg-faint">· exit {done.diverged ? 1 : 0} · {(done.ms / 1000).toFixed(1)} s</span>
          </div>
        ) : (
          <div className="hx-caret text-fg-faint">replaying</div>
        )}
      </div>
    </div>
  );
}

export function HeroLattice() {
  const pulse = usePulse(3000);
  const height = pulse?.reachable ? pulse.height ?? null : null;
  return (
    <section className="relative min-h-[100svh] overflow-hidden">
      <div className="absolute inset-0 lg:left-[28%]">
        <LatticeCanvas height={height} />
      </div>
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgb(var(--paper))_22%,rgb(var(--paper)/0.4)_55%,transparent)]" />
      <div className="relative mx-auto grid max-w-page items-center gap-14 px-6 pb-24 pt-16 lg:grid-cols-12 lg:pt-24">
        <div className="lg:col-span-6">
          <div className="hx-in flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.16em] text-fg-faint" style={{ "--d": "60ms" } as React.CSSProperties}>
            <span>ML-DSA · ML-KEM · lattice-based</span>
            <span className="text-fg-dim">/</span>
            <span className="text-fg-muted">block {height ? fmt(height) : "—"}</span>
          </div>
          <h1 className="mt-6 text-[clamp(3rem,6.6vw,6rem)] font-light leading-[0.98] tracking-[-0.04em]">
            <RiseWords text="Rollups built on" start={120} />{" "}
            <span className="hx-rw"><span style={{ "--d": "300ms" } as React.CSSProperties}><Accent>lattices,</Accent></span></span>
            <br />
            <RiseWords text="checked on every push." start={420} className="text-fg-faint" />
          </h1>
          <p className="hx-in mt-8 max-w-[33rem] text-[17px] leading-[1.6] text-fg-muted" style={{ "--d": "700ms" } as React.CSSProperties}>
            Qorva is the developer toolkit for QoreChain rollups: replay any rollup from its L1 inbox, debug a batch
            step by step, verify post-quantum settlement receipts, and fail CI the moment a state root diverges.
          </p>
          <div className="hx-in mt-9 flex flex-wrap gap-3" style={{ "--d": "820ms" } as React.CSSProperties}>
            <Button href="/console">Open the console</Button>
            <Button href="/console?view=replay" variant="secondary">Add Rollup CI</Button>
          </div>
          <p className="hx-in mt-8 text-[12.5px] text-fg-faint" style={{ "--d": "940ms" } as React.CSSProperties}>
            The lattice flashes green each time a new QoreChain block lands.
          </p>
        </div>
        <div className="hx-in lg:col-span-6 lg:pl-8" style={{ "--d": "500ms" } as React.CSSProperties}>
          <Terminal rollupId="vigil-pay-1" />
        </div>
      </div>
    </section>
  );
}
