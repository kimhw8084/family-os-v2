import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { ServiceWorkerRegistration } from "@/components/service-worker";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Family OS",
    template: "%s · Family OS",
  },
  description: "Private household wallet and purchase workspace",
  applicationName: "Family OS",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Family OS", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#fafafa",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" data-theme="light">
      <body>
        <ServiceWorkerRegistration />
        {children}
      </body>
    </html>
  );
}
