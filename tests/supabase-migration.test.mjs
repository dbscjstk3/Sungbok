import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { createRestoreSql, extractAppData } from '../scripts/prepare-supabase-backup.mjs'

const schema = readFileSync(new URL('../supabase/migrations/20261209020253_sungbok_initial_schema.sql', import.meta.url), 'utf8')

async function createDatabase() {
  const db = new PGlite()
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA extensions;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets (
      id text PRIMARY KEY, name text, public boolean,
      file_size_limit bigint, allowed_mime_types text[]
    );
  `)
  await db.exec(schema)
  return db
}

const player = '11111111-1111-4111-8111-111111111111'
const session = '22222222-2222-4222-8222-222222222222'
const round = '33333333-3333-4333-8333-333333333333'

function sampleDump() {
  return [
    // InsForge's internal schemas and original SQL must never be executed.
    'DROP SCHEMA public CASCADE;',
    'COPY auth.users (id, "odd-column") FROM stdin;',
    'private-id\tprivate-value',
    '\\.',
    'COPY public.players (id, real_name, summoner_name, created_at) FROM stdin;',
    `${player}\t김\\tO'Neil\\\\이름\t\\N\t2026-12-08 00:00:00+00`,
    '\\.',
    'COPY public.sessions (id, created_at, ended_at, bet_amount) FROM stdin;',
    `${session}\t2026-12-08 00:00:00+00\t2026-12-08 01:00:00+00\t1000`,
    '\\.',
    'COPY public.rounds (id, session_id, team1_ids, team2_ids, winner_team, team1_names, team2_names) FROM stdin;',
    `${round}\t${session}\t{${player}}\t{}\t1\t{"보존된 이름"}\t{}`,
    '\\.',
    'COPY public.highlights (id) FROM stdin;',
    'not-migrated',
    '\\.',
  ].join('\n')
}

test('extracts app COPY data and preserves escapes, arrays, NULL and name snapshots', async () => {
  const tables = extractAppData(sampleDump())
  assert.deepEqual([...tables.keys()], ['players', 'sessions', 'rounds'])
  const sql = createRestoreSql(tables)
  assert.doesNotMatch(sql, /auth\.users|not-migrated|DROP SCHEMA/)
  const db = await createDatabase()
  try {
    await db.exec(sql)
    const { rows: [saved] } = await db.query('SELECT * FROM public.players')
    assert.equal(saved.real_name, "김\tO'Neil\\이름")
    assert.equal(saved.summoner_name, null)
    const { rows: [savedRound] } = await db.query('SELECT * FROM public.rounds')
    assert.deepEqual(savedRound.team1_ids, [player])
    assert.deepEqual(savedRound.team1_names, ['보존된 이름'])
    assert.equal((await db.query('SELECT * FROM public.rounds_readable')).rows.length, 1)
    await assert.rejects(db.exec(sql), /is not empty/)
    await db.exec('ROLLBACK')
    assert.equal((await db.query('SELECT * FROM public.rounds')).rows.length, 1)
  } finally {
    await db.close()
  }
})

test('rejects missing tables and truncated COPY input', () => {
  assert.throws(() => extractAppData(''), /Missing public.players/)
  assert.throws(() => extractAppData(sampleDump().slice(0, -2)), /Incomplete COPY block/)
})

test('anonymous match operations, merge RPC and player-name triggers work; secrets stay private', async () => {
  const db = await createDatabase()
  try {
    await db.exec(createRestoreSql(extractAppData(sampleDump())))
    await db.exec('SET ROLE anon')
    await db.query('UPDATE public.players SET real_name = $1 WHERE id = $2', ['변경된 이름', player])
    assert.deepEqual((await db.query('SELECT team1_names FROM public.rounds')).rows[0].team1_names, ['변경된 이름'])
    const target = '44444444-4444-4444-8444-444444444444'
    await db.query('INSERT INTO public.sessions (id, ended_at) VALUES ($1, now())', [target])
    const merged = await db.query('SELECT public.merge_match_sessions($1, $2::uuid[]) AS moved', [target, [session]])
    assert.equal(merged.rows[0].moved, 1)
    assert.equal((await db.query('SELECT session_id FROM public.rounds')).rows[0].session_id, target)
    assert.equal((await db.query('SELECT * FROM public.sessions')).rows.length, 1)
    await db.query('DELETE FROM public.rounds WHERE id = $1', [round])
    assert.equal((await db.query('SELECT * FROM public.rounds')).rows.length, 0)
    await db.query("SELECT public.log_app_event('round_save', 'success')")
    await assert.rejects(db.query('SELECT * FROM public.highlight_passwords'), /permission denied/)
    await assert.rejects(db.query('SELECT * FROM public.app_event_logs'), /permission denied/)
    await assert.rejects(db.query("INSERT INTO public.highlights DEFAULT VALUES"), /permission denied/)
    await db.exec('RESET ROLE; SET ROLE service_role')
    assert.equal((await db.query('SELECT * FROM public.app_event_logs')).rows.length, 1)
  } finally {
    await db.close()
  }
})
