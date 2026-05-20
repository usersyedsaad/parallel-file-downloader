import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Parallel File Downloader",
  description: "Download large files with parallel or sequential byte-range chunks",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
