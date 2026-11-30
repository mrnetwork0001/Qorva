import type { Metadata } from "next";
import { Inter, Geist_Mono } from "next/font/google";
import "./globals.css";
import "../components/heroes/heroes.css";
import { PageField } from "../components/heroes/hero-1-field";
import { WalletProvider } from "../components/wallet/wallet";
import { WalletPicker } from "../components/wallet/wallet-picker";

const inter = Inter({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  variable: "--font-sans",
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  // Absolute URLs for link previews; set NEXT_PUBLIC_QORVA_URL to the public host when deployed.
  metadataBase: new URL(process.env.NEXT_PUBLIC_QORVA_URL || "http://localhost:3098"),
  title: "Qorva — rollup devtools for QoreChain: replay, verify, prove",
  description:
    "Qorva re-executes any QoreChain rollup from its L1 inbox, checks every state root and ML-DSA-87 anchor against the chain, and verifies post-quantum settlement receipts.",
  openGraph: { type: "website", siteName: "Qorva", title: "Qorva: every rollup re-executed, every root proven" },
  twitter: { card: "summary_large_image", title: "Qorva: every rollup re-executed, every root proven" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`dark ${inter.variable} ${geistMono.variable}`}>
      <body className="min-h-screen bg-paper font-sans text-fg antialiased">
        {/* The anchor field: one fixed canvas behind every page of the app. */}
        <PageField />
        <div className="relative z-10">
          <WalletProvider>
            {children}
            <WalletPicker />
          </WalletProvider>
        </div>
      </body>
    </html>
  );
}
