/**
 * npm run qorva:demo [-- --dry-run] [-- --until <step>]
 *
 * One-command, resumable runbook for every on-chain step the judges ask to see
 * "shown with real diana transactions". It calls the same library the console
 * uses (src/lib/testnet-sequencer.ts), in order:
 *
 *   setup → deposits → transfers → withdraw → batch → finality (polls the 1 h
 *   challenge window) → claim → receipt (build + verify, read-only) → kem-register
 *   → sealed-post → kem-open (read-only) → cheat → challenge
 *
 * Every step that is already done (per .qorva/testnet-<rollup>.json and the chain)
 * is skipped, so it can be re-run after an interruption. Each transaction is printed
 * with its hash and explorer link.
 *
 *   --dry-run        print the plan, what is done, balances and estimated QOR; send nothing
 *   --until <step>   stop after <step>
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { createRdkClient, signerFromEnv, uqorToQor } from "@qorechain/rdk";
import { loadEnvLocal } from "./_env";

loadEnvLocal();
const lib = await import("../src/lib/testnet-sequencer");

const EXPLORER = "https://explore.qore.network/tx/";
const rdk = createRdkClient({ network: "testnet" });
const rest = rdk.rest;
const c = {
  b: (s: string) => `\x1b[1m${s}\x1b[0m`,
  g: (s: string) => `\x1b[32m${s}\x1b[0m`,
  r: (s: string) => `\x1b[31m${s}\x1b[0m`,
  y: (s: string) => `\x1b[33m${s}\x1b[0m`,
  d: (s: string) => `\x1b[2m${s}\x1b[0m`,
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ args
const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const untilIdx = argv.indexOf("--until");
const until = untilIdx >= 0 ? argv[untilIdx + 1] : undefined;
if (argv.includes("--help") || argv.includes("-h")) {
  console.log("usage: npm run qorva:demo -- [--dry-run] [--until <step>]");
  process.exit(0);
}

// ------------------------------------------------------------------ steps
type Payer = "operator" | "watcher" | "none";
interface Step {
  id: string;
  title: string;
  payer: Payer;
  /** Estimated QOR leaving the payer's account (fees from measured diana medians, rounded up). */
  estQor: number;
  note?: string;
}

const STEPS: Step[] = [
  { id: "setup", title: "Create rollup (qledger-v1, based) + bond submitter", payer: "operator", estQor: 11_000.6, note: "10,000 stake (1% = 100 burned, rest stays staked) + 1,000 bond + fees; first tx also registers the ML-DSA-87 key" },
  { id: "deposits", title: "Deposit 3 QOR to L2 A and 1 QOR to L2 B", payer: "operator", estQor: 4.6 },
  { id: "transfers", title: "L2 transfer A → B 0.5 QOR (ML-DSA-44 signed)", payer: "operator", estQor: 0.3 },
  { id: "withdraw", title: "L2 withdrawals A 0.3 + B 0.2 QOR to the operator", payer: "operator", estQor: 0.6 },
  { id: "batch", title: "Submit batch, anchored with ML-DSA-87", payer: "operator", estQor: 0.6 },
  { id: "finality", title: "Wait for the batch to finalize (challenge window ~1 h)", payer: "none", estQor: 0 },
  { id: "claim", title: "Claim both withdrawals on L1 (Merkle proofs)", payer: "operator", estQor: 0.6, note: "+0.5 QOR comes back to the operator" },
  { id: "receipt", title: "Build + verify the settlement receipt (read-only)", payer: "none", estQor: 0 },
  { id: "kem-register", title: "Register ML-KEM-1024 keys (operator + watchtower)", payer: "operator", estQor: 0.6, note: "watchtower pays ~0.3 for its own key" },
  { id: "sealed-post", title: "Post a batch manifest sealed with ML-KEM-1024", payer: "operator", estQor: 0.4 },
  { id: "kem-open", title: "Read the sealed post back and open it (read-only)", payer: "none", estQor: 0 },
  { id: "cheat", title: "FAULT-INJECTION DRILL: batch with a wrong state root", payer: "operator", estQor: 0.8, note: "puts the 1,000 QOR bond at stake; it is slashed by the next step" },
  { id: "challenge", title: "Watchtower challenge (second account)", payer: "watcher", estQor: 0.8, note: "no challenge bond is escrowed on qledger-v1; the watchtower receives 500 QOR" },
];
const ids = STEPS.map((s) => s.id);
if (until && !ids.includes(until)) {
  console.error(`--until must be one of: ${ids.join(", ")}`);
  process.exit(1);
}
const plan = until ? STEPS.slice(0, ids.indexOf(until) + 1) : STEPS;

