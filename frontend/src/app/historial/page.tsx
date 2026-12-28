import type { Metadata } from "next";
import { GenerationHistory } from "@/components/GenerationHistory";

export const metadata: Metadata = { title: "Historial" };

export default function HistoryPage() {
  return <GenerationHistory />;
}
