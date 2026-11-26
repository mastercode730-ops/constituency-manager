# Constituency Manager — Fatehabad

Full-stack Election & Constituency Management System built with **Node.js, Express, and SQLite** (`node:sqlite`), featuring a modular single-page frontend and role-based access control.

## Quick Start

```bash
npm install
npm start
```

Open **http://localhost:3000** in your browser.

## Default Login Credentials

| Role | Username | Password | Scope |
|------|----------|----------|-------|
| **Chief Election Admin** | `admin` | `admin123` | Full constituency & user management |
| **Zone Parbhari** | `ramesh` | `zone123` | Assigned to `FATEHABAD SHEHRI` zone |
| **Booth Karyakarta** | `booth1` | `booth123` | Assigned to Booth `1 — KHANPUR` |

## Project Structure

- [server.js](file:///E:/consituency-manager-project/server.js) — Express REST API server, authentication, bulk Excel/CSV import handlers, and static frontend server.
- [src/db.js](file:///E:/consituency-manager-project/src/db.js) — SQLite database schema (`data/constituency.db`) and automatic seeding.
- [src/extract-seed.js](file:///E:/consituency-manager-project/src/extract-seed.js) — Extracts initial Fatehabad seed records (244 booths, 62 villages, 11 zones, 221 workers, 300 voters) from the prototype HTML into `data/seed/`.
- [public/index.html](file:///E:/consituency-manager-project/public/index.html) — Main application shell and login screen.
- [public/styles.css](file:///E:/consituency-manager-project/public/styles.css) — Custom responsive stylesheet and print styles.
- [public/app.js](file:///E:/consituency-manager-project/public/app.js) — Frontend SPA logic connected to the REST API.
