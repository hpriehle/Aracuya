// /booked: the manager marks a paid booking from his phone.
//
// GET  /booked?k=<BOOKED_PAGE_TOKEN>  the private link, opened once: keeps the token in an httpOnly cookie
// GET  /booked                        the form (404 without the cookie)
// POST /booked                        { booking_ref, check_in, check_out, room, guest_name, phone, amount, paid_by, message }
//                                     or { action: "undo", booking_ref }
//
// One small HTML response with its CSS and script inside, and not a page in the site
// layout: no fonts, images, animation or Meta pixel to load on a slow connection.
// Bookings go through markBooked(), the same code as POST /api/booked.

import { NextRequest, NextResponse } from "next/server";
import { rooms } from "@/data/rooms";
import { PRICE_REF_LINE, testPrice } from "@/lib/ab/price";
import { addDays, nightlyFreeRooms } from "@/lib/booking/availability";
import { BOOKED_PAST_DAYS, markBooked, secretMatches } from "@/lib/booking/booked";
import { TOTAL_ROOMS, listBlocks, undoBooked } from "@/lib/booking/calendar";
import { REF_MEANINGS } from "@/lib/booking/ref-code";
import { siteOrigin } from "@/lib/booking/origin";
import { todayInGhana } from "@/lib/booking/pricing";

export const dynamic = "force-dynamic";

const COOKIE = "aracuya_booked";
const UNDO_MINUTES = 10;
const PRIVATE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };

const allowed = (request: NextRequest) =>
  secretMatches(request.cookies.get(COOKIE)?.value, process.env.BOOKED_PAGE_TOKEN);

const nothing = () => new NextResponse("Not found", { status: 404, headers: PRIVATE });

export async function GET(request: NextRequest) {
  const key = request.nextUrl.searchParams.get("k");
  if (key !== null) {
    if (!secretMatches(key, process.env.BOOKED_PAGE_TOKEN)) return nothing();
    // The token leaves the address bar; from now on the cookie opens the page.
    const origin = siteOrigin(request);
    const res = NextResponse.redirect(`${origin}/booked`, { status: 303, headers: PRIVATE });
    res.cookies.set(COOKIE, key, {
      httpOnly: true,
      secure: origin.startsWith("https"),
      sameSite: "lax",
      path: "/booked",
      maxAge: 365 * 86_400,
    });
    return res;
  }
  if (!allowed(request)) return nothing();

  // Check-in may be up to BOOKED_PAST_DAYS back, so the taken nights start there too.
  const from = addDays(todayInGhana(), -BOOKED_PAST_DAYS);
  const end = addDays(from, 366 + BOOKED_PAST_DAYS);
  let taken: string[] | null = null;
  try {
    const free = nightlyFreeRooms(await listBlocks(from, end), from, end, TOTAL_ROOMS);
    taken = Object.keys(free).filter((n) => free[n] === 0);
  } catch (err) {
    console.error("[booked] calendar", err);
  }
  const data = {
    min: from,
    taken,
    prices: Object.fromEntries(rooms[0].pricingTiers.map((t) => [t.rooms, t.price])),
    undoMinutes: UNDO_MINUTES,
    refs: REF_MEANINGS,
    // Price test on (docs/price-test.md): the 1 Room price the other arm sees.
    ...(testPrice() ? { test: testPrice() } : {}),
  };
  return new NextResponse(HTML.replace("__DATA__", JSON.stringify(data).replace(/</g, "\\u003c")), {
    headers: { ...PRIVATE, "Content-Type": "text/html; charset=utf-8" },
  });
}

export async function POST(request: NextRequest) {
  // The cookie is SameSite=Lax, so another site can't post here with it.
  if (!allowed(request)) return nothing();
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request", code: "invalid" }, { status: 400, headers: PRIVATE });
  }

  if (body.action === "undo") {
    const undone = await undoBooked(String(body.booking_ref ?? ""), UNDO_MINUTES).catch((err) => {
      console.error("[booked] undo", err);
      return false;
    });
    return undone
      ? NextResponse.json({ ok: true }, { headers: PRIVATE })
      : NextResponse.json(
          { error: "This booking can no longer be undone here.", code: "undo_closed" },
          { status: 409, headers: PRIVATE }
        );
  }

  // The site puts "Ref: 101" (before the codes "Ref: meta-campaign") in the guest's WhatsApp message: that is the ad they came from.
  const message = typeof body.message === "string" ? body.message : "";
  const line = /^\s*Ref:\s*(\S.*)$/im.exec(message)?.[1].trim();
  // A long campaign name is cut, never the price-test tag at its end (docs/price-test.md).
  const tag = /\.p\d{3,4}$/.exec(line ?? "")?.[0] ?? "";
  const siteRef = line && line.slice(0, 100 - tag.length).replace(/\.p\d{3,4}$/, "") + tag;
  const { status, body: json } = await markBooked({
    booking_ref: body.booking_ref,
    guest_name: body.guest_name,
    phone: body.phone,
    check_in: body.check_in,
    check_out: body.check_out,
    room: body.room,
    amount: body.amount,
    currency: "GHS",
    paid_by: body.paid_by,
    site_ref: siteRef,
  });
  return NextResponse.json(json, { status, headers: PRIVATE });
}

