import { A, C, H2, LegalPage, P, UL, V } from "../../components/legal/legal";

export const metadata = { title: "Terms of Use · Qorva" };

export default function TermsPage() {
  return (
    <LegalPage
      href="/terms"
      title="Terms of Use"
      summary={
        <>
          Qorva is free, read-only developer tooling for the QoreChain <strong>testnet</strong>. There are no accounts and
          we never hold your funds or keys. Results are checks against public chain data at one moment, not an audit or a
          guarantee. Use it fairly, do not attack it, and do not use it to mislead people about a rollup.
        </>
      }
    >
      <H2 id="who">1. Who we are and what these terms cover</H2>
      <P>
        These terms govern your use of the hosted Qorva service: the website, the console at <C>/console</C>, the network
        board at <C>/network</C>, settlement receipt pages, badges at <C>/badge/…</C> and the HTTP endpoints under{" "}
        <C>/api</C> (together, &quot;the Service&quot;). The Service is operated by <V k="operator" /> (&quot;we&quot;, &quot;us&quot;).
        By using the Service you agree to these terms. If you do not agree, do not use it.
      </P>
      <P>
        The Qorva source code is licensed separately under the Apache License 2.0. That licence, not these terms, governs
        what you may do with the code itself, including running your own copy. These terms only cover the Service we host.
      </P>

      <H2 id="what">2. What the Service is, and is not</H2>
      <UL>
        <li>
          <strong className="text-fg">Read-only tooling.</strong> The Service reads public data from QoreChain&apos;s testnet
          (<C>qorechain-diana</C>) and re-executes or verifies it: replays of qledger-v1 rollups, a batch debugger, settlement
          receipt checks, a PQC hygiene score, a watchtower audit and badges.
        </li>
        <li>
          <strong className="text-fg">Testnet only.</strong> Testnet QOR has no monetary value. Nothing in the Service is a
          mainnet product.
        </li>
        <li>
          <strong className="text-fg">No accounts, no custody.</strong> You do not sign up, and the hosted Service never
          asks for, receives or stores your private keys, seed phrase or funds. Connecting the QoreX wallet is optional; Qorva
          builds unsigned transactions you asked for, and you review and sign them in QoreX. You are responsible for what
          you sign and for keeping any key file you download (for example an ML-KEM-1024 seed) safe.
        </li>
        <li>
          <strong className="text-fg">Not an audit, not advice.</strong> A &quot;MATCH&quot;, &quot;VALID&quot;, grade or badge
          describes what the Service computed from the data it read at that time. It is not a security audit, a
          certification, an endorsement of a rollup, or financial, legal or investment advice.
        </li>
      </UL>

      <H2 id="use">3. Acceptable use</H2>
      <P>You agree not to:</P>
      <UL>
        <li>attack, overload or probe the Service, or try to get around its limits or access controls;</li>
        <li>send automated traffic at a volume that degrades it for others (we may rate-limit or block traffic that does);</li>
        <li>
          present a Qorva result, receipt page or badge as something it is not, alter one, or use it to mislead people about
          a rollup&apos;s state or safety;
        </li>
        <li>use the Service to break the law or to harm others;</li>
        <li>
          run fault-injection drills (for example a deliberately wrong batch) against a rollup that is not yours. Challenging
          a fraudulent batch through QoreChain&apos;s own fraud-proof mechanism is the chain&apos;s intended use and is not
          restricted by these terms.
        </li>
      </UL>

      <H2 id="self-hosting">4. Running your own copy</H2>
      <P>
        If you run Qorva yourself, you are the operator of that copy and these terms do not apply to it. Keys you place in{" "}
        <C>.env.local</C> (for example <C>QORE_MNEMONIC</C>) and the files Qorva writes under <C>.qorva/</C> stay on your
        machine and are your responsibility. The control endpoint <C>POST /api/testnet</C> only answers requests made from
        the console on the same machine; do not expose it publicly.
      </P>

      <H2 id="third-parties">5. Third-party services</H2>
      <P>
        The Service depends on QoreChain&apos;s public testnet endpoints (<C>api-testnet.qore.host</C>,{" "}
        <C>rpc-testnet.qore.host</C>, <C>evm-testnet.qore.host</C>) and links to sites we do not control, such as the
        QoreChain explorer at <A href="https://dashboard.qorechain.io">dashboard.qorechain.io</A>. We are not responsible
        for their availability, accuracy or terms. If a third-party source returns wrong or incomplete data, a Qorva result
        built from it can be wrong too; the Service labels what it could not measure as unknown rather than guessing.
      </P>

      <H2 id="badges">6. Badges, receipts and caching</H2>
      <P>
        Badges and receipt pages are generated from chain data and may be cached for a short time (badges up to 5 minutes).
        They can change as new batches settle or the chain&apos;s data changes. You may embed a Qorva badge for your own
        rollup in your own README or site, linked to its Qorva page, without altering it.
      </P>

      <H2 id="ip">7. Names and marks</H2>
      <P>
        &quot;Qorva&quot; and its mark identify this project. QoreChain, QoreX and other names belong to their respective
        owners. Qorva is an independent project built for the QoreChain Developer Fest; it is not operated by, and these
        terms do not imply endorsement by, the QoreChain Association.
      </P>

      <H2 id="availability">8. Availability and changes</H2>
      <P>
        We may change, pause or stop the Service, or any part of it, at any time and without notice. We may update these
        terms; the version and effective date at the top of this page change when we do, and continuing to use the Service
        after that means you accept the update.
      </P>

      <H2 id="warranty">9. No warranty</H2>
      <P>
        The Service is provided &quot;as is&quot; and &quot;as available&quot;, without warranties of any kind, express or
        implied, including fitness for a particular purpose, accuracy and non-infringement. Qorva has not had a professional
        security audit; see the <A href="/security">security page</A> and the threat model in the repository.
      </P>

      <H2 id="liability">10. Limitation of liability</H2>
      <P>
        To the fullest extent the law allows, we are not liable for any indirect, incidental, special, consequential or
        punitive damages, or for any loss of funds, data, profits or reputation, arising from your use of the Service or
        reliance on its results. Because the Service is free and testnet-only, our total liability for any claim is limited
        to zero, or to the lowest amount the applicable law permits. Nothing in these terms limits liability that cannot be
        limited by law.
      </P>

      <H2 id="law">11. Governing law</H2>
      <P>
        These terms are governed by the laws of <V k="jurisdiction" />, and the courts of <V k="jurisdiction" /> have
        jurisdiction over any dispute, except where the law of your place of residence gives you rights that cannot be
        waived.
      </P>

      <H2 id="contact">12. Contact</H2>
      <P>
        Questions about these terms: <V k="contactEmail" />. Security reports: see{" "}
        <A href="/security">Security &amp; Disclosure</A>.
      </P>
    </LegalPage>
  );
}
