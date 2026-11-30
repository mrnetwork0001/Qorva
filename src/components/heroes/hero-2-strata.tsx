"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "../ui";
import { fmt } from "../use-network";
import { Accent, BlurWords, useRollups, type RollupLite } from "./shared";

interface Layer {
  key: string;
  label: string;
  count: number;
  color: [number, number, number];
  note: string;
}

/** Sort every settled batch into the deepest layer of proof it has reached. Counts only; nothing estimated. */
function useLayers(rollups: RollupLite[], reproduced: number | null): Layer[] {
  return useMemo(() => {
    let settled = 0, anchored = 0, reexec = 0;
    for (const r of rollups) {
      const n = r.batchCount || 0;
      if (r.executionVm === "qledger-v1") reexec += n;
      else if (r.anchorStatus === "verified") anchored += n;
      else settled += n;
    }
    const rep = reproduced !== null ? Math.min(reproduced, reexec) : 0;
    return [
      { key: "settled", label: "Settled", count: settled, color: [70, 70, 74], note: "Batches posted to x/rdk by a rollup Qorva cannot re-execute or verify an anchor for." },
      { key: "anchored", label: "Anchored", count: anchored, color: [130, 130, 138], note: "Batches from rollups whose latest state root is anchored on QoreChain with an ML-DSA-87 signature." },
      { key: "reexec", label: "Re-executable", count: reexec - rep, color: [205, 205, 212], note: "qledger-v1 batches: anyone can rebuild their state from the L1 inbox and prove fraud if a root is wrong." },
      { key: "reproduced", label: "Reproduced", count: rep, color: [74, 222, 128], note: "Batches Qorva replayed from the inbox whose state root matched the chain exactly." },
    ];
  }, [rollups, reproduced]);
}

function useReproduced() {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    fetch("/api/health-board", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const t = j?.totals ?? j?.data?.totals;
        const v = t?.matched ?? t?.batchesMatched ?? t?.reproduced;
        if (typeof v === "number") setN(v);
      })
      .catch(() => undefined);
  }, []);
  return n;
}

const THICK = [0.2, 0.22, 0.3, 0.28];
const MAX = 3200;

function StrataCanvas({ layers, onHover }: { layers: Layer[]; onHover: (i: number | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const hoverRef = useRef(onHover);
  hoverRef.current = onHover;
  const total = layers.reduce((s, l) => s + l.count, 0);
  const key = layers.map((l) => l.count).join(",");

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !total) return;
    const ctx = canvas.getContext("2d")!;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const per = Math.max(1, Math.ceil(total / MAX));
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const grains: { l: number; u: number; v: number; r: number; tw: number; ox: number; oy: number }[] = [];
    layers.forEach((l, li) => {
      for (let i = 0, n = Math.ceil(l.count / per); i < n; i++) grains.push({ l: li, u: rnd(), v: 0.1 + rnd() * 0.8, r: 0.8 + rnd() * 1.1, tw: rnd() * 6.28, ox: 0, oy: 0 });
    });
    let W = 0, H = 0, raf = 0, hover = -1;
    const mouse = { x: -1e4, y: -1e4 };
    const top = () => H * 0.4;
    const bands = (t: number) => {
      const out: ((x: number) => number)[] = [];
      let acc = top();
      for (let i = 0; i <= THICK.length; i++) {
        const base = acc, amp = 10 + i * 3, ph = i * 1.7;
        out.push((x: number) => base + Math.sin(x / 210 + t / 3200 + ph) * amp + Math.sin(x / 90 + ph) * 3);
        if (i < THICK.length) acc += (H - top()) * THICK[i];
      }
      return out;
    };
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = r.width; H = r.height;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = (t: number) => {
      ctx.clearRect(0, 0, W, H);
      const b = bands(reduce ? 0 : t);
      for (let i = 0; i < THICK.length; i++) {
        ctx.beginPath();
        for (let x = 0; x <= W; x += 12) ctx.lineTo(x, b[i](x));
        for (let x = W; x >= 0; x -= 12) ctx.lineTo(x, b[i + 1](x));
        const c = layers[i].color;
        ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${hover === i ? 0.1 : 0.045})`;
        ctx.fill();
      }
      for (const g of grains) {
        const x = g.u * W;
        const y0 = b[g.l](x), y1 = b[g.l + 1](x);
        let y = y0 + (y1 - y0) * g.v;
        const dx = x - mouse.x, dy = y - mouse.y, d = Math.hypot(dx, dy);
        const push = d < 90 ? (1 - d / 90) * 16 : 0;
        g.ox += ((d ? (dx / d) * push : 0) - g.ox) * 0.12;
        g.oy += ((d ? (dy / d) * push : 0) - g.oy) * 0.12;
        y += g.oy;
        const c = layers[g.l].color;
        const tw = reduce ? 1 : 0.65 + 0.35 * Math.sin(t / 700 + g.tw);
        const a = (hover === -1 || hover === g.l ? 0.85 : 0.25) * tw;
        ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${a})`;
        const s = g.r * (g.l === 3 ? 1.5 : 1.15);
        ctx.fillRect(x + g.ox - s / 2, y - s / 2, s, s);
      }
    };
    const loop = (t: number) => { draw(t); raf = requestAnimationFrame(loop); };
    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top;
      const b = bands(performance.now());
      let h = -1;
      for (let i = 0; i < THICK.length; i++) if (mouse.y >= b[i](mouse.x) && mouse.y < b[i + 1](mouse.x)) h = i;
      if (h !== hover) { hover = h; hoverRef.current(h === -1 ? null : h); }
    };
    const onLeave = () => { mouse.x = mouse.y = -1e4; hover = -1; hoverRef.current(null); };
    resize();
    window.addEventListener("resize", resize);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    if (reduce) draw(0); else raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, total]);

  return <canvas ref={ref} className="absolute inset-0 h-full w-full" aria-hidden />;
}

