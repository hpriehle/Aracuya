"use client";

import { useRef, useEffect } from "react";
import Link from "next/link";
import { navigationLinks } from "@/data/navigation";
import { CurrencyToggle } from "@/components/ui/CurrencyToggle";

interface MobileMenuProps {
  isOpen: boolean;
  onClose: () => void;
}

export function MobileMenu({ isOpen, onClose }: MobileMenuProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const shownAt = useRef(0);

  useEffect(() => {
    if (!isOpen) return;
    shownAt.current = performance.now();
    overlayRef.current?.focus({ preventScroll: true });
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [isOpen]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") onClose();
    if (e.key !== "Tab") return;
    // Tab goes round inside the menu, not on to the page behind it.
    const stops = e.currentTarget.querySelectorAll<HTMLElement>("a, button");
    const [first, last] = [stops[0], stops[stops.length - 1]];
    const at = document.activeElement;
    if (e.shiftKey ? at === first || at === e.currentTarget : at === last) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  }

  return (
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label="Navigation menu"
      tabIndex={-1}
      data-open={isOpen || undefined}
      data-lenis-prevent
      onKeyDown={handleKeyDown}
      className="mobile-menu fixed inset-0 z-[60] flex flex-col items-center justify-center bg-green-dark outline-none"
    >
      <button
        onClick={(e) => {
          // It lies where the menu button was: the second tap of a double tap on that one must not close the menu.
          if (e.timeStamp - shownAt.current > 500) onClose();
        }}
        className="absolute top-5 right-5 p-3 text-cream"
        aria-label="Close menu"
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <line x1="4" y1="4" x2="20" y2="20" />
          <line x1="20" y1="4" x2="4" y2="20" />
        </svg>
      </button>

      <div className="mobile-menu-links flex flex-col items-center gap-8">
        {navigationLinks.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            onClick={onClose}
            className="font-heading text-4xl font-light text-cream transition-colors duration-300 hover:text-white"
          >
            {link.label}
          </Link>
        ))}
        <Link
          href="/reserve"
          onClick={onClose}
          className="mt-4 border border-cream/30 px-8 py-3 font-body text-small font-medium uppercase tracking-widest text-cream transition-colors duration-300 hover:bg-cream hover:text-green-dark"
        >
          Reserve
        </Link>
        <div className="mt-6">
          <CurrencyToggle variant="dark" />
        </div>
      </div>
    </div>
  );
}
