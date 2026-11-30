"use client";

import React from "react";
import { Pill, Skeleton, cx, type Tone } from "../ui";
import { timeAgo } from "../use-network";
import type { AlertSeverity } from "../../lib/alerts";
import type { FeedAlert } from "./use-alerts";

export const severityTone: Record<AlertSeverity, Tone> = { critical: "bad", warning: "warn", info: "idle" };

/** Turn an absolute alert link into a same-site path when it points at this deployment. */
function localHref(url: string, base: string) {
  return url.startsWith(base) ? url.slice(base.length) || "/" : url;
}

export function AlertsFeed({ alerts, loading, baseUrl }: { alerts: FeedAlert[] | null; loading: boolean; baseUrl: string }) {
  if (loading && !alerts) {
    return (
      <div className="space-y-3 p-5">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    );
  }
  if (!alerts || alerts.length === 0) {
    return (
      <div className="px-5 py-10 text-center">
        <p className="text-[14px] text-fg-muted">No alerts sent yet.</p>
        <p className="mx-auto mt-2 max-w-md text-[13px] text-fg-faint">
          The worker records what is already on chain when it first starts and only alerts on what changes after that.
          Standing problems (a divergence, a missing anchor, a failing receipt) are sent at once.
        </p>
      </div>
    );
  }
  return (
    <ol className="divide-y divide-line">
      {alerts.map((a) => (
        <li key={a.key} className="grid gap-3 px-5 py-4 md:grid-cols-[140px_1fr_auto] md:items-start">
          <div className="flex items-center gap-2 md:flex-col md:items-start">
            <Pill tone={severityTone[a.severity]}>{a.severity}</Pill>
            <span className="font-mono text-[11px] text-fg-faint" title={a.sentAt}>
              {timeAgo(a.sentAt)}
            </span>
          </div>
          <div className="min-w-0">
            <div className="text-[14px] font-medium text-fg">{a.title}</div>
            <p className="mt-1 text-pretty text-[13px] leading-relaxed text-fg-muted">{a.summary}</p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11.5px]">
              {a.links.map((l) => (
                <a key={l.url} href={localHref(l.url, baseUrl)} className="text-fg-faint underline decoration-line-strong underline-offset-4 transition-colors hover:text-fg">
                  {l.label}
                </a>
              ))}
            </div>
          </div>
          <div className={cx("font-mono text-[11px] text-fg-faint md:text-right")}>
            <div>{a.rollupId}</div>
            {a.batchIndex !== null && <div>batch #{a.batchIndex}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}
