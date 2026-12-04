import type { Metadata, Viewport } from "next";
import { Inter, Poppins } from "next/font/google";
import "./globals.css";
import { SiteHeader } from "@/components/SiteHeader";
import { getCities } from "@/lib/queries";
import type { City } from "@/lib/types";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const poppins = Poppins({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-poppins",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "AirSense - neighbourhood air quality forecasts for India",
    template: "%s · AirSense",
  },
  description:
    "48-hour neighbourhood air quality forecasts for Indian cities, with personalised health advice built on CPCB AQI.",
  applicationName: "AirSense",
  openGraph: {
    title: "AirSense",
    description: "Know the air on your street, 48 hours ahead.",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#0D0D0D",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  let cities: City[] = [];
  try {
    cities = await getCities();
  } catch {
    // The shell still renders when the database is unreachable; pages show
    // their own friendly error state.
  }

  return (
    <html lang="en" className={`${inter.variable} ${poppins.variable}`}>
      <body className="font-sans antialiased">
        <SiteHeader cities={cities} />
        <main className="mx-auto w-full max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:px-8">{children}</main>
        <footer className="border-t border-white/[0.06] py-10">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 text-xs text-white/35 sm:px-6 lg:px-8">
            <p className="font-medium text-white/55">
              AirSense · neighbourhood air quality forecasts for India
            </p>
            <p>
              Informational only, not medical advice. Air quality values are modelled estimates from
              CAMS reanalysis, not regulatory monitor readings. Data: Open-Meteo, OpenStreetMap,
              WorldPop, NASA FIRMS.
            </p>
            <p>Built with Next.js, Neon Postgres and an offline LightGBM pipeline.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
