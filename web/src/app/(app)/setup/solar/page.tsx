import type { Metadata } from "next";
import { SolarScreen } from "@/components/screens/setup-solar";

export const metadata: Metadata = { title: "Your solar" };

export default function SolarPage() {
  return <SolarScreen />;
}
