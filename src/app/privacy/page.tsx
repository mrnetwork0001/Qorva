import { A, C, H2, LegalPage, P, Table, UL, V } from "../../components/legal/legal";

export const metadata = { title: "Privacy Policy · Qorva" };

export default function PrivacyPage() {
  return (
    <LegalPage
      href="/privacy"
      title="Privacy Policy"
      summary={
        <>
          Qorva has no accounts, no cookies, no analytics and no wallet connection. Your browser stores one setting (whether
          the console sidebar is open). Rollup ids, batch numbers and receipts you enter are used to answer your request and
          are not stored. Our hosting provider keeps standard request logs. Everything Qorva shows about rollups is public
          blockchain data.
        </>
      }
    >
      <H2 id="who">1. Who is responsible</H2>
      <P>
        <V k="operator" /> operates the hosted Qorva service and is responsible for the personal data described here.
        Contact: <V k="contactEmail" />. If you run your own copy of Qorva, you are responsible for that copy.
      </P>

      <H2 id="collect">2. What we handle, and why</H2>
      <Table
        head={["Data", "Where it comes from", "What we do with it", "Kept for"]}
        rows={[
          [
            "Request logs: IP address, browser user agent, page or API path, time",
            "Every request to the hosted service, recorded by our hosting provider",
            <>
              Operating, securing and debugging the service. Hosted by <V k="hostingProvider" />.
            </>,
            <V key="r" k="logRetention" />,
          ],
          [
            "Rollup ids, batch numbers and other values you type into the console or URLs",
            "You",
            "Sent from our server to QoreChain's public testnet endpoints to fetch the data you asked for, then shown to you",
            "Not stored, beyond appearing in request paths in the logs above",
          ],
          [
            "A settlement receipt you paste into /receipt",
            "You",
            "Verified against the chain and returned to you",
            "Not stored",
          ],
          [
            <span key="ls">
              The <C>qorva.sidebar</C> setting (<C>open</C> or <C>collapsed</C>)
            </span>,
            "Your browser, when you toggle the console sidebar",
            "Remembering your layout choice. It stays in your browser's local storage and is never sent to us",
            "Until you clear your browser storage",
          ],
          [
            "Public blockchain data: rollups, batches, state roots, anchors, qor1 addresses of rollup creators and submitters",
            "QoreChain testnet",
            "Re-executing and verifying rollups; cached on our server (for example the network board and hygiene scores)",
            "Replaced on each refresh",
          ],
        ]}
      />

      <H2 id="not">3. What we do not do</H2>
      <UL>
        <li>No accounts, sign-up or login.</li>
        <li>No cookies, and no advertising, analytics or tracking scripts.</li>
        <li>No wallet connection: the hosted service never asks for, receives or stores keys, seed phrases or signatures.</li>
        <li>We do not sell or share personal data, and we do not build profiles of visitors.</li>
        <li>
          Your browser only talks to Qorva&apos;s own server. Fonts are served by Qorva, not loaded from a third party.
          Third-party sites are contacted only if you follow a link to them.
        </li>
      </UL>

      <H2 id="chain">4. Blockchain data is public and permanent</H2>
      <P>
        Everything Qorva displays about rollups comes from the public QoreChain testnet, including the qor1 addresses of
        rollup creators and batch submitters. Addresses are pseudonymous, not anonymous. Anything you post to a blockchain
        yourself is public and cannot be deleted by us or anyone else; Qorva only reads it.
      </P>

      <H2 id="processors">5. Who else is involved</H2>
      <UL>
        <li>
          <strong className="text-fg">Hosting:</strong> <V k="hostingProvider" />, which runs the server and keeps the
          request logs described above.
        </li>
        <li>
          <strong className="text-fg">QoreChain testnet endpoints</strong> (<C>api-testnet.qore.host</C>,{" "}
          <C>rpc-testnet.qore.host</C>, <C>evm-testnet.qore.host</C>): our server, not your browser, sends them the rollup
          ids and batch numbers needed to answer your request. They see our server&apos;s address, not yours.
        </li>
      </UL>

      <H2 id="basis">6. Legal basis</H2>
      <P>
        Where data protection law such as the GDPR applies, we process request logs on the basis of our legitimate interest
        in running a secure and reliable service. We do not rely on consent because we do not use cookies or tracking that
        would require it.
      </P>

      <H2 id="rights">7. Your rights</H2>
      <P>
        Depending on where you live, you may have the right to access, correct or delete personal data about you, to object
        to or restrict its use, and to complain to a data protection authority. Because we keep no accounts, the only
        personal data we may hold is in request logs; write to <V k="contactEmail" /> with the approximate time of your visit
        and we will help. We will not ask for more information than we need to answer.
      </P>

      <H2 id="security">8. Security</H2>
      <P>
        The service is served over HTTPS in production. The endpoint that can sign testnet transactions only answers
        same-origin requests from the console on the operator&apos;s own machine, and its keys are never served. Details are
        in the threat model in the repository and on the <A href="/security">security page</A>.
      </P>

      <H2 id="children">9. Children</H2>
      <P>Qorva is a developer tool and is not directed at children under 16.</P>

      <H2 id="changes">10. Changes</H2>
      <P>
        If what we collect changes (for example if wallet connection is added), we will update this policy before the change
        goes live, and the version and effective date at the top of this page will change.
      </P>
    </LegalPage>
  );
}
