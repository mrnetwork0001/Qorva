import React from "react";
import { Img, staticFile } from "remotion";
import { Badge, K, Lattice, Line, Meta, Panel, Row, Shot, Tile, Wordmark, ease } from "../ui/kit";
import { Browser, markOf } from "../ui/Footage";
import { Settle, TX, blk, day, n, short, uqor, useCue, utc } from "./common";
import alert from "../../data/alert.json";
const ALERT = alert as { sentAt: string; severity: string; title: string; body: string };

const fr = TX.challenge_bergwacht.fraud!;
const sync = (clip: string, mark: string, atLocal: number, shotStart: number) => ({ hold: shotStart, startFrom: Math.max(0, markOf(clip, mark) - (atLocal - shotStart)) });

/** QoreX: connect; claim a withdrawal (Exits, live); a challenge upheld on chain; seal a message (Inbox, live). */
export const Wallet: React.FC = () => {
  const { rel, f } = useCue("wallet");
  const s2 = rel("Claim") - 6, s3 = rel("Challenge") - 6, s4 = rel("Or") - 6;
  const icon = ease(f, 0, 20);
  return (
    <>
      <Shot from={0} to={s2} mode="light">
        <div style={{ position: "absolute", left: 960 - 80, top: 190, opacity: icon, transform: `scale(${0.9 + 0.1 * icon})` }}>
          <Tile src="brand/qorex.png" size={160} mode="light" />
        </div>
        <Line text="Connect QoreX. Act on what Qorva proves." at={rel("Connect")} times={[rel("Connect"), rel("QoreX,"), rel("act"), rel("on"), rel("what"), rel("Qorva"), rel("proves.")]} mode="light" y={440} />
        <Meta mode="light" at={rel("users")} style={{ position: "absolute", left: 0, right: 0, top: 560, textAlign: "center" }}>QoreX 1.2.6 on Android · extension 0.4.6 · signs rollup posts, withdrawals and challenges</Meta>
      </Shot>
      <Shot from={s2} to={s3} mode="dark">
        <Line text="Claim a withdrawal with its Merkle proof." at={rel("Claim")} times={[rel("Claim"), rel("a"), rel("withdrawal"), rel("with"), rel("its"), rel("Merkle"), rel("proof.")]} mode="dark" y={46} size={50} />
        <Settle at={s2}>
          <Browser name="exits" url="qorva.dev/console?view=exits" width={1380} left={270} top={140} {...sync("exits", "exits.result", s2 + 26, s2)} />
        </Settle>
      </Shot>
      <Shot from={s3} to={s4} mode="light">
        <Line text="Challenge a bad batch." at={rel("Challenge")} times={[rel("Challenge"), rel("a", 1), rel("bad"), rel("batch.")]} mode="light" y={150} size={64} />
        <Panel mode="light" x={460} y={320} w={1000} at={rel("Challenge") + 2} title={`Upheld on chain · ${fr.rollup_id} batch ${fr.batch_index}`} meta={blk(TX.challenge_bergwacht.height)}>
          <Row mode="light" at={rel("Challenge") + 8} done={rel("bad")} label="Fraud proof, checked by the chain" value="MsgChallengeBatch" />
          <Row mode="light" at={rel("a", 1)} done={rel("batch.")} label="Sequencer slashed" value={`${n(uqor(fr.slashed))} QOR`} strong />
          <Row mode="light" at={rel("bad")} done={rel("batch.") + 6} label="Paid to the challenger" value={`${n(uqor(fr.challenger_reward))} QOR`} />
        </Panel>
        <Meta mode="light" at={rel("batch.")} style={{ position: "absolute", left: 460, top: 690 }}>a real challenge by another watcher, {day(TX.challenge_bergwacht.time)} {utc(TX.challenge_bergwacht.time)} · Qorva builds the same message for QoreX</Meta>
      </Shot>
      <Shot from={s4} mode="dark">
        <Line text="Seal a message only its recipient can open." at={rel("seal")} times={[rel("seal"), rel("a", 2), rel("message"), rel("only"), rel("its", 1), rel("recipient"), rel("can"), rel("open.")]} mode="dark" y={46} size={50} />
        <Settle at={s4}>
          <Browser name="inbox" url="qorva.dev/console?view=inbox" width={1380} left={270} top={140} {...sync("inbox", "inbox.sealed", rel("open."), s4)} />
        </Settle>
      </Shot>
    </>
  );
};


