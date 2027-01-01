import { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { Price } from "@/components/landing/Price";
import { visitorArm } from "@/components/price/VisitorPrices";
import { PhotoHero, Section } from "@/components/sections/nzulezu/GuideParts";
import { photos } from "@/data/nzulezu";
import { rooms } from "@/data/rooms";
import { tiersFor } from "@/lib/ab/price";
import { CANCELLATION_POLICY } from "@/lib/booking/policy";
import { whatsappAskUrl } from "@/lib/booking/whatsapp";
import type { PricingTier } from "@/types/room";

// For people who search "weekend getaway from Accra". /stay/weekend is the ad page for the same stay and stays out of search.

const TITLE = "Weekend Getaway from Accra: Two Nights on the Water in Beyin";
const DESCRIPTION =
  "Where to go for a weekend from Accra: Friday to Sunday at a villa on stilts in Beyin, with the canoe to Nzulezu on Saturday. Distance, hours and cost.";

const villaPhoto = {
  src: "/images/reserve/aracuya-villa-on-water.jpg",
  alt: "Aracuya: a thatched villa on stilts over lily-covered water in Beyin, Ghana",
};

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: "/weekend-getaway-from-accra" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/weekend-getaway-from-accra",
    type: "article",
    images: [{ url: villaPhoto.src, alt: villaPhoto.alt }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: [villaPhoto.src],
  },
};

const NIGHTS = 2;
const guests = (tier: PricingTier) => rooms[0].occupancy * tier.rooms;

const facts: { label: string; value: string }[] = [
  { label: "Where", value: "Beyin, a coastal town in Ghana's Western Region, where the canoe to Nzulezu leaves" },
  { label: "By road", value: "About 316 km from Accra, usually five to seven hours each way" },
  { label: "By air", value: "About 40 minutes from Accra to Takoradi, then a drive of 90 km or so" },
  { label: "How long", value: "Two nights, Friday to Sunday, so that Saturday is free of driving" },
];

const faqsFor = (tiers: PricingTier[]): { q: string; a: string }[] => [
  {
    q: "Where can I go for a weekend from Accra?",
    a: "One choice is Beyin, on the coast of the Western Region. You sleep over the water at Aracuya and take the canoe to Nzulezu, the village on stilts, on Saturday. It is a long drive, so plan two nights.",
  },
  {
    q: "How far is Beyin from Accra?",
    a: "About 316 km. By road that is usually five to seven hours, depending on traffic and stops. You can also fly from Accra to Takoradi, which takes about 40 minutes, and drive the last 90 km or so.",
  },
  {
    q: "How much does a weekend at Aracuya cost?",
    a: `For two nights: ${tiers
      .map((t) => `${t.label} GH₵${(t.price * NIGHTS).toLocaleString("en-US")} for up to ${guests(t)} guests`)
      .join(", ")}.`,
  },
  {
    q: "Is the trip to Nzulezu in the price?",
    a: "No. Visitor fees for Nzulezu are paid in cedis at the visitor centre in Beyin, and they go to the community. Rates change, so ask us for the current figure when you plan your stay.",
  },
  {
    q: "Is it a good weekend for couples?",
    a: "Book 1 Room, which is for two people. We host one party a night, so nobody else shares the villa with you.",
  },
  {
    q: "Can you visit Nzulezu on a Saturday?",
    a: "Yes. Visits run from 8 am to 4 pm every day. The day to check first is Thursday, the lake's sacred day.",
  },
  { q: "Can I cancel?", a: CANCELLATION_POLICY },
];

function Rates({ tiers }: { tiers: PricingTier[] }) {
  return (
    <div className="mt-8 grid gap-4 sm:grid-cols-3">
      {tiers.map((t) => (
        <Link
          key={t.rooms}
          href={`/reserve?rooms=${t.rooms}`}
          className="group flex items-center justify-between gap-4 rounded-sm bg-green px-6 py-5 text-cream transition-colors hover:bg-green-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green sm:flex-col sm:items-start"
        >
          <span>
            <span className="block font-heading text-h4 font-light">{t.label}</span>
            <span className="block font-body text-small font-light text-cream/75">
              {NIGHTS} nights, up to {guests(t)} guests
            </span>
          </span>
          <span className="text-right sm:text-left">
            <span className="block font-heading text-h3 font-light">
              <Price ghs={t.price * NIGHTS} />
            </span>
            <span className="block font-body text-small font-medium underline underline-offset-4">
              Choose dates
            </span>
          </span>
        </Link>
      ))}
    </div>
  );
}

const linkStyle = "text-green underline underline-offset-4";
const eyebrowStyle = "font-body text-xs font-medium uppercase tracking-[0.2em] text-green";

