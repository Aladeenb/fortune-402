import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { IBM_Plex_Mono, Inter_Tight } from "next/font/google";
import { Toaster } from "sonner";
import { Analytics } from "@vercel/analytics/next";
import { Latest } from "@/components/Latest";
import { Navbar } from "@/components/Navbar";
import { TipsProvider } from "@/components/Tips";
import "./globals.css";

// Fetched at build time and served from this site: visitors' browsers never ask Google.
// Inter Tight for everything that reads; IBM Plex Mono for the name, account ids, figures
// and units (its digits are tabular and easy to tell apart). Brand kit v1, docs/DESIGN.md.
const sans = Inter_Tight({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-sans", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Fortune 402",
  description:
    "Observed x402 revenue on Hedera, with related-party payments set aside and the evidence attached.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Paint under the notch; the stylesheet pads content back with env(safe-area-inset-*).
  viewportFit: "cover",
  // One colour scheme: the board is white in light and dark settings alike.
  colorScheme: "light",
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <TipsProvider>
          {/* In the layout, so the bar stays mounted between pages and its pill can slide. */}
          <div className="shell-top">
            <Navbar />
            <Latest />
          </div>
          {children}
        </TipsProvider>
        {/* Toasts enter and leave from the same edge (bottom). */}
        <Toaster
          position="bottom-center"
          duration={2200}
          toastOptions={{
            style: {
              background: "#111111",
              color: "#ffffff",
              border: "1px solid #111111",
              borderRadius: 999,
              fontFamily: "var(--sans)",
            },
          }}
        />
        <Analytics />
      </body>
    </html>
  );
}
