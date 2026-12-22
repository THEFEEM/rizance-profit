import type { Metadata, Viewport } from "next";
import RegisterSW from "@/components/pwa/RegisterSW";
import { AskSheetHost } from "@/components/ui/AskSheet";
import { getAppUrl } from "@/lib/env";
import "./globals.css";

export const metadata: Metadata = {
  title: "Rizance — ผู้ช่วยบัญชีอัจฉริยะสำหรับร้านค้าและบูธ",
  description:
    "บันทึกรายรับ-รายจ่าย สแกนใบเสร็จ วิเคราะห์กำไร ด้วย Rizq AI — รองรับร้านค้า บูธ และส่วนตัว",
  keywords: [
    "บัญชีร้านค้า",
    "AI บัญชี",
    "สแกนใบเสร็จ",
    "บูธขายของ",
    "บันทึกรายรับรายจ่าย",
    "rizance",
    "rizq",
  ],
  openGraph: {
    title: "Rizance — ผู้ช่วยบัญชีอัจฉริยะสำหรับร้านค้าและบูธ",
    description:
      "บันทึกรายรับ-รายจ่าย สแกนใบเสร็จ วิเคราะห์กำไร ด้วย Rizq AI — รองรับร้านค้า บูธ และส่วนตัว",
    type: "website",
  },
  metadataBase: new URL(getAppUrl()),
  alternates: {
    canonical: "/",
  },
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icons/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icons/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Rizance",
  },
};

export const viewport: Viewport = {
  themeColor: "#0e1525",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="th"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col">
        <RegisterSW />
        {children}
        <AskSheetHost />
      </body>
    </html>
  );
}
