import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

const source = readFileSync(new URL('../app/api/highlights/route.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
const route = {}
runInNewContext(compiled, {
  exports: route,
  require: createRequire(import.meta.url),
  process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://migration-test.supabase.co', SUPABASE_SECRET_KEY: 'test-server-key' } },
  Buffer, crypto: globalThis.crypto,
})

const request = body => new Request('http://localhost/api/highlights', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const details = { action: 'prepare', uploaderName: 'Tester', title: 'Match clip', duration: 30, fileSize: 1024, contentType: 'video/mp4', password: 'clip-password' }

test('Supabase signed uploads validate stored metadata and preserve existing clips on replay', async t => {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  const calls = []
  let mode = 'success'
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname
    const method = init.method
    calls.push({ path, method, body: init.body })
    if (path.startsWith('/storage/v1/object/upload/sign/')) {
      return Response.json({ url: `${path.slice('/storage/v1'.length)}?token=upload-token` })
    }
    if (path.startsWith('/storage/v1/object/info/')) {
      return Response.json({ size: mode === 'mismatch' ? 2048 : 1024, content_type: 'video/mp4' })
    }
    if (path === '/rest/v1/highlights' && method === 'POST') {
      if (mode === 'duplicate') return Response.json({ code: '23505', message: 'duplicate video_key' }, { status: 409 })
      return new Response(null, { status: 201 })
    }
    if (path === '/rest/v1/highlight_passwords' && method === 'POST') return new Response(null, { status: 201 })
    throw new Error(`Unexpected request: ${method} ${path}`)
  }

  const preparedResponse = await route.POST(request(details))
  assert.equal(preparedResponse.status, 200)
  const prepared = await preparedResponse.json()
  assert.equal(prepared.upload.token, 'upload-token')
  assert.match(prepared.upload.path, /^clips\/[a-f0-9-]+\.mp4$/)
  assert.equal((await route.POST(request({ action: 'finalize', token: prepared.token }))).status, 201)
  const saved = JSON.parse(calls.find(call => call.path === '/rest/v1/highlights').body)[0]
  assert.equal(saved.video_key, prepared.upload.path)
  assert.equal(saved.video_url, `https://migration-test.supabase.co/storage/v1/object/public/highlights/${prepared.upload.path}`)
  const password = JSON.parse(calls.find(call => call.path === '/rest/v1/highlight_passwords').body)[0]
  assert.match(password.password_hash, /^scrypt\$/)
  assert.notEqual(password.password_hash, details.password)

  mode = 'duplicate'
  calls.length = 0
  assert.equal((await route.POST(request({ action: 'finalize', token: prepared.token }))).status, 409)
  assert.ok(calls.every(call => call.method !== 'DELETE'))

  mode = 'mismatch'
  calls.length = 0
  assert.equal((await route.POST(request({ action: 'finalize', token: prepared.token }))).status, 400)
  assert.ok(calls.every(call => !call.path.startsWith('/rest/v1/')))

  calls.length = 0
  assert.equal((await route.POST(request({ ...details, fileSize: 52428801 }))).status, 400)
  assert.equal((await route.POST(request({ action: 'finalize', token: `${prepared.token}tampered` }))).status, 400)
  assert.equal(calls.length, 0)
})