export default async function WeekendFromAccraPage() {
  // The visitor's own prices, the ones /reserve charges them (docs/price-test.md).
  const tiers = tiersFor(await visitorArm()).toSorted((a, b) => a.rooms - b.rooms);
  const faqs = faqsFor(tiers);
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Article",
        headline: TITLE,
        description: DESCRIPTION,
        url: "https://aracuya.com/weekend-getaway-from-accra",
        image: `https://aracuya.com${villaPhoto.src}`,
        publisher: { "@type": "Organization", name: "Aracuya", url: "https://aracuya.com" },
      },
      {
        "@type": "FAQPage",
        mainEntity: faqs.map((f) => ({
          "@type": "Question",
          name: f.q,
          acceptedAnswer: { "@type": "Answer", text: f.a },
        })),
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <PhotoHero
        photo={villaPhoto}
        // A phone shows a tall crop: half the screen's pixel width is enough, as on /reserve.
        sizes="(max-width: 767px) 50vw, 100vw"
        eyebrow="Friday to Sunday"
        title="A weekend getaway from Accra"
        intro="Two nights in a villa on stilts in Beyin, five to seven hours away by road, with the canoe to Nzulezu on Saturday."
      />

      <section className="py-16 md:py-20">
        <Container>
          <div className="mx-auto max-w-4xl">
            <span className={eyebrowStyle}>The cost</span>
            <h2 className="mt-4 font-heading text-h2 font-light">What a weekend costs</h2>
            <p className="mt-4 max-w-2xl font-body text-body font-light leading-relaxed text-gray">
              The price for Friday and Saturday night at Aracuya, our three-bedroom villa. We host
              one party a night, so you have the villa to yourselves even with one room. Visitor
              fees for Nzulezu are separate, paid in cedis in Beyin.
            </p>
            <Rates tiers={tiers} />
          </div>

          <dl className="mx-auto mt-16 grid max-w-4xl gap-x-12 gap-y-8 sm:grid-cols-2">
            {facts.map((f) => (
              <div key={f.label} className="border-t border-gray-light pt-4">
                <dt className={eyebrowStyle}>{f.label}</dt>
                <dd className="mt-2 font-body text-body font-light leading-relaxed text-black">
                  {f.value}
                </dd>
              </div>
            ))}
          </dl>
        </Container>
      </section>

      <Section eyebrow="Friday" title="Accra to Beyin" tinted>
        <p>
          <strong className="font-medium text-black">By road.</strong> Take the coastal highway west
          through Takoradi to Beyin. Traffic and stops decide whether it is five hours or seven.
          Leave at noon and you should arrive between 5 pm and 7 pm. Leave after work at 5 pm and it
          will be between 10 pm and midnight.
        </p>
        <p>
          <strong className="font-medium text-black">By air.</strong> Fly from Accra to Takoradi and
          go on by car from there. This saves most of the drive, but not all of it: Beyin is still
          about 90 km further west.
        </p>
        <p>
          <strong className="font-medium text-black">Where you sleep.</strong> Aracuya stands on
          stilts over the water. It has three bedrooms, three baths and Wi-Fi.
        </p>
      </Section>

      <Section eyebrow="Saturday" title="The canoe to Nzulezu" photo={photos.canoeChannel}>
        <p>
          Nzulezu is a village built on stilts over Lake Tadane. No road goes there. The canoe
          leaves from Beyin, a short walk from the villa.
        </p>
        <p>
          The visitor centre opens at 8 am. Go then: canoes leave as they fill, and the morning is
          cooler. The ride is about an hour each way, with a guide and life jackets. With time to
          walk through the village, allow about three hours in all. In the dry season you walk
          roughly the first kilometre to reach deep enough water.
        </p>
        <p>
          Bring cedis for the visitor fees, a hat, sunscreen, drinking water, insect repellent, a dry
          bag for your phone and shoes you can walk in on wet ground.
        </p>
        <p>
          In the afternoon you can see Fort Apollonia in Beyin from outside, which takes about half
          an hour, or sit on the deck over the water. From October to August the Ghana Wildlife
          Society runs evening beach walks to see sea turtles nest or hatch.
        </p>
        <p>
          Read more in our{" "}
          <Link href="/nzulezu" className={linkStyle}>
            guide to visiting Nzulezu
          </Link>{" "}
          or the{" "}
          <Link href="/nzulenzu" className={linkStyle}>
            day at the village, hour by hour
          </Link>
          .
        </p>
      </Section>

      <Section eyebrow="Sunday" title="Back to Accra" tinted>
        <p>
          Keep most of the day for the road. Leave Beyin at 10 am and you should be in Accra between
          3 pm and 5 pm.
        </p>
        <p>
          If that is too much driving for two nights, fly between Accra and Takoradi, or stay a third
          night.
        </p>
      </Section>

      <section className="py-20 md:py-28">
        <Container>
          <div className="mx-auto max-w-2xl">
            <span className={eyebrowStyle}>Questions</span>
            <h2 className="mt-4 font-heading text-h2 font-light">
              A weekend from Accra: common questions
            </h2>
            <div className="mt-10 divide-y divide-gray-light border-y border-gray-light">
              {faqs.map((f) => (
                <details key={f.q} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-6 font-heading text-h4 font-light">
                    <h3>{f.q}</h3>
                    <span
                      aria-hidden
                      className="text-green transition-transform duration-300 group-open:rotate-45"
                    >
                      +
                    </span>
                  </summary>
                  <p className="mt-4 font-body text-body font-light leading-relaxed text-gray">
                    {f.a}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </Container>
      </section>

      <section className="bg-cream-dark py-20 md:py-28">
        <Container>
          <div className="mx-auto max-w-4xl">
            <span className={eyebrowStyle}>Book</span>
            <h2 className="mt-4 font-heading text-h2 font-light">Pick your weekend</h2>
            <p className="mt-4 max-w-2xl font-body text-body font-light leading-relaxed text-gray">
              Choose how many rooms you need, then your dates. Not sure yet?{" "}
              <a href={whatsappAskUrl()} target="_blank" rel="noopener noreferrer" className={linkStyle}>
                Ask us on WhatsApp
              </a>
              .
            </p>
            <Rates tiers={tiers} />
          </div>
        </Container>
      </section>
    </>
  );
}
