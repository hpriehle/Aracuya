import { MetaEvent } from "@/lib/meta/pixel";
import { Metadata } from "next";
import Image from "next/image";
import { afterCard, beforeCard, noScriptStyle, pendingStyle } from "./prepaint";
import { BookingWidget } from "@/components/ui/BookingWidget";
import { RoomPhotoRow } from "@/components/sections/rooms/RoomPhotoRow";
import { rooms } from "@/data/rooms";
import { TiersProvider } from "@/components/price/tiers";
import { visitorArm, visitorPriceTag } from "@/components/price/VisitorPrices";
import { priceTag, tiersFor } from "@/lib/ab/price";
import { abTagScript } from "@/lib/ab/split";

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

// With the price test off, nothing of the request (its query, its cookies) is read here, so this page is built once and served from the CDN.
// Reading the query sent every visit to the server function, which takes about 5 s to start after a few quiet minutes.
// The booking card reads ?rooms= and ?payment= in the browser instead; ./prepaint.ts shows them before the first paint.
// With the test on, visitorArm() reads the price cookie and the page is rendered per visit (docs/price-test.md).
export default async function ReservePage() {
  const arm = await visitorArm();
  const tag = await visitorPriceTag();
  const tiers = tiersFor(arm);

  return (
    <section className="relative min-h-dvh w-full bg-black lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(28rem,38rem)]">
      <MetaEvent name="ViewContent" params={{ content_name: "Reserve", content_type: "hotel" }} />
      {/* Does nothing on /reserve itself: only when this page is the control arm of /stay/<audience>. */}
      <script dangerouslySetInnerHTML={{ __html: abTagScript("control", priceTag(arm)) }} />

      {/* Cold ad clicks land here: show the villa on the water first, then the price and the card.
          Short on phones so "Select dates" is on screen in an in-app browser without scrolling.
          On a computer the photo stays on the left and the card is beside it, on the first screen. */}
      <div className="relative h-[40vh] min-h-[260px] w-full lg:sticky lg:top-0 lg:h-dvh">
        <Image
          src="/images/reserve/aracuya-villa-on-water.jpg"
          alt="Aracuya: a thatched floating villa on stilts over lily-covered water in Beyin, Ghana"
          fill
          priority
          quality={75}
          // A phone shows this 40vh tall: half the screen's pixel width is enough, and a third of the bytes.
          sizes="(max-width: 767px) 50vw, (max-width: 1023px) 100vw, 65vw"
          className="object-cover object-[50%_60%]"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black" />
        <div className="absolute inset-y-0 right-0 hidden w-48 bg-gradient-to-l from-black to-transparent lg:block" />
        <div className="absolute inset-x-0 bottom-0 px-5 pb-6 text-center">
          <h1 className="font-heading text-h2 font-light text-cream">A floating villa on the water</h1>
          <p className="mt-1 font-body text-small text-cream/80">
            Beyin, near Nzulezu · from{" "}
            <strong className="font-medium text-cream">
              GH₵{Math.min(...tiers.map((t) => t.price)).toLocaleString("en-US")} a night
            </strong>
          </p>
        </div>
      </div>

      {/* On a slow phone the button is on screen seconds before its code: remember a tap made in that gap. */}
      <script
        dangerouslySetInnerHTML={{
          __html: `addEventListener('click',function(e){if(e.target.closest&&e.target.closest('[data-open-calendar]'))window.__openCalendar=1},!0)`,
        }}
      />
      <div className="relative flex justify-center px-5 pb-24 lg:px-10 lg:pt-40">
        <div className="w-full max-w-md">
          <style dangerouslySetInnerHTML={{ __html: pendingStyle }} />
          <noscript>
            <style dangerouslySetInnerHTML={{ __html: noScriptStyle }} />
          </noscript>
          <script dangerouslySetInnerHTML={{ __html: beforeCard }} />
          <TiersProvider value={tiers} tag={tag}>
            <BookingWidget variant="dark" fromUrl />
          </TiersProvider>
          <script
            dangerouslySetInnerHTML={{
              __html: afterCard(Object.fromEntries(tiers.map((t) => [t.rooms, `GH₵${t.price.toLocaleString("en-US")}`])), tag),
            }}
          />
          <RoomPhotoRow room={rooms[0]} />
        </div>
      </div>
    </section>
  );
}