/** Proof: qorva-l2's own batch and claims; the drill's alert on Telegram; the QoreX-signed sealed message. */
export const Proof: React.FC = () => {
  const { rel } = useCue("proof");
  const s2 = rel("Qorva's") - 6, s3 = rel("When") - 6, s4 = rel("And", 1) - 6, s5 = rel("which") - 6;
  const b0 = TX.l2_batch0, ca = TX.l2_claim_a, cb = TX.l2_claim_b, sl = TX.qorex_sealed, dc = TX.drill_challenge;
  const sent = ALERT.sentAt;
  const lag = Math.round((Date.parse(sent) - Date.parse(dc.time)) / 1000);
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Line text="All of it runs on chain." at={rel("All")} times={[rel("All"), rel("of"), rel("it"), rel("runs"), rel("on"), rel("chain.")]} mode="dark" y={440} size={80} />
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="Qorva's own rollup, qorva-l2." at={rel("Qorva's")} times={[rel("Qorva's"), rel("own"), rel("rollup"), rel("rollup") + 8]} mode="light" y={150} size={64} />
        <Panel mode="light" x={410} y={320} w={1100} at={rel("rollup")} title="qorva-l2 · QoreChain testnet" meta="read back from the chain">
          <Row mode="light" at={rel("anchored")} done={rel("ML-DSA-87")} label="Batch 0 anchored with ML-DSA-87" value={blk(b0.height)} strong />
          <Row mode="light" at={rel("paid")} done={rel("paid") + 8} label={`Withdrawal paid · ${uqor(ca.withdrawal!.amount)} QOR`} value={blk(ca.height)} />
          <Row mode="light" at={rel("both")} done={rel("withdrawals.")} label={`Withdrawal paid · ${uqor(cb.withdrawal!.amount)} QOR`} value={blk(cb.height)} />
        </Panel>
      </Shot>
      <Shot from={s3} to={s4} mode="dark">
        <Line text="Qorva's alert, ten seconds later." at={rel("Qorva's", 1)} times={[rel("Qorva's", 1), rel("alert"), rel("ten"), rel("seconds"), rel("later.")]} mode="dark" y={150} size={64} />
        <Panel mode="dark" x={410} y={310} w={1100} at={rel("caught,")} title={ALERT.title} meta={`${ALERT.severity} · Telegram`}>
          <div style={{ fontSize: 21, lineHeight: 1.45, color: K.gray, padding: "6px 0 14px" }}>{ALERT.body.replace(/qor1[0-9a-z]{38}/, (m) => short(m, 10, 6))}</div>
          <Row mode="dark" at={rel("caught,")} done={rel("caught,") + 6} label="Challenge upheld on chain" value={`${dc.time.slice(11, 19)} UTC · ${blk(dc.height)}`} />
          <Row mode="dark" at={rel("reached")} done={rel("Telegram")} label="Alert sent to Telegram" value={`${sent.slice(11, 19)} UTC · +${lag} s`} strong />
        </Panel>
      </Shot>
      <Shot from={s4} to={s5} mode="light">
        <Line text="QoreX signed it, from a phone." at={rel("QoreX")} times={[rel("QoreX"), rel("signed"), rel("signed") + 6, rel("from"), rel("a", 1), rel("phone,")]} mode="light" y={46} size={50} />
        <Browser name="tx_sealed" url={`explore.qore.network/tx/${short(sl.hash)}`} width={1380} left={270} top={140} hold={s4} startFrom={0} light />
      </Shot>
      <Shot from={s5} mode="dark">
        <Line text="It opened only with the right key." at={rel("which")} times={[rel("which"), rel("opened"), rel("only"), rel("with", 1), rel("the"), rel("right"), rel("key.")]} mode="dark" y={150} size={64} />
        <Panel mode="dark" x={410} y={310} w={1100} at={rel("which")} title={`Sealed message · ${day(sl.time)} ${utc(sl.time)}`} meta={blk(sl.height)}>
          <Row mode="dark" at={rel("opened") - 4} done={rel("opened") + 4} label="Sealed to two ML-KEM-1024 keys" value={`${n(sl.dataBytes!)} bytes`} />
          <Row mode="dark" at={rel("only")} done={rel("only") + 6} label="Signed in QoreX, Android" value={short(sl.hash)} />
          <Row mode="dark" at={rel("right") - 4} done={rel("key.")} label="Opened in the browser, with the recipient's key" value="decrypted" strong />
        </Panel>
        <Badge label="qorva inbox" value="opened · right key only" tone="ok" at={rel("key.") + 2} x="center" y={720} size={38} />
      </Shot>
    </>
  );
};

