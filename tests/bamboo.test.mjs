import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'

const migration = readFileSync(new URL('../supabase/migrations/20261209041830_add_bamboo_board.sql', import.meta.url), 'utf8')

async function createDatabase() {
  const db = new PGlite({ extensions: { pgcrypto } })
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA extensions;
    CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
  `)
  await db.exec(migration)
  await db.exec('SET ROLE anon')
  return db
}

async function write(db, action, password = '0042', title = '오늘의 내전', content = '모두 수고했어요.', id = null) {
  const { rows } = await db.query('SELECT public.write_bamboo_post($1, $2, $3, $4, $5) AS result', [action, password, title, content, id])
  return rows[0].result
}

test('bamboo posts keep PINs private and require the original four digits for changes', async () => {
  const db = await createDatabase()
  try {
    const { status, post } = await write(db, 'create')
    assert.equal(status, 'ok')
    assert.equal(post.created_at, post.updated_at)
    assert.match(post.nickname, /^(화난|슬픈|신난|졸린|배고픈|행복한|수줍은|억울한|용감한|느긋한|설레는|당황한|심심한|진지한|외로운|뿌듯한) .+$/)
    assert.deepEqual(Object.keys(post).sort(), ['id', 'nickname', 'title', 'content', 'created_at', 'updated_at'].sort())
    assert.equal((await db.query('SELECT * FROM public.bamboo_posts')).rows.length, 1)
    for (const sql of [
      'SELECT * FROM public.bamboo_post_secrets',
      'SELECT * FROM public.bamboo_write_limit',
      "INSERT INTO public.bamboo_posts (nickname, title, content) VALUES ('위조', '제목', '내용')",
      "UPDATE public.bamboo_posts SET title = '변조'",
      'DELETE FROM public.bamboo_posts',
      'TRUNCATE public.bamboo_posts',
    ]) await assert.rejects(db.query(sql), /permission denied/)

    const other = await write(db, 'create')
    await db.exec('RESET ROLE')
    const { rows: secrets } = await db.query('SELECT password_hash FROM public.bamboo_post_secrets')
    assert.equal(secrets.length, 2)
    assert.notEqual(secrets[0].password_hash, secrets[1].password_hash)
    for (const secret of secrets) {
      assert.match(secret.password_hash, /^\$2[aby]\$10\$/)
      assert.notEqual(secret.password_hash, '0042')
    }
    await db.exec('SET ROLE authenticated')
    await assert.rejects(db.query('SELECT * FROM public.bamboo_post_secrets'), /permission denied/)
    await assert.rejects(db.query('DELETE FROM public.bamboo_posts'), /permission denied/)

    assert.equal((await write(db, 'update', '9999', '바뀐 제목', '바뀐 내용', post.id)).status, 'wrong_password')
    const updated = await write(db, 'update', '0042', '  바뀐 제목  ', '새로운 내용\n두 번째 줄', post.id)
    assert.equal(updated.status, 'ok')
    assert.equal(updated.post.title, '바뀐 제목')
    assert.equal(updated.post.nickname, post.nickname)
    assert.equal(updated.post.created_at, post.created_at)
    assert.equal(updated.post.content, '새로운 내용\n두 번째 줄')
    assert.equal((await write(db, 'delete', '9999', null, null, post.id)).status, 'wrong_password')
    assert.equal((await write(db, 'delete', '0042', null, null, post.id)).status, 'ok')
    assert.equal((await write(db, 'delete', '0042', null, null, post.id)).status, 'not_found')
    assert.equal((await db.query('SELECT id FROM public.bamboo_posts')).rows[0].id, other.post.id)
    await db.exec('RESET ROLE')
    assert.equal((await db.query('SELECT post_id FROM public.bamboo_post_secrets WHERE post_id = $1', [post.id])).rows.length, 0)
  } finally {
    await db.close()
  }
})

test('bamboo PIN failures persist, lock both actions, and recover after the cooldown', async () => {
  const db = await createDatabase()
  try {
    const { post } = await write(db, 'create')
    for (let i = 0; i < 4; i++) {
      assert.equal((await write(db, i % 2 ? 'delete' : 'update', '9999', '수정 시도', '내용', post.id)).status, 'wrong_password')
    }
    assert.equal((await write(db, 'delete', '9999', null, null, post.id)).status, 'locked')
    assert.equal((await write(db, 'update', '0042', '수정 시도', '내용', post.id)).status, 'locked')
    assert.equal((await write(db, 'delete', '0042', null, null, post.id)).status, 'locked')
    assert.equal((await db.query('SELECT title FROM public.bamboo_posts')).rows[0].title, post.title)
    await db.exec('RESET ROLE')
    assert.equal((await db.query('SELECT failed_attempts FROM public.bamboo_post_secrets')).rows[0].failed_attempts, 5)
    await db.query("UPDATE public.bamboo_post_secrets SET locked_until = clock_timestamp() - interval '1 second'")
    await db.exec('SET ROLE anon')
    assert.equal((await write(db, 'update', '0042', '잠금 해제 후 수정', '내용', post.id)).status, 'ok')
    await db.exec('RESET ROLE')
    const { rows: [secret] } = await db.query('SELECT failed_attempts, locked_until FROM public.bamboo_post_secrets')
    assert.equal(secret.failed_attempts, 0)
    assert.equal(secret.locked_until, null)
  } finally {
    await db.close()
  }
})

test('bamboo validates all write inputs and limits creation even when posts are deleted', async () => {
  const db = await createDatabase()
  try {
    for (const pin of [null, '', '123', '12345', 'abcd', '１２３４', ' 1234', '1234\n']) {
      assert.equal((await write(db, 'create', pin)).status, 'invalid')
    }
    for (const [title, content] of [['', '내용'], ['  ', '내용'], [null, '내용'], ['제목', null], ['제목', '  '], ['가'.repeat(81), '내용'], ['제목', '가'.repeat(4001)]]) {
      assert.equal((await write(db, 'create', '0042', title, content)).status, 'invalid')
    }
    assert.equal((await write(db, null)).status, 'invalid')
    assert.equal((await write(db, 'truncate')).status, 'invalid')
    for (let i = 0; i < 10; i++) {
      const created = await write(db, 'create')
      assert.equal(created.status, 'ok')
      assert.equal((await write(db, 'delete', '0042', null, null, created.post.id)).status, 'ok')
    }
    assert.equal((await write(db, 'create')).status, 'rate_limited')
    assert.equal((await db.query('SELECT * FROM public.bamboo_posts')).rows.length, 0)
    await db.exec('RESET ROLE')
    await db.query("UPDATE public.bamboo_write_limit SET window_start = clock_timestamp() - interval '61 seconds'")
    await db.exec('SET ROLE anon')
    assert.equal((await write(db, 'create', '0000', '가'.repeat(80), '가'.repeat(4000))).status, 'ok')
  } finally {
    await db.close()
  }
})
