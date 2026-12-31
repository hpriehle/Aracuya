import { useEffect, useRef, useState } from "react";
import { WHATSAPP_DISPLAY } from "@/data/rooms";
import { whatsappAskUrl } from "@/lib/booking/whatsapp";
import { cn } from "@/lib/utils";

/** True once the number is on the clipboard. Refused or missing (in-app browsers): selects it, to copy by hand. */
export async function copyNumber(number: HTMLElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(WHATSAPP_DISPLAY);
    return true;
  } catch {
    window.getSelection()?.selectAllChildren(number);
    return false;
  }
}

/** "If you have any issues, send us a message on WhatsApp." `href`: the booking message, once it has dates; without it the link asks a plain question. */
export function BookingHelp({ href, isDark }: { href?: string; isDark: boolean }) {
  const number = useRef<HTMLSpanElement>(null);
  const [copiedAt, setCopiedAt] = useState(0); // 0: the button says "Copy"
  useEffect(() => {
    if (!copiedAt) return;
    const timer = setTimeout(() => setCopiedAt(0), 2000);
    return () => clearTimeout(timer);
  }, [copiedAt]);

  return (
    <>
      <p className={cn("mt-4 text-center font-body text-xs", isDark ? "text-cream/50" : "text-gray")}>
        If you have any issues,{" "}
        <a
          href={href ?? whatsappAskUrl()}
          // Only a booking message: the pre-paint script (src/app/reserve/prepaint.ts) and StayCtas read these links.
          data-whatsapp-booking={href ? true : undefined}
          target="_blank"
          rel="noopener noreferrer"
          className={cn("underline underline-offset-2", isDark ? "text-cream/80 hover:text-cream" : "text-green")}
        >
          send us a message on WhatsApp
        </a>
        .
      </p>
      {/* iPhones turn a bare number into a tel: link, which also breaks hydration. React puts this in <head>. */}
      <meta name="format-detection" content="telephone=no" />
      <div className={cn("flex items-center justify-center gap-2 font-body text-xs", isDark ? "text-cream/80" : "text-gray")}>
        <span ref={number} className="select-all whitespace-nowrap">
          {WHATSAPP_DISPLAY}
        </span>
        <button
          type="button"
          aria-label={copiedAt ? undefined : "Copy the number"}
          onClick={async () => setCopiedAt((await copyNumber(number.current!)) ? Date.now() : 0)}
          className={cn(
            "flex min-h-10 items-center rounded focus-visible:outline-2 focus-visible:outline-offset-2",
            isDark ? "hover:text-cream focus-visible:outline-cream" : "text-green focus-visible:outline-green"
          )}
        >
          {/* A fixed width, so "Copied" moves nothing. */}
          <span className={cn("w-16 rounded border py-1 text-center", isDark ? "border-cream/30" : "border-green/30")}>
            {copiedAt ? "Copied" : "Copy"}
          </span>
        </button>
        <span role="status" className="sr-only">
          {copiedAt ? "Copied" : ""}
        </span>
      </div>
    </>
  );
}
