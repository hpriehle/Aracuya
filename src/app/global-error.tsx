"use client";

// Shown instead of Next's bare "Application error" if the page crashes in the browser
// (seen once in an iPhone WhatsApp in-app browser): the guest can reload or message us.

import { WHATSAPP_NUMBER } from "@/data/rooms";

export default function GlobalError() {
  const button = { display: "block", margin: "12px auto 0", padding: "12px 24px", borderRadius: 4, fontSize: 15 };
  return (
    <html lang="en">
      <body style={{ background: "#111", color: "#f4efe6", fontFamily: "system-ui, sans-serif", textAlign: "center", padding: "30vh 24px" }}>
        <h1 style={{ fontSize: 22, fontWeight: 400 }}>Aracuya didn&apos;t load properly</h1>
        <button type="button" onClick={() => window.location.reload()} style={{ ...button, background: "#f4efe6", color: "#111", border: 0 }}>
          Reload the page
        </button>
        <a href={`https://wa.me/${WHATSAPP_NUMBER}`} style={{ ...button, color: "#f4efe6", width: "fit-content" }}>
          Or message us on WhatsApp
        </a>
      </body>
    </html>
  );
}
