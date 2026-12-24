import { Archivo_Black, Geist_Mono, Figtree } from "next/font/google"

import "./globals.css"
import { ThemeProvider } from "@/components/layout/theme-provider"
import { companyLogoUrl } from "@/lib/api"
import { cn } from "@/lib/utils"
import type { Metadata, Viewport } from "next"

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#171614",
}

export const metadata: Metadata = {
  title: "Zentmonitor",
  manifest: "/manifest.webmanifest",
  // Tab icon reuses the uploaded company logo (served unauthenticated).
  // No logo uploaded -> 404 -> browser shows no icon rather than branding.
  icons: { icon: companyLogoUrl() },
}

// Archivo Black is the neubrutalist display face: heavy, wide, unmistakable.
const archivoBlack = Archivo_Black({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-heading",
})

const figtree = Figtree({ subsets: ["latin"], variable: "--font-sans" })

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
})

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="id"
      suppressHydrationWarning
      className={cn(
        "dark",
        "antialiased",
        fontMono.variable,
        "font-sans",
        figtree.variable,
        archivoBlack.variable
      )}
    >
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  )
}
