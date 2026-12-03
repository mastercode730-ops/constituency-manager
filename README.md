# INLD One Portal — Party Worker & Constituency Management (v2.0)

Full-stack **Indian National Lok Dal (INLD)** organisational & micro-voter constituency management portal built according to the complete BRD (13 Epics, 38 Use Case Flows), backed by **Node.js + Express + PostgreSQL 16**.

## Live Deployment
- **Production URL:** https://marketai.solutions/constituency/
- **Database:** Isolated PostgreSQL 16 database (`inld_one_portal`) on Hostinger VPS
- **Loaded Real Dataset:**
  - **22 Haryana Districts & 90 Vidhan Sabha Constituencies** (AC 1–90)
  - **244 Fatehabad Polling Booths**, **62 Villages**, **11 Zones**
  - **165+ Fatehabad Karyakartas / Office Bearers**
  - **2,56,302 Real Fatehabad Voters** with **18,647 Green-Marked Supporters**

## Role Accounts (Invite-Only — No Demo Credentials Shown on Login Screen)

| Role | Username | Password | Data Scope |
| :--- | :--- | :--- | :--- |
| **Admin (State HQ)** | `inld_admin` | `Inld@2026` | Whole Haryana (All modules, RBAC, Audit Log, Master Settings, Imports) |
| **District Admin** | `fatehabad_district` | `District@2026` | Fatehabad District only |
| **Constituency Admin** | `fatehabad_const` | `Const@2026` | Fatehabad Vidhan Sabha only |
| **Zone Admin** | `shehri_zone` | `Zone@2026` | Fatehabad Shehri Zone only |
| **Booth Admin** | `fatehabad_b006` | `Booth@2026` | Booth 6 (Swami Nagar) only — Green Marking & Task Completion |
| **Cell Admin** | `women_cell` | `Cell@2026` | Women Cell members |

## Running Locally

```powershell
npm install
npm start
```

Open **http://localhost:3000**.

To run the idempotent first-Admin setup script on a fresh database:
```powershell
npm run setup:admin
```
