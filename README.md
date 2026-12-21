# Campus Canteen Operations

Phase 1 is a local, working canteen operations website. It includes menu and stock management, cash billing, paid receipts, and separate kitchen tickets.

## Run locally

Install Node.js 20 or newer, then run

```powershell
npm start
```

Open http://localhost:3000. No package installation is required. The first run creates sample data in `data/canteen.json`. Changes persist there. Set `PORT` to change the port.

## Try the workflow

1. Open **Menu & stock** to edit prices, quantities and kitchen assignments.
2. Open **Billing counter** and create an order using a sample student ID.
3. Confirm cash received. Stock decreases and one ticket is created per relevant kitchen.
4. Print the paid receipt from the order view or print a kitchen ticket from **Kitchen tickets**.
5. Mark each ticket prepared. When all are prepared, the order becomes ready for collection.

Printing uses the browser’s print dialog. Automatic printer routing and QR printing are planned for a later phase.

## Checks

```powershell
npm test
```

The test uses a temporary data directory and verifies payment, stock, kitchen splitting and collection.

## Current scope

This is a single-computer prototype using Node.js, browser JavaScript and local JSON persistence. The sample student IDs are demonstration data. The mobile app, student sign-in, online payments, QR scanning and automatic printer integration are future phases.

No Supabase project was connected during this build. The local data store is a temporary Phase 1 choice. The intended shared database can be moved to Supabase PostgreSQL once a project is available.

## Layout

- `server.mjs` — HTTP API, order processing and local persistence
- `public/` — website screens and styles
- `tests/` — integration checks

## Phase 2 student app

The Expo app lives in `mobile/` and targets iOS and Android. It includes a menu, search, categories, cart, cash-order checkout and live status polling.

Start the backend with `npm start` from the project root. In a second terminal run

```powershell
Set-Location mobile
npm install
npm start
```

The Android emulator defaults to `http://10.0.2.2:3000`. The iOS simulator defaults to `http://localhost:3000`. For a physical phone, set `EXPO_PUBLIC_API_URL` to the reachable address of the demo backend before starting Expo. The backend defaults to loopback and accepts a `HOST` environment variable for local device testing. Use sample data for this prototype.

Student ID entry is a demo identifier. College password sign-in, online payments, pickup QR codes and durable mobile order history are still pending. Orders created in the app appear as pending at the billing counter and reach kitchens after cash confirmation.

The test directory is in `fixtures/students.json`. Try `STU1024`, `STU1081`, `STU1036` or `STU1102`. The mobile entry checks the ID against this directory and displays the matching profile. It is a demo lookup and does not verify a password.
