---
name: Campus Canteen Dev
description: Run, test and debug the Campus Canteen project - Node backend on port 3001, canteen dashboard, and Expo Go student app on the phone. Use when starting servers, testing on Expo Go, checking phone connectivity, or modifying menu, orders, themes, preferences, or transactions.
---

# Campus Canteen Dev Runbook

Project root: `D:\fsd project` (Windows PowerShell). The core app is **local / LAN-only** with no cloud deployment. Stripe Checkout **test/sandbox mode** (optional, enabled by `STRIPE_SECRET_KEY`) additionally calls Stripe's API and needs internet on the PC and phone; without keys the offline demo online-payment fallback is used.

## Layout

| Path | What |
| --- | --- |
| `server.mjs` | Node HTTP API + JSON store (`<dataDir>/canteen.json`) |
| `public/app.js`, `public/index.html`, `public/styles.css` | Dashboard UI served at `/` |
| `mobile/App.tsx` | Entire Expo student app (single big file): themed home, menu/descriptions, favourites, rich cart, orders + pickup QR, settings |
| `staff-app/App.tsx` | Separate Expo staff app: Staff ID + PIN login, continuous dish/pickup QR scanner with auto-rearming banner, open kitchen tickets + Mark handed over, personal work counts |
| `tests/operations.test.mjs` | Integration test (spawns server with temp data dir) |
| `fixtures/students.json` | Demo IDs: `STU1024`, `STU1081`, `STU1036`, `STU1102` |
| `data/phone-demo/` | Active demo data dir (gitignored) |

## Start the backend (phone demo)

```powershell
$env:PORT='3001'; $env:HOST='0.0.0.0'; $env:CANTEEN_DATA_DIR='D:\fsd project\data\phone-demo'; node server.mjs
```

- Dashboard: http://localhost:3001/
- Health check: `Invoke-WebRequest -UseBasicParsing http://localhost:3001/api/settings`; payment mode: `GET /api/payments/config`
- Default env values: `PORT=3000`, `HOST=127.0.0.1` (loopback only — phones cannot reach that).
- **Restart the backend after editing `server.mjs`**, otherwise stale routes/validation return "Not found" or old behavior.
- **Stripe sandbox:** put `STRIPE_SECRET_KEY=sk_test_…` (and optionally `STRIPE_WEBHOOK_SECRET=whsec_…`, `PUBLIC_BASE_URL=https://…`) in root `D:\fsd project\.env.local` (gitignored, auto-loaded on server start without overriding existing env vars) or set the PowerShell env vars before `node server.mjs`. `STRIPE_CURRENCY` defaults to `inr`. Restart the backend after changing keys. `GET /api/payments/config` reports `provider: 'stripe'`/`testMode: true`; without `STRIPE_SECRET_KEY` it reports `provider: 'demo'` and the offline demo pay form is used. Optional webhook forwarding: `stripe listen --forward-to localhost:3001/api/stripe/webhook`.

## Start the student app (Expo Go)

```powershell
Set-Location "D:\fsd project\mobile"
npx expo start --lan        # restart with -c after adding native packages
```