export function HeroStrata() {
  const { rollups } = useRollups();
  const reproduced = useReproduced();
  const layers = useLayers(rollups, reproduced);
  const [hover, setHover] = useState<number | null>(null);
  const total = layers.reduce((s, l) => s + l.count, 0);
  const h = hover !== null ? layers[hover] : null;

  return (
    <section className="mx-auto max-w-[calc(75vw+310px)] px-6 pb-10 pt-4">
      <div className="hx-soil h-[min(860px,calc(100svh-96px))] min-h-[640px]">
        <StrataCanvas layers={layers} onHover={setHover} />
        <div className="pointer-events-none relative z-10 flex h-full flex-col">
          <div className="pointer-events-auto max-w-[980px] px-8 pt-12 sm:px-14 sm:pt-14">
            <p className="hx-blur flex items-center gap-2.5 font-mono text-[11px] uppercase tracking-[0.16em] text-fg-faint">
              <span className="h-1.5 w-1.5 rounded-full bg-ok live-dot" /> Live on qorechain-diana
            </p>
            <h1 className="mt-6 text-[clamp(2.8rem,5.6vw,5.4rem)] font-light leading-[1.0] tracking-[-0.035em] text-fg">
              <BlurWords text="Quantum-safe settlement," start={80} />
              <br />
              <BlurWords text="proven down to" start={320} className="text-fg-muted" />{" "}
              <span className="hx-blur" style={{ "--d": "560ms" } as React.CSSProperties}>
                <Accent className="text-ok">bedrock.</Accent>
              </span>
            </h1>
            <div className="hx-in mt-8 flex flex-wrap items-center gap-x-8 gap-y-5" style={{ "--d": "760ms" } as React.CSSProperties}>
              <div className="flex gap-3">
                <Button href="/console">
                  Replay a rollup
                </Button>
                <Button href="/receipt" variant="secondary">
                  Verify a receipt
                </Button>
              </div>
              <p className="max-w-[24em] text-[15px] leading-relaxed text-fg-muted">
                Qorva re-executes rollups from their L1 inbox and checks every ML-DSA-87 anchor.
              </p>
            </div>
          </div>

          <div className="pointer-events-none absolute bottom-0 right-0 top-[40%] hidden w-[220px] flex-col justify-around py-6 pr-10 md:flex">
            {layers.map((l, i) => (
              <div key={l.key} className={`flex items-baseline justify-end gap-4 transition-opacity ${hover === null || hover === i ? "opacity-100" : "opacity-40"}`}>
                <span className="text-[12.5px] text-fg-muted">{l.label}</span>
                <span className={`num w-16 text-right font-mono text-[15px] ${i === 3 ? "text-ok" : "text-fg"}`}>
                  {i === 3 && reproduced === null ? "—" : fmt(l.count)}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-auto px-8 pb-7 sm:px-14">
            <p className="hx-glass inline-block max-w-[46em] rounded-lg px-3 py-2 font-mono text-[12px] leading-relaxed text-fg-muted" aria-live="polite">
              {h ? (
                <>
                  <span className="text-fg">{h.label}.</span> {h.note}
                </>
              ) : (
                <>
                  Every batch settled on QoreChain testnet{total ? `, ${fmt(total)} of them,` : ""} as one grain, sorted by how far it is
                  proven. Move through the layers.
                </>
              )}
            </p>
          </div>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 overflow-hidden rounded-2xl border border-line md:grid-cols-4">
        {[
          ["Rollups", rollups.length || null, "on x/rdk"],
          ["Batches settled", total || null, "across every rollup"],
          ["Re-executable", layers[2].count + layers[3].count || null, "qledger-v1"],
          ["Reproduced by Qorva", reproduced, reproduced === null ? "health board warming up" : "state roots matched"],
        ].map(([k, v, n], i) => (
          <div key={k as string} className={`bg-paper-2 px-6 py-5 ${i ? "border-l border-line" : ""}`}>
            <div className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-fg-faint">{k}</div>
            <div className={`num mt-2 text-[30px] font-light tracking-[-0.02em] ${i === 3 ? "text-ok" : ""}`}>{v === null ? "—" : fmt(v as number)}</div>
            <div className="mt-1 text-[12.5px] text-fg-faint">{n}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
