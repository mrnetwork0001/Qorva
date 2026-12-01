import { A, C, H2, LegalPage, P, Table, UL, V } from "../../components/legal/legal";

export const metadata = { title: "Privacy Policy · Qorva" };

export default function PrivacyPage() {
  return (
    <LegalPage
      href="/privacy"
      title="Privacy Policy"
      summary={
        <>
          Qorva has no accounts, no cookies and no analytics. If you choose to connect your QoreX wallet, Qorva learns your
          public qor1 address and nothing else; it never sees a key, and only QoreX can sign. Your browser stores two small
          settings. Rollup ids, batch numbers, receipts and addresses you look up are used to answer your request and are not
          stored. Our hosting provider keeps standard request logs. Everything Qorva shows about rollups is public blockchain
          data.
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
            "Your public qor1 address, if you connect QoreX",
            "Your QoreX wallet, after you approve the connection",
            "Shown to you; sent to our server only to read your account's post-quantum status or to build an unsigned transaction you asked for",
            "Not stored on our server. Your browser remembers that you connected (see below) until you disconnect",
          ],
          [
            "An ML-KEM-1024 key you create in My account, or load or paste in the Inbox, to open messages sealed to you",
            "You",
            "Created or read in your browser and kept in memory only. Never uploaded. Only its public half is registered on chain, by a command you run on your own computer; Qorva never registers it",
            "Not stored by us; forgotten when you close the tab",
          ],
          [
            "Inbox messages you send",
            "Your browser seals the text with ML-KEM-1024 before anything leaves it",
            "Our server receives only the sealed envelope and your address, to build the unsigned post you sign in QoreX. It cannot read the message. Once posted, the envelope, your address as sender, every recipient's address and the message size are public on QoreChain",
            "Not stored by us; on chain the post is permanent",
          ],
          [
            "Inbox addresses you look up, and the ML-KEM key file you load to open messages",
            "You",
            "Addresses are sent to our server to find a recipient's public key or list messages to you. The key file is read in your browser, kept in memory only, and never uploaded",
            "Addresses: not stored. Key file: forgotten when you close the tab",
          ],
          [
            "Telegram alert subscriptions: your chat id, the rollups you watch, the alert kinds you mute, when you subscribed",
            "You, by messaging the Qorva bot",
            "Sending you the alerts you asked for",
            "Until you send /unwatch all or remove the bot from the group; then deleted",
          ],
          [
            "Webhook subscriptions: the URL, its signing secret, the rollup and alert kinds, when you subscribed, and delivery health (failure count, last error, last success)",
            "You, on /alerts",
            "Delivering signed alerts to your URL. Your IP address is held in memory only, to rate-limit sign-ups",
            "Until you unsubscribe with the secret; a webhook that keeps failing is paused",
          ],
          [
            "A settlement receipt you paste into /receipt",
            "You",
            "Verified against the chain and returned to you",
            "Not stored",
          ],
          [
            <span key="ls">
              Two settings: <C>qorva.sidebar</C> (<C>open</C> or <C>collapsed</C>) and <C>qorva.wallet</C> (<C>connected</C>, only
              after you connect; never your address)
            </span>,
            "Your browser",
            "Remembering your layout and that you connected QoreX. They stay in your browser's local storage and are never sent to us",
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
        <li>
          No custody: the hosted service never asks for, receives or stores private keys or seed phrases. Connecting QoreX is
          optional, and every transaction is shown to you and signed inside QoreX, not by Qorva.
        </li>
        <li>We do not sell or share personal data, and we do not build profiles of visitors.</li>
        <li>
          Qorva&apos;s pages only talk to Qorva&apos;s own server. Fonts are served by Qorva, not loaded from a third party.
          If you sign a transaction, QoreX (your wallet, not Qorva) sends it to QoreChain. Third-party sites are contacted
          only if you follow a link to them.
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
        If what we collect changes, we will update this policy before the change goes live, and the version and effective
        date at the top of this page will change. Version 1.1 added the optional QoreX connection and in-browser ML-KEM keys; version 1.2 added Telegram and webhook alerts.
      </P>
    </LegalPage>
  );
}