- `mobile/.env.local` holds `EXPO_PUBLIC_API_URL=http://10.0.0.128:3001` (the PC's current Wi-Fi IP; update it if Wi-Fi changes).
- Expo Go: open `exp://<PC-LAN-IP>:8081` (manual URL entry) or scan the QR from the terminal.
- Metro listens on 8081; backend on 3001. Check listeners if the app can't connect:
  `Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in 8081,3001 }`
- Phone must be on the **same Wi-Fi** as the PC (guest Wi-Fi/AP isolation or VPN will block it).
- If the phone can open `http://<PC-IP>:3001/api/settings` in Chrome but the app can't connect, restart Expo with `-c` so `.env.local` is reloaded.
- Native package changes (e.g. `@react-native-async-storage/async-storage`, `expo-notifications`, `react-native-webview`) require restarting Metro (`npx expo start -c --lan`) and reloading the app; Fast Refresh is not enough. `react-native-webview` (used for Stripe Checkout) is bundled in Expo Go.
- The phone needs internet access to load `checkout.stripe.com` when Stripe sandbox is enabled; LAN-only Wi-Fi without internet keeps the app usable with pay at counter (or demo fallback when no keys are configured).

## Start the staff app (Expo Go)

```powershell
Set-Location "D:\fsd project\staff-app"
npm start                   # expo start --port 8082
```

- Expo Go: open `exp://<PC-LAN-IP>:8082` (or scan the terminal QR). Runs alongside the student app on 8081.
- `staff-app/.env.local` (gitignored) can override the backend URL with `EXPO_PUBLIC_API_URL=http://<PC-LAN-IP>:3001`; by default the app derives the host from the Expo host URI (`Constants.expoConfig.hostUri`, port 3001).
- Demo staff accounts: `STF101/1111` (South Indian), `STF102/2222` (Chinese), `STF103/3333` (Snacks), `STF104/4444` (Beverages). Manage accounts in dashboard Settings (PIN 4–6 digits, one kitchen per account).

## Verify changes

```powershell
npm test                        # from repo root
npx tsc --noEmit                # from mobile/
npx tsc --noEmit                # from staff-app/
```

## API quick reference

- `GET /api/settings`, `PUT /api/settings` (`name`, `theme`, `logo`, `dashboardMode`, `packs` — up to 8 custom packs `pack-*`, hex colours)
- `GET/PUT /api/students/:id/preferences` — `{ mode: 'system'|'light'|'dark', reduceMotion }` only
- `POST /api/students/login` `{ studentId, password }` → `{ token, student }`; `GET /api/students/me` (Bearer token) → `{ student }`; `PUT /api/students/me/password` `{ currentPassword, newPassword }`; `POST /api/students/logout`
- `GET /api/orders`, `POST /api/orders` (optional `note`, `pickupAt`), `GET /api/orders/:id`, order payment/collect/kitchen actions. `POST /api/orders/:id/pay` confirms cash at the counter; `GET /api/payments/config` returns `{ provider: 'stripe'|'demo', stripeEnabled, currency, testMode, webhookConfigured }` (no secrets). With Stripe configured: `POST /api/orders/:id/pay-online/stripe` (student Bearer token, own unpaid non-Closed order) returns `{ provider, sessionId, url, orderId, testMode }` (or `{ alreadyPaid: true, order }`) after creating a Checkout Session; `POST /api/orders/:id/pay-online/stripe/verify` `{ sessionId }` confirms a paid Stripe session matching order/student/amount/currency and settles the order; `POST /api/stripe/webhook` verifies the `Stripe-Signature` header and handles `checkout.session.completed` (paid only) / `checkout.session.async_payment_succeeded`; `GET /api/payments/stripe/return` is the HTML return page intercepted by the app WebView. Demo fallback (only when Stripe is not configured): `POST /api/orders/:id/pay-online` accepts `{ method: 'UPI', upiId }`, `{ method: 'Card', cardNumber, cardName, expiry: 'MM/YY', cvv }` (stores only `•••• last4`), or `{ method: 'NetBanking', bank }`; sets `paymentChannel: 'Online'`, `paymentDetail`, `transactionId: 'ONL-…'`; idempotent if already paid. Collection endpoints reject student session tokens with 403; no token = dashboard fallback; `POST /api/staff/orders/:id/collect` (Bearer staff token) is the staff handover action (paid + all items Prepared/Collected; stamps `collectedBy*`)
- `POST /api/menu/generate-image` `{ name, description, category }` → `{ image, prompt }` (free online generator via `CANTEEN_IMAGE_API`, default pollinations.ai; 502 offline/unusable); `GET/POST/PUT/DELETE /api/menu` include `description` (≤300 chars)
- `GET /api/students/:id/orders?from=YYYY-MM-DD&to=YYYY-MM-DD` — spending history + summary (includes `Closed` orders)
- `GET /api/staff/tickets` (Bearer staff token) — today's open kitchen tickets for the staff member's assigned kitchen with order #, student, items/qty/status, note, pickup time, createdAt, `canHandOver`
- `GET /api/receipt-qr/:id` — SVG pickup QR (`canteen-pickup:<orderId>`)
- `GET /api/pickup-qr/:orderId` — JSON QR matrix `{ orderId, size, cells }` for the student app Show pickup QR view
- `GET /api/ticket-qr/:ticketId` — SVG pickup QR for a kitchen ticket (same pickup QR)
- `GET /api/item-qr/:orderId/:itemId` — SVG dish-ready QR (`canteen-ready:<orderId>:<itemId>`)
- `POST /api/staff/login` `{ staffId, pin }` → `{ token, staff, stats }`; `GET /api/staff/me` (Bearer token) → `{ staff, stats }`; `POST /api/staff/logout`
- `GET/POST /api/staff`, `PUT /api/staff/:id` — dashboard staff account management (never returns PIN hash/salt); `GET /api/state` staff entries include public fields + stats only, and no `staffSessions`
- `POST /api/orders/:orderId/items/:itemId/prepare` — with `Authorization: Bearer <staff token>` enforces the staff member's kitchen (403 otherwise) and credits the first prepare to that staff member; no token = dashboard action

## Invariants to preserve

- Dashboard themes only come from settings; student app takes colours from settings and only chooses `mode`.
- Dashboard mode (`dashboardMode`) is independent from student mode (`mode`). Student prefs never change settings.
- Student device theme memory: AsyncStorage key `campus-canteen.device-prefs.v1`, loaded before first render, persisted on every setPrefs, not cleared by logout / Switch student ID. Server pref loads after login and updates device storage.
- Remembered login (student): AsyncStorage key `campus-canteen.last-student.v1` stores `{ token, student }`, restored before first render; validated via `/api/students/me` (only 401 signs out; network failure keeps cached session). Only "Switch student ID" removes it and calls `/api/students/logout`. Legacy profile-only cache prefills Student ID but requires one password login.
- Remembered login (staff): AsyncStorage key `campus-canteen.staff-session.v1` stores `{ token, staff, stats }`; restored before first render and refreshed via `/api/staff/me`; only Log out or 401/403 clears it.
- Student passwords: `db.studentAccounts` keyed by Student ID with scrypt `passwordSalt`/`passwordHash`; fixture students seeded/migrated with `student123`. `db.studentSessions` holds bearer tokens server-side (persisted across restarts). Password change requires current password, new 6–100 chars, revokes other sessions of that student. `/api/state` excludes `studentAccounts` and `studentSessions`.
- Order ahead, pay online or at the counter: `POST /api/orders` reserves stock, sets `status: 'Preparing'` and creates kitchen tickets immediately with `payment: 'Pending'`. Kitchens can prepare items before payment; `POST /api/orders/:id/pay` confirms cash (`paymentMethod: 'Cash'`, `paymentChannel: 'Counter'`, `transactionId: 'TXN-…'`), preserving item/ticket statuses. **Stripe sandbox (default when `STRIPE_SECRET_KEY` is set):** `GET /api/payments/config` reflects whether Stripe is active; the student app opens the hosted Checkout `url` in a `react-native-webview` modal and intercepts the `/api/payments/stripe/return` URL to call the verify endpoint (close/cancel returns to the unpaid order). The server creates sessions using `order.total` (never a client amount), verifies `payment_status === 'paid'` plus metadata order/student, amount and currency before `settleOrder` with the Stripe PaymentIntent ID as `transactionId`, `paymentChannel: 'Online'`, `paymentGateway: 'Stripe'`, and only a safe method summary (card brand + last 4); webhook checks HMAC signature over the raw body and 300s timestamp tolerance. Raw card numbers/CVV never touch the app or server; Stripe secrets never appear in `/api/state`, `/api/payments/config` or responses; demo `/pay-online` is disabled when Stripe is configured. **Demo fallback (no `STRIPE_SECRET_KEY`):** `POST /api/orders/:id/pay-online` (student login token, order owner only) simulates UPI/Card/Net Banking payment locally; stores only masked last 4 card digits; never persist/expose raw card details. Both flows keep already-paid orders unchanged (idempotent); unpaid Closed orders reject start/verify/demo pay with 400. Collection requires `payment === 'Paid'`; Pending filter = unpaid. Student app has no scanner/camera dependency — it only displays the pickup QR inside paid order cards.
- Item-ready alerts: `expo-notifications` local notification on order item transition to `Prepared` during polling (app must be open, regardless of payment). Item prepare/collect is per item (`POST /api/orders/:orderId/items/:itemId/prepare|collect`); order is `Collected` only when all items are collected. Kitchen tickets group items by kitchen.
- Kitchen ticket print: date/time, order #, each dish with its own `canteen-ready:<orderId>:<itemId>` QR for staff scanning, then pickup QR (`canteen-pickup:<orderId>`) at the end. Staff scan dish QRs in the separate `staff-app/` (Staff ID + PIN, remembered session under AsyncStorage key `campus-canteen.staff-session.v1`), which calls item prepare with its Bearer token; the student app has no scanner at all — it shows its order number and pickup QR (Orders → Show pickup QR, fetched from `/api/pickup-qr/:orderId`) to present to staff. Only staff mark orders collected: staff app scans `canteen-pickup:<orderId>` or taps **Mark handed over**, showing a **Confirm pickup** popup first, then calls `POST /api/staff/orders/:id/collect` with the staff Bearer token; dashboard order modal **Mark handed over** opens a **Confirm pickup** confirm modal and uses the unauthenticated local fallback `POST /api/orders/:id/collect` (student tokens are rejected with 403). Any active staff account can hand over a paid order whose items are all `Prepared`/`Collected`; staff collection stamps `collectedBy*` on the order/items.
- Staff accounts: PINs hashed with scrypt + per-staff salt, sessions in `db.staffSessions`; never expose `pinHash`, `pinSalt` or sessions via `/api/state` or staff endpoints. Deactivating or resetting a PIN revokes that staff member's sessions. Work stats count distinct order IDs and line items where `preparedBy === staff.id` (first prepare only; rescans don't double-count), today by local calendar day.
- Estimated ready time: `estimateMinutes` uses historical kitchen ticket durations from orders created within ±60 min of the current local time-of-day over the last 30 days (time from order creation to last item `preparedAt`, 0 < duration ≤ 240 min), averaged and rounded with a 1-minute minimum; falls back to 30-day kitchen average, then `5 + 2 × (queued + quantity)`.
- Dashboard kitchen tickets board + kitchen overview open counts are scoped to today's local calendar day and hide `Collected`/`Closed` tickets; old tickets stay in order history/billing only. The Kitchen tickets screen has a per-kitchen open-ticket summary (open count, items still preparing, total quantity, oldest waiting time).
- End-of-day auto-close: `closeEndOfDayOrders()` runs at startup, every minute and before each API request; open orders/tickets created before the current local day become `Closed` (`closedAt`, `closeReason: 'End of day'`) and stay in billing/history/reports. Closed orders/tickets reject pay/prepare/collect with 400; `syncOrderStatus` keeps `Closed` as-is.
- Menu items carry `description` (≤300 chars; existing items migrated on startup); `menu/generate-image` prompt = name + description + category + food-photo guidance and fetches from `CANTEEN_IMAGE_API` (default `https://image.pollinations.ai/prompt`), returning a data URL; dashboard compresses it client-side before saving.
- Continuous scanner: staff app scanner stays mounted whenever open, shows a result banner over the camera for ~2–3 seconds and re-arms automatically; no separate "Scan again" button. It accepts dish QRs (`canteen-ready:<orderId>:<itemId>`, kitchen-scoped) and student pickup QRs (`canteen-pickup:<orderId>`, any active staff, paid + all items ready). Open kitchen tickets are listed below the scanner for the assigned kitchen, with **Mark handed over** when `canHandOver` is true.
- Student cart: note (≤200 chars), pickup slots (ASAP or later 30-min slots within 24h), Clear cart, "Goes well with" add-ons, Reorder, and per-student favourites in AsyncStorage key `campus-canteen.favourites.v1`. Home decorative shapes/header buttons use only dashboard theme colours (`colors.forest`, `colors.accent`).
- Settings spending card label is **"Transaction history"**.
- Demo auth: students sign in with Student ID + password (default `student123`); staff app uses Staff ID + PIN tokens; dashboard endpoints are unauthenticated in this local prototype.

## Gotchas

- **PowerShell `.exe` quarantine:** files written as `.exe` by PowerShell (`Set-Content`, `.NET`) are immediately renamed `*.EXE.PSDrop.unk`. To install/copy a binary, use `cmd /c copy ...` instead.
- **`opencode` CLI is not on PATH** on this PC (OpenCode runs as desktop app; global config is `C:\Users\JAY\.config\opencode\opencode.json`).
- `mobile/.env*.local`, root `.env*.local` and `data/` are gitignored; never commit them or Stripe keys.
- Stripe test card: `4242 4242 4242 4242`, any future `MM/YY`, any 3-digit CVC, any postal code. If Checkout shows "Invalid API Key" or return URL errors, check that the server was restarted with a proper `sk_test_…` key and that the phone/PC can reach the internet; `/api/payments/config` should show `provider: 'stripe'`.
- GitHub repo has an initial commit; keep commits focused and run checks before committing.
