import type { Metadata } from "next";
import { SettingsScreen } from "@/components/screens/settings";

export const metadata: Metadata = {
  title: "Settings and sources",
  description: "Your home, the planner's method, saved homes, and the tariffs, sources and assumptions behind every number.",
};

export default function SettingsPage() {
  return <SettingsScreen />;
}
