import React from "react";
import { Badge, Flap, K, Line, Meta, ON, Panel, Pill, Row, Shot, ease } from "../ui/kit";
import { Browser, Phone } from "../ui/Footage";
import { mono } from "../theme";
import { LIVE, RECEIPT, Settle, n, useCue, utc } from "./common";
import cli from "../../data/cli-setoff-1.json";

/** How: read, check, run, compare (the real CLI run of setoff-1), then where it runs. */
export const How: React.FC = () => {
  const { rel, f } = useCue("how");
  const s2 = rel("In") - 6;
  return (
    <>
      <Shot from={0} to={s2} mode="light">
        <Line text="Read. Check. Run. Compare." at={rel("reads")} times={[rel("reads"), rel("checks"), rel("runs"), rel("compares")]} mode="light" y={150} size={64} />
        <Panel mode="light" x={410} y={330} w={1100} at={rel("reads") - 6} title={<span style={{ fontFamily: mono, fontSize: 23 }}>qorva replay setoff-1</span>} meta={`${cli.readAt}`}>
          <Row mode="light" at={rel("reads")} done={rel("straight")} label="Read the L1 inbox, posts and deposits" value={`${n(cli.inboxEntries)} entries`} />
          <Row mode="light" at={rel("checks")} done={rel("committed,")} label="Check each range against its dataHash" value={`${cli.batches} / ${cli.batches} ok`} />
          <Row mode="light" at={rel("runs")} done={rel("rules,")} label="Re-run with the chain's own fraud rules" value="executeQledger" />
          <Row mode="light" at={rel("compares")} done={rel("root.")} label="Compare each root with the one settled" value={`${cli.diverged} diverged`} strong />
        </Panel>
      </Shot>
      <Shot from={s2} mode="dark">
        <Line text="In a browser, a terminal, or CI." at={rel("In")} times={[rel("In"), rel("a", 1), rel("browser,"), rel("a", 2), rel("terminal,"), rel("or"), rel("CI.")]} mode="dark" y={300} size={64} />
        {[["qorva.dev", "browser,"], ["qorva replay <rollup>", "terminal,"], ["GitHub Action", "CI."]].map(([t, w], i) => {
          const p = ease(f, rel(w) - 2, 12);
          return <div key={t} style={{ position: "absolute", left: 360 + i * 420, top: 560, width: 380, display: "flex", justifyContent: "center", opacity: p, transform: `translateY(${(1 - p) * 16}px)` }}><Pill mode="dark" style={{ fontSize: 24 }}>{t}</Pill></div>;
        })}
      </Shot>
    </>
  );
};

/** Replay: setoff-1 streams in live; 4,248 reproduced across 21 rollups; zero diverged. */
export const Replay: React.FC = () => {
  const { rel } = useCue("replay");
  const s2 = rel("Across") - 6, s3 = rel("Zero") - 6;
  const W = LIVE.board;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Line text="Replay forks any rollup." at={rel("Replay")} times={[rel("Replay"), rel("forks"), rel("any"), rel("rollup")]} mode="dark" y={46} size={50} />
        <Settle at={0}>
          <Browser name="replay" url="qorva.dev/console?view=replay&rollup=setoff-1" width={1380} left={270} top={140} startFrom={20} />
        </Settle>
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="Across twenty-one rollups." at={rel("Across")} times={[rel("Across"), rel("twenty-one"), rel("rollups,")]} mode="light" y={200} />
        <Flap value={n(W.matched)} at={rel("four") - 6} mode="light" x="center" y={400} size={170} />
        <Meta mode="light" at={rel("reproduced.")} style={{ position: "absolute", left: 0, right: 0, top: 640, textAlign: "center" }}>batches reproduced, each inbox range checked · network board {utc(String(W.generatedAt))}</Meta>
      </Shot>
      <Shot from={s3} mode="dark">
        <Flap value={String(W.diverged)} at={rel("Zero") - 4} mode="dark" x="center" y={330} size={240} tone="ok" />
        <Line text="Zero diverged." at={rel("Zero")} times={[rel("Zero"), rel("diverged.")]} mode="dark" y={680} size={64} accent={{ "diverged.": "ok" }} />
      </Shot>
    </>
  );
};

const CHECKS: [string, string][] = [
  ["rollupLayerBinding", "Rollup bound to its layer"],
  ["batchStateRoot", "Batch state root"],
  ["anchorOnChain", "Anchor on the main chain"],
  ["creatorAuthority", "Creator key, read from chain"],
  ["pqcSignature", "ML-DSA-87 signature"],
  ["chainBinding", "Chain binding"],
];

