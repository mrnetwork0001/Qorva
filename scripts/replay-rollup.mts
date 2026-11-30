// Replay a QoreChain rollup from its real L1 inbox and compare every state root.
// Usage: npm run qorva:replay -- <rollup-id>
import { replayRollup } from "../src/lib/replay-engine";

const rollupId = process.argv[2] ?? "veil-pay-1";
let failed = false;
await replayRollup(rollupId, (e) => {
  if (e.type === "start") console.log(`Replaying ${e.rollupId} (${e.executionVm}, ${e.batchCount} batches)`);
  if (e.type === "batch")
    console.log(
      `  #${String(e.batchIndex).padEnd(5)} inbox (${e.inboxStart},${e.inboxEnd}]  ${e.match ? "MATCH " : "DIVERGE"}  ` +
        `range ${e.inboxVerified === null ? "n/a" : e.inboxVerified ? "ok" : "BAD"}  ${e.replayedStateRoot.slice(0, 18)}…`
    );
  if (e.type === "skip") console.log(`  skipped: ${e.reason}`);
  if (e.type === "done") {
    console.log(`${e.matched}/${e.batchesReplayed} roots match, ${e.diverged} diverge (${(e.ms / 1000).toFixed(1)} s)`);
    failed = e.diverged > 0;
  }
});
process.exit(failed ? 1 : 0);
