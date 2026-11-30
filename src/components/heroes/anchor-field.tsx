"use client";

import { useEffect, useRef } from "react";

/**
 * "The anchor field": a drafting grid behind the page. Pulses are inbox entries, routed at right
 * angles; where one lands a batch is sealed — a ring opens and a real mark types in (a state root
 * from the testnet, MATCH, ML-DSA-87). Grid points brighten near the pointer. ~40 fps, paused when
 * hidden, grid-only under reduced motion. Marks come from live data passed in; nothing is invented.
 */
export function AnchorField({ marks, fixed = false, className = "" }: { marks: { text: string; ok?: boolean }[]; fixed?: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const marksRef = useRef(marks);
  marksRef.current = marks;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let W = 0, H = 0, STEP = 64, cols = 0, rows = 0, raf = 0, last = 0, spawnAt = 0;
    const mouse = { x: -9999, y: -9999 };
    type Pulse = { pts: [number, number][]; total: number; t: number; speed: number };
    const pulses: Pulse[] = [];
    const rings: { x: number; y: number; t: number; ok: boolean }[] = [];
    const typed: { x: number; y: number; t: number; text: string; ok: boolean }[] = [];
    const rnd = (n: number) => Math.floor(Math.random() * n);

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = r.width; H = r.height; STEP = W < 700 ? 48 : 64;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(W / STEP) + 1; rows = Math.ceil(H / STEP) + 1;
      if (reduce) draw(0, 0);
    };

    const spawn = () => {
      let x = rnd(cols), y = rnd(rows);
      const pts: [number, number][] = [[x, y]];
      let horiz = Math.random() < 0.5;
      for (let i = 0, legs = 2 + rnd(3); i < legs; i++) {
        const len = (2 + rnd(5)) * (Math.random() < 0.5 ? -1 : 1);
        if (horiz) x = Math.max(0, Math.min(cols - 1, x + len)); else y = Math.max(0, Math.min(rows - 1, y + len));
        pts.push([x, y]); horiz = !horiz;
      }
      let total = 0;
      for (let j = 1; j < pts.length; j++) total += Math.abs(pts[j][0] - pts[j - 1][0]) + Math.abs(pts[j][1] - pts[j - 1][1]);
      if (total >= 3) pulses.push({ pts, total, t: 0, speed: 2.2 + Math.random() * 2.2 });
    };

    const at = (p: Pulse, d: number): [number, number] => {
      for (let j = 1; j < p.pts.length; j++) {
        const a = p.pts[j - 1], b = p.pts[j];
        const seg = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
        if (d <= seg) { const f = seg ? d / seg : 0; return [(a[0] + (b[0] - a[0]) * f) * STEP, (a[1] + (b[1] - a[1]) * f) * STEP]; }
        d -= seg;
      }
      const e = p.pts[p.pts.length - 1];
      return [e[0] * STEP, e[1] * STEP];
    };

    function draw(dt: number, now: number) {
      ctx.clearRect(0, 0, W, H);
      // slow light drifting across the desk
      const gx = W * (0.5 + 0.38 * Math.sin(now / 9000)), gy = H * (0.45 + 0.3 * Math.cos(now / 11000));
      const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(W, H) * 0.55);
      glow.addColorStop(0, "rgba(255,255,255,0.045)"); glow.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(255,255,255,0.035)"; ctx.lineWidth = 1; ctx.beginPath();
      for (let i = 0; i < cols; i++) { ctx.moveTo(i * STEP + 0.5, 0); ctx.lineTo(i * STEP + 0.5, H); }
      for (let j = 0; j < rows; j++) { ctx.moveTo(0, j * STEP + 0.5); ctx.lineTo(W, j * STEP + 0.5); }
      ctx.stroke();
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        const px = i * STEP, py = j * STEP;
        const near = Math.max(0, 1 - Math.hypot(px - mouse.x, py - mouse.y) / 220);
        ctx.fillStyle = near > 0.05 ? `rgba(74,222,128,${0.18 + near * 0.55})` : "rgba(255,255,255,0.14)";
        const s = 1.5 + near * 1.4;
        ctx.fillRect(px - s / 2, py - s / 2, s, s);
      }
      if (reduce) return;

      for (let k = pulses.length - 1; k >= 0; k--) {
        const p = pulses[k];
        p.t += p.speed * dt;
        ctx.strokeStyle = "rgba(255,255,255,0.08)"; ctx.setLineDash([2, 5]); ctx.beginPath();
        ctx.moveTo(p.pts[0][0] * STEP, p.pts[0][1] * STEP);
        for (let v = 1; v < p.pts.length; v++) ctx.lineTo(p.pts[v][0] * STEP, p.pts[v][1] * STEP);
        ctx.stroke(); ctx.setLineDash([]);
        for (let s = 0; s < 14; s++) {
          const d = p.t - s * 0.09;
          if (d < 0) break;
          const [x, y] = at(p, Math.min(d, p.total));
          ctx.fillStyle = `rgba(250,250,250,${0.75 * (1 - s / 14)})`;
          ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
        }
        if (p.t >= p.total) {
          const [x, y] = at(p, p.total);
          const pool = marksRef.current;
          const m = pool.length ? pool[rnd(pool.length)] : { text: "", ok: false };
          // Keep the header strip clear: no rings or marks under the nav.
          if (y > 96) {
            rings.push({ x, y, t: 0, ok: !!m.ok });
            if (m.text && x < W - 180) typed.push({ x: x + 10, y: y - 10, t: 0, text: m.text, ok: !!m.ok });
          }
          pulses.splice(k, 1);
        }
      }
      for (let k = rings.length - 1; k >= 0; k--) {
        const r = rings[k]; r.t += dt;
        const a = Math.max(0, 1 - r.t / 1.6);
        ctx.strokeStyle = r.ok ? `rgba(74,222,128,${a * 0.8})` : `rgba(250,250,250,${a * 0.6})`;
        ctx.beginPath(); ctx.arc(r.x, r.y, 4 + r.t * 26, 0, Math.PI * 2); ctx.stroke();
        if (a <= 0) rings.splice(k, 1);
      }
      ctx.font = "500 10.5px var(--font-mono), ui-monospace, monospace";
      for (let k = typed.length - 1; k >= 0; k--) {
        const m = typed[k]; m.t += dt;
        const shown = m.text.slice(0, Math.floor(m.t * 34));
        const a = m.t < 2.4 ? 1 : Math.max(0, 1 - (m.t - 2.4) / 1.2);
        ctx.fillStyle = m.ok ? `rgba(74,222,128,${0.85 * a})` : `rgba(250,250,250,${0.55 * a})`;
        ctx.fillText(shown, m.x, m.y);
        if (a <= 0) typed.splice(k, 1);
      }
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < 25) return;
      const dt = Math.min(0.06, (now - last) / 1000); last = now;
      if (now > spawnAt && pulses.length < 7) { spawn(); spawnAt = now + 650 + Math.random() * 900; }
      draw(dt, now);
    };
    const onMove = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; };
    const onVis = () => { cancelAnimationFrame(raf); if (!document.hidden && !reduce) raf = requestAnimationFrame(loop); };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("visibilitychange", onVis);
    if (!reduce) raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return <canvas ref={ref} aria-hidden className={`pointer-events-none ${fixed ? "fixed" : "absolute"} inset-0 h-full w-full ${className}`} />;
}
