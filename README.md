# CyberAware — Colombia Cybersecurity Marketplace

Interactive prototype implementing the **CyberAware Application Module Breakdown** (Customer, Provider, and Admin portals) backed by **MySQL / TiDB Cloud** (`mysql2`) and ready for **Vercel** deployment.

## Run Locally

```bash
cd cyberaware-prototype
npm install
npm start
```

Open **http://localhost:3040** (or run `start.bat`).

## Deploy to Vercel

1. Push the `cyberaware-prototype` folder to GitHub (or run `npx vercel --prod` from inside `cyberaware-prototype`).
2. In **Vercel Project Settings → Environment Variables**, configure:
   - `DB_HOST` = `gateway01.ap-northeast-1.prod.aws.tidbcloud.com`
   - `DB_PORT` = `4000`
   - `DB_USER` = `<your TiDB Cloud user>`
   - `DB_PASSWORD` = `<your TiDB Cloud password>`
   - `DB_NAME` = `cyberaware` (TiDB's `sys` schema is read-only)
   - `SESSION_SECRET` = `<random secret string>`
3. Deploy! Static assets in `public/` are served directly and `/api/*` routes through `api/index.js`.
