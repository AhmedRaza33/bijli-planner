import type { Metadata } from "next";
import { AppliancesScreen } from "@/components/screens/setup-appliances";

export const metadata: Metadata = { title: "Your appliances" };

export default function AppliancesPage() {
  return <AppliancesScreen />;
}
