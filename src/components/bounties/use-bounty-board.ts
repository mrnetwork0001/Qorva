"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BountyBoardResponse } from "../../lib/bounties";

/** Polls /api/bounties (the server caches the chain read for two minutes). */
export function useBountyBoard(intervalMs = 60_000) {
  const [data, setData] = useState<BountyBoardResponse | null>(null);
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
        const res = await fetch(`/api/bounties${fresh ? "?fresh=1" : ""}`, { cache: "no-store" });
        const json = (await res.json()) as (BountyBoardResponse & { ok: true }) | { ok: false; error: string };
        if (!json.ok) throw new Error(json.error || "Bounty board unavailable");
        if (!alive.current) return;
        setData(json);
        setError(null);
        if (json.refreshing) next = 5_000;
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