// ------------------------------------------------------------------ chain/state helpers
const rollupId = (process.env.QORVA_ROLLUP_ID || "qorva-l2").trim();
const stateExists = existsSync(path.join(process.cwd(), ".qorva", `testnet-${rollupId}.json`));

async function addressOf(env: Record<string, string | undefined>) {
  const signer = await signerFromEnv(env);
  if (!signer) return null;
  return (await signer.getAccounts())[0].address;
}

function printRecords(records: Array<{ label: string; hash: string; height: number; ok: boolean }>) {
  for (const r of records) {
    console.log(`  ${r.ok ? c.g("ok") : c.r("refused")}  ${r.label}`);
    console.log(`      ${c.d(`block ${r.height}  ${EXPLORER}${r.hash}?network=testnet`)}`);
  }
}
function printReport(lines: string[]) {
  for (const l of lines) console.log(`  ${c.d("·")} ${l}`);
}

type Summary = ReturnType<typeof lib.readStateSummary>;
const logHas = (s: Summary, action: string, re: RegExp) => s.log.some((r) => r.ok && r.action === action && re.test(r.label));
const demoBatch = (s: Summary) => (s.demo.batch?.note !== undefined ? Number(s.demo.batch.note) : undefined);

async function isDone(step: Step, s: Summary | null): Promise<boolean> {
  if (!s) return false;
  if (s.demo[step.id]) return true;
  switch (step.id) {
    case "setup": {
      const r = await rest.getRollup(rollupId).catch(() => null);
      if (!r) return false;
      const [params, bond] = await Promise.all([rest.getParams(), rest.getSubmitterBond(rollupId, r.creator).catch(() => ({ amount: "0" }))]);
      return BigInt(bond.amount) >= BigInt(params.minSubmitterBond ?? "1000000000");
    }
    case "deposits":
      return logHas(s, "deposit", /account A$/) && logHas(s, "deposit", /account B$/);
    case "transfers":
      return s.log.some((r) => r.ok && r.action === "transfer" && !/^Drill/.test(r.label));
    case "withdraw":
      return logHas(s, "withdraw", /^L2 A withdraws/) && logHas(s, "withdraw", /^L2 B withdraws/);
    case "claim": {
      const bi = demoBatch(s);
      const ws = bi !== undefined ? s.withdrawals[String(bi)] : undefined;
      return Boolean(ws?.length && ws.every((w) => w.claimedTx));
    }
    default:
      return false;
  }
}

