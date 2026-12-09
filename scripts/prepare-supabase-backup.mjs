import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const TABLES = ['players', 'sessions', 'rounds', 'app_event_logs']

function decodeCopy(value) {
  if (value === '\\N') return null
  const escapes = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\' }
  return value.replace(/\\([0-7]{1,3}|x[0-9a-fA-F]{1,2}|.)/g, (_, escaped) => {
    if (/^[0-7]/.test(escaped)) return String.fromCharCode(parseInt(escaped, 8))
    if (/^x[0-9a-fA-F]/.test(escaped)) return String.fromCharCode(parseInt(escaped.slice(1), 16))
    return escapes[escaped] ?? escaped
  })
}

export function extractAppData(dump) {
  const tables = new Map()
  let block = null
  for (const line of dump.split(/\r?\n/)) {
    if (block) {
      if (line === '\\.') {
        block = null
      } else if (block.rows) {
        const row = line.split('\t').map(decodeCopy)
        if (row.length !== block.columns.length) throw new Error(`Invalid COPY row in ${block.table}`)
        block.rows.push(row)
      }
      continue
    }
    const match = line.match(/^COPY (\w+)\.(\w+) \(([^)]+)\) FROM stdin;$/)
    if (!match) continue
    const [, schema, table, columnList] = match
    const columns = columnList.split(', ')
    block = { table, columns }
    if (schema === 'public' && TABLES.includes(table)) {
      if (!columns.every(column => /^[a-z_][a-z0-9_]*$/.test(column))) throw new Error('Unsupported column identifier')
      if (tables.has(table)) throw new Error(`Duplicate COPY block: ${table}`)
      block.rows = []
      tables.set(table, block)
    }
  }
  if (block) throw new Error('Incomplete COPY block')
  for (const table of ['players', 'sessions', 'rounds']) {
    if (!tables.has(table)) throw new Error(`Missing public.${table} in backup`)
  }
  return tables
}

function literal(value) {
  if (value === null) return 'NULL'
  return `E'${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`
}

export function createRestoreSql(tables) {
  const statements = [
    '-- Application data only. Apply after the initial Supabase migration, to an empty destination.',
    'BEGIN;',
    `LOCK TABLE ${TABLES.map(table => `public.${table}`).join(', ')} IN ACCESS EXCLUSIVE MODE;`,
    ...TABLES.map(table => `DO $$ BEGIN IF EXISTS (SELECT 1 FROM public.${table}) THEN RAISE EXCEPTION 'Destination public.${table} is not empty'; END IF; END $$;`),
    // Preserve the backed-up name snapshots, including players removed since the match.
    'ALTER TABLE public.rounds DISABLE TRIGGER USER;',
  ]
  for (const name of TABLES) {
    const table = tables.get(name)
    if (!table) continue
    for (let offset = 0; offset < table.rows.length; offset += 100) {
      const rows = table.rows.slice(offset, offset + 100)
      statements.push(`INSERT INTO public.${name} (${table.columns.map(column => `"${column}"`).join(', ')}) VALUES\n${rows.map(row => `(${row.map(literal).join(', ')})`).join(',\n')};`)
    }
  }
  statements.push('ALTER TABLE public.rounds ENABLE TRIGGER USER;', 'COMMIT;')
  return `${statements.join('\n\n')}\n`
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const input = process.argv[2]
  if (!input) throw new Error('Usage: npm run migration:prepare -- path/to/backup.sql [output.sql]')
  const output = path.resolve(process.argv[3] ?? 'backups/supabase-data.sql')
  const backupDirectory = path.resolve('backups') + path.sep
  if (!output.startsWith(backupDirectory)) throw new Error('Keep the generated private SQL inside backups/')
  if (output === path.resolve(input)) throw new Error('Do not overwrite the original backup')
  const tables = extractAppData(readFileSync(input, 'utf8'))
  mkdirSync(path.dirname(output), { recursive: true })
  writeFileSync(output, createRestoreSql(tables), { flag: 'wx', mode: 0o600 })
  console.log('Prepared application-only restore SQL:', output)
  for (const table of tables.values()) console.log(`${table.table}: ${table.rows.length} rows`)
}
