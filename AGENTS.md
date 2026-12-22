# Campus Canteen — Agent Guide

This repository is a local, offline campus canteen prototype:

- `server.mjs` — Node.js HTTP API + JSON persistence (no framework, no runtime deps except `toqr`).
- `public/` — canteen dashboard (vanilla HTML/CSS/JS) served by `server.mjs`.
- `mobile/` — Expo / React Native student app (Expo SDK 58, RN 0.88, React 19).
- `tests/operations.test.mjs` — integration test that boots `server.mjs` on a temp data dir.
- `fixtures/students.json` — demo student IDs (`STU1024`, `STU1081`, `STU1036`, `STU1102`).

See `.opencode/skills/canteen-dev/SKILL.md` for the full runbook (ports, phone testing, Windows quirks).

## Checks (run after changes)

```powershell
# from repo root
npm test

# from mobile/
npx tsc --noEmit
```

## Product rules — do not break

- **Theme colours come only from dashboard settings** (`theme` + custom `packs`). Students can never change colours, only display mode.
- **Student display mode** is `system` (default, follows the phone) | `light` | `dark`. Server preference shape is exactly `{ mode, reduceMotion }`; legacy `canteen` maps to `system`; any legacy `theme` field is ignored.
- **Dashboard mode and student mode are independent.** Dashboard uses `dashboardMode`; student mode lives per student ID under `/api/students/:id/preferences`.
- **Student app remembers the chosen display mode on the device** via AsyncStorage key `campus-canteen.device-prefs.v1`; it is loaded before first render and is NOT reset on logout / "Switch student ID". After login, server preferences load and sync back to the device.
- **Student app remembers the last signed-in student on the device** via AsyncStorage key `campus-canteen.last-student.v1`; restored before first render, and cleared only by "Switch student ID" (which acts as sign-out).
- **Order ahead, pay on arrival:** `POST /api/orders` reserves stock, sets `status: 'Preparing'` and creates kitchen tickets immediately with `payment: 'Pending'`. Kitchens prepare items and mark them ready before payment. `POST /api/orders/:id/pay` only confirms cash payment (`payment: 'Paid'`, `paidAt`, `transactionId`) and keeps existing item/ticket readiness. Collection (item, ticket or order) requires `payment === 'Paid'`. The student app's Pending filter means unpaid (`payment !== 'Paid'`).
- **Item-ready alert:** readiness is tracked per order item (`item.status`: `New` → `Prepared` → `Collected`). A local notification (expo-notifications) fires when a poll observes an item change to `Prepared` while the app is open (regardless of payment); already-prepared items on first load do not notify. A `Preparing` order may have some ready items; `POST /api/orders/:orderId/items/:itemId/collect` marks an individual prepared item collected, and an order becomes `Collected` only once every item is collected. Kitchen tickets group items by kitchen and derive their status from their items; ticket-level prepare/collect endpoints still work for all items on that ticket.
- **Staff dish QR scan:** each printed kitchen ticket shows date/time, order number, every dish with its own QR (`canteen-ready:<orderId>:<itemId>`, served by `GET /api/item-qr/:orderId/:itemId`), then the student pickup QR at the end. The Expo app's **Kitchen staff scan** (on the login screen and in Settings, no student login required) scans a dish QR and calls item prepare to mark only that dish ready; it works before or after payment. The student pickup scanner still accepts only `canteen-pickup:<orderId>` and requires matching student + paid order to collect.
- **Student Settings spending card is named "Transaction history"** (not "Money spender" or "Transactions").
- **Student Orders tab shows the whole current day's orders** (loaded from the server, status polled), and clears to a clean page when the calendar day changes. Older orders remain visible in Transaction history.
- **Dashboard kitchen tickets and kitchen overview counts are today-only:** they use orders created on the current local calendar day and hide tickets whose status is `Collected`, so the board starts clean each day. Older tickets remain available through order history/billing.
- Orders show estimated ready time (`estimatedMinutes`, `estimatedReadyAt`) in both dashboard and phone.
- Demo auth only: student ID is looked up in `fixtures/students.json`, no password. There is no API authentication.

## Conventions

- Plain ESM JavaScript for server/dashboard (`server.mjs`, `public/app.js`); TypeScript/TSX in `mobile/App.tsx`.
- Match surrounding code style: compact code, validation with 400 responses and clear messages, no new dependencies unless necessary.
- Data lives under `data/` (gitignored); active phone-demo data dir is `data/phone-demo/`.
- Do not commit `data/`, `.env*.local`, logs, or `node_modules/`.
- After changing `server.mjs`, restart the running backend before testing. After adding a native Expo package, restart Metro (`npx expo start -c`) and reload the app.
