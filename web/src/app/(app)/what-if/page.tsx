import type { Metadata } from "next";
import { WhatIfScreen } from "@/components/screens/what-if";

export const metadata: Metadata = {
  title: "What if…",
  description: "Twelve months planned twice: as your home is now, and with more panels, a battery, inverter ACs or another tariff.",
};

export default function WhatIfPage() {
  return <WhatIfScreen />;
}
