# Product booklet and customer sign-in page

Added 2026-12-02. Delphic One is offered to outside customers, so the sign-in page is no longer Delphic-specific, and a public
product guide explains the product with real screens.

## What is where

| Piece | File | Notes |
|---|---|---|
| Sign-in page | `client/src/pages/auth/LoginPage.jsx` | New logo, generic copy ("Run your whole business from one place", "work email", `you@company.com`), "Explore Delphic One" button and "See what it can do" link to `/product` |
| Booklet page | `client/src/pages/product/ProductPage.jsx` | Public route `/product` (no login), lazy loaded in `client/src/app/App.jsx` |
| Booklet content | `client/src/pages/product/productData.js` | Stats, "why" pillars, 3 steps, and 12 sections (industries + shared modules), each with features and screens |
| Screens | `client/public/product/*.webp` | 54 screenshots, 1600 px wide, about 3.7 MB in total |
| Logo | `client/public/delphic-one-logo.png`, `delphic-one-mark.png`, `delphic-one-logo-white.png` | Cut from the owner's logo image with a transparent background; the white one is for dark backgrounds |

## Design

- Theme from the logo colours: deep blue `#0048A8`, sky blue `#0088E0`, text navy `#06306F`; light blue gradient
  (`#E6F0FC` -> `#C6DDF7` -> `#93BDEC`) on the sign-in brand panel and the booklet cover. Only these two pages use it; the app theme
  is unchanged.
- Main call to action: 52 px navy pill with a white circle arrow, soft blue shadow and a top sheen; secondary buttons are outlined pills
  of the same height.
- Booklet: sticky header (logo, section pills that highlight the section being read, Save as PDF, Sign in) and an industry strip
  (all 12 fit on one line from 1280 px; below that it scrolls with faded edges and keeps the current one in view). Cover with a
  collage of three screens and four stats; "Why Delphic One"; industry index; one section per industry (text and features beside the
  main screen, sides alternate, the rest of the screens in two columns, click to enlarge); "How it works"; closing call to action.
- "Save as PDF" uses the browser print with print styles (no header, sections kept together).

## Sections (12)

Recruitment & Staffing, IT Services & Project Delivery, People / Attendance / Payroll, Finance / Billing / Reporting, Real Estate
(Zephyr), Trading & Manufacturing (Gulati Industries), Investments / Funds / Advisory (Acconcy, incl. VC funds and portfolio company
P&L), Foundations (Gulati Foundation), Beverages & Private Investments (Zklyrera), Mining (Valterra), Pharma Distribution & Retail
(Novarex), Group Control Room.

## Retaking the screenshots

Tools are in `docs/features/product-booklet-tools/` (taken on the LOCAL app with local demo data; never against production).

1. Local API on 4000 and Vite on 5173 (see local dev startup). Install `playwright-core` in a scratch folder and use the installed
   Chromium (`%LOCALAPPDATA%\ms-playwright\chromium-1255`).
2. `node shoot.js plan4.json <outDir>` - signs in with env `E` / `P` (a local group super admin; the seed scripts need the same env), switches company per entry through
   `/auth/switch-org`, hides the "Group admin view" banner, and saves 1440x900 shots at 1.5x. Entry fields: `org` (slug), `path`,
   `file`, `wait`, `click` (tab name), `run` (Playwright code), `scroll`.
3. Convert to WebP 1600 px (quality 80) into `client/public/product/` with the same names as in `productData.js`.

Demo data added locally for the screens: `seed-pm.js` + `seed-pm2.js` (3 Project Management projects, 17 tickets in Delphic Global),
`seed-vc.js` (Acconcy Growth Fund I with 4 investors, a capital call, 3 portfolio companies funded from it with their own workspace
and monthly P&L, 2 locked months, a distribution). Novarex used the existing `npm run novarex:seed`.

## Open points

- "Talk to us" links to https://delphic.in; replace with the sales email / phone when given.
- Screens show the group's own company names and logos (demo data, stated in the footer). For outside marketing they may be retaken
  in neutral demo workspaces.
- No calendar / interview scheduling / AI interview screens yet (no demo data for them locally).
- Feature lists were written from the screens; the owner should read them before sharing with customers.
