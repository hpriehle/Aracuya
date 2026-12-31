// What marks a booking the WhatsApp bot made (docs/bot-api.md).

export const BOT_SOURCE = "whatsapp_bot";

/** A name with no mail server behind it. */
const PLACEHOLDER_DOMAIN = "@no-email.aracuya.com";

/** For the payment provider only, which insists on an email. Never mailed by us, never passed on. */
export const placeholderEmail = (bookingId: string) => `${bookingId.toLowerCase()}${PLACEHOLDER_DOMAIN}`;

export const isPlaceholderEmail = (email: string | null | undefined) => !!email?.toLowerCase().endsWith(PLACEHOLDER_DOMAIN);

/** The guest's own email, or undefined when there is none or it is our placeholder. */
export const realEmail = (email: string | null | undefined) => (email && !isPlaceholderEmail(email) ? email : undefined);
