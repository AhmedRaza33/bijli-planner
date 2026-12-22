import type { Metadata } from "next";
import { AdminScreen } from "@/components/screens/admin";

export const metadata: Metadata = {
  title: "Tariff admin",
  description: "Enter, check and publish a newly notified tariff. Two people sign off before it is used for bills.",
  robots: { index: false },
};

export default function AdminPage() {
  return <AdminScreen />;
}
