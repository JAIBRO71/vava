# Campus Canteen Operations

A local campus canteen prototype with three parts:

- a canteen operations dashboard (Node.js HTTP server + vanilla HTML/CSS/JS)
- an Expo student app in `mobile/` (Android and iOS)
- a separate Expo staff app in `staff-app/` for kitchen staff login, dish/pickup QR scanning, order handover and personal work counts

Everything runs on one computer and stores data in local JSON files. There is no external database. Optional online payments use Stripe Checkout in **test/sandbox mode** (only when `STRIPE_SECRET_KEY` is configured); the rest of the app stays local.

## What works

**Dashboard**

- Menu and stock management, including item descriptions, photos and kitchen assignment
- AI food photos: **Generate AI image** in the item editor builds a prompt from the item name + description and fetches a photo from a free online image generator (needs internet; a clear error shows when offline or unavailable). Manual JPG/PNG/WebP upload remains the fallback
- Billing counter and paid receipts: orders are sent to kitchens immediately when placed, students can pay online in the app, and cash payment is confirmed separately when the student arrives. Order details show the payment method, masked detail and transaction ID, and paid receipts print them
- Separate kitchen tickets, with each dish on a ticket able to be marked ready individually (even before payment); an order becomes ready once every item is prepared, and collection is staff-only: staff scan the student pickup QR or tap **Mark handed over** at the counter once the order is paid and ready, with a **Confirm pickup** popup before handover. Printing a kitchen ticket outputs date/time, the order number, order notes/pickup time if present, and each item with its own dish QR (staff scan it in the staff app to mark that dish ready), then the student pickup QR code at the end (billing receipts print without a QR)
- Estimated ready times based on how long recent orders from the same kitchen took around the same time of day (last 30 days, ±60 minutes), falling back to that kitchen's 30-day average, then to queue length
- Staff accounts in Settings: add/edit/deactivate staff, assign each to one kitchen, set or reset a 4–6 digit PIN
- Overview "Staff work today" table and Settings staff list showing each person's orders worked, dishes ready and total quantity (today and all time), with today's paid billing count for comparison
- The Kitchen tickets board shows only today's open tickets (it starts clean each day and drops tickets once fully collected), with a live per-kitchen **Open tickets at a glance** summary (open ticket counts, items still preparing, total quantity and oldest waiting time)
- End-of-day auto-close: on the local day change (checked at startup, every minute and on each API request) leftover open tickets/orders from earlier days become `Closed` (with `closedAt`); they stay in billing, spending/transaction history and payment reports, and closed orders reject pay/prepare/collect actions
- Payment reports
- Theme selection, including seasonal packs and custom packs, with independent dashboard display mode
- Display mode options: light and dark

**Student app**

- Student sign-in with Student ID + password (demo IDs from `fixtures/students.json`, locally stored salted scrypt password hashes, ready to swap for a college database later); the signed-in session is saved on the device and restored on launch, so students stay logged in until they use Switch student ID
- Themed home screen with decorative shapes drawn from the dashboard theme palette, themed pickup-QR/profile header buttons, menu descriptions, search, categories, favourites (saved per student on the device, retry with `♥ Favourites`), and cart
- Richer cart: order notes/instructions, pickup time choice (ASAP or a later half-hour slot), Clear cart button, suggested add-ons ("Goes well with" items, preferring other kitchens), and Reorder from past orders/Transaction history
- Order-ahead checkout: placing an order reserves stock and sends tickets to the kitchens immediately (with note and pickup time); choose **Pay at counter** or **Pay online** at checkout. Unpaid orders in the Orders tab have a **Pay online** button. When the server has Stripe test keys, **Continue to Stripe Checkout** opens Stripe's hosted checkout in an in-app WebView (card / UPI / net banking per your Stripe Dashboard; test mode uses no real money, and card details never touch the app or canteen server). Without Stripe keys, a local demo UPI/card/net-banking form is available offline (only the last 4 card digits are saved). Students can also pay cash at the billing counter when they arrive
- Live order status polling with an estimated ready time; the Orders tab shows every order placed that calendar day, starts fresh (empty) on the next day, and can be filtered by status (Pending, Preparing, Ready, Collected); orders auto-closed at end of day show as `Closed` and stay in Transaction history
- Local notification as soon as any item becomes Prepared while the app is open, even before payment (already-prepared items on first load do not notify)
- Pickup QR in **Your orders**: paid, uncollected orders have a **Show pickup QR** button plus the order number to show canteen staff at handover. Students do not scan or mark orders collected themselves — staff scan the pickup QR or tap **Mark handed over** in the staff app/dashboard, and the order becomes Collected only when every item is handed over
- Transaction history with Today, 7 days, 30 days, All time, and custom date ranges
- Change password in Settings (at least 6 characters; signs out other devices while keeping this phone signed in)
- Display mode (System / Light / Dark) that is remembered on the device across restarts
- Reduce-motion preference
- Theme colours are controlled only by the dashboard; students cannot change them

