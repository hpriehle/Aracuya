import type { Metadata } from "next";
import Script from "next/script";
import { Cormorant_Garamond, Inter } from "next/font/google";
import { SmoothScroll } from "@/components/layout/SmoothScroll";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { CurrencyProvider } from "@/context/CurrencyContext";
import { MetaPageView, MetaWhatsAppContact } from "@/lib/meta/pixel";
import "./globals.css";

const cormorant = Cormorant_Garamond({
  variable: "--font-cormorant",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://aracuya.com"),
  title: {
    default: "Aracuya | Floating Villa near Nzulezu, Ghana",
    template: "%s | Aracuya",
  },
  description:
    "Ghana's largest floating villa — a luxurious 3-bedroom over-water retreat near Nzulezu in the Western Region. Book directly for the best rate.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "Aracuya | Floating Villa near Nzulezu, Ghana",
    description:
      "A luxurious over-water villa on stilts near Nzulezu. Three bedrooms, three baths, sweeping views — Ghana's largest floating villa, in the Western Region.",
    type: "website",
    locale: "en_US",
    siteName: "Aracuya",
    images: [
      {
        url: "/images/hero/aracuya-aerial-view.jpg",
        width: 1200,
        height: 630,
        alt: "Aracuya floating villa near Nzulezu, Ghana",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Aracuya | Floating Villa near Nzulezu, Ghana",
    description:
      "A luxurious over-water villa on stilts near Nzulezu — Ghana's largest floating villa, in the Western Region.",
    images: ["/images/hero/aracuya-aerial-view.jpg"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Hotel",
    "@id": "https://aracuya.com/#hotel",
    name: "Aracuya",
    alternateName: ["Aracuya Floating Villa", "Aracuya Beyin"],
    description:
      "Ghana's largest floating villa — a luxurious 3-bedroom over-water retreat near Nzulezu in the Western Region. Book directly for the best rate.",
    url: "https://aracuya.com",
    telephone: "+233551542355",
    email: "info@aracuya.com",
    priceRange: "$$",
    address: {
      "@type": "PostalAddress",
      streetAddress: "Nzulezu water canal",
      addressLocality: "Beyin",
      addressRegion: "Western Region",
      addressCountry: "GH",
    },
    amenityFeature: [
      { "@type": "LocationFeatureSpecification", name: "Free Wi-Fi" },
      { "@type": "LocationFeatureSpecification", name: "Concierge Service" },
      { "@type": "LocationFeatureSpecification", name: "Room Service" },
    ],
    checkinTime: "15:00",
    checkoutTime: "11:00",
    numberOfRooms: 3,
    geo: { "@type": "GeoCoordinates", latitude: 4.990322, longitude: -2.592731 },
    // The Google Business Profile, by its Maps cid. Add each new profile
    // (Instagram, Facebook, TripAdvisor, Booking.com) to sameAs as it goes live.
    hasMap: "https://maps.google.com/?cid=5391552058959860296",
    image: "https://aracuya.com/images/hero/aracuya-aerial-view.jpg",
    sameAs: [
      "https://airbnb.com/h/aracuya",
      "https://maps.google.com/?cid=5391552058959860296",
      "https://www.instagram.com/aracuya.gh/",
    ],
  };

  const pixelId = process.env.META_PIXEL_ID;

  return (
    <html lang="en">
      <head>
        {/* Fetched while the CSS is still loading, at low priority so the first screen keeps the
            line: a visitor who leaves in the first seconds is still counted. */}
        <link rel="preload" as="script" href="/rr.js" fetchPriority="low" />
        {pixelId && (
          <>
            <link rel="preload" as="script" href="https://connect.facebook.net/en_US/fbevents.js" fetchPriority="low" />
            <link rel="preconnect" href="https://www.facebook.com" />
          </>
        )}
        <Script
          src="https://plausible.io/js/pa-dOObV2-MBMKT5nhiBI0Oq.js"
          strategy="afterInteractive"
        />
        <Script id="plausible-init" strategy="afterInteractive">
          {`window.plausible=window.plausible||function(){(plausible.q=plausible.q||[]).push(arguments)},plausible.init=plausible.init||function(i){plausible.o=i||{}};plausible.init()`}
        </Script>
      </head>
      <body className={`${cormorant.variable} ${inter.variable} antialiased`}>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        {/* Meta Pixel, only when META_PIXEL_ID is set. A plain inline tag so
            fbq exists before any component tracks an event. It asks for Meta's script and tracks
            the first PageView right here, not after the page's own JS has run: on a slow phone
            that was seconds after the page showed. MetaPageView tracks the later navigations. */}
        {pixelId && (
          <>
            <script
              dangerouslySetInnerHTML={{
                __html: `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init',${JSON.stringify(pixelId)});fbq('track','PageView');`,
              }}
            />
            <MetaPageView />
            <MetaWhatsAppContact />
          </>
        )}
        <noscript>
          <style>{`.opacity-0 { opacity: 1 !important; }`}</style>
        </noscript>
        <CurrencyProvider>
          <SmoothScroll>
            <Header />
            <main>{children}</main>
            <Footer />
          </SmoothScroll>
        </CurrencyProvider>
        {/* Siteboard tracker. Keep it a plain tag (not next/script) and keep
            public/rr.js byte-identical to the engine's ops/tracker/rr.min.js:
            the engine's checks match this exact tag and compare the file's sha. */}
        <script src="/rr.js" defer></script>
      </body>
    </html>
  );
}
