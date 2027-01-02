"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { lazyFile } from "@/components/ui/lazy-file";
import { Room } from "@/types/room";

// The viewer (and gsap with it) loads on the first tap, not with the booking pages' first screen.
const loadViewer = lazyFile(() => import("./Lightbox"));

/** The room's photos as a small row under a booking card. A tap opens the room page's viewer; the card keeps its state. */
export function RoomPhotoRow({ room }: { room: Room }) {
  const [index, setIndex] = useState<number | null>(null);
  const [viewer, setViewer] = useState<Awaited<ReturnType<typeof loadViewer>> | null>(null);
  const close = useCallback(() => setIndex(null), []);
  const images = [room.images.hero, ...room.images.gallery];

  function open(i: number) {
    setIndex(i);
    loadViewer().then(setViewer, close); // failed: the next tap asks again
  }

  useEffect(() => {
    if (index === null) return;
    // Caught before it reaches the card, which would close its calendar on the same Escape.
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    }
    // A tap elsewhere while the viewer is on its way takes the first one back: it must not open over the calendar or the form.
    function onClick() {
      if (!viewer) close();
    }
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("click", onClick, true);
    };
  }, [index, viewer, close]);

  // The row is just below a phone's first screen, where loading="lazy" fetches at once and the page's main photo paints later.
  // So the photos are asked for once the page has loaded, or when the guest scrolls before that.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const show = () => setReady(true);
    if (document.readyState === "complete") return show();
    window.addEventListener("load", show);
    window.addEventListener("scroll", show);
    return () => {
      window.removeEventListener("load", show);
      window.removeEventListener("scroll", show);
    };
  }, []);

  return (
    // data-stay-ctas: taps in here (the viewer too) leave the card's open calendar open, see BookingWidget.
    <div data-stay-ctas className="mt-4">
      <div className="-mx-5 flex gap-2 overflow-x-auto px-5 [scrollbar-width:none] md:mx-0 md:overflow-visible md:px-0">
        {images.map((src, i) => {
          const alt = room.images.alts[i] ?? `${room.name}, photo ${i + 1}`;
          return (
          <button
            key={src}
            type="button"
            aria-label={alt} // the button's name while its photo isn't there yet
            onClick={() => open(i)}
            aria-busy={(index === i && !viewer) || undefined}
            className="relative aspect-square w-24 shrink-0 cursor-pointer overflow-hidden rounded bg-gray/20 aria-busy:animate-pulse md:w-auto md:shrink md:flex-1"
          >
            {ready && (
              <Image
                src={src}
                alt={alt}
                fill
                sizes="85px" // shown at 96px: phones then take the 256px file, not the 384px one, twice the bytes
                className="object-cover"
              />
            )}
          </button>
          );
        })}
      </div>

      {index !== null && viewer && (
        // The page behind must not scroll: not by wheel (Lenis), not by a swipe.
        <div data-lenis-prevent className="touch-pinch-zoom">
          <viewer.Lightbox images={images} initialIndex={index} alt={room.name} onClose={close} />
        </div>
      )}
    </div>
  );
}
