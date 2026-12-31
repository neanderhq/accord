import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "./motion.css"; // Before the app styles, so Accord keeps its own overlay timing.
import "./globals.css";
import "./style.css";
import "./auth.css";
import "./focus.css";
import type { ReactNode } from "react";
import { IconHints } from "@/components/icon-hints";
import { themeScript } from "@/lib/theme";
export const metadata = { title: { default: "Neander E-Signatures", template: "%s · Neander E-Signatures" }, referrer: "no-referrer", icons: { icon: "/product-mark.svg" } };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript }}/></head><body>{children}<IconHints/></body></html>;
}
