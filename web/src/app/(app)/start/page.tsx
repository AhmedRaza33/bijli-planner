import type { Metadata } from "next";
import { StartScreen } from "@/components/screens/start";

export const metadata: Metadata = {
  title: "Set up your home",
  description: "Start from last month's electricity bill, fill your home in by hand, or open a sample home.",
};

export default function StartPage() {
  return <StartScreen />;
}
