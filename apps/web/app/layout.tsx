import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Toaster } from "sonner";
import "./globals.css";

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
  themeColor: "#f6f1e6",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        {/* Toasts enter and leave from the same edge (bottom). */}
        <Toaster
          position="bottom-center"
          duration={2200}
          toastOptions={{
            style: {
              background: "#17150f",
              color: "#f6f1e6",
              border: "1px solid #17150f",
            },
          }}
        />
      </body>
    </html>
  );
}
