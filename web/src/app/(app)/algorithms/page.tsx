import type { Metadata } from "next";
import { AlgorithmsScreen } from "@/components/screens/algorithms";

export const metadata: Metadata = {
  title: "How it works",
  description: "The algorithms behind the plan, measured on this project's own problems.",
};

export default function AlgorithmsPage() {
  return <AlgorithmsScreen />;
}
