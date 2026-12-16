import type { Metadata } from "next";
import { ConnectionScreen } from "@/components/screens/setup-connection";

export const metadata: Metadata = { title: "Your connection" };

export default function ConnectionPage() {
  return <ConnectionScreen />;
}
