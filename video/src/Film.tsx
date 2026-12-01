import React from "react";
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile } from "remotion";
import { T, scene, wordAt } from "./timing";
import { K } from "./ui/kit";
import { clamp } from "./ui/motion";
import { Open, Problem, QoreChain, Turn } from "./scenes/A";
import { How, Replay, Verify, Watch } from "./scenes/B";
import { Close, Next, Proof, Unique, Wallet } from "./scenes/C";

const SCENES: Record<string, React.FC> = {
  open: Open, problem: Problem, qorechain: QoreChain, turn: Turn, how: How, replay: Replay, verify: Verify,
  watch: Watch, wallet: Wallet, proof: Proof, unique: Unique, next: Next, close: Close,
};

// Music sits under the voice: ducked while a line is spoken, faded in and out.
const LINES = T.scenes.flatMap((s) => s.lines.map((l) => [l.startFrame, l.words[l.words.length - 1].end] as const));
const DUCK: number[] = (() => {
  const v = new Array<number>(T.totalFrames + 1).fill(0);
  for (let f = 0; f <= T.totalFrames; f++) {
    let d = 0;
    for (const [a, b] of LINES) d = Math.max(d, interpolate(f, [a - 10, a, b, b + 14], [0, 1, 1, 0], clamp));
    v[f] = d;
  }
  return v;
})();
const musicVolume = (f: number) => {
  const end = T.totalFrames;
  const fadeIn = interpolate(f, [0, 20], [0, 1], clamp);
  const fadeOut = interpolate(f, [end - 60, end], [1, 0], clamp);
  return (0.6 - 0.42 * DUCK[Math.min(end, Math.max(0, f))]) * fadeIn * fadeOut;
};

interface Fx { file: string; at: number; vol: number }
/** Every effect has a visible cause on screen: a flip, a stamp, a row ticking, the mark locking. */
function effects(): Fx[] {
  const sc = (id: string) => scene(id).from;
  const w = (id: string, word: string, n = 0) => wordAt(id, word, n);
  const flips = (at: number) => [0, 6, 12].map((d) => ({ file: "tick", at: at + d, vol: 0.3 - d * 0.006 }));
  const fx: Fx[] = [
    { file: "ping", at: w("open", "rollup,") + 20, vol: 0.35 },
    { file: "glitch", at: w("open", "false"), vol: 0.45 },
    { file: "denied", at: w("open", "block") + 2, vol: 0.25 },
    { file: "click", at: w("open", "proved"), vol: 0.35 },
    { file: "seal", at: w("open", "slashed"), vol: 0.5 },
    { file: "denied", at: w("open", "slashed") + 6, vol: 0.28 },
    ...flips(w("problem", "forty-nine") - 6),
    ...flips(w("problem", "four") - 6),
    ...[0, 1, 2, 3, 4].map((i) => ({ file: "pop", at: w("qorechain", "main") + i * 5, vol: 0.22 })),
    { file: "click", at: w("qorechain", "hash."), vol: 0.35 },
    { file: "seal", at: w("qorechain", "ML-DSA-87,"), vol: 0.45 },
    { file: "riser", at: sc("turn") + w("turn", "Every") - sc("turn") - 80, vol: 0.3 },
    { file: "seal", at: w("turn", "Every") + 16, vol: 0.55 },
    { file: "impact", at: w("turn", "Every") + 14, vol: 0.32 },
    ...["straight", "committed,", "rules,", "root."].map((x) => ({ file: "click", at: w("how", x), vol: 0.3 })),
    ...["browser,", "terminal,", "CI."].map((x) => ({ file: "pop", at: w("how", x) - 2, vol: 0.28 })),
    ...flips(w("replay", "four") - 6),
    ...flips(w("replay", "Zero") - 4),
    { file: "chime", at: w("replay", "diverged.") + 4, vol: 0.32 },
    { file: "denied", at: w("verify", "five") + 4, vol: 0.28 },
    { file: "seal", at: w("verify", "fail."), vol: 0.5 },
    { file: "ping", at: w("watch", "Telegram") + 26, vol: 0.4 },
    { file: "typing", at: w("watch", "Rollup") + 4, vol: 0.2 },
    { file: "click", at: w("wallet", "Connect") + 2, vol: 0.35 },
    ...["bad", "batch."].map((x) => ({ file: "click", at: w("wallet", x), vol: 0.3 })),
    ...["ML-DSA-87", "paid", "withdrawals."].map((x) => ({ file: "click", at: w("proof", x), vol: 0.3 })),
    { file: "ping", at: w("proof", "Telegram"), vol: 0.4 },
    { file: "seal", at: w("proof", "key.") + 2, vol: 0.5 },
    { file: "chime", at: w("proof", "key.") + 8, vol: 0.28 },
    { file: "denied", at: w("unique", "sequencer.") + 4, vol: 0.24 },
    { file: "chime", at: w("unique", "matches."), vol: 0.3 },
    ...["Light-client", "Rollups", "watchtower"].map((x) => ({ file: "pop", at: w("next", x) - 2, vol: 0.28 })),
    { file: "seal", at: sc("close") + 20, vol: 0.5 },
  ];
  return fx.filter((x) => x.at >= 0 && x.at < T.totalFrames);
}

export const Film: React.FC = () => (
  <AbsoluteFill style={{ background: K.black }}>
    {T.scenes.map((s) => {
      const S = SCENES[s.id];
      return S ? (
        <Sequence key={s.id} from={s.from} durationInFrames={s.durationInFrames} name={s.id}>
          <S />
        </Sequence>
      ) : null;
    })}
    <Audio src={staticFile("audio/music.mp3")} volume={musicVolume} />
    {T.scenes.flatMap((s) => s.lines).map((l, i) => (
      <Sequence key={`vo${i}`} from={l.startFrame} durationInFrames={l.durationFrames} name={`vo ${l.text.slice(0, 18)}`}>
        <Audio src={staticFile(l.file)} volume={1} />
      </Sequence>
    ))}
    {effects().map((x, i) => (
      <Sequence key={`fx${i}`} from={x.at} durationInFrames={150} name={`fx ${x.file}`}>
        <Audio src={staticFile(`audio/sfx/${x.file}.mp3`)} volume={x.vol} />
      </Sequence>
    ))}
  </AbsoluteFill>
);
