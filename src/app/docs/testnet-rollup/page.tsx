import { A, C, Callout, DocArticle, H2, OL, P, Pre, Table, UL } from "../../../components/docs/prose";

export const metadata = { title: "qorva-l2 testnet rollup" };

export default function TestnetDoc() {
  return (
    <DocArticle
      href="/docs/testnet-rollup"
      lead={
        <>
          <strong>
            qorva-l2 is Qorva&apos;s own qledger-v1 rollup on the testnet, and it does not exist on chain yet: the operator
            account is not funded, so there are no transactions to show.
          </strong>{" "}
          The code path is written end to end in <C>src/lib/testnet-sequencer.ts</C>, and <C>EVIDENCE.md</C> lists every
          requirement as pending until it runs.
        </>
      }
    >
      <Callout tone="warn" title="Status on 2026-11-30">
        <p>
          <C>GET /api/testnet</C> returned <C>configured: false</C>, <C>watcherConfigured: false</C> and{" "}
          <C>rollup.exists: false</C>. <C>EVIDENCE.md</C> (generated at chain height 11,037,040) says &quot;qorva-l2: not created
          yet&quot; and every section reads &quot;pending, not yet run&quot;. Nothing on this page has happened on chain.
        </p>
      </Callout>

      <H2 id="flow">What the code does, once funded</H2>
      <P>
        The flow follows the official Build Before Q-Day workshop 4. Every action is a real testnet transaction signed
        hybrid (secp256k1 + ML-DSA-87), and the operator&apos;s first transaction registers its ML-DSA-87 key with a proof of
        possession.
      </P>
      <Table
        head={["Action", "What it sends"]}
        mono={[0]}
        minWidth={600}
        rows={[
          ["setup", "Create the rollup (qledger-v1, based sequencing) and bond the batch submitter."],
          ["deposit", "Deposit QOR from L1 to L2 account A or B (at least 1 QOR)."],
          ["transfer / withdraw", "Post an ML-DSA-44-signed L2 transaction to the rollup inbox."],
          ["batch", <>Rebuild the parent ledger with Replay, plan with <C>planQledgerBatch</C>, and <C>submitBatch</C> with <C>anchor: &quot;require&quot;</C> (an ML-DSA-87 creator anchor). Refuses if its own replay shows any divergence or skip.</>],
          ["claim", <>After the challenge window, pay a withdrawal on L1 with <C>executeWithdrawal</C> and a Merkle proof.</>],
          ["cheat", "Fault-injection drill: submit one unanchored batch whose state root has one bit flipped."],
          ["challenge", <>A second account (<C>QORVA_WATCHER_MNEMONIC</C>) rebuilds the batch from chain with <C>rebuildBatchContext</C>, proves fraud locally with <C>checkQledgerFraud</C>, and only then sends <C>challengeBatch</C>.</>],
          ["kem-register / sealed-post / kem-open", "Register ML-KEM-1024 keys, post a batch manifest sealed to them, and read it back (kem-open is read-only)."],
        ]}
      />
      <P>
        Live <C>x/rdk</C> parameters on 2026-11-30: rollup stake 10,000 QOR (1% burned), submitter bond 1,000 QOR, minimum
        deposit 1 QOR, challenge window 3,600 s, post fee 10 uqor per byte. <C>npm run qorva:operator</C> computes the
        operator&apos;s need as stake + bond + about 54 QOR for deposits and fees, about 11,054 QOR. The watchtower needs at
        least 2 QOR (5 recommended).
      </P>

      <H2 id="run">Running it</H2>
      <Pre label="from the repository root">{`npm run qorva:operator -- --new   # testnet-only key into .env.local (mode 600, never printed); prints the address
npm run qorva:watcher -- --new    # a second key for the watchtower challenge
npm run qorva:demo -- --dry-run   # the plan, live params, balances, what is still unfunded; sends nothing
npm run qorva:demo                # the full run, resumable (--until <step> to stop early)
npm run qorva:evidence            # regenerate EVIDENCE.md from the transaction log, re-checked against the chain`}</Pre>
      <P>
        The demo&apos;s steps, in order: setup, deposits, transfers, withdraw, batch, finality (waits out the one-hour challenge
        window), claim, receipt, kem-register, sealed-post, kem-open, cheat, challenge. Steps already done are skipped. The
        console view <A href="/console?view=testnet">/console?view=testnet</A> drives the same library through{" "}
        <C>POST /api/testnet</C>, which only answers on localhost (<A href="/docs/api#testnet">HTTP API</A>).
      </P>

      <H2 id="keys">Where its keys live</H2>
      <UL>
        <li>
          The operator mnemonic (or private key) in <C>.env.local</C>, git-ignored, mode 600 when the script writes it.
        </li>
        <li>
          Two L2 ML-DSA-44 seeds and the transaction log in <C>.qorva/testnet-qorva-l2.json</C> (folder mode 700, file mode
          600). These L2 accounts are custodial demo accounts: the server signs for them.
        </li>
      </UL>

      <H2 id="sandbox">Not to be confused with the local sandbox</H2>
      <P>
        <A href="/console?view=sequencer">/console?view=sequencer</A> is a different thing: an in-memory qledger-v1 ledger
        (<C>src/lib/qorva-appchain-node.ts</C>, JSON-RPC at <C>/api/appchain/rpc</C>) that <strong>never posts to x/rdk</strong>.
      </P>
      <OL>
        <li>Its &quot;L1 heights&quot; are a local counter starting at 10,815,600, and all state is lost on restart.</li>
        <li>Its demo accounts come from fixed seeds; its ML-DSA-87 and ML-KEM keys are generated per process.</li>
        <li>
          Its one live call: <C>qorva_produceAnchoredBatch</C> sends the batch&apos;s ML-DSA-87 anchor signature to precompile{" "}
          <C>0x0A01</C> by <C>eth_call</C> and records <C>verified</C>, <C>rejected</C>, <C>unreachable</C> or{" "}
          <C>not-checked</C>. That proves the signature is valid for the supplied key, not that the key is registered to
          anyone.
        </li>
      </OL>
    </DocArticle>
  );
}
