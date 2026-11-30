"use client";

import { useCallback, useEffect, useState } from "react";
import type { LiveSentinelOverview } from "../lib/qore-sentinel-engine";

export interface Pulse {
  reachable: boolean;
  network?: string;
  height?: number;
  blockTime?: string;
  blockHash?: string;
  appHash?: string;
  latencyMs: number;
  error?: string;
  source: string;
}

/** Polls the testnet tip. `null` means "still checking", never a made-up value. */
export function usePulse(intervalMs = 5000) {
  const [pulse, setPulse] = useState<Pulse | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const res = await fetch("/api/pulse", { cache: "no-store" });
        const json = (await res.json()) as Pulse;
        if (alive) setPulse(json);
      } catch (err) {
        if (alive)
          setPulse({
            reachable: false,
            latencyMs: 0,
            error: err instanceof Error ? err.message : String(err),
            source: "/api/pulse",
          });
      }
    };
    tick();
    const id = setInterval(tick, intervalMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [intervalMs]);

  return pulse;
}

// One overview request shared by every component on the page.
let sharedOverview: Promise<LiveSentinelOverview> | null = null;

async function requestOverview(fresh = false): Promise<LiveSentinelOverview> {
  const res = await fetch(`/api/sentinel?action=overview${fresh ? "&fresh=1" : ""}`, { cache: "no-store" });
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || "Testnet overview unavailable");
  return json.data as LiveSentinelOverview;
}

export function useOverview() {
  const [data, setData] = useState<LiveSentinelOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (fresh = false) => {
    setLoading(true);
    setError(null);
    try {
      if (fresh || !sharedOverview) sharedOverview = requestOverview(fresh);
      const d = await sharedOverview;
      setData(d);
    } catch (err) {
      sharedOverview = null;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return { data, error, loading, reload: () => load(true) };
}

export function timeAgo(iso?: string) {
  if (!iso) return "—";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export const fmt = (n: number | undefined | null) =>
  n === undefined || n === null || Number.isNaN(n) ? "—" : n.toLocaleString("en-US");
