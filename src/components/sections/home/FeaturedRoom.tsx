"use client";

import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { ImageReveal } from "@/components/animation/ImageReveal";
import { FadeIn } from "@/components/animation/FadeIn";
import { Button } from "@/components/ui/Button";
import { rooms } from "@/data/rooms";
import { useCurrency } from "@/context/CurrencyContext";
import { useTiers } from "@/components/price/tiers";

const room = rooms[0];

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green";

export function FeaturedRoom() {
  const { formatPrice } = useCurrency();
  const tiers = useTiers();
  const cheapest = tiers.reduce((a, b) => (b.price < a.price ? b : a));
  const booking = (tier: (typeof tiers)[number]) => ({
    href: `/reserve?rooms=${tier.rooms}`,
    "aria-label": `Book ${tier.label}, ${formatPrice(tier.price)} a night`,
  });

  return (
    <section className="py-24 md:py-32">
      <Container>
        <SectionHeading
          title="Our Rooms"
          subtitle="Book one room, two, or the entire house"
        />

        <div className="grid items-center gap-12 md:grid-cols-2 md:gap-16">
          <ImageReveal
            src={room.images.hero}
            alt="Luxury suite interior at Aracuya"
            direction="left"
            aspectRatio="aspect-[3/4]"
          />

          <div className="text-center">
            <FadeIn>
              <p className="font-body text-body-lg font-light leading-relaxed text-gray">
                {room.description}
              </p>
            </FadeIn>

            <FadeIn delay={0.15}>
              <div className="mt-6 flex justify-center">
                <Link {...booking(cheapest)} className={`group flex items-baseline gap-1 ${focusRing}`}>
                  <span className="font-body text-small text-gray">From</span>
                  <span className="font-heading text-h2 font-light text-green decoration-1 underline-offset-4 group-hover:underline group-active:underline">
                    {formatPrice(cheapest.price)}
                  </span>
                  <span className="font-body text-small text-gray">/ night</span>
                </Link>
              </div>
            </FadeIn>

            <FadeIn delay={0.2}>
              <div className="mt-6 grid grid-cols-3 gap-4">
                {tiers.map((tier) => (
                  <Link
                    key={tier.rooms}
                    {...booking(tier)}
                    className={`block border border-gray-light px-3 py-3 text-center transition-colors hover:border-green focus-visible:border-green active:border-green ${focusRing}`}
                  >
                    <span className="block font-body text-xs uppercase tracking-widest text-gray">
                      {tier.label}
                    </span>
                    <p className="mt-1 font-heading text-h4 font-light text-green">
                      {formatPrice(tier.price)}
                    </p>
                    <span className="block font-body text-xs text-gray">
                      / night
                    </span>
                  </Link>
                ))}
              </div>
            </FadeIn>

            <FadeIn delay={0.3}>
              <div className="mt-10">
                <Button href="/rooms">View Rooms & Book</Button>
              </div>
            </FadeIn>
          </div>
        </div>
      </Container>
    </section>
  );
}
