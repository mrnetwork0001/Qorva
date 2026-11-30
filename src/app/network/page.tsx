import { SiteFooter, SiteHeader } from "../../components/chrome";
import { NetworkBoard } from "../../components/network/network-board";

export const metadata = {
  title: "Network health · every QoreChain rollup, re-executed · Qorva",
  description:
    "Qorva continuously replays every qledger-v1 rollup on QoreChain testnet and shows how many settled batches each one reproduces, with live README badges.",
};

export default function NetworkPage() {
  return (
    <>
      <SiteHeader />
      <NetworkBoard />
      <SiteFooter />
    </>
  );
}
