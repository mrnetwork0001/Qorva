import React from "react";
import { Img, staticFile, useCurrentFrame } from "remotion";
import { Badge, Flap, K, Lattice, Line, Meta, Panel, Pill, Row, Shot, Wordmark, ease } from "../ui/kit";
import { mono } from "../theme";
import { LIVE, TX, blk, day, n, short, uqor, useCue, utc } from "./common";

/** qorva-l2's five inbox entries before batch 0, at their real L1 heights (README, qorva-l2's first batch). */
const INBOX: [number, string][] = [[11040324, "deposit"], [11040326, "deposit"], [11040329, "L2 transfer"], [11040331, "withdraw"], [11040334, "withdraw"]];

/** Cold open: Qorva breaks its own rollup on purpose (the fault-injection drill); one block later a watcher proves it. */
export const Open: React.FC = () => {
  const { rel } = useCue("open");
  const s2 = rel("Batch") - 6, s3 = rel("One", 1) - 6;
  const db = TX.drill_batch, dc = TX.drill_challenge;
  const slashed = uqor(dc.fraud!.slashed);
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Line text="We broke our own rollup, on purpose." at={rel("We")} times={[rel("We"), rel("broke"), rel("our"), rel("own"), rel("rollup,"), rel("on"), rel("purpose.")]} mode="dark" y={210} />
        <Lattice x={960} y={640} size={330} mode="dark" at={rel("We")} trace={rel("rollup,")} traceDur={26} />
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="Batch one, with a false state root." at={rel("Batch")} times={[rel("Batch"), rel("one,"), rel("with"), rel("a"), rel("false"), rel("state"), rel("root.")]} mode="light" y={210} accent={{ false: "bad" }} />
        <Lattice x={960} y={620} size={330} mode="light" at={s2 - 40} trace={s2 - 40} traceDur={1} breakAt={rel("false")} />
        <Meta mode="light" at={rel("root.")} style={{ position: "absolute", left: 0, right: 0, top: 880, textAlign: "center" }}>qorva-l2 · batch {TX.drill_batch.batchIndex} · {blk(db.height)} · fault-injection drill</Meta>
      </Shot>
      <Shot from={s3} mode="dark">
        <Line text="One block later, a watcher proved it." at={rel("One", 1)} times={[rel("One", 1), rel("block"), rel("later,"), rel("a", 1), rel("watcher"), rel("proved"), rel("it,")]} mode="dark" y={150} />
        <Panel mode="dark" x={460} y={300} w={1000} at={rel("One", 1)} title={`qorva-l2 · batch ${dc.fraud!.batch_index}`} meta="QoreChain testnet">
          <Row mode="dark" at={rel("One", 1) + 4} done={rel("block")} state="no" label="False state root posted" value={`${blk(db.height)} · ${db.time.slice(11, 19)}`} />
          <Row mode="dark" at={rel("watcher")} done={rel("proved")} label="Fraud proof upheld by the chain" value={`${blk(dc.height)} · ${dc.time.slice(11, 19)}`} strong />
        </Panel>
        <Badge label="qorva-l2 batch 1" value={`fraud upheld · ${n(slashed)} QOR slashed`} tone="bad" at={rel("slashed")} x="center" y={640} size={40} />
      </Shot>
    </>
  );
};

