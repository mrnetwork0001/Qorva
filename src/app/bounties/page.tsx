import { SiteFooter, SiteHeader } from "../../components/chrome";
import { BountyBoard } from "../../components/bounties/bounty-board";

export const metadata = {
  title: "Bounties · slashes and rewards on QoreChain testnet · Qorva",
  description:
    "Every fraud challenge QoreChain testnet upheld: which rollup and batch, the slashed 1,000 QOR bond, the challenger's reward, the burn, and a leaderboard of bounty hunters, read straight from chain events.",
};

export default function BountiesPage() {
  return (
    <>
      <SiteHeader />
      <BountyBoard />
      <SiteFooter />
    </>
  );
}
