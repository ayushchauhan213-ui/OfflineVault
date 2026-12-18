# OfflineCredit – Offline Credit Limit & QR Sync Project

A full-stack **Node.js + Express + MySQL** and **Vanilla HTML/CSS/JS + IndexedDB + Web Crypto** proof-of-concept demonstrating:
- **1000 DEMO Credit Limit** on new user signup (`credit_limit`, `available_balance`, `due_amount`, `due_date`).
- **Offline QR Creation & Verification** using browser ECDSA P-256 signatures (`Web Crypto API`).
- **Live Camera QR Scanner & Image/Photo QR Upload** (`html5-qrcode`) on `scan.html` plus manual JSON fallback.
- **Local IndexedDB Queue (`RECEIVED_UNVERIFIED`) & Server Sync** (`/api/wallet/sync-offline`) with duplicate & balance/due checks.
- **Due Date (7-day window) & Repayment Flow** (`/api/wallet/repay`) to restore `available_balance` and clear `due_amount`.

## Setup Steps

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment:**
   Copy `.env.example` to `.env` and set your MySQL credentials (`DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`).

3. **Initialize database:**
   Run `database/schema.sql` in MySQL (`mysql -u root -p < database/schema.sql`).

4. **Start server:**
   ```bash
   npm start
   ```
   Open `http://localhost:3000` in your browser.