// ------------------------------------------------------------------ dry run
if (dryRun) {
  console.log(c.b(`Qorva testnet runbook — DRY RUN (nothing is signed or sent)`));
  console.log(c.d(`rollup ${rollupId} on ${lib.CHAIN_ID}; state file ${stateExists ? "present" : "not created yet"}\n`));
  const opEnv = { QORE_MNEMONIC: process.env.QORE_MNEMONIC, QORE_OPERATOR_PRIVATE_KEY_HEX: process.env.QORE_OPERATOR_PRIVATE_KEY_HEX };
  const [op, watcher, params, height, rollup] = await Promise.all([
    addressOf(opEnv),
    process.env.QORVA_WATCHER_MNEMONIC ? addressOf({ QORE_MNEMONIC: process.env.QORVA_WATCHER_MNEMONIC }) : Promise.resolve(null),
    rest.getParams(),
    rest.getLatestHeight(),
    rest.getRollup(rollupId).catch(() => null),
  ]);
  const opBal = op ? BigInt(await rest.getBalance(op)) : null;
  const wBal = watcher ? BigInt(await rest.getBalance(watcher)) : null;
  console.log(`chain height     ${height}`);
  console.log(`live params      stake ${uqorToQor(params.minStakeForRollup)} QOR, bond ${uqorToQor(params.minSubmitterBond ?? "1000000000")} QOR, window ${params.defaultChallengeWindow} s, ${params.postedDataFeePerByte ?? 0} uqor/posted byte`);
  console.log(`operator         ${op ? `${op}  ${uqorToQor(opBal!)} QOR` : c.y("MISSING — set QORE_MNEMONIC in .env.local (npm run qorva:operator -- --new)")}`);
  console.log(`watchtower       ${watcher ? `${watcher}  ${uqorToQor(wBal!)} QOR` : c.y("MISSING — set QORVA_WATCHER_MNEMONIC in .env.local (npm run qorva:watcher -- --new)")}`);
  console.log(`rollup on chain  ${rollup ? `${rollup.status.replace("ROLLUP_STATUS_", "").toLowerCase()} (creator ${rollup.creator})` : "not created yet"}\n`);

  const summary = stateExists ? lib.readStateSummary() : null;
  let opNeed = 0;
  let wNeed = 0;
  console.log(c.b("Plan"));
  for (const [i, st] of plan.entries()) {
    const done = await isDone(st, summary);
    if (!done) {
      if (st.payer === "operator") opNeed += st.estQor;
      if (st.payer === "watcher") wNeed += st.estQor;
    }
    const cost = st.estQor ? `~${st.estQor.toLocaleString("en-US")} QOR (${st.payer})` : "free";
    console.log(`  ${String(i + 1).padStart(2)}. ${(done ? c.g("done ") : c.y("todo ")) + st.id.padEnd(13)} ${st.title}  ${c.d(cost)}`);
    if (st.note && !done) console.log(`      ${c.d(st.note)}`);
  }
  if (plan.some((p) => p.id === "kem-register") && watcher) wNeed += 0.3;
  if (plan.some((p) => p.id === "challenge")) wNeed += 0.1; // first-tx ML-DSA-87 registration
  console.log(`\nStill needed   operator ~${opNeed.toLocaleString("en-US", { maximumFractionDigits: 1 })} QOR, watchtower ~${wNeed.toFixed(1)} QOR (send 2+; the drill refuses to start below 2)`);
  const missing: string[] = [];
  if (!op) missing.push("operator key (QORE_MNEMONIC)");
  else if (opBal! < BigInt(Math.ceil(opNeed * 1e6))) missing.push(`operator funds (has ${uqorToQor(opBal!)} QOR)`);
  if (plan.some((p) => p.id === "cheat" || p.id === "challenge")) {
    if (!watcher) missing.push("watchtower key (QORVA_WATCHER_MNEMONIC)");
    else if (wBal! < 2_000_000n) missing.push(`watchtower funds (has ${uqorToQor(wBal!)} QOR)`);
  }
  console.log(missing.length ? c.y(`Blocked on: ${missing.join("; ")}.`) : c.g("Ready: run without --dry-run."));
  console.log(c.d("After the drill the operator bond is slashed: re-bond 1,000 QOR (setup) before batching again."));
  process.exit(0);
}

// ------------------------------------------------------------------ real run
if (!lib.isConfigured()) {
  console.error(c.r("No operator key: set QORE_MNEMONIC in .env.local (npm run qorva:operator -- --new), fund it, then re-run."));
  console.error(c.d("Use --dry-run to see the plan and what each step costs."));
  process.exit(1);
}
const addrs = await lib.resolveAddresses();
console.log(c.b(`Qorva testnet runbook — rollup ${rollupId}, operator ${addrs.operator}${addrs.watcher ? `, watchtower ${addrs.watcher}` : ""}`));

