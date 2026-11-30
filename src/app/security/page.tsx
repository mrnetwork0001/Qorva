import { C, H2, LegalPage, P, UL, V } from "../../components/legal/legal";

export const metadata = { title: "Security & Disclosure · Qorva" };

export default function SecurityPage() {
  return (
    <LegalPage
      href="/security"
      title="Security & Responsible Disclosure"
      summary={
        <>
          Found a vulnerability in Qorva? Email <V k="securityEmail" /> with the details and give us time to fix it before
          you share it. If you act in good faith and follow this page, we will not pursue you for your research.
        </>
      }
    >
      <H2 id="report">1. How to report</H2>
      <P>
        Email <V k="securityEmail" />. Please include what you found, the steps to reproduce it, the affected route or file,
        and the impact you think it has. Do not include anyone else&apos;s personal data. We aim to acknowledge reports
        within 3 working days and to tell you what we will do within 14 days.
      </P>

      <H2 id="scope">2. In scope</H2>
      <UL>
        <li>The hosted Qorva website, console, receipt and badge pages, and its HTTP endpoints under <C>/api</C>.</li>
        <li>
          The Qorva source code: the replay engine, batch debugger, watchtower and fraud-proof code, testnet sequencer, the{" "}
          <C>qorva</C> CLI and its GitHub Action.
        </li>
        <li>
          Results that are wrong in a way that matters: for example a batch shown as reproduced, a receipt shown as valid or
          a check shown as passed when the chain&apos;s data says otherwise.
        </li>
      </UL>

      <H2 id="out">3. Out of scope</H2>
      <UL>
        <li>
          QoreChain itself (its nodes, SDKs, wallet and explorer). Report those to QoreChain. If you found an issue in the
          RDK through Qorva, tell us too and we will help pass it on.
        </li>
        <li>Rollups shown on Qorva; contact their creators.</li>
        <li>Denial-of-service and volume testing, social engineering, and physical attacks.</li>
        <li>Missing security headers or best-practice findings with no demonstrated impact.</li>
      </UL>

      <H2 id="rules">4. Rules for testing</H2>
      <UL>
        <li>Use only your own test data, keys and rollups. Do not access, change or delete data that is not yours.</li>
        <li>Stop as soon as you have shown the issue; do not keep or share data you came across.</li>
        <li>Give us a reasonable time to fix the issue before telling anyone else (we suggest 90 days).</li>
      </UL>

      <H2 id="harbor">5. Safe harbour</H2>
      <P>
        If you make a good-faith effort to follow this page, we consider your research authorised, we will not take legal
        action against you for it, and we will credit you when the fix ships if you would like. This does not cover
        activity that breaks the law or harms others.
      </P>

      <H2 id="known">6. Known limits</H2>
      <P>
        Qorva has not had a professional security audit. Its known risks and the mitigations in place are written up in{" "}
        <C>THREAT_MODEL.md</C> and <C>LIMITS.md</C> in the repository: for example, the testnet control endpoint only
        answers same-origin requests from the operator&apos;s own machine, and the development server binds to{" "}
        <C>127.0.0.1</C>.
      </P>
    </LegalPage>
  );
}
