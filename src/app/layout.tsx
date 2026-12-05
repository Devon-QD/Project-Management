import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";

import { Providers } from "@/components/providers";
import { PwaRegister } from "@/components/pwa-register";
import { APP_DESCRIPTION, APP_NAME } from "@/lib/constants";
import { MOTION_BOOT_SCRIPT } from "@/lib/layout/motion-pref";

import "./globals.css";

const inter = localFont({
  variable: "--font-sans",
  src: [
    { path: "../fonts/inter-400.woff2", weight: "400", style: "normal" },
    { path: "../fonts/inter-500.woff2", weight: "500", style: "normal" },
    { path: "../fonts/inter-600.woff2", weight: "600", style: "normal" },
  ],
});

export const metadata: Metadata = {
  title: {
    default: APP_NAME,
    template: `%s · ${APP_NAME}`,
  },
  description: APP_DESCRIPTION,
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: APP_NAME,
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  themeColor: "#184a50",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en-TT" suppressHydrationWarning>
      <head>
        {/* Runs before paint: retire any controlling SW so / isn't cache-first. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(()=>{try{if(!("serviceWorker"in navigator))return;navigator.serviceWorker.getRegistrations().then(rs=>Promise.all(rs.map(r=>r.unregister())));if("caches"in window)caches.keys().then(ks=>Promise.all(ks.map(k=>caches.delete(k))));}catch(e){}})();`,
          }}
        />
        {/* Before paint: Animations setting (profile menu) or device default. */}
        <script dangerouslySetInnerHTML={{ __html: MOTION_BOOT_SCRIPT }} />
      </head>
      <body
        className={`${inter.variable} antialiased`}
      >
        <Providers>{children}</Providers>
        <PwaRegister />
      </body>
    </html>
  );
}
