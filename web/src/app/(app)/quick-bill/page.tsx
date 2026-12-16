import type { Metadata } from "next";
import { QuickBillScreen } from "@/components/screens/quick-bill";

export const metadata: Metadata = {
  title: "Quick bill check",
  description: "Enter the units on your bill, or read them from the bill itself, and see every charge worked out from the published tariff.",
};

export default function QuickBillPage() {
  return <QuickBillScreen />;
}
