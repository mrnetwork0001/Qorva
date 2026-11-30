import { A, C, H2, LegalPage, P, UL } from "../../components/legal/legal";

export const metadata = { title: "Risk & Testnet Disclaimer · Qorva" };

export default function DisclaimerPage() {
  return (
    <LegalPage
      href="/disclaimer"
      title="Risk & Testnet Disclaimer"
      summary={
        <>
          Qorva runs on QoreChain&apos;s testnet, where tokens have no value. Its checks tell you what the chain&apos;s public
          data said when they ran; they are not an audit, a guarantee or advice. Post-quantum cryptography lowers one kind of
          risk; it does not make software risk-free.
        </>
      }
    >
      <H2 id="testnet">1. Testnet only</H2>
      <P>
        Qorva reads and, when its operator enables it, writes to <C>qorechain-diana</C>, QoreChain&apos;s public testnet.
        Testnet QOR has no monetary value, testnet state can be reset or pruned, and testnet software changes without
        notice. Nothing on this site is an offer of, or an invitation to buy, any token or financial product.
      </P>

      <H2 id="results">2. What a result means</H2>
      <UL>
        <li>
          <strong className="text-fg">Replay &quot;MATCH&quot;:</strong> re-executing the rollup&apos;s posted inbox with
          qledger-v1 produced the same state root the rollup settled, and the inbox range hashed to the batch&apos;s
          committed <C>dataHash</C>, using data read from the testnet&apos;s public endpoints at that time.
        </li>
        <li>
          <strong className="text-fg">Receipt &quot;VALID&quot;:</strong> the receipt&apos;s fields were reproduced from live
          chain state and its ML-DSA-87 signature verified under the key the chain holds for the rollup&apos;s creator.
        </li>
        <li>
          <strong className="text-fg">Grades, scores and badges:</strong> summaries of measured checks. A check that could
          not be read is shown as unknown and earns nothing; it is never counted as a pass.
        </li>
      </UL>
      <P>
        None of these is a security audit of a rollup, its operator or its code, and none is an endorsement. Results can be
        wrong if a data source is wrong, incomplete or unavailable, and they can change after they are computed.
      </P>

      <H2 id="pqc">3. About the post-quantum claims</H2>
      <P>
        Qorva uses NIST&apos;s standardised algorithms through QoreChain&apos;s SDKs: ML-DSA (FIPS 204) for signatures and
        ML-KEM (FIPS 203) for key encapsulation, alongside classical cryptography in hybrid modes. These are designed to
        resist attacks by future quantum computers. That does not protect against bugs, key theft, misconfiguration or
        flaws not yet discovered, and Qorva&apos;s own code has not been professionally audited. See{" "}
        <A href="https://csrc.nist.gov/pubs/fips/204/final">FIPS 204</A> and{" "}
        <A href="https://csrc.nist.gov/pubs/fips/203/final">FIPS 203</A>.
      </P>

      <H2 id="not-advice">4. Not advice</H2>
      <P>
        Nothing on this site is financial, investment, legal, tax or security advice. Make your own decisions and get
        professional advice where you need it.
      </P>

      <H2 id="independent">5. Independent project</H2>
      <P>
        Qorva is an independent project built for the QoreChain Developer Fest &quot;Build Before Q-Day&quot;. It is not
        operated by the QoreChain Association, and nothing here should be read as a statement on its behalf. Rollups shown
        on Qorva belong to their own creators.
      </P>

      <H2 id="more">6. More detail</H2>
      <P>
        What is real, local and not yet run is listed in <C>LIMITS.md</C>, and the full threat model in{" "}
        <C>THREAT_MODEL.md</C>, both in the repository. The terms that govern use of the service are in the{" "}
        <A href="/terms">Terms of Use</A>.
      </P>
    </LegalPage>
  );
}
