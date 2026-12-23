# ToolSuite — 100% Local Everyday Tools & Online Editors

A clean, modern, all-in-one local web workspace with everyday tools and online editors — **100% private, zero external network requests, zero AI API keys required**.

## Stack
- **PostgreSQL** (`server/db.js` via `pg` + `embedded-postgres` on `127.0.0.1:5432`) — offline local persistence in `server/data/pgdata` (or connects to your existing local PostgreSQL instance on `127.0.0.1`)
- **Express** (`server/server.js` on `127.0.0.1:5000`) — local-only REST CRUD for documents & app state, plus local compute engine (`server/compute.js`)
- **React + Vite** (`client/` on `127.0.0.1:5173`) — self-hosted Inter & JetBrains Mono fonts, light/dark mode, zero external CDNs
- **Node.js** runtime
- **Optional Rust Sidecar** (`rust-engine/` on `127.0.0.1:8081`) — optional native compute engine (when offline or uncompiled, Express transparently serves identical local results via `server/compute.js`)

## Included Tools
1. **PDF Studio** (`pdf-lib`, client-side private) — Merge, Extract/Split, Remove Pages, Rotate, Watermark, Page Numbers, Images → PDF
2. **Docs Editor** — Rich text Word-style editor with `.doc`, `.html`, and Print-to-PDF export + local PostgreSQL persistence
3. **Sheets Editor** — Spreadsheet grid with `=SUM()`, `=AVG()`, `=MIN()`, `=MAX()`, `=COUNT()`, math formulas & CSV import/export + local PostgreSQL persistence
4. **Markdown Editor** — Split-pane Markdown editor with live HTML preview, export & local PostgreSQL persistence
5. **Image Studio** — Resize, compress, rotate, flip, grayscale/brightness/contrast, watermark & PNG/JPG/WebP conversion
6. **Text & Writing Tools** — Word/char/line/read-time stats, case converter, dedupe, sort lines
7. **Dev & Compute Tools** — SHA-256/FNV-1a/CRC32 hasher, UUID generator, JSON formatter/minifier, Base64, URL encode/decode
8. **Everyday Utilities** — QR Code generator, Password generator, Unit converter, Loan/EMI calculator, Pomodoro timer

## Quick Start

### 1. Install Dependencies
```powershell
npm.cmd --prefix server install
npm.cmd --prefix client install
```

### 2. Start the Backend (Express + Offline PostgreSQL on 127.0.0.1:5000)
```powershell
cd server
npm.cmd start
```

### 3. Start the Frontend (React + Vite on 127.0.0.1:5173)
```powershell
cd client
npm.cmd run dev
```
Open **http://127.0.0.1:5173**.

### 4. Optional: Production Build & Local Serving
```powershell
npm.cmd --prefix client run build
node server/server.js --serve-dist
```
Then open **http://127.0.0.1:5000**.

### 5. Optional: Native Rust Engine
On Windows, Rust's MSVC target needs **Visual Studio Build Tools ("Desktop development with C++")** for `link.exe`. Once installed:
```powershell
cd rust-engine
cargo run --release
```
*(When the Rust binary is not running, Express automatically executes all `/api/rust/*` compute routes locally in-process via `server/compute.js` with zero errors.)*

### One-command launch
```powershell
.\start-all.ps1
```
