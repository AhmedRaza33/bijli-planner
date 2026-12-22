import type { Metadata } from "next";
import { BillsScreen } from "@/components/screens/setup-bills";

export const metadata: Metadata = { title: "Past bills" };

export default function BillsPage() {
  return <BillsScreen />;
}
