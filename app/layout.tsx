import type { Metadata } from "next";
import { Lato } from "next/font/google";
import "./globals.css";

const lato = Lato({
  subsets: ["latin"],
  weight: ["400", "700", "900"],
  variable: "--font-lato",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Sistema PCA UERN",
  description: "Coleta, gestão e acompanhamento de demandas de bens e serviços da UERN — Pró-Reitoria de Administração (PROAD/UERN)",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`h-full antialiased ${lato.variable}`}>
      <body className="min-h-full flex flex-col bg-slate-50 font-sans" style={{ fontFamily: "var(--font-lato), Lato, sans-serif" }}>
        {children}
      </body>
    </html>
  );
}