**Staff app (`staff-app/`)**

- Staff sign-in with Staff ID + PIN (accounts managed in dashboard Settings); the session is remembered on the device until Log out
- Continuous scanner: the camera stays live whenever the scanner is open; each scan shows a short auto-dismissing result banner (colour-coded success/info/error), then automatically re-arms without a "Scan again" screen. Dish QRs are kitchen-scoped and mark that dish ready (another kitchen's dish or an already-ready dish is rejected/not double-counted). Student pickup QRs (`canteen-pickup:<orderId>`) open a **Confirm pickup** popup and, once confirmed, hand over a paid, fully ready order from any active staff account and mark it Collected
- **Open kitchen tickets** list for the staff member's assigned kitchen (today only): order number, student, pickup/payment status, order note, items with quantity/status, waiting time, and a **Mark handed over** button (with a **Confirm pickup** popup) when the whole order is paid and all items are ready; refreshes with the work stats and pull-to-refresh
- "Your work today" counts for the signed-in person: orders worked, dishes marked ready, total quantity, recent scans, and all-time totals — for comparison with the billing system
- Dashboard branding and theme colours are read from the same dashboard settings

## Run locally

Install Node.js 20 or newer, then:

```powershell
npm install
npm start
```

Open http://localhost:3000. The first run creates sample data in `data/canteen.json`, and changes persist there.

Environment variables:

- `PORT` — defaults to `3000`
- `HOST` — defaults to `127.0.0.1` (loopback only)
- `CANTEEN_DATA_DIR` — data directory, defaults to `data/`
- `CANTEEN_IMAGE_API` — base URL for the free AI food-image generator, defaults to `https://image.pollinations.ai/prompt` (override for testing or another compatible endpoint)
- `STRIPE_SECRET_KEY` — Stripe **test mode** secret key (`sk_test_…`). When set, online payments use Stripe Checkout sandbox; when empty, the offline demo online-payment form is used. Keep it server-side only (never in the mobile app or git); root `.env.local` is loaded automatically and is gitignored
- `STRIPE_WEBHOOK_SECRET` — optional Stripe webhook signing secret (`whsec_…`) for `POST /api/stripe/webhook`; needed for `stripe listen` or a deployed webhook endpoint
- `STRIPE_CURRENCY` — three-letter currency for Checkout, defaults to `inr`
- `PUBLIC_BASE_URL` — optional public/HTTPS base URL used for Stripe return links; defaults to the request Host (e.g. `http://<PC-LAN-IP>:3001`), which is fine in test mode
- `STRIPE_API_BASE` — internal override for the Stripe API base URL (used by tests; leave unset normally)

To let a phone reach the backend, bind to all interfaces on a fixed port:

```powershell
$env:PORT='3001'; $env:HOST='0.0.0.0'; $env:CANTEEN_DATA_DIR='D:\fsd project\data\phone-demo'; node server.mjs
```

## Student app

Start the backend as above, then in a second terminal:

```powershell
Set-Location mobile
npm install
npx expo start --lan
```

Open the project in Expo Go by scanning the QR code, or by entering `exp://<PC-LAN-IP>:8081` manually.

- The phone and the computer must be on the same Wi-Fi network.
- Set `EXPO_PUBLIC_API_URL` in `mobile/.env.local` to the backend address reachable from the phone, for example `http://10.0.0.128:3001`.
- Without that variable, the Android emulator defaults to `http://10.0.2.2:3000` and other platforms default to `http://localhost:3000`.
- After adding or changing a native package, restart Expo with `npx expo start -c` and reload the app.

### Demo student accounts

Try `STU1024`, `STU1081`, `STU1036`, or `STU1102` with the default password `student123`. Student accounts are seeded and migrated into `db.studentAccounts` with salted scrypt password hashes; sessions are saved in `db.studentSessions` and remembered on the phone with AsyncStorage key `campus-canteen.last-student.v1`. Passwords can be changed from the student app's Settings. The college database link can later replace the local directory + credential store.

### Online payments — Stripe sandbox (test mode)

1. Create a Stripe account (or use an existing one) at `dashboard.stripe.com` and switch the Dashboard to **Test mode**.
2. Open **Developers → API keys** and copy the **Secret key** (`sk_test_…`). Only the secret key is needed — the app uses Stripe's hosted Checkout page, not Stripe.js/Elements.
3. Put it in a root `.env.local` file (gitignored) next to `server.mjs`:

   ```powershell
   # D:\fsd project\.env.local
   STRIPE_SECRET_KEY=sk_test_your_key_here
   STRIPE_WEBHOOK_SECRET=whsec_your_webhook_secret_here   # optional, see below
   ```

   Or set `$env:STRIPE_SECRET_KEY='sk_test_…'` before starting the server. Restart `node server.mjs` after changing it.
4. Confirm `http://localhost:3001/api/payments/config` returns `provider: "stripe"` and `testMode: true`.
5. In the student app, tap **Pay online** on an unpaid order → **Continue to Stripe Checkout**. The hosted checkout opens inside the app; the order is marked Paid when Stripe confirms payment (the app verifies on return, and the webhook can settle it in the background).

The phone and PC need internet access for Stripe Checkout (the rest of the canteen app stays local). Use Stripe's test payment methods in test mode — no real money moves:

- **Card:** `4242 4242 4242 4242`, any future expiry (e.g. `12/34`), any 3-digit CVC, any postal code. `4000 0025 0000 3155` triggers 3D Secure authentication; `4000 0000 0000 9995` is declined.
- **UPI / net banking:** these appear on Stripe Checkout only if enabled for your Stripe account/Dashboard; enable the payment methods you want in Stripe Dashboard → Payment methods.
- After paying, Stripe returns to `GET /api/payments/stripe/return`, which the app intercepts to verify the session and show the pickup QR. If you open the return URL in a browser, it just asks you to go back to the app.

**Optional webhook (recommended):** with the [Stripe CLI](https://docs.stripe.com/stripe-cli) running on the PC:

```powershell
stripe listen --forward-to localhost:3001/api/stripe/webhook
```

Copy the printed `whsec_…` into `STRIPE_WEBHOOK_SECRET` in `.env.local` and restart the server. The webhook verifies the `Stripe-Signature` header and settles paid orders even if the app closes before returning. For deployment, add the public HTTPS webhook URL in Stripe Dashboard and set `PUBLIC_BASE_URL` to your HTTPS origin (live mode requires HTTPS).

**Offline demo fallback:** if `STRIPE_SECRET_KEY` is not set, tap **Pay online** in the student app's Orders tab. Any valid-looking UPI ID (e.g. `demo@campus`), demo card `4111 1111 1111 1111` with a future expiry (`MM/YY`) and any 3–4 digit CVV, or a net-banking bank choice will succeed. This is an offline demo — no money moves and no real gateway is contacted; when Stripe is configured this demo endpoint is disabled.

## Staff app

Start the backend as above, then in another terminal:

```powershell
Set-Location staff-app
npm install
npm start
```

`npm start` runs Expo on port **8082** (`npx expo start --port 8082 --lan`). Open the project in Expo Go by scanning the QR code, or enter `exp://<PC-LAN-IP>:8082`. The app derives the backend host from the Expo host URI (port 3001); set `EXPO_PUBLIC_API_URL` in `staff-app/.env.local` if you need to override it.

### Demo staff accounts

Seeded on first run (and when an existing data file is migrated):

| Staff ID | PIN | Kitchen |
| --- | --- | --- |
| `STF101` | `1111` | South Indian |
| `STF102` | `2222` | Chinese |
| `STF103` | `3333` | Snacks |
| `STF104` | `4444` | Beverages |

Add, edit, reset PIN or deactivate staff in dashboard **Settings → Staff accounts**. Each account is assigned to one kitchen and can only mark that kitchen's dishes ready; any active staff account can scan a student pickup QR or tap **Mark handed over** to collect a paid, fully ready order. Each successful dish scan is recorded against the signed-in staff member (orders worked = distinct orders, dishes = item lines marked ready, quantity = sum of quantities).

## Try the workflow

1. Open **Menu & stock** to edit prices, quantities, kitchen assignments, and photos.
2. Place an order from the student app (or **Billing counter**). Stock is reserved and one kitchen ticket per kitchen appears immediately, before payment. In the student app you can choose **Pay online** at checkout or tap **Pay online** on an unpaid order in **Your orders**; otherwise pay cash at the counter.
3. Print the kitchen ticket from **Kitchen tickets**. Each dish prints with its own QR; staff sign in to the separate **Canteen Staff** app with their Staff ID + PIN and scan a dish QR to mark that dish ready (you can also mark items ready on the dashboard; tickets with multiple dishes also offer **Mark all ready**). The student is notified as soon as each item is ready; when all items are prepared, the order becomes ready for collection. Staff see their own orders/dishes counts in the app, and the dashboard Overview shows **Staff work today** next to today's paid billing count.
4. If the student pays at the counter, open the order at **Billing counter** and confirm cash received; online payments show up automatically as Paid with the method and transaction ID. Print the paid receipt or a kitchen ticket (kitchen tickets include the pickup QR at the end; paid receipts do not).
5. Hand over the order: counter staff scan the student's pickup QR (student app → **Your orders → Show pickup QR**, or the QR printed on the kitchen ticket) in the staff app, or tap **Mark handed over** in the staff app open tickets / dashboard order modal. Confirm the **Confirm pickup** popup; the order becomes Collected. The student app cannot mark orders collected itself.
6. In **Settings**, choose a theme and seasonal packs; the dashboard and student app update independently of each other's display mode.

Printing uses the browser print dialog. Automatic printer routing is not implemented.

## Checks

```powershell
npm test
```

The test uses a temporary data directory and verifies settings, preferences, student login/password change/session persistence, orders (including notes and pickup times), cash and demo online payment (UPI/card/net banking, ownership, validation, masked card storage, idempotency, closed-order rejection), Stripe Checkout sandbox flow against a mocked Stripe API (session creation parameters, ownership, unpaid rejection, verification, masked card summary, idempotent re-verify, signed webhook settlement, invalid/stale signature rejection, API error handling), historical estimates, spending history, pickup and dish QR codes, staff login/PIN, kitchen-scoped scanning, open staff tickets, staff-only handover/collection, work counts, menu descriptions, AI image generation (mocked endpoint + offline error), end-of-day auto-close, and menu validation.

Type-check the apps:

```powershell
Set-Location mobile
npx tsc --noEmit

Set-Location ..\staff-app
npx tsc --noEmit
```

## Current scope

This is a single-computer prototype. It intentionally does not include:

- Cloud/college-database authentication yet — students use local salted password credentials seeded for demo IDs, staff use local PIN accounts, and dashboard endpoints are unauthenticated (the credential boundary is ready to swap for the college database later)
- Live payment gateway activation — Stripe Checkout is integrated in **test/sandbox mode** (test keys only; no real money moves and live payments require live keys, a public HTTPS URL and Stripe account activation). Without Stripe keys, online payments fall back to the local demo form. Cash at the counter remains supported
- A shared/cloud database (data is local JSON; a move to Supabase PostgreSQL is possible later)
- Automatic printer routing or kitchen printer integration
- Push notifications

The pickup QR flow (QR on kitchen tickets and in the student app, scanned by staff to hand over) is implemented; the dashboard stays an unauthenticated local fallback.

## Layout

- `server.mjs` — HTTP API, order processing, and local persistence
- `public/` — dashboard screens and styles
- `mobile/` — Expo student app
- `staff-app/` — Expo kitchen staff app (login, dish/pickup QR scan, handover, personal work counts)
- `fixtures/students.json` — demo student directory
- `tests/` — integration checks
- `data/` — local data store (gitignored)
- `AGENTS.md` — project rules and conventions for AI agents
- `.opencode/skills/canteen-dev/SKILL.md` — development runbook
