// The Christmas page's payment wording follows the same switch and offer as the booking form (BookingCheckout).
export const PAY_TEXT =
  process.env.NEXT_PUBLIC_PAYSTACK === "on"
    ? { description: "Book direct online or on WhatsApp.", button: "Book online", calendar: "then pay online by card, Mobile Money or Ghana card to book." }
    : { description: "Book direct by card or on WhatsApp.", button: "Book by card", calendar: "then pay by card to book." };
