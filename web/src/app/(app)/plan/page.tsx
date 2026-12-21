import type { Metadata } from "next";
import { PlanScreen } from "@/components/screens/plan";

export const metadata: Metadata = {
  title: "Your savings",
  description: "When to run each appliance today for the smallest bill, keeping every rule you set.",
};

export default function PlanPage() {
  return <PlanScreen />;
}
