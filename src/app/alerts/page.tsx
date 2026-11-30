import { SiteFooter, SiteHeader } from "../../components/chrome";
import { AlertsView } from "../../components/alerts/alerts-view";
import { ALERT_KINDS, KIND_INFO, publicBaseUrl, telegramBotHandle } from "../../lib/alerts";

// Bot handle and public URL are read at request time, so a deployment can set them without a rebuild.
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Alerts · know when a rollup breaks · Qorva",
  description:
    "Telegram and signed-webhook alerts for QoreChain testnet rollups: replay divergence, missing ML-DSA-87 anchors, challenge windows, failing settlement receipts, quiet rollups and upheld fraud challenges.",
};

export default function AlertsPage() {
  return (
    <>
      <SiteHeader />
      <AlertsView
        botHandle={telegramBotHandle()}
        baseUrl={publicBaseUrl()}
        kinds={ALERT_KINDS.map((k) => KIND_INFO[k])}
      />
      <SiteFooter />
    </>
  );
}
