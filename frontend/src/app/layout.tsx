import type { Metadata, Viewport } from "next";
import { Shell } from "@/components/Shell";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "AI Video Studio", template: "%s · AI Video Studio" },
  description: "Estudio cinematográfico digital con inteligencia artificial.",
};

export const viewport: Viewport = { themeColor: "#121314" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
