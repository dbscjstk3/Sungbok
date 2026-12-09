# AGENTS.md

## Supabase backend and Vercel hosting

- The Supabase project is **SungbokTime**. App code uses `@supabase/supabase-js`.
- Browser configuration: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
- Server-only configuration: `RIOT_API_KEY`. Never expose or commit secret keys.
- Schema migrations live in `supabase/migrations/`. The root `migrations/` directory is historical InsForge SQL; do not apply it to Supabase.
- Database access policies preserve the existing app's anonymous player/match operations.
- The anonymous board is `/bamboo` (대나무숲). Writes use `write_bamboo_post`; direct table writes and password-hash reads are denied. PINs are exactly four digits, hashed with bcrypt in Postgres, and never stored in the browser.
- Production Vercel project: `sungboktime`. The `sungbok-portfolio` project is a separate demo and must not receive production data or credentials.
- Run `npm test` and `npm run build` before deployment. Keep private backups under the gitignored `backups/` directory.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
