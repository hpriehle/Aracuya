// On a slow phone the booking card is on screen seconds before its code. A tap on "Select dates" or a room option
// in that gap is kept by earlyTapScript (inline, before the card), shown at once by earlyTapStyle, and done by
// BookingWidget when it arrives (replayEarlyTaps).

/** Goes before the card. Stops listening once the card has taken window.__earlyTaps. */
export const earlyTapScript =
  `(function(w,d){var q=w.__earlyTaps=[];d.addEventListener('click',function(e){` +
  `var t=w.__earlyTaps==q&&e.target.closest&&e.target.closest('[data-open-calendar],[data-tier-rooms]'),r;if(!t)return;` +
  `r=t.getAttribute('data-tier-rooms');` +
  // One room is the tapped one: the last.
  `if(r)[].forEach.call(d.querySelectorAll('[data-tier-rooms][data-early]'),function(x){x.removeAttribute('data-early')});` +
  `t.setAttribute('data-early','');q.push(r||'dates')},!0)})(window,document)`;

/** The tapped field says "Opening…"; the tapped room is underlined and the price of the other one fades. */
export const earlyTapStyle =
  `[data-open-calendar][data-early]{opacity:.75}[data-open-calendar][data-early]>span{font-size:0}` +
  `[data-open-calendar][data-early]>span:after{content:"Opening\\2026";font-size:var(--text-small)}` +
  `[data-tier-rooms][data-early]{border-color:currentColor}` +
  `:has(>[data-early])>[data-tier-rooms]:not([data-early]){border-color:transparent}` +
  `:has(>[data-tier-rooms][data-early])~p{opacity:.4}`;

/**
 * What the early taps add up to, in the order they were made: the last room tapped that the card offers, and whether
 * "Select dates" was tapped (however often: it only ever opens). Anything else in the list is not a tap.
 */
export function replayEarlyTaps(taps: unknown, offered: number[]): { rooms: number | null; dates: boolean } {
  let rooms: number | null = null;
  let dates = false;
  for (const tap of Array.isArray(taps) ? taps : []) {
    if (tap === "dates") dates = true;
    else if (typeof tap === "string" && offered.includes(Number(tap))) rooms = Number(tap);
  }
  return { rooms, dates };
}
