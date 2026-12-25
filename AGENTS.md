# Campus Canteen — Agent Guide

This repository is a local, offline campus canteen prototype:

- `server.mjs` — Node.js HTTP API + JSON persistence (no framework, no runtime deps except `toqr`).
- `public/` — canteen dashboard (vanilla HTML/CSS/JS) served by `server.mjs`.
- `mobile/` — Expo / React Native student app (Expo SDK 58, RN 0.88, React 19).
- `staff-app/` — separate Expo / React Native kitchen staff app (login + dish/pickup QR scanning, order handover + own work stats, port 8082).
- `tests/operations.test.mjs` — integration test that boots `server.mjs` on a temp data dir.
- `fixtures/students.json` — demo student IDs (`STU1024`, `STU1081`, `STU1036`, `STU1102`).

See `.opencode/skills/canteen-dev/SKILL.md` for the full runbook (ports, phone testing, Windows quirks).

## Checks (run after changes)

```powershell
# from repo root
npm test

# from mobile/
npx tsc --noEmit

# from staff-app/
npx tsc --noEmit
```

## Product rules — do not break

- **Theme colours come only from dashboard settings** (`theme` + custom `packs`). Students can never change colours, only display mode.
- **Student display mode** is `system` (default, follows the phone) | `light` | `dark`. Server preference shape is exactly `{ mode, reduceMotion }`; legacy `canteen` maps to `system`; any legacy `theme` field is ignored.
- **Dashboard mode and student mode are independent.** Dashboard uses `dashboardMode`; student mode lives per student ID under `/api/students/:id/preferences`.
- **Student app remembers the chosen display mode on the device** via AsyncStorage key `campus-canteen.device-prefs.v1`; it is loaded before first render and is NOT reset on logout / "Switch student ID". After login, server preferences load and sync back to the device.
- **Student app remembers the signed-in student on the device** via AsyncStorage key `campus-canteen.last-student.v1` storing `{ token, student }`; restored before first render and validated in the background with `GET /api/students/me` (only a 401 ends the session; network errors keep the cached session). It is cleared only by "Switch student ID" (which calls `POST /api/students/logout` and acts as sign-out). Legacy cached profiles without a token are not treated as logged in; prefill the Student ID instead.
- **Student password system:** students sign in with Student ID + password. Local credentials live in `db.studentAccounts` keyed by Student ID using salted scrypt hashes (`passwordSalt`, `passwordHash`); demo fixture students are seeded with password `student123` on startup/migration. Sessions live in `db.studentSessions` (bearer tokens, persisted in JSON so remembered phone logins survive backend restarts). Endpoints: `POST /api/students/login`, `GET /api/students/me`, `PUT /api/students/me/password` (requires current password; new password 6–100 chars; revokes the student's other sessions), `POST /api/students/logout`. `/api/state` must never expose `studentAccounts`, `studentSessions`, or any password hash/salt fields. The local directory/credential store is the boundary to swap for the college database later.
- **Staff app remembers the signed-in staff member on the device** via AsyncStorage key `campus-canteen.staff-session.v1` storing `{ token, staff, stats }`; restored before first render and refreshed via `GET /api/staff/me` without forcing re-login. Only 401/403 (expired/deactivated/PIN reset) or Log out clears it.
- **Order ahead, pay on arrival:** `POST /api/orders` reserves stock, sets `status: 'Preparing'` and creates kitchen tickets immediately with `payment: 'Pending'`. Kitchens prepare items and mark them ready before payment. `POST /api/orders/:id/pay` only confirms cash payment (`payment: 'Paid'`, `paidAt`, `transactionId`) and keeps existing item/ticket readiness. Collection (item, ticket or order) requires `payment === 'Paid'`. The student app's Pending filter means unpaid (`payment !== 'Paid'`).
- **Item-ready alert:** readiness is tracked per order item (`item.status`: `New` → `Prepared` → `Collected`). A local notification (expo-notifications) fires when a poll observes an item change to `Prepared` while the app is open (regardless of payment); already-prepared items on first load do not notify. A `Preparing` order may have some ready items; `POST /api/orders/:orderId/items/:itemId/collect` marks an individual prepared item collected (staff token or dashboard fallback; student session tokens are rejected with 403), and an order becomes `Collected` only once every item is collected. Kitchen tickets group items by kitchen and derive their status from their items; ticket-level prepare/collect endpoints still work for all items on that ticket.
- **Staff QR scan & handover:** each printed kitchen ticket shows date/time, order number, every dish with its own QR (`canteen-ready:<orderId>:<itemId>`, served by `GET /api/item-qr/:orderId/:itemId`), then the student pickup QR at the end. Staff use the separate `staff-app/` (**Canteen Staff**), signing in with Staff ID + PIN to scan dish QRs and mark only that dish ready; it works before or after payment. Staff accounts live in dashboard Settings and are assigned to exactly one kitchen; item prepare with a staff token is rejected with 403 for another kitchen's dish. **Collection is staff-only:** the student app shows the order number and a pickup QR (`GET /api/pickup-qr/:orderId`, payload `canteen-pickup:<orderId>`) under Show pickup QR in its Orders tab but never marks items collected. Any active staff account can scan the student pickup QR in the staff app or tap **Mark handed over** (staff open tickets or dashboard order modal) to collect a paid order once all items are Prepared/Collected; staff-token collection uses `POST /api/staff/orders/:id/collect` and stamps `collectedBy`, `collectedByStaffCode`, `collectedByName` on the order/items when it becomes Collected. Legacy `items/:itemId/collect`, `tickets/:id/collect` and `orders/:id/collect` endpoints remain as the dashboard fallback (no auth token) and reject student session tokens with 403. Seeded demo staff: `STF101/1111` South Indian, `STF102/2222` Chinese, `STF103/3333` Snacks, `STF104/4444` Beverages.
- **Staff work records:** when a staff-token scan changes an item from not-ready to `Prepared`, the server stamps `preparedBy`, `preparedByStaffCode` and `preparedByName` on that item (repeat scans of an already-ready item do not double-count). Per-staff stats count distinct orders worked, dishes (line items) ready, and total quantity today and all-time, exposed in `GET /api/staff/me`, login response, `/api/state` sanitized staff stats, and the dashboard Staff work / Settings views; the dashboard compares staff work today with paid billing today. PINs are stored as scrypt hashes/salts and staff sessions as server-side tokens; `/api/state` must never expose PIN hashes, salts or session tokens.
- **Estimated ready time uses history:** for each kitchen, estimate from past tickets whose order was created within ±60 minutes of the current local time-of-day in the last 30 days (ticket duration = order creation to last item `preparedAt`, 0 < duration ≤ 240 min); average and round to at least 1 minute. If no comparable-time history exists, fall back to the kitchen's 30-day average, then to `5 + 2 × (queued + ordered quantity)` minutes.
- **Student Settings spending card is named "Transaction history"** (not "Money spender" or "Transactions").
- **Student Orders tab shows the whole current day's orders** (loaded from the server, status polled), and clears to a clean page when the calendar day changes. Older orders remain visible in Transaction history.
- **Dashboard kitchen tickets and kitchen overview counts are today-only:** they use orders created on the current local calendar day and hide tickets whose status is `Collected` or `Closed`, so the board starts clean each day. Older tickets remain available through order history/billing. The Kitchen tickets page also shows a per-kitchen open-ticket summary (counts, pending/total quantity, oldest waiting time); the staff app shows open tickets for the staff member's kitchen via `GET /api/staff/tickets`.
- **End-of-day auto-close:** on local day change (startup, every minute, and each API request) leftover open orders/tickets from earlier days become `Closed` with `closedAt`/`closeReason`; billing, spending/transaction history and payment reports keep them, while pay/prepare/collect endpoints reject closed orders/tickets with 400. `syncOrderStatus` must preserve `Closed`.
- **Order extras:** `POST /api/orders` accepts optional `note` (≤200 chars) and `pickupAt` (valid ISO time, within the next 24h; null/omitted = ASAP); both are stored on the order, shown on kitchen tickets/staff open tickets/student orders, and printed on kitchen tickets.
- **Menu descriptions & AI images:** menu items have `description` (≤300 chars, shown in dashboard/student app and editable in the item modal; seed items have defaults migrated on startup). `POST /api/menu/generate-image` takes `{ name, description, category }`, builds a prompt and fetches a JPG/PNG/WebP from `CANTEEN_IMAGE_API` (default pollinations.ai) returning `{ image: data:image/..., prompt }`; offline/unusable responses return 502 with a clear message. Manual JPG/PNG/WebP upload remains the fallback and menu image validation (data URL ≤650000 chars) stays.
- **Continuous staff scanner:** the staff app camera stays live while open; each scan overlays a short auto-dismissing result banner and auto-rearms (no separate Scan again screen). Repeat scans of an already-ready dish do not double-count.
- **Student cart extras:** order note, pickup time slots (ASAP or next half-hour times), Clear cart, suggested "Goes well with" add-ons (preferring other kitchens), Reorder from orders/Transaction history, and device-stored favourites per student under AsyncStorage key `campus-canteen.favourites.v1`. Home uses decorative theme-palette shapes and themed pickup-QR/profile header buttons; theme colours still come only from dashboard settings.
- Orders show estimated ready time (`estimatedMinutes`, `estimatedReadyAt`) in both dashboard and phone.
- Demo auth: students use fixture IDs (`fixtures/students.json`) with local passwords (default `student123`); staff use Staff ID + PIN accounts managed in dashboard Settings; dashboard endpoints remain unauthenticated (local prototype).

## Conventions

- Plain ESM JavaScript for server/dashboard (`server.mjs`, `public/app.js`); TypeScript/TSX in `mobile/App.tsx`.
- Match surrounding code style: compact code, validation with 400 responses and clear messages, no new dependencies unless necessary.
- Data lives under `data/` (gitignored); active phone-demo data dir is `data/phone-demo/`.
- Do not commit `data/`, `.env*.local`, logs, or `node_modules/`.
- After changing `server.mjs`, restart the running backend before testing. After adding a native Expo package, restart Metro (`npx expo start -c`) and reload the app.
