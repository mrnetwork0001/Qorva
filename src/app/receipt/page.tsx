import { SiteFooter, SiteHeader } from "../../components/chrome";
import { ReceiptView } from "../../components/receipt/receipt-view";

export const metadata = { title: "Verify a settlement receipt · Qorva" };

export default function ReceiptIndex() {
  return (
    <>
      <SiteHeader />
      <ReceiptView />
      <SiteFooter />
    </>
  );
}