/** Verify: the live receipt for setoff-1 batch 113, then the tampered copy: five of six checks fail. */
export const Verify: React.FC = () => {
  const { rel } = useCue("verify");
  const s2 = rel("Change") - 6;
  const fails = CHECKS.filter(([k]) => !RECEIPT.tampered.checks[k]).length;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Line text="Six claims, checked against the chain." at={rel("six")} times={[rel("six"), rel("claims"), rel("checks"), rel("against"), rel("the"), rel("chain.")]} mode="dark" y={46} size={50} />
        <Settle at={0}>
          <Browser name="receipt" url="qorva.dev/receipt/setoff-1/113" width={1380} left={270} top={140} startFrom={60} />
        </Settle>
      </Shot>
      <Shot from={s2} mode="light">
        <Line text="Change one digit. Five checks fail." at={rel("Change")} times={[rel("Change"), rel("one"), rel("digit"), rel("five"), rel("checks", 1), rel("fail.")]} mode="light" y={110} accent={{ "fail.": "bad" }} />
        <Panel mode="light" x={460} y={250} w={1000} at={rel("one") - 4} title="Tampered copy · setoff-1 batch 113" meta="one hex digit of the root changed">
          {CHECKS.map(([k, label], i) => (
            <Row key={k} mode="light" at={rel("digit") + i * 3} done={rel("five") + i * 4} state={RECEIPT.tampered.checks[k] ? "ok" : "no"} label={label} value={RECEIPT.tampered.checks[k] ? "pass" : "fail"} />
          ))}
        </Panel>
        <Badge label="qorva receipt" value={`not valid · ${fails} of 6 fail`} tone="bad" at={rel("fail.")} x="center" y={800} size={38} />
        <Meta mode="light" at={rel("fail.") + 10} style={{ position: "absolute", left: 0, right: 0, top: 890, textAlign: "center" }}>the original copy: 6 of 6 pass</Meta>
      </Shot>
    </>
  );
};

/** Watch: the network board, Telegram alerts (the real bot), Rollup CI (the real CLI output). */
export const Watch: React.FC = () => {
  const { rel, f } = useCue("watch");
  const s2 = rel("Alerts") - 6, s3 = rel("And") - 6;
  const lines = cli.lines as string[];
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Line text="The network board re-runs the whole testnet." at={rel("The")} times={[rel("The"), rel("network"), rel("board"), rel("re-runs"), rel("the", 1), rel("whole"), rel("testnet.")]} mode="dark" y={46} size={48} />
        <Settle at={0}>
          <Browser name="network" url="qorva.dev/network" width={1380} left={270} top={140} startFrom={80} />
        </Settle>
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="Alerts reach Telegram." at={rel("Alerts")} times={[rel("Alerts"), rel("reach"), rel("Telegram")]} mode="light" x={200} y={380} width={820} align="left" size={72} />
        <Meta mode="light" at={rel("Telegram")} style={{ position: "absolute", left: 200, top: 490, fontSize: 24 }}>@QorvaWatchBot · /watch qorva-l2</Meta>
        <Phone name="telegram" height={860} left={1180} top={100} startFrom={400} enter={s2} />
      </Shot>
      <Shot from={s3} mode="dark">
        <Line text="Rollup CI fails your build when a root diverges." at={rel("Rollup")} times={[rel("Rollup"), rel("CI"), rel("fails"), rel("your"), rel("build"), rel("when"), rel("a"), rel("root"), rel("diverges.")]} mode="dark" y={90} size={50} />
        <div style={{ position: "absolute", left: 250, top: 230, width: 1420, borderRadius: 18, background: "#111113", boxShadow: `0 0 0 1px ${K.panelLine}`, padding: "26px 32px", fontFamily: mono, fontSize: 19, lineHeight: 1.6, color: "#d4d4d8", whiteSpace: "pre", overflow: "hidden" }}>
          <div style={{ color: K.gray }}>$ qorva replay setoff-1</div>
          {lines.map((l, i) => {
            const at = rel("Rollup") + 6 + i * 4;
            const pass = l.startsWith("PASS");
            return <div key={i} style={{ opacity: f >= at ? 1 : 0, color: pass ? ON("dark").ok : undefined }}>{l}</div>;
          })}
          <div style={{ opacity: f >= rel("Rollup") + 6 + lines.length * 4 + 4 ? 1 : 0, color: K.gray }}>exit 0</div>
        </div>
        <Meta mode="dark" at={rel("diverges.")} style={{ position: "absolute", left: 250, top: 900 }}>exit 1 when a root diverges · 2 on a range mismatch or skipped batch · 3 on error</Meta>
      </Shot>
    </>
  );
};
