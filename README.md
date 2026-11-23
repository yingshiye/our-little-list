# our little list

A two-person shopping list for the 2026 Black Friday sale. Each person keeps their own wishes and budget, can see (but not edit) the other's, and can leave notes and a reaction on each item. Mobile-first (iPhone Safari), light and dark mode.

Live: https://duo-note-nu.vercel.app/ (private; two accounts only)

## Stack
Vite + React 19 + TypeScript, `motion`, React Router, Supabase (Postgres + RLS, Auth, private Storage), deployed on Vercel.

## Run locally
```bash
npm install
# .env.local needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (never commit it)
npm run dev      # http://localhost:5173
npm test         # vitest
npm run build    # typecheck + production build
```

Database: `supabase/migrations/` (run in order in the Supabase SQL editor); `supabase/tests/rls_check.sql` checks the permission rules.

## Deploy
Push to `main`; Vercel builds automatically. Required env vars on Vercel: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. The deployed URL must be listed under Supabase → Authentication → URL Configuration.

## Project docs
- `REQUIREMENTS.md` — the single source of requirements
- `PLAN.md` — milestones and status
- `specs/` — task briefs handed to Codex, one per milestone (kept as history)
- `LOG.md` — notes on the Claude-plans / Codex-implements workflow
- `UX-WALKTHROUGH.md` — usability walkthrough findings
- `CLAUDE.md` — collaboration rules
- `design/logo/` — logo source (`logo-a-notes.svg` is the one in use) and the iOS icon source
