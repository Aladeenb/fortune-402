import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { IBM_Plex_Mono, IBM_Plex_Sans, Newsreader } from "next/font/google";
import { Toaster } from "sonner";
import { TipsProvider } from "@/components/Tips";
import "./globals.css";

// Fetched at build time and served from this site: visitors' browsers never ask Google.
// Newsreader for the masthead and headings, IBM Plex Sans for text, IBM Plex Mono for
// account ids and every column of figures (its digits are tabular and easy to tell apart).
const serif = Newsreader({ subsets: ["latin"], variable: "--font-serif", display: "swap", axes: ["opsz"] });
const sans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-sans", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono", display: "swap" });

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
  // One colour scheme: the board is paper-coloured in light and dark settings alike.
  colorScheme: "light",
  themeColor: "#faf8f3",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <TipsProvider>{children}</TipsProvider>
        {/* Toasts enter and leave from the same edge (bottom). */}
        <Toaster
          position="bottom-center"
          duration={2200}
          toastOptions={{
            style: {
              background: "#14130f",
              color: "#faf8f3",
              border: "1px solid #14130f",
              fontFamily: "var(--sans)",
            },
          }}
        />
      </body>
    </html>
  );
}
