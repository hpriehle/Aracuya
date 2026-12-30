"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSelectedLayoutSegments } from "next/navigation";
import { cn } from "@/lib/utils";
import { useScrollDirection } from "@/hooks/useScrollDirection";
import { navigationLinks } from "@/data/navigation";
import { STAY_EVENT, addDays, openWeekends, span } from "@/lib/booking/availability";
import { AB_PATH } from "@/lib/ab/split";
import { Button } from "@/components/ui/Button";
import { CurrencyToggle } from "@/components/ui/CurrencyToggle";
import { MobileMenu } from "./MobileMenu";

/** Pages with the open-weekends strip. The audience pages have it because their A/B control, the reserve page, does. */
export const sellsStayOn = (pathname: string, onReserve: boolean) => pathname === "/" || onReserve || AB_PATH.test(pathname);

export function Header() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Rendered from the first tap on: before it, the menu's links would make every page prefetch the pages they lead to.
  const [menuRendered, setMenuRendered] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const { scrollDirection, scrollY } = useScrollDirection();
  // The A/B control arm serves the reserve page under /stay/<audience> (docs/ab-split.md): the header treats it as /reserve.
  const onReserve = useSelectedLayoutSegments().join("/") === "reserve";
  const pathname = usePathname();

  // Pages with full-screen dark hero images — header can be transparent
  const hasDarkHero =
    pathname === "/" ||
    pathname === "/about" ||
    pathname === "/nzulezu" ||
    pathname === "/nzulezo" ||
    pathname === "/nzulenzu" ||
    onReserve ||
    (pathname.startsWith("/rooms/") && pathname !== "/rooms");

  const isScrolled = scrollY > 50 || !hasDarkHero;

  // Open weekends on the pages that sell a stay, straight from the calendar: the next three in the
  // coming twelve weeks with every room free on Friday and Saturday night. No open weekend, no strip.
  const router = useRouter();
  const [weekends, setWeekends] = useState<{ checkIn: string; checkOut: string }[]>([]);
  const sellsStay = sellsStayOn(pathname, onReserve);
  const audiencePage = AB_PATH.test(pathname) && !onReserve;
  useEffect(() => {
    if (!sellsStay) return;
    const today = new Date().toISOString().slice(0, 10); // Ghana is on UTC
    fetch(`/api/availability?start=${addDays(today, 1)}&end=${addDays(today, 90)}`)
      .then((res) => res.json())
      .then((data) => data.nights && setWeekends(openWeekends(data.nights, data.totalRooms, today)))
      .catch(() => {}); // no counts, no strip
  }, [sellsStay]);
  function bookStay(stay: { checkIn: string; checkOut: string }) {
    // A booking widget on this page takes the dates; otherwise open /reserve with them.
    if (window.dispatchEvent(new CustomEvent(STAY_EVENT, { detail: stay, cancelable: true }))) {
      router.push(`/reserve?checkin=${stay.checkIn}&checkout=${stay.checkOut}`);
    }
  }

  return (
    <>
      <header
        className={cn(
          "fixed top-0 left-0 right-0 z-50 transition-all duration-500",
          isScrolled
            ? "bg-cream/95 backdrop-blur-md shadow-sm"
            : "bg-transparent"
        )}
      >
        {sellsStay && weekends.length > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 bg-green px-4 py-2 text-small text-cream">
            <span>Weekends at Nzulezu · next open weekends:</span>
            <span className="flex gap-2">
              {weekends.map((stay) => (
                <button
                  key={stay.checkIn}
                  type="button"
                  onClick={() => bookStay(stay)}
                  aria-label={`Book Friday to Sunday, ${span(stay.checkIn, stay.checkOut)}`}
                  className="rounded bg-cream px-3 py-2 text-xs font-medium whitespace-nowrap text-black transition-colors hover:bg-white"
                >
                  Fri–Sun {span(stay.checkIn, stay.checkOut)}
                </button>
              ))}
            </span>
          </div>
        )}
        <div className="mx-auto flex max-w-[1280px] items-center justify-between px-5 py-5 md:px-10 lg:px-16">
          <Link
            href="/"
            className={cn(
              "font-mitchaella text-2xl tracking-wide transition-colors duration-300 md:text-3xl",
              !isScrolled && "text-white"
            )}
          >
            aracuya
          </Link>

          <nav className="hidden items-center gap-8 md:flex">
            {navigationLinks.map((link) => {
              const isActive =
                link.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(link.href);

              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cn(
                    "font-mitchaella text-small font-bold uppercase tracking-widest transition-colors duration-300",
                    isScrolled
                      ? "hover:text-green"
                      : "text-white/80 hover:text-white",
                    isActive && (isScrolled ? "text-green" : "text-white")
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="hidden items-center gap-4 md:flex">
            <CurrencyToggle variant={isScrolled ? "light" : "dark"} />
            <Button
              href="/reserve"
              size="sm"
              variant={isScrolled ? "primary" : "dark"}
            >
              Reserve
            </Button>
          </div>

          <button
            ref={menuButtonRef}
            onClick={() => {
              setMenuRendered(true);
              setMobileMenuOpen(true);
            }}
            className="flex flex-col gap-1.5 p-2 md:hidden"
            aria-label="Open menu"
            aria-expanded={mobileMenuOpen}
          >
            <span
              className={cn(
                "block h-[1.5px] w-6 transition-colors",
                isScrolled ? "bg-black" : "bg-white"
              )}
            />
            <span
              className={cn(
                "block h-[1.5px] w-6 transition-colors",
                isScrolled ? "bg-black" : "bg-white"
              )}
            />
          </button>
        </div>
      </header>

      {/* The audience pages' photo is short on phones: it starts lower by the strip's height, or the strip pushes the
          menu row over the headline. There from the start, so nothing jumps when the strip arrives. The links to the
          booking card (#book) stop below the taller header. */}
      {audiencePage && <div className="h-[76px] md:h-0 [&~main_#book]:scroll-mt-[140px]" />}

      {menuRendered && (
        <MobileMenu
          isOpen={mobileMenuOpen}
          onClose={() => {
            setMobileMenuOpen(false);
            menuButtonRef.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
