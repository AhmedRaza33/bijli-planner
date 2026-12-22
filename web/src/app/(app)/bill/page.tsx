import type { Metadata } from "next";
import { BillScreen } from "@/components/screens/bill";

export const metadata: Metadata = {
  title: "Your bill",
  description: "This month's bill with your usual habits and with the plan, every charge worked out from the published tariff.",
};

export default function BillPage() {
  return <BillScreen />;
}
