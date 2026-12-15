import { MetaEvent } from "@/lib/meta/pixel";
import { Metadata } from "next";
import Image from "next/image";
import { BookingWidget } from "@/components/ui/BookingWidget";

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

export default async function ReservePage({
  searchParams,
}: {
  searchParams: Promise<{ payment?: string }>;
}) {
  const { payment } = await searchParams;

  return (
    <section className="relative min-h-dvh w-full overflow-hidden">
      <MetaEvent name="ViewContent" params={{ content_name: "Reserve", content_type: "hotel" }} />
      <div className="absolute inset-0 bg-black/50 z-10" />

      <Image
        src="/images/hero/aracuya-aerial-view.jpg"
        alt="Aracuya from above: a thatched floating villa on stilts over lily-covered water in Beyin, Ghana"
        fill
        priority
        quality={85}
        sizes="100vw"
        className="object-cover"
      />

      <div className="relative z-20 flex min-h-dvh items-center justify-center px-5 py-32">
        <div className="w-full max-w-md">
          <BookingWidget variant="dark" paymentCancelled={payment === "cancelled"} />
        </div>
      </div>
    </section>
  );
}
