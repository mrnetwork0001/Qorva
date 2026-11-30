"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { HealthBoardResponse } from "../../lib/network-health";

type Res = HealthBoardResponse & { ok: true };

/**
 * Polls the health board. Asks with `wait=0` so the page never hangs on the first
 * sweep: while no board exists yet it polls every 2 s and shows progress, then every
 * `intervalMs`.
 */
export function useHealthBoard(intervalMs = 60_000) {
  const [data, setData] = useState<HealthBoardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const load = useCallback(
    async (fresh = false) => {
      if (timer.current) clearTimeout(timer.current);
      setLoading(true);
      let next = intervalMs;
      try {
        const res = await fetch(`/api/health-board?${fresh ? "fresh=1" : "wait=0"}`, { cache: "no-store" });
        const json = (await res.json()) as Res | { ok: false; error: string };
        if (!json.ok) throw new Error(json.error || "Health board unavailable");
        if (!alive.current) return;
        setData(json);
        setError(null);
        // While a sweep is running (first ever, or a background refresh) check back soon.
        if (!json.board || json.refreshing) next = json.board ? 10_000 : 2_000;
      } catch (e) {
        if (alive.current) setError(e instanceof Error ? e.message : String(e));
        next = 15_000;
      } finally {
        if (alive.current) {
          setLoading(false);
          timer.current = setTimeout(() => load(false), next);
        }
      }
    },
    [intervalMs]
  );

  useEffect(() => {
    alive.current = true;
    load(false);
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  return { data, error, loading, reload: () => load(true) };
}

/** Base URL for badge snippets: NEXT_PUBLIC_QORVA_URL, else the current origin (after mount). */
export function useBaseUrl() {
  const [base, setBase] = useState(process.env.NEXT_PUBLIC_QORVA_URL?.replace(/\/$/, "") ?? "");
  useEffect(() => {
    if (!base) setBase(window.location.origin);
  }, [base]);
  return base;
}

export const badgeMarkdown = (base: string, id: string, type: "replay" | "receipt" = "replay") =>
  type === "receipt"
    ? `[![qorva receipt](${base}/badge/${id}.svg?type=receipt)](${base}/network#${id})`
    : `[![qorva replay](${base}/badge/${id}.svg)](${base}/network#${id})`;
