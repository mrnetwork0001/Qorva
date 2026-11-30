import { A, C, Callout, DocArticle, H2, H3, P, Pre, Table, UL } from "../../../components/docs/prose";
import { ALL_ACTIONS } from "../../../lib/testnet-sequencer";

export const metadata = { title: "HTTP API" };

const ID = <C>^[a-z0-9][a-z0-9._-]{"{2,63}"}$</C>;

export default function ApiDoc() {
  return (
    <DocArticle
      href="/docs/api"
      lead={
        <>
          <strong>
            Every page in Qorva is a thin client over a handful of JSON routes under <C>/api</C>, and you can call them
            directly.
          </strong>{" "}
          There is no authentication: every route is public and reads public chain data. In production each IP gets 120 requests a minute, and 20 a minute on routes that re-execute rollups or build transactions (429 with Retry-After beyond that). The public deployment at qorva.dev holds no operator key, so nothing on it can sign.
        </>
      }
    >
      <H2 id="overview">All routes</H2>
      <Table
        head={["Route", "Method", "Purpose"]}
        mono={[0, 1]}
        minWidth={620}
        rows={[
          ["/api/replay", "GET", "Stream a replay as NDJSON."],
          ["/api/debug", "GET", "Step one batch, or list a rollup's batches."],
          ["/api/health-board", "GET", "The network health board."],
          ["/api/health-board/<id>", "GET", "One rollup's health report."],
          ["/api/pqc-hygiene", "GET", "PQC hygiene scores."],
          ["/api/receipt", "GET, POST", "Build and verify, or verify a given receipt."],
          ["/api/sentinel", "GET, POST", "Watchtower overview, dual-lane audit, identity, local demos."],
          ["/api/pulse", "GET", "Chain liveness from CometBFT /status."],
          ["/api/testnet", "GET, POST", "qorva-l2 status; POST sends testnet transactions (localhost only)."],
          ["/api/appchain/rpc", "GET, POST", "JSON-RPC 2.0 for the local sandbox sequencer."],
          ["/badge/<id>.svg | .json", "GET", "README badges (see Network board & badges)."],
        ]}
      />
      <P>
        Rollup ids are checked against {ID} by <C>/api/replay</C>, <C>/api/debug</C>, <C>/api/health-board/&lt;id&gt;</C>,{" "}
        <C>/api/pqc-hygiene</C>, <C>/api/receipt</C> and the badges; an invalid id is a 400. <C>/api/sentinel</C> does not
        apply this check. Long-running routes declare <C>maxDuration</C> 300 s (replay, debug, health board, hygiene,
        testnet), 120 s (one rollup&apos;s health) or 60 s (badges).
      </P>

      <H2 id="replay">GET /api/replay</H2>
      <Table
        head={["Param", "Meaning"]}
        mono={[0]}
        minWidth={480}
        rows={[
          ["rollup", <>Required, a rollup id.</>],
          ["max", "Batches to replay, clamped to 1 to 400; default 200."],
          ["fresh=1", "Skip the 120 s cache of finished, error-free runs (kept per rollup and max)."],
        ]}
      />
      <P>
        The response is <C>application/x-ndjson</C>, one JSON event per line, flushed as each batch is checked:
      </P>
      <Table
        head={["type", "Fields"]}
        mono={[0]}
        minWidth={600}
        rows={[
          ["start", "rollupId, executionVm, sequencing, batchCount, creator"],
          ["batch", "batchIndex, inboxStart, inboxEnd, entries, deposits, transfers, withdrawals, rejected, chainTxCount, chainStateRoot, replayedStateRoot, match, inboxVerified (true | false | null), submittedAt, accounts, ms"],
          ["skip", "batchIndex, reason"],
          ["done", "rollupId, batchesReplayed, matched, diverged, skipped, accounts (first 50: accountIdHex, balanceQor, nonce), finalStateRoot, ms"],
          ["error", "message"],
        ]}
      />
      <Pre label="example">{`curl -sN 'http://127.0.0.1:3098/api/replay?rollup=veil-pay-1&max=8' | head -2`}</Pre>

      <H2 id="debug">GET /api/debug</H2>
      <P>
        <C>?rollup=&lt;id&gt;</C> returns <C>{`{ ok, data: { rollupId, batches: [{ batchIndex, inboxStart, inboxEnd, entries, txCount, status, submittedAt }] } }`}</C>
        . Add <C>&amp;batch=&lt;n&gt;</C> (digits only) to step that batch: <C>data</C> then holds the batch&apos;s range and
        status, <C>inboxVerified</C>, the parent, step, whole-batch and chain roots with <C>parentAgrees</C> and{" "}
        <C>rootsAgree</C>, the three withdrawals roots with <C>withdrawalsRootsAgree</C>, <C>counts</C>, and{" "}
        <C>steps[]</C> (seq, l1Height, poster, kind, decoded, effect, reason, reasonLabel, reasonDetail, note, diff,
        withdrawal, rootAfter), plus <C>ms</C> and <C>cached</C>. Errors: 400 for bad input, 404 for an unknown rollup or
        batch or a non-qledger-v1 rollup, 502 otherwise.
      </P>

      <H2 id="health">GET /api/health-board</H2>
      <P>
        Returns <C>{`{ ok, board, ageMs, stale, refreshing, progress, source, lastError }`}</C>. <C>board</C> holds{" "}
        <C>chainId</C>, <C>generatedAt</C>, <C>sweepMs</C>, <C>rollups[]</C> and <C>totals</C> (rollups, qledgerRollups,
        batches, replayed, matched, diverged, skipped, inboxVerified, rollupsReproduced, rollupsDiverged, rollupsErrored,
        receiptsValid, receiptsChecked). <C>?fresh=1</C> forces a sweep and waits for it; <C>?wait=0</C> returns at once
        even if no board exists yet (then <C>board</C> is null and <C>progress</C> shows the sweep).{" "}
        <C>/api/health-board/&lt;id&gt;</C> returns <C>{`{ ok, rollup }`}</C> for one rollup (404 if it does not exist), with{" "}
        <C>?fresh=1</C> to bypass its 60 s reuse. Each report carries the verdict, counters (null when not measured),
        divergedBatches, skipReason, latestBatch, receipt, checkedAt, replayedAt, reused, replayMs and note.
      </P>

      <H2 id="hygiene">GET /api/pqc-hygiene</H2>
      <P>
        Without parameters: <C>{`{ measuredAt, ms, weights, rollups, errors }`}</C> for every rollup, sorted by score. With{" "}
        <C>?rollup=&lt;id&gt;</C>: one result, <C>{`{ rollupId, creator, executionVm, status, score, grade, unmeasured, checks[], measuredAt, ms, stale? }`}</C>
        , where each check has id, label, group, weight, earned, status, ratio, evidence, extra, why and error.{" "}
        <C>fresh=1</C> re-measures; <C>replay=0</C> skips the replay check (it then reports unknown). Results are cached
        for 10 minutes.
      </P>

      <H2 id="receipt">GET and POST /api/receipt</H2>
      <P>
        <C>GET ?rollup=&lt;id&gt;&amp;batch=&lt;n&gt;</C> builds a receipt from chain state and verifies it.{" "}
        <C>POST</C> takes a receipt as the body (bare or <C>{`{ "receipt": … }`}</C>), rejects anything that fails{" "}
        <C>receiptSchemaError</C> with a 400, and verifies it. Both return{" "}
        <C>{`{ ok, receipt, verification: { valid, mode, checks, signBytesVersion, … }, tampered: { valid, checks }, ms }`}</C>,
        or <C>{`{ ok: false, error }`}</C> with status 422 when the chain refuses (for example, no anchor).
      </P>
      <Pre label="example">{`curl -s 'http://127.0.0.1:3098/api/receipt?rollup=setoff-1&batch=113' > r.json
curl -s -X POST -H 'content-type: application/json' --data @r.json http://127.0.0.1:3098/api/receipt`}</Pre>

      <H2 id="sentinel">GET and POST /api/sentinel</H2>
      <Table
        head={["Call", "What it runs"]}
        mono={[0]}
        minWidth={620}
        rows={[
          ["GET ?action=overview [&fresh=1]", "fetchLiveSentinelOverview: network heights, PRISM (0x0C01) params, PQC policy, telemetry, cross-VM status, x/rdk params, and rollups[] with anchorStatus. Cached 15 s, one fetch in flight."],
          ["GET|POST verify-batch (rollupId, batchIndex)", "The dual-lane audit. rollupId defaults to ledgerpump; batchIndex to the latest batch, and an absent index is an error."],
          ["GET|POST inspect-identity (address)", "inspectPqcIdentityAndEvmWindow: the account's PQC key via 0x0A02, the EVM authorisation window, and a proof-of-possession check on 0x0A01."],
          ["POST qoreseal-incident", "Seals an incident report with QoreSeal to keys generated in the same request and opens it again. A local demonstration."],
          ["POST simulate-rdk", "simulateRdkRollupAndQledgerBatch: builds a rollup config from an RDK preset and a qledger batch in memory, signs its anchor with a fresh ML-DSA-87 key and checks it on 0x0A01 by eth_call, then shows checkQledgerFraud upholding a tampered root. No transaction is sent."],
        ]}
      />
      <P>Responses are <C>{`{ ok: true, data }`}</C>; an unknown action is a 400, any failure a 500 with <C>error</C>.</P>

      <H2 id="pulse">GET /api/pulse</H2>
      <P>
        Reads <C>https://rpc-testnet.qore.host/status</C> with a 6 s timeout and returns{" "}
        <C>{`{ reachable, network, height, blockTime, blockHash, appHash, catchingUp, latencyMs, source }`}</C>. On failure it
        returns <C>{`{ reachable: false, error, latencyMs, source }`}</C>, still with status 200, and never a made-up height.
      </P>

      <H2 id="testnet">GET and POST /api/testnet</H2>
      <P>
        <C>GET</C> returns the qorva-l2 status: configured, watcherConfigured, network, rollupId, live params, operator and
        watcher balances and PQC registration, what is still needed, the rollup and its batches, L2 accounts, drills and the
        transaction log. <C>?replay=1</C> re-executes the rollup first so L2 balances are current.
      </P>
      <P>
        <C>POST</C> takes <C>{`{ action, account?, to?, amountQor?, batchIndex?, withdrawalIndex?, postTx? }`}</C> and sends
        real testnet transactions signed by the operator key. Allowed actions, from the code:{" "}
        {ALL_ACTIONS.map((a, i) => (
          <span key={a}>
            {i > 0 && ", "}
            <C>{a}</C>
          </span>
        ))}
        . Returns <C>{`{ ok, records, report, data }`}</C>, or 422 with the error and the failed record.
      </P>
      <H3>Guards, in order</H3>
      <UL>
        <li>
          The <C>Host</C> header must be <C>localhost</C>, <C>127.0.0.1</C> or <C>::1</C>, unless{" "}
          <C>QORVA_ALLOW_REMOTE_CONTROL=1</C> is set (403 otherwise).
        </li>
        <li>
          An <C>Origin</C> header must be present and name the same host (403 otherwise). Browsers always send it on a POST,
          so a missing one means a script.
        </li>
        <li>
          The action must be in the list above; <C>account</C> and <C>to</C> must be <C>A</C> or <C>B</C>;{" "}
          <C>batchIndex</C> a non-negative integer; <C>postTx</C> a 64-hex hash; amounts at most 6 decimals (deposits at
          least 1 QOR). Actions run one at a time.
        </li>
      </UL>
      <Callout tone="bad" title="These guards are not authentication">
        <p>
          <C>Host</C> and <C>Origin</C> are request headers, and a non-browser client can set both. The real protection is
          the bind address: <C>npm run dev</C> listens on 127.0.0.1 only, and <C>npm start</C>
          listens on 127.0.0.1 too, behind a reverse proxy in production. Never put an operator key on a machine others can reach: the public deployment runs without one and shows qorva-l2 from its public state file (<C>npm run qorva:public-state</C>).
        </p>
      </Callout>

      <H2 id="appchain">GET and POST /api/appchain/rpc</H2>
      <P>
        JSON-RPC 2.0 for the in-memory sandbox (<A href="/docs/testnet-rollup#sandbox">local only</A>). <C>GET</C> supports{" "}
        <C>?method=qorva_getChainState</C> (the default) and <C>qorva_getMerkleWitness&amp;accountIdHex=</C>. <C>POST</C>{" "}
        supports <C>qorva_getChainState</C>, <C>qorva_createAccount</C>, <C>qorva_faucetDeposit</C>,{" "}
        <C>qorva_sendTransaction</C>, <C>qorva_initiateWithdrawal</C>, <C>qorva_produceAnchoredBatch</C>,{" "}
        <C>qorva_getMerkleWitness</C>, <C>qorva_executeDappTemplate</C> and <C>qorva_deployDapp</C>. Unknown methods return
        error <C>-32601</C>, failures <C>-32603</C>.
      </P>
      <Pre label="example">{`curl -s 127.0.0.1:3098/api/appchain/rpc -H 'content-type: application/json' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"qorva_produceAnchoredBatch"}'`}</Pre>
    </DocArticle>
  );
}
