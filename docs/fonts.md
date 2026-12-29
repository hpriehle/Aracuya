# Fonts

Cormorant Garamond and Inter are woff2 files in `src/app/fonts`, loaded with `next/font/local` in `src/app/layout.tsx`.

**Why not `next/font/google`:** it asks Google for the fonts during every build. Google sometimes answers with a
URL of the form `fonts.gstatic.com/l/font?kit=...&skey=...`, which the build cannot read, and the deploy fails
(three Netlify builds, 27 and 29 December 2026). `src/fonts.test.ts` fails if that import comes back.

**The files** are Google Fonts' own variable woff2 files, latin subset, v21 of both families, byte-identical to what
the site served before. Each has its OFL licence next to it. `fallback.css` holds the fallback metrics
`next/font/google` generated, so the swap moves nothing.

**To update:**

1. With a current Chrome user agent, open
   `https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@300;400;500;600;700&display=swap` or
   `https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600&display=swap`.
2. Download the URL under `/* latin */` over the file here. If it is a `/l/font?kit=` URL, try again later.
3. Take the licence again from `github.com/google/fonts`, `ofl/<family>/OFL.txt`.
4. Only if the letter widths changed: recalculate the numbers in `fallback.css`.

**Characters outside latin** (`₵` is one) are not in these files; they need the family's `latin-ext` file too.
