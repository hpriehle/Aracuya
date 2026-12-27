import { MetaEvent } from "@/lib/meta/pixel";
import Image from "next/image";
import { afterCard, armCheck, beforeCard, noScriptStyle, pendingStyle } from "./prepaint";
import { BookingWidget } from "@/components/ui/BookingWidget";
import { TierPrice, TiersProvider } from "@/components/price/tiers";
import { nightly, priceTag, testPrice, tiersFor, type PriceArm } from "@/lib/ab/price";
import { abTagScript } from "@/lib/ab/split";

// Nothing of the request (its query, its cookies) is read here, so the pages that render this are built once and served from the CDN.
// Reading the query sent every visit to the server function, which takes about 5 s to start after a few quiet minutes.
// The booking card reads ?rooms= and ?payment= in the browser instead; ./prepaint.ts shows them before the first paint.
// Price test (docs/price-test.md): one built page per price arm; src/proxy.ts picks the visitor's by their price cookie.
/** `inTest`: the visitor holds a price cookie while the test is on, so their WhatsApp messages carry the price they see. */
export function ReserveView({ arm, inTest }: { arm: PriceArm; inTest: boolean }) {
  const tiers = tiersFor(arm);
  return (
    // Around the whole page: the "from" line follows the visitor's price of now as the card does, also in a tab left open.
    <TiersProvider value={tiers} tag={inTest && testPrice() ? `p${nightly(arm)}` : ""}>
    <section className="relative min-h-dvh w-full bg-black">
      {/* First, before anything with a price can be seen or pressed. */}
      {testPrice() && <script dangerouslySetInnerHTML={{ __html: armCheck(inTest ? arm : "") }} />}
      <MetaEvent name="ViewContent" params={{ content_name: "Reserve", content_type: "hotel" }} />
      {/* Does nothing on /reserve itself: only when this page is the control arm of /stay/<audience>. */}
      <script dangerouslySetInnerHTML={{ __html: abTagScript("control", priceTag(arm)) }} />

      {/* Cold ad clicks land here: show the villa on the water first, then the price and the card.
          Short on phones so "Select dates" is on screen in an in-app browser without scrolling. */}
      <div className="relative h-[40vh] min-h-[260px] w-full md:h-[75vh]">
        <Image
          src="/images/reserve/aracuya-villa-on-water.jpg"
          alt="Aracuya: a thatched floating villa on stilts over lily-covered water in Beyin, Ghana"
          fill
          priority
          quality={75}
          // A phone shows this 40vh tall: half the screen's pixel width is enough, and a third of the bytes.
          sizes="(max-width: 767px) 50vw, 100vw"
          className="object-cover object-[50%_60%]"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black" />
        <div className="absolute inset-x-0 bottom-0 px-5 pb-6 text-center">
          <h1 className="font-heading text-h2 font-light text-cream">A floating villa on the water</h1>
          <p className="mt-1 font-body text-small text-cream/80">
            Beyin, near Nzulezu · from{" "}
            <strong className="font-medium text-cream">
              <TierPrice /> a night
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
      <div className="relative flex justify-center px-5 pb-24">
        <div className="w-full max-w-md">
          <style dangerouslySetInnerHTML={{ __html: pendingStyle }} />
          <noscript>
            <style dangerouslySetInnerHTML={{ __html: noScriptStyle }} />
          </noscript>
          <script dangerouslySetInnerHTML={{ __html: beforeCard }} />
          <BookingWidget variant="dark" fromUrl />
          <script
            dangerouslySetInnerHTML={{
              __html: afterCard(Object.fromEntries(tiers.map((t) => [t.rooms, `GH₵${t.price.toLocaleString("en-US")}`]))),
            }}
          />
        </div>
      </div>
    </section>
    </TiersProvider>
  );
}
