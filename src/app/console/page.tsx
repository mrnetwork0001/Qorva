import { Suspense } from "react";
import { Console } from "../../components/console/console";

export const metadata = {
  title: "Console · Qorva",
};

export default function ConsolePage() {
  return (
    <Suspense fallback={null}>
      <Console />
    </Suspense>
  );
}
