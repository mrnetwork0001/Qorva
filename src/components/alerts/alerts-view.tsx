"use client";

import React from "react";
import { HeroBand } from "../hero-band";
import { Button, Headline, Kicker, Panel, Pill } from "../ui";
import { timeAgo } from "../use-network";
import type { AlertKindInfo } from "../../lib/alerts";
import { AlertsFeed, severityTone } from "./alerts-feed";
import { WebhookForm } from "./webhook-form";
import { useAlerts, type WorkerView } from "./use-alerts";

const COMMANDS: Array<[string, string]> = [
  ["/watch all", "warnings and critical alerts for every rollup"],
  ["/watch <rollup>", "everything for one rollup, incl. each challenge window"],
  ["/unwatch <rollup|all>", "stop"],
  ["/list", "what this chat watches"],
  ["/status", "last check and open issues"],
  ["/mute <kind>", "silence one kind, e.g. /mute window"],
  ["/help", "all commands"],
];

function WorkerStatus({ worker, error }: { worker: WorkerView | null | undefined; error: string | null }) {
  if (error && worker === undefined) return <Pill tone="bad" title={error}>Alerts unavailable</Pill>;
  if (worker === undefined) return <Pill tone="checking">Checking</Pill>;
  if (!worker || !worker.lastCycleAt) return <Pill tone="idle">Worker not running</Pill>;
  return (
    <Pill tone={worker.healthy ? "idle" : "warn"} live={worker.healthy} title={`Last check ${worker.lastCycleAt}`}>
      {worker.healthy ? "Watching" : "Stalled"} · checked {timeAgo(worker.lastCycleAt)}
    </Pill>
  );
}

export function AlertsView({ botHandle, baseUrl, kinds }: { botHandle: string | null; baseUrl: string; kinds: AlertKindInfo[] }) {
  const { data, error } = useAlerts(30_000);
  const worker = data ? data.worker : undefined;
  const openCount = worker ? Object.values(worker.open ?? {}).reduce((a, n) => a + (n ?? 0), 0) : null;

  return (
    <div className="mx-auto max-w-page px-6 pb-12 pt-14">
      <HeroBand src="/images/cta-field.webp">
        <Kicker index="A">Alerts</Kicker>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-6">
          <Headline as="h1" size="l" lead="Know when a rollup breaks." muted="Before your users do." className="max-w-3xl" />
          <WorkerStatus worker={worker} error={error} />
        </div>
        <p className="body-l mt-5 max-w-3xl text-pretty">
          Qorva watches every rollup on QoreChain testnet and tells your team, on Telegram or a signed webhook, the moment a
          settled root stops reproducing, an anchor goes missing, a challenge window opens, a receipt fails, a rollup goes
          silent or a fraud proof is upheld. One message per event. Nothing to stake, no QOR needed.
        </p>
      </HeroBand>

      {worker && (
        <div className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-4">
          {[
            ["Rollups watched", worker.rollups.toLocaleString("en-US")],
            ["Open issues", openCount === null ? "—" : openCount.toLocaleString("en-US")],
            ["Poll interval", `${worker.pollSeconds} s`],
            ["Quiet after", worker.quietHours > 0 ? `${worker.quietHours} h` : "off"],
          ].map(([label, value]) => (
            <div key={label} className="bg-paper-2 px-5 py-4">
              <div className="num text-[22px] font-light text-fg">{value}</div>
              <div className="mt-1 text-[12.5px] text-fg-faint">{label}</div>
            </div>
          ))}
        </div>
      )}

      <section className="mt-10">
        <h2 className="kicker">What triggers an alert</h2>
        <div className="mt-4 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
          {kinds.map((k) => (
            <div key={k.kind} className="bg-paper-2 p-5">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-[14px] font-medium text-fg">{k.label}</h3>
                <Pill tone={severityTone[k.severity]}>{k.severity}</Pill>
              </div>
              <p className="mt-2 text-pretty text-[13px] leading-relaxed text-fg-muted">{k.rule}</p>
              <div className="mt-3 font-mono text-[11px] text-fg-faint">kind · {k.kind}</div>
            </div>
          ))}
        </div>
      </section>

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <Panel kicker="Option 1" title="Telegram bot">
          <div className="space-y-5">
            {botHandle ? (
              <div className="flex flex-wrap items-center gap-3">
                <Button href={`https://t.me/${botHandle}`}>Open @{botHandle}</Button>
                <span className="text-[13px] text-fg-muted">
                  Send <code className="font-mono text-[12px] text-fg">/watch all</code> in a DM, or add the bot to your team&apos;s group.
                </span>
              </div>
            ) : (
              <div className="rounded-lg border border-line-strong bg-surface px-4 py-3 text-[13px] text-fg-muted">
                The Telegram bot is not configured on this deployment yet. The operator sets{" "}
                <code className="font-mono text-[12px] text-fg">TELEGRAM_BOT_TOKEN</code> for the worker and{" "}
                <code className="font-mono text-[12px] text-fg">NEXT_PUBLIC_TELEGRAM_BOT</code> to its username; the button appears here.
              </div>
            )}
            <div>
              <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">Commands</div>
              <dl className="mt-2 divide-y divide-line rounded-lg border border-line">
                {COMMANDS.map(([c, d]) => (
                  <div key={c} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2.5">
                    <dt className="font-mono text-[12.5px] text-fg">{c}</dt>
                    <dd className="text-[12.5px] text-fg-faint">{d}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <p className="text-[12.5px] leading-relaxed text-fg-faint">
              The bot keeps only your chat id, the rollups it watches and the kinds you muted.{" "}
              <code className="font-mono text-[12px]">/unwatch all</code> deletes that record. Each alert links to the replay, the
              receipt and the network board on {baseUrl.replace(/^https?:\/\//, "")}.
            </p>
          </div>
        </Panel>

        <Panel kicker="Option 2" title="Signed webhook">
          <WebhookForm kinds={kinds} />
        </Panel>
      </div>

      <section className="mt-10 overflow-hidden rounded-xl border border-line bg-paper-2">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="text-[14px] font-medium text-fg">Recent alerts</h2>
          <span className="font-mono text-[11px] text-fg-faint">
            qorechain-diana · newest first · refreshes every 30 s
          </span>
        </div>
        <AlertsFeed alerts={data?.alerts ?? null} loading={!data && !error} baseUrl={baseUrl} />
      </section>
    </div>
  );
}
