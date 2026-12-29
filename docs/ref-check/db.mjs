// For abeiku.sh: a stub of Abeiku's database, one conversation per Ref line, and /login, which signs the browser in.
// Reads only; every write is answered with nothing. Made-up guests.
import http from "node:http";
import { createRequire } from "node:module";
const [, , port, web, app] = process.argv;
const { SignJWT } = await import(createRequire(`${app}/package.json`).resolve("jose"));
const H = "11111111-1111-4111-8111-111111111111";
const refs = { "101": "101", "101800": "101800", "000700": "000700", "200": "200", "199": "199", old: "meta-siteboard-rounds", none: null };
const conversations = [], chat_messages = [];
for (const [name, ref] of Object.entries(refs)) {
  const id = `c-${name}`, i = conversations.length, tail = ref ? `\nRef: ${ref}` : "", phone = `2332000000${i}0`;
  const add = (direction, body) => chat_messages.push({ id: `m${chat_messages.length}`, hotel_id: H, conversation_id: id, phone, direction, message_type: "text", body, raw_payload: {}, wa_message_id: null, sender_type: direction === "inbound" ? "guest" : "admin", sender_name: null, guest_state: "lead", step: null, created_at: new Date(Date.now() - 3600e3 + chat_messages.length * 1000).toISOString() });
  conversations.push({ id, hotel_id: H, phone, guest_name: `Test ${name}`, guest_state: "lead", step: null, last_message_at: new Date(Date.now() - i * 6e4).toISOString(), last_message_preview: "Hello", unread_count: 0, created_at: new Date().toISOString() });
  add("inbound", `Hello, I'd like to book 1 Room at Aracuya from Jan 8, 2027 to Jan 10, 2027. (GH₵700/night)\nNights: 2\nTotal: GH₵1,400\nGuests: 2${tail}`);
  add("outbound", "Welcome! We will check those dates.");
}
const tables = {
  conversations, chat_messages,
  hotels: [{ id: H, slug: "aracuya", name: "Aracuya", whatsapp_phone_number_id: "1", whatsapp_access_token: "stub", billing_exempt: true }],
  admin_users: [{ id: "u1", hotel_id: H, email: "t@example.com", session_version: 0, email_verified_at: "2026-01-01", role: "owner" }],
};
const jwt = await new SignJWT({ userId: "u1", hotelId: H, email: "t@example.com", hotelName: "Aracuya", role: "owner", sv: 0, typ: "admin" })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("1d").sign(new TextEncoder().encode("stub-secret"));
http.createServer((q, s) => {
  const u = new URL(q.url, "http://x");
  // Cookies ignore the port, so this one also signs in to the app next door.
  if (u.pathname === "/login") return s.writeHead(303, { "set-cookie": `admin_session=${jwt}; Path=/; HttpOnly`, location: `http://127.0.0.1:${web}/admin/communication/inbox` }).end();
  let rows = [...(tables[u.pathname.split("/").pop()] ?? [])];
  for (const [k, v] of u.searchParams) {
    if (v.startsWith("eq.")) rows = rows.filter((r) => String(r[k]) === v.slice(3));
    else if (k === "body" && v.startsWith("ilike.")) rows = rows.filter((r) => /^Hello.*like to book/is.test(r.body));
  }
  const at = (r) => String(r.last_message_at ?? r.created_at);
  if (u.searchParams.get("order")?.includes("desc")) rows.sort((a, b) => at(b).localeCompare(at(a)));
  if (q.method !== "GET" && q.method !== "HEAD") rows = [];
  const one = q.headers.accept?.includes("vnd.pgrst.object");
  s.writeHead(one && !rows.length ? 406 : 200, { "content-type": "application/json", "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}` });
  s.end(JSON.stringify(one ? (rows[0] ?? { code: "PGRST116", details: "The result contains 0 rows", message: "none" }) : rows));
}).listen(Number(port), "127.0.0.1");
