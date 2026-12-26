# VANTERA — Enterprise Work & Operations Management Platform

**Tagline:** One Platform. Every Operation. Total Control.

VANTERA is a single-organization, enterprise-grade Work & Operations Management Platform built with React, TypeScript, Vite, Material UI, and Firebase (Authentication, Cloud Firestore, Cloud Storage, and Firebase Hosting).

---

## Architecture & Modules

- **Authentication:** Email & Password, Server-side Username Resolution (`resolveUsernameForLogin`), and Passwordless Email Magic Link (`validateUserSession`), with no public self-registration.
- **RBAC & Governance:** Dynamic Roles & Permission Matrix (`Module → Feature → Action → Data Scope`), protected `super_admin` role, Department & Team structures, circular reporting prevention, and cursor-paginated immutable `auditLogs`.
- **Work Management:** Work Requests (`WR-YYYY-XXXXXX`), Work Categories & Policies, Work Orders (`WO-YYYY-XXXXXX`), Direct & Converted Work Orders, Execution & Verification.
- **Service Counter & Public Tracking:** Walk-in intake (`CTR-YYYY-XXXXXX`), idempotent transactions, Cash & Online Payment support, A4/Thermal Receipts with QR codes, and masked Public Tracking (`/track/:token`).
- **Payments & Assets:** Provider-independent Payment Gateway configuration with Secret Manager credentials, SSRF validation, HMAC webhook verification, and Asset Registry.
- **Dynamic Field Platform:** Central Field Library, Locked Properties, Reference Fields with server-side search, Deterministic Calculated Fields (zero `eval()`), and Lifecycle Management.
- **VANTERA Communications & Retention:** Real-time Direct Messages, Groups, Channels, Announcements, Replies, Threads, Granular Retention Policies with deterministic precedence (`Org → Dept → Channel`), Legal Holds, and Dry-Run Previews.

---

## Quick Start (Local Development & Emulators)

### 1. Prerequisites
- Node.js 20+ (tested on Node 24)
- Java 8+ (required for Firebase Local Emulator Suite)
- Firebase CLI (`npx firebase` is included in `devDependencies`)

### 2. Environment Configuration
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
For local emulator development, keep `VITE_USE_FIREBASE_EMULATORS=true`. Never place private keys, gateway secrets, or SMTP passwords in `VITE_` variables.

### 3. Start Firebase Emulators & Seed Baseline Data
In Terminal 1:
```bash
npx firebase emulators:start
```
In Terminal 2 (once emulators are running):
```bash
npm run seed
```
This provisions the initial **Platform Super Administrator**:
- **Email:** `admin@vantera.local`
- **Username:** `superadmin`
- **Password:** `VanteraAdmin!2026`

### 4. Start Frontend Development Server
In Terminal 3:
```bash
npm run dev
```

---

## Verification & Testing

- **Frontend Typecheck:** `npm run typecheck`
- **Frontend Lint:** `npm run lint`
- **Unit Tests:** `npm test`
- **Production Build:** `npm run build`

---

## Production Deployment

1. Configure your Firebase project (`firebase use <project-id>`).
2. Deploy rules, indexes, and hosting:
   ```bash
   npm run build
   npx firebase deploy
   ```
