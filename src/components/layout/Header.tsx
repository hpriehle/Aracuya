"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { useScrollDirection } from "@/hooks/useScrollDirection";
import { navigationLinks, isChristmasSeason } from "@/data/navigation";
import { STAY_EVENT, newYearsEveStay } from "@/lib/booking/availability";
import { Button } from "@/components/ui/Button";
import { CurrencyToggle } from "@/components/ui/CurrencyToggle";

// The menu brings the animation library (44 kB): fetched at the first tap on the menu button, not with the page.
const MobileMenu = dynamic(() => import("./MobileMenu").then((m) => m.MobileMenu), { ssr: false });

const noSubscribe = () => () => {};

export function Header() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [menuLoaded, setMenuLoaded] = useState(false);
  const { scrollDirection, scrollY } = useScrollDirection();
  const pathname = usePathname();

  // Pages with full-screen dark hero images — header can be transparent
  const hasDarkHero =
    pathname === "/" ||
    pathname === "/about" ||
    pathname === "/nzulezu" ||
    pathname === "/nzulezo" ||
    pathname === "/nzulenzu" ||
    pathname === "/reserve" ||
    (pathname.startsWith("/rooms/") && pathname !== "/rooms");

  const isScrolled = scrollY > 50 || !hasDarkHero;

  // Static HTML always carries the strip; the browser's clock hides it after the season.
  const showChristmas =
    useSyncExternalStore(noSubscribe, () => isChristmasSeason(), () => true) &&
    pathname !== "/christmas";

  // New Year's Eve offer on the pages that sell a stay: the count is the calendar's own, and the
  // strip goes when the night is full or past.
  const router = useRouter();
  const [nyeRooms, setNyeRooms] = useState(0);
  const sellsStay = pathname === "/" || pathname === "/reserve" || pathname === "/christmas";
  useEffect(() => {
    const night = newYearsEveStay()?.checkIn;
    if (!night || !sellsStay) return;
    fetch(`/api/availability?start=${night}&end=${night}`)
      .then((res) => res.json())
      .then((data) => setNyeRooms(data.nights?.[night] ?? 0))
      .catch(() => {}); // no count, no strip
  }, [sellsStay]);
  function bookNewYearsEve() {
    const stay = newYearsEveStay();
    if (!stay) return;
    // A booking widget on this page takes the dates; otherwise open /reserve with them.
    if (window.dispatchEvent(new CustomEvent(STAY_EVENT, { detail: stay, cancelable: true }))) {
      router.push(`/reserve?checkin=${stay.checkIn}&checkout=${stay.checkOut}`);
    }
  }
  const showNye = sellsStay && nyeRooms > 0;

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
        {showNye && (
          <div className="flex items-center justify-center gap-3 bg-green px-4 py-2 text-left text-small text-cream">
            <span>
              New Year&apos;s Eve on the water at Nzulezu · 31 Dec ·{" "}
              <strong className="font-medium whitespace-nowrap">
                {nyeRooms} room{nyeRooms === 1 ? "" : "s"} left
              </strong>
            </span>
            <button
              type="button"
              onClick={bookNewYearsEve}
              className="shrink-0 rounded bg-cream px-3 py-2 text-xs font-medium uppercase tracking-wide text-black transition-colors hover:bg-white"
            >
              Book 31 Dec
            </button>
          </div>
        )}
        {showChristmas && !showNye && (
          <Link
            href="/christmas"
            className="block bg-green px-5 py-2 text-center text-small text-cream transition-colors hover:bg-green-light"
          >
            Christmas and New Year on the water: 20 Dec to 3 Jan.{" "}
            <span className="underline underline-offset-2">
              See dates and rates
            </span>
          </Link>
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
            onClick={() => {
              setMenuLoaded(true);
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

      {menuLoaded && (
        <MobileMenu
          isOpen={mobileMenuOpen}
          onClose={() => setMobileMenuOpen(false)}
        />
      )}
    </>
  );
}
