"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AlertEvent, AlertKind } from "../../lib/alerts";

export type FeedAlert = AlertEvent & { sentAt: string };

export interface WorkerView {
  lastCycleAt: string | null;
  healthy: boolean;
  pollSeconds: number;
  quietHours: number;
  telegram: boolean;
  replay: boolean;
  rollups: number;
  boardGeneratedAt: string | null;
  open: Partial<Record<AlertKind, number>>;
  lastError: string | null;
}

interface AlertsResponse {
  ok: true;
  alerts: FeedAlert[];
  worker: WorkerView | null;
}

/** Polls /api/alerts (recent alerts + worker heartbeat). */
export function useAlerts(intervalMs = 30_000) {
  const [data, setData] = useState<AlertsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    try {
      const res = await fetch("/api/alerts?limit=50", { cache: "no-store" });
      const json = (await res.json()) as AlertsResponse | { ok: false; error: string };
      if (!json.ok) throw new Error(json.error || "Alerts unavailable");
      if (alive.current) {
        setData(json);
        setError(null);
      }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) timer.current = setTimeout(load, intervalMs);
    }
  }, [intervalMs]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  return { data, error, reload: load };
}

/** Rollup ids for the picker, from the health board (does not wait for a sweep). */
export function useRollupOptions() {
  const [rollups, setRollups] = useState<Array<{ id: string; batches: number | null }> | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/health-board?wait=0", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: { board?: { rollups: Array<{ rollupId: string; batchCount: number | null }> } | null }) => {
        if (alive) setRollups((j.board?.rollups ?? []).map((r) => ({ id: r.rollupId, batches: r.batchCount })));
      })
      .catch(() => alive && setRollups([]));
    return () => {
      alive = false;
    };
  }, []);
  return rollups;
}
