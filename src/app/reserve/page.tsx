import { Metadata } from "next";
import { ReserveView } from "./view";

export const metadata: Metadata = {
  title: "Reserve",
  description:
    "Book your stay at Aracuya. Choose one room, two, or the entire over-water villa near Nzulezu in Ghana's Western Region.",
  alternates: {
    canonical: "/reserve",
  },
  openGraph: {
    title: "Reserve | Aracuya",
    description:
      "Book your stay at Aracuya. Choose one room, two, or the entire over-water villa near Nzulezu in Ghana's Western Region.",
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
    title: "Reserve | Aracuya",
    description:
      "Book your stay at Aracuya. Choose one room, two, or the entire over-water villa near Nzulezu in Ghana's Western Region.",
    images: ["/images/hero/aracuya-aerial-view.jpg"],
  },
};

// Static: see ./view.tsx. A visitor in the price test gets ./[arm] under this address instead (src/proxy.ts).
export default function ReservePage() {
  return <ReserveView arm="base" inTest={false} />;
}