async function run(step: Step) {
  const s = lib.readStateSummary();
  if (await isDone(step, s)) {
    console.log(`${c.g("✓")} ${step.id.padEnd(13)} ${c.d("already done")}`);
    return;
  }
  console.log(`\n${c.b(`▶ ${step.id}`)}  ${step.title}`);
  const act = async (input: Parameters<typeof lib.runAction>[0]) => {
    const out = await lib.runAction(input);
    printRecords(out.records);
    printReport(out.report);
    return out;
  };

  switch (step.id) {
    case "setup":
      await act({ action: "setup" });
      lib.markDemoStep("setup");
      break;
    case "deposits":
      if (!logHas(s, "deposit", /account A$/)) await act({ action: "deposit", account: "A", amountQor: "3" });
      if (!logHas(lib.readStateSummary(), "deposit", /account B$/)) await act({ action: "deposit", account: "B", amountQor: "1" });
      lib.markDemoStep("deposits");
      break;
    case "transfers":
      await act({ action: "transfer", account: "A", to: "B", amountQor: "0.5" });
      lib.markDemoStep("transfers");
      break;
    case "withdraw":
      if (!logHas(s, "withdraw", /^L2 A withdraws/)) await act({ action: "withdraw", account: "A", amountQor: "0.3" });
      if (!logHas(lib.readStateSummary(), "withdraw", /^L2 B withdraws/)) await act({ action: "withdraw", account: "B", amountQor: "0.2" });
      lib.markDemoStep("withdraw");
      break;
    case "batch": {
      const h0 = await rest.getLatestHeight();
      while ((await rest.getLatestHeight()) < h0 + 2) await sleep(1500);
      const out = await act({ action: "batch" });
      lib.markDemoStep("batch", String(out.data?.batchIndex));
      break;
    }
    case "finality": {
      const bi = demoBatch(s);
      if (bi === undefined) throw new Error("No runbook batch recorded: run the batch step first.");
      const window = Number((await rest.getRollup(rollupId)).challengeWindowSec ?? (await rest.getParams()).defaultChallengeWindow);
      for (;;) {
        const b = await rest.getBatch(rollupId, bi);
        if (String(b.status).toUpperCase().includes("FINAL")) break;
        const left = b.submittedTime ? b.submittedTime + window - Math.floor(Date.now() / 1000) : null;
        process.stdout.write(`\r  batch ${bi} is ${b.status}${left !== null ? `; ~${Math.max(0, Math.ceil(left / 60))} min left in the challenge window` : ""}   `);
        await sleep(30_000);
      }
      console.log(`\n  ${c.g("final")}: batch ${bi}`);
      lib.markDemoStep("finality", String(bi));
      break;
    }
    case "claim": {
      const bi = demoBatch(s);
      if (bi === undefined) throw new Error("No runbook batch recorded.");
      for (;;) {
        const ws = lib.readStateSummary().withdrawals[String(bi)] ?? [];
        if (!ws.length) throw new Error(`Batch ${bi} committed no withdrawals.`);
        if (ws.every((w) => w.claimedTx)) break;
        await act({ action: "claim", batchIndex: bi });
      }
      lib.markDemoStep("claim");
      break;
    }
    case "receipt": {
      const bi = demoBatch(s);
      if (bi === undefined) throw new Error("No runbook batch recorded.");
      const { receipt, verification, forgedRejected, file } = await lib.settlementReceipt(bi);
      console.log(`  receipt for batch ${bi}: root ${receipt.stateRoot.slice(0, 24)}…, ${receipt.algorithm} by ${receipt.creator}  ${c.d(`(${file})`)}`);
      console.log(`  verified against the chain: ${verification.valid ? c.g("VALID") : c.r("NOT VALID")} (${verification.mode})`);
      for (const [k, ok] of Object.entries(verification.checks)) console.log(`    ${ok ? c.g("✓") : c.r("✗")} ${k}`);
      console.log(`  same receipt with one hex digit of the root changed: ${forgedRejected ? c.g("NOT VALID (rejected)") : c.r("VALID — should not happen")}`);
      if (!verification.valid || !forgedRejected) throw new Error(`Receipt check failed${verification.reason ? `: ${verification.reason}` : ""}.`);
      lib.markDemoStep("receipt", String(bi));
      break;
    }
    case "kem-register":
      await act({ action: "kem-register" });
      lib.markDemoStep("kem-register");
      break;
    case "sealed-post":
      await act({ action: "sealed-post" });
      lib.markDemoStep("sealed-post");
      break;
    case "kem-open": {
      const out = await act({ action: "kem-open" });
      if (!out.data?.ok) throw new Error("The sealed post did not open correctly for its recipients.");
      lib.markDemoStep("kem-open");
      break;
    }
    case "cheat":
      if (!lib.isWatcherConfigured()) throw new Error("Configure and fund the watchtower before the drill (npm run qorva:watcher -- --new).");
      await act({ action: "cheat" });
      lib.markDemoStep("cheat");
      break;
    case "challenge":
      await act({ action: "challenge" });
      lib.markDemoStep("challenge");
      break;
  }
}

try {
  for (const step of plan) await run(step);
  console.log(`\n${c.g("Runbook complete")}${until ? ` (until ${until})` : ""}. Generate the evidence file with  npm run qorva:evidence`);
  if (!until || until === "challenge") {
    console.log(c.d("The operator bond was slashed by the drill: run setup (re-bond) before batching the rolled-back entries."));
  }
} catch (e) {
  console.error(`\n${c.r("stopped")}: ${e instanceof Error ? e.message : String(e)}`);
  console.error(c.d("Fix the cause and re-run: finished steps are skipped."));
  process.exit(1);
}