const tiers = [...rooms[0].pricingTiers].sort((a, b) => a.rooms - b.rooms);

// The script below avoids backticks and "${" so it can sit in this template as it is.
const HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Mark as booked · Aracuya</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#F7F5F0;color:#111;font:17px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:460px;margin:0 auto;padding:12px 16px 16px}
h1{font-size:22px;margin:4px 0 14px;color:#1E3329}
label,legend{display:block;font-weight:600;font-size:15px;margin:0 0 6px;padding:0}
fieldset{border:0;margin:0;padding:0;min-width:0}
.f{margin-bottom:12px}
.row{display:flex;gap:10px}.row>*{flex:1;min-width:0}
input[type=date],input[type=text],input[type=tel],textarea{width:100%;min-height:52px;padding:12px;font:inherit;color:inherit;background:#fff;border:2px solid #cfcabe;border-radius:10px}
textarea{min-height:64px;resize:vertical}
input:focus,textarea:focus{outline:0;border-color:#2D4A3E}
.pick{display:flex;gap:8px}
.pick label{flex:1;margin:0;position:relative}
.pick input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0}
.pick span{display:flex;align-items:center;justify-content:center;text-align:center;min-height:52px;padding:6px;background:#fff;border:2px solid #cfcabe;border-radius:10px;font-weight:600;font-size:15px}
.pick input:checked+span{background:#2D4A3E;border-color:#2D4A3E;color:#fff}
.pick input:focus-visible+span{outline:3px solid #7fa894}
.hint{font-size:14px;color:#555;margin:6px 0 0}
.bad{background:#fdecea;border:2px solid #c0392b;color:#8c1d12;border-radius:10px;padding:12px;margin:0 0 16px;font-weight:600}
.err{border-color:#c0392b!important}
button{width:100%;min-height:56px;font:inherit;font-weight:700;border-radius:10px;border:2px solid #2D4A3E;background:#2D4A3E;color:#fff}
button[disabled]{opacity:.5}
button.plain{background:#fff;color:#1E3329;margin-top:10px}
.ok{background:#e6f2ea;border:2px solid #2D4A3E;border-radius:12px;padding:16px;margin-bottom:16px}
.ok h2{margin:0 0 8px;font-size:22px;color:#1E3329}
.ok p{margin:0 0 6px}
.ok .warn{color:#8c1d12;font-weight:700;font-size:16px}
[hidden]{display:none!important}
</style>
</head>
<body>
<main>
<h1>Mark as booked</h1>

<div id="done" class="ok" hidden>
  <h2 id="done-title">Booked</h2>
  <p id="done-line"></p>
  <p id="done-meta" class="hint"></p>
  <div id="undo-box">
    <button type="button" id="undo" class="plain">Undo this booking</button>
    <p class="hint">Undo works for <span id="undo-min"></span> minutes and frees the dates. It does not take back what Facebook was told.</p>
  </div>
  <button type="button" id="again" class="plain" hidden>Enter another booking</button>
</div>

<form id="form" novalidate>
  <div class="f">
    <div class="row">
      <div><label for="ci">Check-in</label><input type="date" id="ci" required></div>
      <div><label for="co">Check-out</label><input type="date" id="co" required></div>
    </div>
    <p class="hint" id="taken"></p>
  </div>
  <p class="bad" id="clash" role="alert" hidden></p>

  <fieldset class="f"><legend>Rooms</legend>
    <div class="pick">
      ${tiers.map((t) => `<label><input type="radio" name="room" value="${t.rooms}"${t.rooms === TOTAL_ROOMS ? " checked" : ""}><span>${t.label}</span></label>`).join("")}
    </div>
  </fieldset>

  <div class="f"><label for="name">Guest name</label><input type="text" id="name" autocomplete="off" required></div>
  <div class="f"><label for="phone">Guest WhatsApp number</label><input type="tel" id="phone" inputmode="tel" autocomplete="off" placeholder="024 123 4567" required></div>

  <div class="f"><label for="amount">Amount paid (GH₵)</label><input type="text" id="amount" inputmode="decimal" autocomplete="off" required>
    <p class="hint" id="price"></p></div>

  <fieldset class="f"><legend>How they paid</legend>
    <div class="pick">
      <label><input type="radio" name="paid" value="momo" checked><span>Mobile Money</span></label>
      <label><input type="radio" name="paid" value="cash"><span>Cash</span></label>
      <label><input type="radio" name="paid" value="other"><span>Other</span></label>
    </div>
  </fieldset>

  <div class="f"><label for="message">Guest's WhatsApp message (optional)</label>
    <textarea id="message" placeholder="Paste it here. Its Ref: line tells us which advert the guest came from."></textarea>
    <p class="hint" id="ref" aria-live="polite"></p></div>

  <p class="bad" id="error" role="alert" hidden></p>
  <button type="submit" id="go">Mark as booked</button>
</form>
</main>
<script>
(function () {
  var D = __DATA__;
  var $ = function (id) { return document.getElementById(id); };
  var ci = $("ci"), co = $("co"), amount = $("amount"), go = $("go"), form = $("form");
  var taken = {}, amountTyped = false, busy = false, clash = false;
  (D.taken || []).forEach(function (n) { taken[n] = 1; });

  function add(d, n) { var t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function nice(d) { return new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }); }
  function short(d) { return new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }); }
  function money(n) { return "GH₵" + Number(n).toLocaleString("en-US"); }
  function nights() { var out = []; if (ci.value && co.value) for (var n = ci.value; n < co.value && out.length < 60; n = add(n, 1)) out.push(n); return out; }
  function room() { return Number(form.elements.room.value); }
  // A ref is made once per booking, so a second tap or a retry on a slow line is the same booking.
  function newRef() { var a = new Uint8Array(6); crypto.getRandomValues(a); return "MB-" + Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("").toUpperCase(); }
  var ref = newRef();

  // Booked nights, as runs: "26 Dec to 28 Dec".
  function showTaken() {
    if (!D.taken) { $("taken").textContent = "The calendar did not load, so booked nights are not shown here. They are still checked when you tap the button."; return; }
    var runs = [], list = Object.keys(taken).sort();
    list.forEach(function (n) { var last = runs[runs.length - 1]; if (last && add(last[1], 1) === n) last[1] = n; else runs.push([n, n]); });
    $("taken").textContent = runs.length
      ? "Booked nights: " + runs.slice(0, 12).map(function (r) { return r[0] === r[1] ? short(r[0]) : short(r[0]) + " to " + short(r[1]); }).join(", ") + (runs.length > 12 ? " and more later" : "") + "."
      : "No nights are booked yet.";
  }
  showTaken();

  function update() {
    if (ci.value) { co.min = add(ci.value, 1); if (!co.value || co.value <= ci.value) co.value = add(ci.value, 1); }
    var n = nights(), hit = n.filter(function (d) { return taken[d]; });
    clash = hit.length > 0;
    $("clash").hidden = !clash;
    if (clash) $("clash").textContent = "Already booked: " + hit.slice(0, 4).map(nice).join(", ") + (hit.length > 4 ? " and more" : "") + ". Choose other dates.";
    // Price test: the pasted message's Ref line ends in the 1 Room price the guest saw (101800, or p800 before the codes).
    var m = ${PRICE_REF_LINE}.exec($("message").value), seen = m ? Number(m[1]) : 0, one = D.prices[1];
    if (room() !== 1 || seen < one / 2 || seen >= D.prices[2]) seen = 0;
    var normal = n.length ? (seen || D.prices[room()]) * n.length : 0, count = n.length + (n.length === 1 ? " night" : " nights");
    $("price").textContent = !normal ? ""
      : seen && seen !== one ? "Test price: " + money(normal) + " for " + count + ". This guest saw " + money(seen) + " a night (price test)."
      : "Normal price: " + money(normal) + " for " + count + "."
        + (seen ? " This guest saw the normal price (price test)."
          : D.test && room() === 1 ? " A price test is running: this guest may have seen " + money(D.test) + " a night (" + money(D.test * n.length) + "). Paste their message below to know." : "");
    if (!amountTyped) amount.value = normal ? String(normal) : "";
    go.disabled = busy || clash;
  }
  // What the Ref code of the pasted message means: "101 = Meta ad, Siteboard rounds".
  function showRef() {
    var m = /^\\s*Ref:\\s*(\\d{3})(\\d{3,4})?\\s*$/im.exec($("message").value), means = m && D.refs[m[1]];
    $("ref").textContent = means ? m[1] + (m[2] || "") + " = " + means + (m[2] ? ", saw " + money(m[2]) + " a night for 1 Room" : "") : "";
  }
  ci.min = D.min;
  ci.addEventListener("change", update); co.addEventListener("change", update);
  Array.prototype.forEach.call(form.elements.room, function (r) { r.addEventListener("change", update); });
  amount.addEventListener("input", function () { amountTyped = amount.value !== ""; });
  $("message").addEventListener("input", update); $("message").addEventListener("input", showRef);
  // An error goes away as soon as the manager changes a field.
  function clearError(e) { $("error").hidden = true; if (e.target.classList) e.target.classList.remove("err"); }
  form.addEventListener("input", clearError); form.addEventListener("change", clearError);

  function post(body) {
    return fetch("/booked", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { j.httpStatus = r.status; return j; }); });
  }
  function fail(text, field) {
    $("error").textContent = text; $("error").hidden = false;
    var el = { check_in: ci, check_out: co, guest_name: $("name"), phone: $("phone"), amount: amount }[field];
    if (el) { el.classList.add("err"); el.focus(); }
  }

  // The last booking and its Undo. After "Enter another booking" it stays as a strip above the form (last.form).
  function showDone(last) {
    var left = D.undoMinutes * 60000 - (Date.now() - last.at);
    form.hidden = !last.form; $("done").hidden = false;
    $("done-title").textContent = last.form ? "Last booking" : "Booked";
    $("done-line").textContent = last.line;
    $("done-meta").className = last.meta === "sent" ? "hint" : "warn";
    $("done-meta").textContent = last.meta === "sent"
      ? "Facebook was told about this booking."
      : "Facebook was NOT told about this booking. The booking is saved and the office has been alerted.";
    $("undo-min").textContent = D.undoMinutes;
    $("undo-box").hidden = left <= 0; $("again").hidden = !!last.form;
    // When the undo time ends, the strip goes.
    if (last.form && left > 0) setTimeout(function () { if (localStorage.getItem("booked-last")) { localStorage.removeItem("booked-last"); $("done").hidden = true; } }, left);
    $("undo").onclick = function () {
      $("undo").disabled = true;
      post({ action: "undo", booking_ref: last.ref }).then(function (j) {
        if (!j.ok) throw new Error(j.error);
        localStorage.removeItem("booked-last");
        $("done-title").textContent = "Undone";
        $("done-line").textContent = "The dates are free again: " + last.line;
        $("done-meta").className = "hint";
        $("done-meta").textContent = "Facebook was not told about the undo.";
        $("undo-box").hidden = true;
        (last.nights || []).forEach(function (d) { delete taken[d]; }); showTaken(); update();
      }).catch(function (e) { $("undo").disabled = false; $("done-meta").className = "warn"; $("done-meta").textContent = e.message || "No connection. Try again."; });
    };
  }
  // A fresh form (new ref, fresh calendar); the last booking keeps its Undo until the time ends.
  $("again").onclick = function () {
    try { var last = JSON.parse(localStorage.getItem("booked-last")); last.form = 1; localStorage.setItem("booked-last", JSON.stringify(last)); } catch (e) {}
    location.reload();
  };

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (busy || clash) return;
    $("error").hidden = true;
    Array.prototype.forEach.call(form.querySelectorAll(".err"), function (el) { el.classList.remove("err"); });
    if (!ci.value) return fail("Choose the check-in date.", "check_in");
    if (!co.value) return fail("Choose the check-out date.", "check_out");
    var paid = Number(amount.value.replace(/[, ]/g, ""));
    if (!(paid > 0)) return fail("Enter the amount paid.", "amount");
    busy = true; go.disabled = true; go.textContent = "Saving…";
    post({
      booking_ref: ref, check_in: ci.value, check_out: co.value, room: room(),
      guest_name: $("name").value, phone: $("phone").value, amount: paid,
      paid_by: form.elements.paid.value, message: $("message").value
    }).then(function (j) {
      if (j.ok) {
        var last = { ref: ref, at: Date.now(), meta: j.meta, nights: nights(),
          line: $("name").value.trim() + ", " + nice(j.check_in) + " to " + nice(j.check_out) + ", " + j.room_label + ", " + money(j.amount) + "." };
        localStorage.setItem("booked-last", JSON.stringify(last));
        return showDone(last);
      }
      if (j.code === "dates_taken") {
        // Someone took a night since this page loaded. A new try is a new booking.
        nights().forEach(function (d) { taken[d] = 1; }); ref = newRef(); update();
        $("clash").textContent = "Those dates were just booked by someone else. Choose other dates.";
        $("clash").hidden = false; window.scrollTo(0, 0);
      } else fail(j.error || "Something went wrong. Try again.", j.field);
    }).catch(function () {
      fail("No connection. Tap the button again: the booking will not be entered twice.");
    }).then(function () { busy = false; go.textContent = "Mark as booked"; go.disabled = clash; });
  });

  // Coming back within the undo time still shows the last booking and its Undo.
  try {
    var last = JSON.parse(localStorage.getItem("booked-last") || "null");
    if (last && Date.now() - last.at < D.undoMinutes * 60000) showDone(last);
    else localStorage.removeItem("booked-last");
  } catch (e) {}
})();
</script>
</body>
</html>`;
