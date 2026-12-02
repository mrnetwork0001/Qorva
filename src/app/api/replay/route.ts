import { NextRequest } from "next/server";
import { replayRollup, type ReplayEvent } from "../../../lib/replay-engine";
import { plainChainError } from "@/lib/chain-errors";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;

// Recent completed replays, so landing-page visitors don't each re-read a whole inbox.
// `?fresh=1` bypasses it; only runs that finished without an error are kept.
const TTL_MS = 120_000;
const cache = new Map<string, { at: number; events: ReplayEvent[] }>();

/**
 * Streams a rollup replay as NDJSON, one ReplayEvent per line, so the console can
 * draw each batch the moment its state root is checked.
 */
export async function GET(req: NextRequest) {
  const rollupId = req.nextUrl.searchParams.get("rollup") ?? "";
  if (!ID_RE.test(rollupId)) {
    return new Response(JSON.stringify({ type: "error", message: "Invalid rollup id." }) + "\n", {
      status: 400,
      headers: { "content-type": "application/x-ndjson" },
    });
  }
  const maxBatches = Math.min(400, Math.max(1, Number(req.nextUrl.searchParams.get("max") ?? 200)));

  const encoder = new TextEncoder();
  const key = `${rollupId}:${maxBatches}`;
  const hit = req.nextUrl.searchParams.get("fresh") === "1" ? undefined : cache.get(key);
  const stream = new ReadableStream({
    async start(controller) {
      const events: ReplayEvent[] = [];
      const emit = (e: ReplayEvent) => {
        events.push(e);
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        } catch {
          /* client went away */
        }
      };
      try {
        if (hit && Date.now() - hit.at < TTL_MS) {
          for (const e of hit.events) emit(e);
        } else {
          await replayRollup(rollupId, emit, { maxBatches });
          if (!events.some((e) => e.type === "error")) cache.set(key, { at: Date.now(), events });
        }
      } catch (err) {
        emit({ type: "error", message: plainChainError(err).message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}
