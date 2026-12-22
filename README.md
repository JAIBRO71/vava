# Campus Canteen Operations

A local campus canteen prototype with two parts:

- a canteen operations dashboard (Node.js HTTP server + vanilla HTML/CSS/JS)
- an Expo student app in `mobile/` (Android and iOS)

Everything runs on one computer and stores data in local JSON files. There is no cloud service or external database.

## What works

**Dashboard**

- Menu and stock management, including item photos and kitchen assignment
- Cash billing counter and paid receipts: orders are sent to kitchens immediately when placed, and cash payment is confirmed separately when the student arrives
- Separate kitchen tickets, with each dish on a ticket able to be marked ready individually (even before payment); an order becomes ready once every item is prepared, and each prepared item can be collected on its own from the student app after payment; printing a kitchen ticket outputs date/time, the order number and each item with its own dish QR (staff scan it to mark that dish ready), then the student pickup QR code at the end (billing receipts print without a QR)
- The Kitchen tickets board shows only today's open tickets (it starts clean each day and drops tickets once fully collected); older orders remain in billing history
- Payment reports
- Theme selection, including seasonal packs and custom packs, with independent dashboard display mode
- Display mode options: light and dark

**Student app**

- Demo student ID sign-in (no password; IDs are checked against `fixtures/students.json`); the last signed-in student stays remembered on the device until Switch student ID is used
- Menu, search, categories, item detail, and cart
- Order-ahead checkout: placing an order reserves stock and sends tickets to the kitchens immediately; the student pays cash at the billing counter when they arrive
- Live order status polling with an estimated ready time; the Orders tab shows every order placed that calendar day, starts fresh (empty) on the next day, and can be filtered by status (Pending, Preparing, Ready, Collected)
- Local notification as soon as any item becomes Prepared while the app is open, even before payment (already-prepared items on first load do not notify)
- Kitchen staff scan mode (available on the login screen and in Settings, no student login needed): scan the QR next to a dish on a printed kitchen ticket to mark only that dish ready
- Pickup QR scanner using the phone camera to collect each ready item individually after payment; the order becomes Collected once every item is picked up
- Transaction history with Today, 7 days, 30 days, All time, and custom date ranges
- Display mode (System / Light / Dark) that is remembered on the device across restarts
- Reduce-motion preference
- Theme colours are controlled only by the dashboard; students cannot change them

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

### Demo student IDs

Try `STU1024`, `STU1081`, `STU1036`, or `STU1102`. The app checks the ID against `fixtures/students.json` and shows the matching profile. This is a demo lookup and does not verify a password.

## Try the workflow

1. Open **Menu & stock** to edit prices, quantities, kitchen assignments, and photos.
2. Place an order from the student app (or **Billing counter**). Stock is reserved and one kitchen ticket per kitchen appears immediately, before payment.
3. Print the kitchen ticket from **Kitchen tickets**. Each dish prints with its own QR; staff open **Kitchen staff scan** in the app and scan a dish QR to mark that dish ready (you can also mark items ready on the dashboard; tickets with multiple dishes also offer **Mark all ready**). The student is notified as soon as each item is ready; when all items are prepared, the order becomes ready for collection.
4. When the student arrives, open the order at **Billing counter** and confirm cash received, then print the paid receipt or a kitchen ticket (kitchen tickets include the pickup QR at the end; paid receipts do not).
5. In the student app, open the pickup scanner and scan the pickup QR printed on the kitchen ticket to mark each ready item picked up after paying.
6. In **Settings**, choose a theme and seasonal packs; the dashboard and student app update independently of each other's display mode.

Printing uses the browser print dialog. Automatic printer routing is not implemented.

## Checks

```powershell
npm test
```

The test uses a temporary data directory and verifies settings, preferences, orders, estimates, spending history, pickup and dish QR codes, and menu validation.

Type-check the mobile app:

```powershell
Set-Location mobile
npx tsc --noEmit
```

## Current scope

This is a single-computer prototype. It intentionally does not include:

- Real authentication or passwords (student IDs are demonstration data)
- Online payments (orders are paid in cash at the counter)
- A shared/cloud database (data is local JSON; a move to Supabase PostgreSQL is possible later)
- Automatic printer routing or kitchen printer integration
- Push notifications

The pickup QR flow (QR printed on kitchen tickets plus phone scanner) is implemented.

## Layout

- `server.mjs` — HTTP API, order processing, and local persistence
- `public/` — dashboard screens and styles
- `mobile/` — Expo student app
- `fixtures/students.json` — demo student directory
- `tests/` — integration checks
- `data/` — local data store (gitignored)
- `AGENTS.md` — project rules and conventions for AI agents
- `.opencode/skills/canteen-dev/SKILL.md` — development runbook
