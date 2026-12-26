import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "./motion.css"; // Before the app styles, so Accord keeps its own overlay timing.
import "./globals.css";
import "./style.css";
import "./auth.css";
import type { ReactNode } from "react";
import { DocumentLoad } from "@/components/document-load";
export const metadata = { title: "Neander E-Signatures", referrer: "no-referrer", icons: { icon: "/product-mark.svg" } };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body><DocumentLoad>{children}</DocumentLoad></body></html>;
}
