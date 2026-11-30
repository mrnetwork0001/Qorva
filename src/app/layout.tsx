import type { Metadata } from "next";
import { Inter, Geist_Mono } from "next/font/google";
import "./globals.css";
import "../components/heroes/heroes.css";
import { PageField } from "../components/heroes/hero-1-field";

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
  title: "Qorva — rollup devtools for QoreChain: replay, verify, prove",
  description:
    "Qorva re-executes any QoreChain rollup from its L1 inbox, checks every state root and ML-DSA-87 anchor against the chain, and verifies post-quantum settlement receipts.",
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
        <div className="relative z-10">{children}</div>
      </body>
    </html>
  );
}