/** What makes Qorva different. */
export const Unique: React.FC = () => {
  const { rel } = useCue("unique");
  const s2 = rel("It") - 6, s3 = rel("A") - 6, s4 = rel("And") - 6;
  const b0 = TX.l2_batch0;
  return (
    <>
      <Shot from={0} to={s2} mode="light">
        <Line text="What makes Qorva different?" at={rel("What")} times={[rel("What"), rel("makes"), rel("Qorva"), rel("different?")]} mode="light" y={440} size={80} />
      </Shot>
      <Shot from={s2} to={s3} mode="dark">
        <Line text="It never trusts the sequencer." at={rel("It")} times={[rel("It"), rel("never"), rel("trusts"), rel("the"), rel("sequencer.")]} mode="dark" y={170} size={64} />
        <Panel mode="dark" x={460} y={350} w={1000} at={rel("It")} title="Where Qorva reads from">
          <Row mode="dark" at={rel("never")} done={rel("never") + 6} label="L1 inbox: posts and deposits" value="QoreChain" />
          <Row mode="dark" at={rel("trusts")} done={rel("trusts") + 6} label="Batches, roots and anchors" value="QoreChain" />
          <Row mode="dark" at={rel("sequencer.") - 4} done={rel("sequencer.") + 4} state="no" label="The sequencer's word" value="never asked" strong />
        </Panel>
      </Shot>
      <Shot from={s3} to={s4} mode="light">
        <Line text="A root counts only if its inbox hash matches." at={rel("A")} times={[rel("A"), rel("root"), rel("counts"), rel("only"), rel("if"), rel("its"), rel("inbox"), rel("hash"), rel("matches.")]} mode="light" y={150} size={60} accent={{ "matches.": "ok" }} />
        <Panel mode="light" x={410} y={320} w={1100} at={rel("root")} title="qorva-l2 · batch 0" meta={`replayed ${day(b0.time)}`}>
          <Row mode="light" at={rel("inbox")} done={rel("matches.")} label="Inbox range (0,5] against its dataHash" value="ok" strong />
          <Row mode="light" at={rel("root") + 4} done={rel("counts")} label="Root settled on chain" value="0x060c5751…b4e93b35" />
          <Row mode="light" at={rel("counts")} done={rel("hash")} label="Root re-executed by Qorva" value="0x060c5751…b4e93b35" />
        </Panel>
      </Shot>
      <Shot from={s4} mode="dark">
        <Line text="Every result links to the chain." at={rel("every")} times={[rel("every"), rel("result"), rel("links"), rel("to"), rel("the", 1), rel("chain,")]} mode="dark" y={46} size={50} />
        <Browser name="tx_batch0" url={`explore.qore.network/tx/${short(b0.hash)}`} width={1380} left={270} top={140} hold={s4} startFrom={0} />
      </Shot>
    </>
  );
};

/** What's next. */
export const Next: React.FC = () => {
  const { rel } = useCue("next");
  const s2 = rel("Light-client") - 6;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Line text="Next is mainnet." at={rel("Next")} times={[rel("Next"), rel("is"), rel("mainnet.")]} mode="dark" y={440} size={80} />
      </Shot>
      <Shot from={s2} mode="light">
        <Panel mode="light" x={410} y={300} w={1100} at={s2 + 2} title="Next · for mainnet">
          <Row mode="light" at={rel("Light-client")} state="none" label="Light-client reads, instead of one provider" />
          <Row mode="light" at={rel("Rollups")} state="none" label="Rollups beyond qledger-v1" />
          <Row mode="light" at={rel("watchtower")} state="none" label="A watchtower that challenges on its own" strong />
        </Panel>
      </Shot>
    </>
  );
};

/** Close: the lattice traces and locks into the logo. */
export const Close: React.FC = () => {
  const { rel, f } = useCue("close");
  const q = ease(f, rel("proven.") + 20, 16);
  return (
    <Shot from={0} mode="dark">
      <Lattice x={960} y={360} size={230} mode="dark" at={-10} trace={2} traceDur={18} anchorTone="ok" logoAlpha />
      <Wordmark x="center" y={520} size={66} mode="dark" at={rel("Qorva.")} icon={false} />
      <Line text="Every rollup re-executed. Every root proven." at={rel("Every")} times={[rel("Every"), rel("rollup"), rel("re-executed."), rel("Every", 1), rel("root"), rel("proven.")]} mode="dark" y={660} size={46} accent={{ "proven.": "ok" }} />
      <Meta mode="dark" at={rel("proven.") + 10} style={{ position: "absolute", left: 0, right: 0, top: 760, textAlign: "center", fontSize: 26, color: K.ink }}>qorva.dev</Meta>
      <div style={{ position: "absolute", left: 0, right: 0, top: 900, display: "flex", justifyContent: "center", alignItems: "center", gap: 22, opacity: q }}>
        <Img src={staticFile("brand/qorechain-logo-white.png")} style={{ height: 26, width: "auto", opacity: 0.85 }} />
        <span style={{ fontFamily: "inherit", fontSize: 19, color: K.gray }}>Developer Fest · Build Before Q-Day · Protocol Builders</span>
      </div>
    </Shot>
  );
};
