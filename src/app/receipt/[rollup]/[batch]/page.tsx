import { SiteFooter, SiteHeader } from "../../../../components/chrome";
import { ReceiptView } from "../../../../components/receipt/receipt-view";

export async function generateMetadata({ params }: { params: Promise<{ rollup: string; batch: string }> }) {
  const { rollup, batch } = await params;
  return { title: `Receipt · ${rollup} batch ${batch} · Qorva` };
}

export default async function ReceiptPage({ params }: { params: Promise<{ rollup: string; batch: string }> }) {
  const { rollup, batch } = await params;
  return (
    <>
      <SiteHeader />
      <ReceiptView rollupId={decodeURIComponent(rollup)} batchIndex={Number(batch)} />
      <SiteFooter />
    </>
  );
}
