import { promises as fs } from "node:fs";
import path from "node:path";
import { createRdkClient } from "@qorechain/rdk";
import { REPLAY_CHAIN_ID, type RestLike } from "./replay-engine";
import { eventAttrs, fraudUpheldEvents } from "./watchtower";
import { explorerTx } from "./explorer";

/**
 * Qorva Bounties: every fraud challenge QoreChain upheld on testnet, read from the
 * chain's own `rdk_fraud_upheld` events (one indexed query across all rollups, with a
 * per-rollup fallback through `fraudUpheldEvents`). Nothing here is estimated: amounts
 * are the event's `slashed` / `challenger_reward` / `burned` attributes, the fee is
 * the one the challenge transaction paid, the time is its block time.
 */

export interface UpheldChallenge {
  tx: string;
  height: number;
  /** Block time (ISO), null when the node did not return it. */
  time: string | null;
  rollupId: string;
  batchIndex: number;
  submitter: string;
  challenger: string;
  /** uqor, integer strings. */
  slashedUqor: string;
  rewardUqor: string;
  burnedUqor: string;
  /** Fee the challenger paid for the challenge transaction (uqor), null if unknown. */
  feeUqor: string | null;
  /** The challenger slashed its own bond (reward is then a net loss of the burned half). */
  selfChallenge: boolean;
  explorerUrl: string;
}

export interface ChallengerRow {
  challenger: string;
  wins: number;
  rewardUqor: string;
  feesUqor: string;
  /** reward − fees (uqor; negative for a self-challenge is not netted here, see selfChallenges). */
  netUqor: string;
  slashedUqor: string;
  rollups: string[];
  selfChallenges: number;
  firstAt: string | null;
  lastAt: string | null;
  lastTx: string;
  /** This deployment's own bounty hunter (from its state file), if it is that account. */
  isQorvaHunter: boolean;
}

export interface RollupRow {
  rollupId: string;
  upheld: number;
  slashedUqor: string;
  submitters: string[];
  lastAt: string | null;
}

export interface BountyTotals {
  challenges: number;
  challengers: number;
  rollups: number;
  submittersSlashed: number;
  slashedUqor: string;
  rewardUqor: string;
  burnedUqor: string;
  feesUqor: string;
}

export interface HunterStatus {
  address: string | null;
  mode: "dry-run" | "live" | null;
  lastCycleAt: string | null;
  lastCycle: Record<string, unknown> | null;
  sent: number;
}

export interface BountyBoard {
  chainId: string;
  generatedAt: string;
  ms: number;
  /** How the events were found. */
  source: "indexed-query" | "per-rollup";
  query: string;
  challenges: UpheldChallenge[];
  leaderboard: ChallengerRow[];
  rollups: RollupRow[];
  totals: BountyTotals;
}

export interface BountyBoardResponse {
  board: BountyBoard | null;
  ageMs: number | null;
  stale: boolean;
  refreshing: boolean;
  source: "memory" | "disk" | null;
  lastError: string | null;
  hunter: HunterStatus | null;
}

/* ------------------------------------------------------------------------ */

const TTL_MS = 2 * 60_000;
const BOARD_FILE = path.join(process.cwd(), ".qorva", "bounties.json");
const QUERY = "rdk_fraud_upheld.rollup_id EXISTS";

interface State {
  board: BountyBoard | null;
  source: "memory" | "disk" | null;
  loaded: boolean;
  inflight: Promise<BountyBoard> | null;
  lastError: string | null;
}
const G = globalThis as unknown as { __qorvaBounties?: State };
const S: State = (G.__qorvaBounties ??= { board: null, source: null, loaded: false, inflight: null, lastError: null });

type RawTx = {
  txhash?: string;
  height?: string | number;
  timestamp?: string;
  code?: number;
  tx?: { auth_info?: { fee?: { amount?: Array<{ denom?: string; amount?: string }> } } };
  events?: Array<{ type: string; attributes?: Array<{ key: string; value?: string }> }>;
};

/** "1000000000uqor" → "1000000000"; anything unparsable → "0". */
export function uqorOf(v: string | undefined | null): string {
  const m = String(v ?? "").trim().match(/^(\d+)(uqor)?$/);
  return m ? m[1] : "0";
}

function feeOf(t: RawTx): string | null {
  const coins = t.tx?.auth_info?.fee?.amount;
  if (Array.isArray(coins)) {
    const c = coins.find((x) => (x.denom ?? "uqor") === "uqor");
    if (c?.amount) return uqorOf(c.amount);
  }
  const fee = eventAttrs(t.events, "tx");
  return fee?.fee ? uqorOf(fee.fee) : null;
}