/** The problem: only safe if somebody re-executes it; 47 caught; over 4,000 settled; who checks the rest? */
export const Problem: React.FC = () => {
  const { rel, f } = useCue("problem");
  const s2 = rel("On") - 6, s3 = rel("Over") - 6, s4 = rel("Who") - 6;
  const B = LIVE.bounties, W = LIVE.board;
  const win = 1 - ease(f, rel("before"), rel("closes.") + 14 - rel("before"));
  return (
    <>
      <Shot from={0} to={s2} mode="light">
        <Line text="Only safe if somebody re-executes it." at={rel("only")} times={[rel("only"), rel("safe"), rel("if"), rel("somebody"), rel("re-executes"), rel("it")]} mode="light" y={200} />
        <Panel mode="light" x={510} y={420} w={900} at={rel("optimistic")} title="Challenge window" meta="optimistic rollup" progress={win}>
          <Row mode="light" at={rel("re-executes")} done={rel("closes.") + 10} state="none" label="Re-executed by" value="nobody yet" />
        </Panel>
      </Shot>
      <Shot from={s2} to={s3} mode="dark">
        <Line text="On QoreChain testnet." at={rel("On")} times={[rel("On"), rel("QoreChain"), rel("testnet,")]} mode="dark" y={200} />
        <Flap value={String(B.challenges)} at={rel("forty-nine") - 6} mode="dark" x="center" y={420} size={170} />
        <Meta mode="dark" at={rel("forty-nine") + 10} style={{ position: "absolute", left: 0, right: 0, top: 650, textAlign: "center" }}>batches caught: upheld fraud challenges · read {day(String(B.generatedAt))}, {utc(String(B.generatedAt))}</Meta>
      </Shot>
      <Shot from={s3} to={s4} mode="light">
        <Line text="Over four thousand settled." at={rel("Over")} times={[rel("Over"), rel("four"), rel("thousand"), rel("settled.")]} mode="light" y={200} />
        <Flap value={n(W.batches)} at={rel("four") - 6} mode="light" x="center" y={420} size={170} />
        <Meta mode="light" at={rel("four") + 10} style={{ position: "absolute", left: 0, right: 0, top: 650, textAlign: "center" }}>batches settled on {n(W.qledgerRollups)} qledger-v1 rollups · {utc(String(W.generatedAt))}</Meta>
      </Shot>
      <Shot from={s4} mode="dark">
        <Line text="Who checks the rest?" at={rel("Who")} times={[rel("Who"), rel("checks"), rel("the"), rel("rest?")]} mode="dark" y={250} size={76} />
        <Lattice x={960} y={680} size={260} mode="dark" at={s4 + 4} dim />
      </Shot>
    </>
  );
};

