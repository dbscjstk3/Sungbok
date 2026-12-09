# AGENTS.md

## Supabase backend and Vercel hosting

- The Supabase project is **SungbokTime**. App code uses `@supabase/supabase-js`.
- Browser configuration: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
- Server-only configuration: `SUPABASE_SECRET_KEY` and `RIOT_API_KEY`. Never expose or commit secret keys.
- Schema migrations live in `supabase/migrations/`. The root `migrations/` directory is historical InsForge SQL; do not apply it to Supabase.
- Database access policies preserve the existing app's anonymous player/match operations. Highlight writes and password hashes are server-only.
- Highlight uploads use signed upload URLs. Persist both `video_url` and `video_key`.
- Production Vercel project: `sungboktime`. The `sungbok-portfolio` project is a separate demo and must not receive production data or credentials.
- Run `npm test` and `npm run build` before deployment. Keep private backups under the gitignored `backups/` directory.
