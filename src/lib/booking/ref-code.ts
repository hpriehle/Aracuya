// The Ref line of a WhatsApp message as a few digits, so a guest never reads "meta-siteboard-rounds":
// source (1 digit), campaign (2), then for a visitor in the price test the 1 Room price they saw (3 or 4).
// "101" = meta + siteboard-rounds, "101800" = the same guest seeing GH₵800, "000700" = no ad, GH₵700.
//
// To add a campaign: one line in CAMPAIGNS here AND in Abeiku's copy of this table.
// Never change or reuse a code: guests have already sent it.

/** [code, utm_source, meaning] */
const SOURCES = [
  ["1", "meta", "Meta ad"],
  ["2", "ig", "Instagram"],
  ["3", "google", "Google"],
  ["4", "tiktok", "TikTok"],
  ["5", "chatgpt.com", "ChatGPT"],
  ["9", "other", "Other source"],
];

/** [code, utm_campaign, meaning] */
const CAMPAIGNS = [
  ["01", "siteboard-rounds", "Siteboard rounds"],
  ["02", "siteboard-loop", "Siteboard loop"],
  ["99", "other", "Other campaign"],
];

const CODE = /^([0-59])(\d\d)(\d{3,4})?$/;

const codeOf = (table: string[][], word: string, none: string) =>
  word ? (table.find((row) => row[1] === word.toLowerCase()) ?? table[table.length - 1])[0] : none;

/** "meta-siteboard-rounds" (whatsappAdRef) and "p800" (the price-test tag), either may be "" → "101800"; "" without both. */
export function encodeRef(adRef: string, priceTag = ""): string {
  if (!adRef && !priceTag) return "";
  const [source, ...campaign] = adRef.split("-");
  return codeOf(SOURCES, source, "0") + codeOf(CAMPAIGNS, campaign.join("-"), "00") + priceTag.replace("p", "");
}

/** encodeRef for the inline scripts that run before the page's JavaScript: the source of a function (adRef) → code. */
export const encodeRefScript = (priceTag = "") =>
  `(function(x){var f=function(t,w,n){if(!w)return n;for(var i=0;i<t.length-1&&t[i][1]!=w.toLowerCase();)i++;return t[i][0]},s=x.split('-');` +
  `return f(${JSON.stringify(SOURCES.map((row) => row.slice(0, 2)))},s.shift(),'0')+f(${JSON.stringify(CAMPAIGNS.map((row) => row.slice(0, 2)))},s.join('-'),'00')+'${priceTag.replace("p", "")}'})`;

const rowsOf = (source: string, campaign: string) =>
  [SOURCES.find((row) => row[0] === source), CAMPAIGNS.find((row) => row[0] === campaign)];

/** A code → the text the Ref line carried before: "101800" → "meta-siteboard-rounds.p800". Anything else (an old text, a code not in the table) comes back as it is. */
export function decodeRef(siteRef: string): string {
  const [, source, campaign, price] = CODE.exec(siteRef) ?? [];
  if (!source) return siteRef;
  const [s, c] = rowsOf(source, campaign);
  if (campaign !== "00" && !c) return siteRef;
  return [[s?.[1], c?.[1]].filter(Boolean).join("-"), price && `p${price}`].filter(Boolean).join(".");
}

/** Every source and campaign code → its meaning, for the /booked page: { "101": "Meta ad, Siteboard rounds", "000": "No ad", … }. */
export const REF_MEANINGS: Record<string, string> = Object.fromEntries([
  ["000", "No ad"],
  ...SOURCES.flatMap(([source]) =>
    ["00", ...CAMPAIGNS.map((row) => row[0])].map((campaign) => [
      source + campaign,
      rowsOf(source, campaign).flatMap((row) => row?.[2] ?? []).join(", "),
    ])
  ),
]);
