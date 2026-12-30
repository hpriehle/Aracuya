import type { Metadata } from "next";
import Script from "next/script";
import { preconnect, preload } from "react-dom";
import localFont from "next/font/local";
import { SmoothScroll } from "@/components/layout/SmoothScroll";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { CurrencyProvider } from "@/context/CurrencyContext";
import { WHATSAPP_NUMBER } from "@/data/rooms";
import { MetaPageView, MetaWhatsAppContact } from "@/lib/meta/pixel";
import { termScript } from "@/lib/ab/price";
import "./fonts/fallback.css";
import "./globals.css";

// Files in the repo, not next/font/google: a build must not depend on what Google answers (docs/fonts.md).
const cormorant = localFont({
  src: "./fonts/cormorant-garamond-latin.woff2",
  variable: "--font-cormorant",
  weight: "300 700",
  style: "normal",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["cormorant-fallback"],
});

const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  variable: "--font-inter",
  weight: "300 600",
  style: "normal",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["inter-fallback"],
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
    telephone: `+${WHATSAPP_NUMBER}`,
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

  // The tracker is 3 kB: always fetched with the CSS. A fresh browser does that anyway; one that
  // has been used fetched it after the page's JS, 2 s later on a slow phone.
  // For Meta only the connections open early, its script waits.
  preload("/rr.js", { as: "script" });
  if (pixelId) {
    preconnect("https://connect.facebook.net");
    preconnect("https://www.facebook.com");
  }

  return (
    <html lang="en">
      <head>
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
            fbq exists before any component tracks an event, and so the first PageView is queued
            here, not after the page's own JS has run. Its 214 kB script is fetched as soon as the
            first screen's photo has painted (or at the first touch/scroll/key, or at window load,
            whichever comes first): earlier it would slow that photo on a slow phone, later the
            visitor may be gone uncounted. MetaPageView tracks the later navigations. */}
        {pixelId && (
          <>
            <script
              dangerouslySetInnerHTML={{
                __html: `!function(f,b){if(f.fbq)return;var n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];var d;function l(){if(d)return;d=1;var t=b.createElement('script');t.async=!0;t.src='https://connect.facebook.net/en_US/fbevents.js';b.head.appendChild(t)}['pointerdown','touchstart','keydown','scroll'].forEach(function(e){f.addEventListener(e,l,{once:!0,passive:!0,capture:!0})});try{new PerformanceObserver(function(a){a.getEntries().some(function(e){return e.url})&&l()}).observe({type:'largest-contentful-paint',buffered:!0})}catch(e){}b.readyState==='complete'?l():f.addEventListener('load',l)}(window,document);fbq('init',${JSON.stringify(pixelId)});fbq('track','PageView');`,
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
        {/* Price test: an old .pNNN in the address is corrected before the tracker reads it (docs/price-test.md). */}
        <script dangerouslySetInnerHTML={{ __html: termScript() }} />
        {/* Siteboard tracker. Keep it a plain tag (not next/script) and keep
            public/rr.js byte-identical to the engine's ops/tracker/rr.min.js:
            the engine's checks match this exact tag and compare the file's sha. */}
        <script src="/rr.js" defer></script>
      </body>
    </html>
  );
}