/** Every upheld challenge in a list of raw tx responses (one tx may carry several messages). */
export function upheldFromTxs(txs: RawTx[]): UpheldChallenge[] {
  const out: UpheldChallenge[] = [];
  const seen = new Set<string>();
  for (const t of txs) {
    if (Number(t.code ?? 0) !== 0) continue;
    const hash = String(t.txhash ?? "").toUpperCase();
    const fee = feeOf(t);
    const upheld = (t.events ?? []).filter((e) => e.type === "rdk_fraud_upheld");
    upheld.forEach((ev, i) => {
      const a = eventAttrs([ev], "rdk_fraud_upheld")!;
      const key = `${hash}#${a.msg_index ?? i}#${a.rollup_id}#${a.batch_index}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        tx: hash,
        height: Number(t.height ?? 0),
        time: t.timestamp ? new Date(t.timestamp).toISOString() : null,
        rollupId: a.rollup_id ?? "",
        batchIndex: Number(a.batch_index ?? -1),
        submitter: a.submitter ?? "",
        challenger: a.challenger ?? "",
        slashedUqor: uqorOf(a.slashed),
        rewardUqor: uqorOf(a.challenger_reward),
        burnedUqor: uqorOf(a.burned),
        // The fee is per transaction: attribute it to the first upheld message only.
        feeUqor: i === 0 ? fee : "0",
        selfChallenge: !!a.challenger && a.challenger === a.submitter,
        explorerUrl: explorerTx(hash),
      });
    });
  }
  return out.sort((a, b) => b.height - a.height || a.tx.localeCompare(b.tx));
}

const big = (s: string | null | undefined) => BigInt(s || "0");
const sum = (xs: Array<string | null>) => xs.reduce((a, x) => a + big(x), 0n).toString();

export function buildBoard(
  challenges: UpheldChallenge[],
  meta: { source: BountyBoard["source"]; ms: number; hunterAddress?: string | null }
): BountyBoard {
  const byChallenger = new Map<string, UpheldChallenge[]>();
  const byRollup = new Map<string, UpheldChallenge[]>();
  for (const c of challenges) {
    byChallenger.set(c.challenger, [...(byChallenger.get(c.challenger) ?? []), c]);
    byRollup.set(c.rollupId, [...(byRollup.get(c.rollupId) ?? []), c]);
  }
  const leaderboard: ChallengerRow[] = [...byChallenger].map(([challenger, cs]) => {
    const asc = [...cs].sort((a, b) => a.height - b.height);
    const reward = sum(cs.map((c) => c.rewardUqor));
    const fees = sum(cs.map((c) => c.feeUqor));
    return {
      challenger,
      wins: cs.length,
      rewardUqor: reward,
      feesUqor: fees,
      netUqor: (big(reward) - big(fees)).toString(),
      slashedUqor: sum(cs.map((c) => c.slashedUqor)),
      rollups: [...new Set(cs.map((c) => c.rollupId))].sort(),
      selfChallenges: cs.filter((c) => c.selfChallenge).length,
      firstAt: asc[0]?.time ?? null,
      lastAt: asc[asc.length - 1]?.time ?? null,
      lastTx: asc[asc.length - 1]?.tx ?? "",
      isQorvaHunter: !!meta.hunterAddress && meta.hunterAddress === challenger,
    };
  });
  leaderboard.sort((a, b) => {
    const d = big(b.rewardUqor) - big(a.rewardUqor);
    if (d !== 0n) return d > 0n ? 1 : -1;
    return b.wins - a.wins || (a.firstAt ?? "").localeCompare(b.firstAt ?? "");
  });
  const rollups: RollupRow[] = [...byRollup]
    .map(([rollupId, cs]) => ({
      rollupId,
      upheld: cs.length,
      slashedUqor: sum(cs.map((c) => c.slashedUqor)),
      submitters: [...new Set(cs.map((c) => c.submitter))],
      lastAt: [...cs].sort((a, b) => b.height - a.height)[0]?.time ?? null,
    }))
    .sort((a, b) => b.upheld - a.upheld || a.rollupId.localeCompare(b.rollupId));

  return {
    chainId: REPLAY_CHAIN_ID,
    generatedAt: new Date().toISOString(),
    ms: meta.ms,
    source: meta.source,
    query: meta.source === "indexed-query" ? QUERY : "rdk_fraud_upheld.rollup_id='<id>' for every registered rollup",
    challenges,
    leaderboard,
    rollups,
    totals: {
      challenges: challenges.length,
      challengers: byChallenger.size,
      rollups: byRollup.size,
      submittersSlashed: new Set(challenges.map((c) => c.submitter)).size,
      slashedUqor: sum(challenges.map((c) => c.slashedUqor)),
      rewardUqor: sum(challenges.map((c) => c.rewardUqor)),
      burnedUqor: sum(challenges.map((c) => c.burnedUqor)),
      feesUqor: sum(challenges.map((c) => c.feeUqor)),
    },
  };
}

/**
 * Read every upheld challenge on the chain. One indexed query (`EXISTS`) finds them on
 * every rollup, including ones since stopped; if the node refuses it, fall back to the
 * watchtower's per-rollup reader over every registered rollup.
 */
export async function fetchUpheldChallenges(
  rest: RestLike
): Promise<{ challenges: UpheldChallenge[]; source: BountyBoard["source"] }> {
  // The testnet API rate-limits bursts (HTTP 429), most often right after a restart when every
  // board sweeps at once. Retry the one indexed query before falling back.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const txs = (await rest.searchTxs(QUERY, { maxPages: 1000 })) as unknown as RawTx[];
      return { challenges: upheldFromTxs(txs), source: "indexed-query" };
    } catch {
      if (attempt < 2) await new Promise((r) => setTimeout(r, 2_000 * (attempt + 1) ** 2));
    }
  }
  {
    const views = await rest.listRollups();
    const all: UpheldChallenge[] = [];
    for (const v of views) {
      // A read that fails must fail the whole board: an unreadable rollup is not a rollup with
      // no challenges, and the page must never show "0, verified" for "could not read".
      const evs = await fraudUpheldEvents(rest, v.rollupId).catch((e: unknown) => {
        throw new Error(`Could not read upheld challenges for ${v.rollupId}: ${e instanceof Error ? e.message : String(e)}`);
      });
      for (const e of evs) {
        const hash = e.tx.toUpperCase();
        all.push({
          tx: hash,
          height: e.height,
          time: null,
          rollupId: v.rollupId,
          batchIndex: Number(e.batchIndex),
          submitter: e.submitter,
          challenger: e.challenger,
          slashedUqor: uqorOf(e.slashed),
          rewardUqor: uqorOf(e.challengerReward),
          burnedUqor: uqorOf(e.burned),
          feeUqor: null,
          selfChallenge: e.challenger === e.submitter,
          explorerUrl: explorerTx(hash),
        });
      }
    }
    return { challenges: all.sort((a, b) => b.height - a.height), source: "per-rollup" };
  }
}

/* ------------------------------------------------------------------------ */
/* The bounty hunter's public status (its state file holds no secrets)      */
/* ------------------------------------------------------------------------ */

export function hunterDataDir() {
  return path.resolve(process.env.HUNTER_DATA_DIR || path.join(process.cwd(), ".qorva", "hunter"));
}

export async function readHunterStatus(): Promise<HunterStatus | null> {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(hunterDataDir(), "state.json"), "utf8")) as {
      address?: string | null;
      mode?: "dry-run" | "live";
      lastCycle?: Record<string, unknown> & { at?: string };
      sends?: Array<{ status?: string }>;
    };
    return {
      address: raw.address ?? null,
      mode: raw.mode ?? null,
      lastCycleAt: raw.lastCycle?.at ?? null,
      lastCycle: raw.lastCycle ?? null,
      sent: (raw.sends ?? []).filter((s) => s.status === "sent").length,
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------ */
/* Cache                                                                    */
/* ------------------------------------------------------------------------ */

async function loadFromDisk() {
  if (S.loaded) return;
  S.loaded = true;
  try {
    const raw = JSON.parse(await fs.readFile(BOARD_FILE, "utf8")) as BountyBoard;
    if (raw && Array.isArray(raw.challenges) && raw.generatedAt && !S.board) {
      // Links are derived from the hash, so a board saved before an explorer change still links right.
      raw.challenges = raw.challenges.map((c) => ({ ...c, explorerUrl: explorerTx(c.tx) }));
      S.board = raw;
      S.source = "disk";
    }
  } catch {
    /* nothing persisted yet */
  }
}

async function saveToDisk(board: BountyBoard) {
  try {
    await fs.mkdir(path.dirname(BOARD_FILE), { recursive: true });
    const tmp = `${BOARD_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(board, null, 2));
    await fs.rename(tmp, BOARD_FILE);
  } catch (e) {
    console.warn("[bounties] could not persist board:", e instanceof Error ? e.message : e);
  }
}

function refresh(): Promise<BountyBoard> {
  if (!S.inflight) {
    S.inflight = (async () => {
      const t0 = Date.now();
      const rest = createRdkClient({ network: "testnet" }).rest;
      const [{ challenges, source }, hunter] = await Promise.all([fetchUpheldChallenges(rest), readHunterStatus()]);
      return buildBoard(challenges, { source, ms: Date.now() - t0, hunterAddress: hunter?.address });
    })()
      .then(async (board) => {
        S.board = board;
        S.source = "memory";
        S.lastError = null;
        await saveToDisk(board);
        return board;
      })
      .catch((e) => {
        S.lastError = e instanceof Error ? e.message : String(e);
        throw e;
      })
      .finally(() => {
        S.inflight = null;
      });
  }
  return S.inflight;
}

/** The bounty board, stale-while-revalidate (2 min). `fresh` waits for a new read. */
export async function getBountyBoard(opts: { fresh?: boolean } = {}): Promise<BountyBoardResponse> {
  await loadFromDisk();
  if (opts.fresh || !S.board) await refresh();
  else if (Date.now() - new Date(S.board.generatedAt).getTime() > TTL_MS) refresh().catch(() => {});
  const age = S.board ? Date.now() - new Date(S.board.generatedAt).getTime() : null;
  return {
    board: S.board,
    ageMs: age,
    stale: age === null || age > TTL_MS,
    refreshing: !!S.inflight,
    source: S.source,
    lastError: S.lastError,
    hunter: await readHunterStatus(),
  };
}
