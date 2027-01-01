import { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { MetaEvent } from "@/lib/meta/pixel";
import { Price } from "@/components/landing/Price";
import { StayCtas } from "@/components/landing/StayCtas";
import { WeekendPreset } from "@/components/landing/WeekendPreset";
import { presetRoomsScript, stayRefScript } from "@/components/landing/links";
import { BookingWidget } from "@/components/ui/BookingWidget";
import { RoomPhotoRow } from "@/components/sections/rooms/RoomPhotoRow";
import { afterCard, beforeCard, noScriptStyle, pendingStyle } from "@/app/reserve/prepaint";
import { rooms } from "@/data/rooms";
import { TiersProvider } from "@/components/price/tiers";
import { visitorArm, visitorPriceTag } from "@/components/price/VisitorPrices";
import { priceTag, tiersFor } from "@/lib/ab/price";
import { abTagScript } from "@/lib/ab/split";

// One page per Meta ad set (the ad's utm_content): /stay/couples, /stay/groups, /stay/weekend.
// /reserve is the control they are tested against (src/lib/ab/split.ts: AB_PATH lists the same three).

const property = rooms[0];
const sleeps = property.occupancy * property.totalRooms;
const price = (roomCount: number) => property.pricingTiers.find((t) => t.rooms === roomCount)!.price;

const fewerRooms = property.pricingTiers.filter((t) => t.rooms !== property.totalRooms).map((t) => String(t.rooms));
const fewerRoomsScript = `if(${JSON.stringify(fewerRooms)}.indexOf(new URLSearchParams(location.search).get('rooms'))>=0)document.querySelector('[data-tier-price="each"]').textContent='\\u00a0'`;

const oneParty = {
  title: "The villa to yourselves",
  body: "We host one party a night. Once you book, nobody else shares the villa with you.",
};
const canoe = {
  title: "Nzulezu by canoe",
  body: "The canoe to the stilt village leaves from Beyin, a short walk from the villa. The ride through the wetland takes about an hour.",
};

interface Audience {
  /** Rooms booked: the option the booking card opens on. */
  rooms: number;
  /** How the WhatsApp message names the offer: "I'd like to book <offer>." */
  offer: string;
  title: string;
  promise: string;
  /** `crop`: phones only, brings the villa or the sofa between the weekend strip and the headline. */
  image: { alt: string; crop: string };
  reasons: { title: string; body: React.ReactNode }[];
}

const audiences: Record<string, Audience> = {
  couples: {
    rooms: 1,
    offer: "the couples stay (1 Room, 2 nights)",
    title: "Two nights on the water, just the two of you",
    promise: "A room in a thatched villa over the lilies in Beyin, with the canoe to Nzulezu a short walk away.",
    image: {
      alt: "Aracuya at sunset: a thatched villa on stilts over the water, its windows lit",
      crop: "max-md:origin-[45%_0] max-md:scale-110",
    },
    reasons: [
      {
        title: "Wake up over the water",
        body: "The villa stands on stilts above the lily-covered wetland, with floor-to-ceiling windows looking out over the water.",
      },
      canoe,
      oneParty,
    ],
  },
  groups: {
    rooms: property.totalRooms,
    offer: "the Entire House for our group",
    title: "The whole villa for your people",
    promise: `Three bedrooms and three baths over the water in Beyin. Sleeps ${sleeps}, for friends or family.`,
    image: {
      alt: "The living room at Aracuya, with a long sofa, rattan pendant lights and a timber-slice table",
      crop: "max-md:origin-[45%_100%] max-md:scale-110",
    },
    reasons: [
      {
        title: `Room for ${sleeps}`,
        body: (
          <>
            Three bedrooms, three baths and a living room to gather in. With {sleeps} of you, that is about{" "}
            <Price ghs={Math.ceil(price(property.totalRooms) / sleeps)} /> each a night.
          </>
        ),
      },
      { title: "Only your group", body: oneParty.body },
      canoe,
    ],
  },
  weekend: {
    rooms: 1,
    offer: "the weekend escape from Accra (1 Room, Friday to Sunday)",
    title: "Leave Accra on Friday. Wake up on the water.",
    promise: "Friday to Sunday in a floating villa in Beyin, five to seven hours west of Accra by road.",
    image: {
      alt: "Aracuya: a thatched floating villa on stilts, mirrored in lily-covered water in Beyin, Ghana",
      crop: "max-md:origin-[50%_0] max-md:scale-130",
    },
    reasons: [
      {
        title: "Getting here from Accra",
        body: "About 316 km along the coast through Takoradi, usually five to seven hours by road. Or fly to Takoradi (about 40 minutes) and drive the last 90 km or so.",
      },
      {
        title: "What's included",
        body: "Your room in the three-bedroom, three-bath villa for two nights, Wi-Fi, and the villa to yourselves: we host one party a night.",
      },
      { title: "Saturday on the lake", body: canoe.body },
    ],
  },
};

// Quoted word for word from the public reviews on airbnb.com/h/aracuya (read 2026-12-22).
const reviews = [
  {
    who: "Scott, November 2025",
    text: "This place is incredible. What a beautiful home on stilts above the wetlands with lilly pads, local fishermen, and wooden canoes. The host was wonderful and they made us dinner too.",
  },
  {
    who: "Emmanuel, May 2025",
    text: "10/10 really recommend staying here. Lovely villa right by where you start your journey to Nzulezo. The hosts are really nice and cook a great meal :)",
  },
  {
    who: "Clayton, April 2025",
    text: "We had a great stay and really enjoyed our time with the host and his family! I highly recommend this stay when visiting Beyin and the stilts village!",
  },
];

type Props = { params: Promise<{ audience: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => Object.keys(audiences).map((audience) => ({ audience }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { audience } = await params;
  const a = audiences[audience];
  if (!a) return {};
  return {
    title: a.title,
    description: a.promise,
    alternates: { canonical: `/stay/${audience}` },
    // Ad landing pages: variants of /reserve, kept out of search.
    robots: { index: false },
    openGraph: { title: a.title, description: a.promise, images: [`/images/landing/${audience}.jpg`] },
  };
}

export default async function StayPage({ params }: Props) {
  const { audience } = await params;
  const a = audiences[audience];
  if (!a) notFound();
  const arm = await visitorArm();
  const tag = await visitorPriceTag();
  const tiers = tiersFor(arm);
  const label = "font-body text-xs font-medium uppercase tracking-[0.2em] text-green";

  return (
    <>
      <MetaEvent name="ViewContent" params={{ content_name: `Stay ${audience}`, content_type: "hotel" }} />
      <script dangerouslySetInnerHTML={{ __html: abTagScript("page", priceTag(arm)) }} />
      <script dangerouslySetInnerHTML={{ __html: presetRoomsScript(a.rooms) }} />

      {/* Cold ad clicks land here: on phones the photo runs up behind the header and is only as tall as the header and the
          words need, so the card's "Select dates" is on the first screen of an in-app browser. */}
      <section className="relative flex min-h-[260px] w-full flex-col overflow-hidden bg-black pt-[140px] max-[359px]:pt-[164px] md:h-[70vh] md:justify-end md:pt-0">
        <Image
          src={`/images/landing/${audience}.jpg`}
          alt={a.image.alt}
          fill
          priority // phones get the 640px file, as /reserve does: sharp enough for a crop this short, fewer bytes on slow 4G
          quality={75}
          sizes="(max-width: 767px) 50vw, 100vw"
          className={`object-cover ${a.image.crop}`}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-black/35 to-black/85 md:via-black/30" />
        <div className="relative px-5 pb-3 text-center md:pb-6">
          <h1 className="mx-auto max-w-3xl font-heading text-h2 font-light text-cream">{a.title}</h1>
          <p className="mx-auto mt-1 max-w-xl font-body text-small leading-snug text-cream/85 md:mt-2 md:leading-[1.6]">{a.promise}</p>
        </div>
      </section>

      {/* The booking card of /reserve, with its scripts (see src/app/reserve/page.tsx): the room is chosen and dates open here,
          not a page away (docs/stay-page-taps.md). */}
      <script
        dangerouslySetInnerHTML={{
          __html: `addEventListener('click',function(e){if(e.target.closest&&e.target.closest('[data-open-calendar]'))window.__openCalendar=1},!0)`,
        }}
      />
      <section id="book" className="flex scroll-mt-[148px] justify-center px-5 pt-2 pb-14 md:pt-10 md:pb-20">
        <div className="w-full max-w-md">
          <style dangerouslySetInnerHTML={{ __html: pendingStyle }} />
          <noscript>
            <style dangerouslySetInnerHTML={{ __html: noScriptStyle }} />
          </noscript>
          <script dangerouslySetInnerHTML={{ __html: beforeCard }} />
          <TiersProvider value={tiers} tag={tag}>
            <BookingWidget fromUrl perPerson={audience === "groups"} />
          </TiersProvider>
          {/* An address that asks for fewer rooms (?rooms=1): no per-person line in the first paint either. Before afterCard, which shows the card. */}
          {audience === "groups" && <script dangerouslySetInnerHTML={{ __html: fewerRoomsScript }} />}
          <script
            dangerouslySetInnerHTML={{
              __html: afterCard(Object.fromEntries(tiers.map((t) => [t.rooms, `GH₵${t.price.toLocaleString("en-US")}`])), tag),
            }}
          />
          {audience === "weekend" && <WeekendPreset />}
          <RoomPhotoRow room={property} />
        </div>
      </section>

      <section className="bg-cream-dark px-5 py-14 md:py-20">
        <div className="mx-auto max-w-4xl">
          <span className={label}>Why stay here</span>
          <div className="mt-6 grid gap-x-12 gap-y-8 sm:grid-cols-3">
            {a.reasons.map((r) => (
              <div key={r.title} className="border-t border-gray-light pt-4">
                <h2 className="font-heading text-h4 font-light">{r.title}</h2>
                <p className="mt-2 font-body text-body font-light leading-relaxed text-gray">{r.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="px-5 py-14 md:py-20">
        <div className="mx-auto max-w-4xl">
          <span className={label}>From guests on Airbnb</span>
          <div className="mt-6 grid gap-x-12 gap-y-8 sm:grid-cols-3">
            {reviews.map((r) => (
              <figure key={r.who}>
                <blockquote className="font-body text-body font-light leading-relaxed">
                  &ldquo;{r.text}&rdquo;
                </blockquote>
                <figcaption className="mt-3 font-body text-small text-gray">{r.who}</figcaption>
              </figure>
            ))}
          </div>
          <div className="mt-12">
            <StayCtas offer={a.offer} priceTag={tag} />
            <script dangerouslySetInnerHTML={{ __html: stayRefScript(tag) }} />
          </div>
        </div>
      </section>
    </>
  );
}