/** QoreChain, given weight: the inbox on L1, a hash per batch, every root signed with ML-DSA-87. */
export const QoreChain: React.FC = () => {
  const { rel, f } = useCue("qorechain");
  const s2 = rel("Every") - 6, s3 = rel("Every", 1) - 6, s4 = rel("And") - 6;
  const logo = ease(f, 0, 26);
  const b0 = TX.l2_batch0;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <div style={{ position: "absolute", left: 0, right: 0, top: 330, display: "flex", justifyContent: "center", opacity: logo, transform: `scale(${0.94 + 0.06 * logo})` }}>
          <Img src={staticFile("brand/qorechain-logo-white.png")} style={{ height: 92, width: "auto" }} />
        </div>
        <Line text="QoreChain makes the check possible." at={rel("QoreChain")} times={[rel("QoreChain"), rel("makes"), rel("the"), rel("check"), rel("possible.")]} mode="dark" y={560} />
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="Every transaction, posted to the main chain." at={rel("Every")} times={[rel("Every"), rel("transaction"), rel("posted"), rel("to"), rel("the", 1), rel("main"), rel("chain.")]} mode="light" y={190} />
        {[0, 1, 2, 3, 4].map((i) => {
          const p = ease(f, rel("posted") + i * 6, 14);
          const drop = ease(f, rel("main") + i * 5, 12);
          return (
            <div key={i} style={{ position: "absolute", left: 300 + i * 270, top: 470, width: 240, height: 200, borderRadius: 18, background: "#fff", boxShadow: "0 0 0 1px #e1e1dc", opacity: p, padding: 22, fontFamily: mono }}>
              <div style={{ fontSize: 18, color: K.grayDark }}>L1 block</div>
              <div style={{ fontSize: 22, color: K.inkDark, marginTop: 6 }}>#{n(INBOX[i][0])}</div>
              <div style={{ marginTop: 26, opacity: drop, transform: `translateY(${(1 - drop) * -30}px)` }}><Pill mode="light" style={{ fontSize: 16, padding: "6px 12px" }}>{INBOX[i][1]}</Pill></div>
            </div>
          );
        })}
        <Meta mode="light" at={rel("chain.")} style={{ position: "absolute", left: 0, right: 0, top: 730, textAlign: "center" }}>qorva-l2's inbox: every entry is an L1 transaction · {day(b0.time)}</Meta>
      </Shot>
      <Shot from={s3} to={s4} mode="dark">
        <Line text="Every batch commits to its inbox with a hash." at={rel("Every", 1)} times={[rel("Every", 1), rel("batch"), rel("commits"), rel("to", 1), rel("its"), rel("inbox"), rel("with"), rel("a"), rel("hash.")]} mode="dark" y={190} />
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} style={{ position: "absolute", left: 430 + i * 220, top: 450, width: 190, height: 110, borderRadius: 14, background: K.panel, boxShadow: `0 0 0 1px ${K.panelLine}`, opacity: ease(f, rel("inbox") - 8 + i * 3, 12), fontFamily: mono, fontSize: 18, color: K.gray, padding: 18 }}>
            inbox #{i}
            <div style={{ color: K.ink, fontSize: 20, marginTop: 8 }}>{["deposit", "deposit", "transfer", "withdraw", "withdraw"][i]}</div>
          </div>
        ))}
        <svg width={1920} height={1080} style={{ position: "absolute", left: 0, top: 0 }}>
          <path d="M 440 590 L 440 640 L 1520 640 L 1520 590 M 980 640 L 980 690" fill="none" stroke={K.ink} strokeWidth={2} strokeDasharray={`${1300 * ease(f, rel("with"), 18)} 2000`} />
        </svg>
        <div style={{ position: "absolute", left: 0, right: 0, top: 710, display: "flex", justifyContent: "center", opacity: ease(f, rel("hash."), 12) }}>
          <Pill mode="dark" style={{ fontSize: 24 }}>dataHash · batch 0 of qorva-l2 · entries (0,5]</Pill>
        </div>
      </Shot>
      <Shot from={s4} mode="light">
        <Line text="Every state root, signed with ML-DSA-87." at={rel("And")} times={[rel("every", 2), rel("state"), rel("root"), rel("signed"), rel("with", 1), rel("ML-DSA-87,")]} mode="light" y={170} accent={{ "ML-DSA-87.": "ok" }} />
        <Panel mode="light" x={460} y={340} w={1000} at={rel("state") - 4} title={`Anchor · qorva-l2 batch 0`} meta={blk(b0.height)}>
          <Row mode="light" at={rel("root")} done={rel("root") + 8} label="State root" value="0x060c5751…b4e93b35" />
          <Row mode="light" at={rel("signed")} done={rel("ML-DSA-87,")} label="Signature" value="ML-DSA-87 · FIPS 204" strong />
          <Row mode="light" at={rel("post-quantum") - 6} done={rel("signature.")} label="Checked by" value="x/multilayer · precompile 0x0A01" />
        </Panel>
        <Meta mode="light" at={rel("signature.")} style={{ position: "absolute", left: 0, right: 0, top: 800, textAlign: "center" }}>tx {short(b0.hash)} · {day(b0.time)} {utc(b0.time)}</Meta>
      </Shot>
    </>
  );
};

/** The turn: the lattice traces its path and locks into the logo. */
export const Turn: React.FC = () => {
  const { rel } = useCue("turn");
  const s2 = rel("Every") - 6;
  return (
    <>
      <Shot from={0} to={s2} mode="light">
        <Line text="Qorva makes that somebody anyone." at={rel("Qorva")} times={[rel("Qorva"), rel("makes"), rel("that"), rel("somebody"), rel("anyone.")]} mode="light" y={250} size={72} />
        <Lattice x={960} y={660} size={260} mode="light" at={rel("Qorva") - 4} />
      </Shot>
      <Shot from={s2} mode="dark">
        <Lattice x={960} y={420} size={300} mode="dark" at={s2 - 30} trace={s2 + 2} traceDur={20} anchorTone="ok" logoAlpha />
        <Wordmark x="center" y={600} size={72} mode="dark" at={rel("Every") + 6} icon={false} />
        <Line text="Every rollup re-executed. Every root proven." at={rel("Every")} times={[rel("Every"), rel("rollup"), rel("re-executed."), rel("Every", 1), rel("root"), rel("proven.")]} mode="dark" y={770} size={50} accent={{ "proven.": "ok" }} />
      </Shot>
    </>
  );
};
