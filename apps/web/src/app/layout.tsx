import type { Metadata } from "next";
import { Inter, Geist_Mono } from "next/font/google";

export const metadata: Metadata = {
  title: "OncoScan | Plataforma de apoyo clínico",
  description: "Sistema inteligente de apoyo a la detección temprana de cáncer de pulmón",
};
import { Toaster } from "sonner";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="es"
      className={`${inter.variable} ${geistMono.variable} h-full antialiased scroll-smooth`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <Toaster position="top-right" richColors />
      </body>
    </html>
  );
}
