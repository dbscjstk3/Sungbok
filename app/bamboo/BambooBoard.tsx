'use client'

import { useEffect, useId, useState } from 'react'
import type { FormEvent } from 'react'
import NavBar from '@/app/components/NavBar'
import { supabase } from '@/lib/supabase'
import { IS_PORTFOLIO } from '@/lib/appMode'
import { BAMBOO_COLUMNS, BAMBOO_ERRORS, BAMBOO_PAGE_SIZE } from '@/lib/bamboo'
import type { BambooPost } from '@/lib/bamboo'

type Action = 'create' | 'update' | 'delete'
type Draft = { title: string; content: string; password: string }
type Editor = { action: Action; post?: BambooPost }

const enabled = !IS_PORTFOLIO && Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL)
const inputClass = 'w-full rounded-none border border-[var(--line)] bg-[var(--canvas)] p-3 text-base text-[var(--ink)] outline-none focus:border-[var(--ink)]'
const buttonClass = 'min-h-11 border border-[var(--line)] px-4 py-2 text-sm font-semibold disabled:cursor-wait disabled:opacity-50'
const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
})

function queryPosts(cursor?: BambooPost, signal?: AbortSignal) {
  let query = supabase.from('bamboo_posts').select(BAMBOO_COLUMNS)
    .order('created_at', { ascending: false }).order('id', { ascending: false })
    .limit(BAMBOO_PAGE_SIZE + 1)
  if (cursor) {
    query = query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`)
  }
  if (signal) query = query.abortSignal(signal)
  return query
}

function PostForm({ action, post, onSave, onCancel }: Editor & {
  onSave: (draft: Draft) => Promise<void>
  onCancel: () => void
}) {
  const id = useId()
  const [title, setTitle] = useState(post?.title ?? '')
  const [content, setContent] = useState(post?.content ?? '')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const deleting = action === 'delete'
  const label = deleting ? '삭제하기' : action === 'update' ? '수정하기' : '글 남기기'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!/^[0-9]{4}$/.test(password) || (!deleting && (!title.trim() || !content.trim()))) {
      setError(BAMBOO_ERRORS.invalid)
      return
    }
    setPending(true)
    setError('')
    try {
      await onSave({ title: title.trim(), content: content.trim(), password })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '저장하지 못했습니다. 다시 시도해주세요.')
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5 bg-[var(--surface)] p-5 sm:p-7" aria-label={label}>
      <h2 className="text-lg font-bold">{deleting ? '이 글을 삭제할까요?' : action === 'update' ? '이야기 수정하기' : '숲에 이야기 남기기'}</h2>
      {!deleting && <>
        <label className="block space-y-2 text-sm font-semibold" htmlFor={`${id}-title`}>
          <span>제목</span>
          <input id={`${id}-title`} className={inputClass} value={title} onChange={event => setTitle(event.target.value)} maxLength={80} required disabled={pending} placeholder="제목" />
        </label>
        <label className="block space-y-2 text-sm font-semibold" htmlFor={`${id}-content`}>
          <span>내용</span>
          <textarea id={`${id}-content`} className={`${inputClass} min-h-44 resize-y font-normal leading-relaxed`} value={content} onChange={event => setContent(event.target.value)} maxLength={4000} required disabled={pending} placeholder="경기 후기부터 소소한 이야기까지 편하게 남겨주세요." />
          <span className="block text-right text-xs font-normal text-[var(--muted)]">{content.length.toLocaleString()} / 4,000</span>
        </label>
      </>}
      <div className="flex flex-wrap items-end justify-between gap-5">
        <label className="block space-y-2 text-sm font-semibold" htmlFor={`${id}-password`}>
          <span>비밀번호 · 숫자 4자리</span>
          <input id={`${id}-password`} className={`${inputClass} block max-w-40 font-mono tracking-[.35em]`} type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} autoComplete={action === 'create' ? 'new-password' : 'current-password'} value={password} onChange={event => setPassword(event.target.value.replace(/[^0-9]/g, '').slice(0, 4))} required disabled={pending} aria-describedby={`${id}-hint`} placeholder="0000" />
        </label>
        <div className="flex gap-2">
          <button className={buttonClass} type="button" onClick={onCancel} disabled={pending}>취소</button>
          <button className={`${buttonClass} border-transparent bg-[var(--ink)] text-[var(--on-ink)]`} type="submit" disabled={pending}>{pending ? '처리 중…' : label}</button>
        </div>
      </div>
      <p id={`${id}-hint`} className="text-xs leading-relaxed text-[var(--muted)]">
        {action === 'create' ? '이 비밀번호로 글을 수정·삭제할 수 있어요. 잊어버리면 복구할 수 없어요.' : '글을 작성할 때 정한 비밀번호를 입력해주세요.'}
        {' '}연속 5회 틀리면 이 글의 수정·삭제가 15분간 제한돼요.
      </p>
      {error && <p className="text-sm text-[var(--negative)]" role="alert">{error}</p>}
    </form>
  )
}

export default function BambooBoard() {
  const [posts, setPosts] = useState<BambooPost[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(enabled)
  const [listError, setListError] = useState('')
  const [notice, setNotice] = useState('')
  const [editor, setEditor] = useState<Editor | null>(null)

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    void queryPosts(undefined, controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return
      if (error) {
        setListError('글을 불러오지 못했어요. 잠시 후 다시 시도해주세요.')
      } else {
        setPosts((data ?? []).slice(0, BAMBOO_PAGE_SIZE) as BambooPost[])
        setHasMore((data?.length ?? 0) > BAMBOO_PAGE_SIZE)
      }
      setLoading(false)
    })
    return () => controller.abort()
  }, [])

  async function loadPosts(append = false) {
    setLoading(true)
    setListError('')
    try {
      const { data, error } = await queryPosts(append ? posts.at(-1) : undefined)
      if (error) throw error
      const next = (data ?? []).slice(0, BAMBOO_PAGE_SIZE) as BambooPost[]
      setPosts(previous => append ? [...previous, ...next] : next)
      setHasMore((data?.length ?? 0) > BAMBOO_PAGE_SIZE)
    } catch {
      setListError('글을 불러오지 못했어요. 잠시 후 다시 시도해주세요.')
    } finally {
      setLoading(false)
    }
  }

  function openEditor(next: Editor) {
    setNotice('')
    setEditor(next)
  }

  async function save(draft: Draft) {
    if (!editor || !enabled) return
    const { data, error } = await supabase.rpc('write_bamboo_post', {
      p_action: editor.action,
      p_password: draft.password,
      p_title: draft.title,
      p_content: draft.content,
      p_id: editor.post?.id ?? null,
    })
    if (error) throw new Error('저장하지 못했습니다. 잠시 후 다시 시도해주세요.')
    if (data?.status !== 'ok') throw new Error(BAMBOO_ERRORS[data?.status] ?? '저장하지 못했습니다. 다시 시도해주세요.')
    setNotice(editor.action === 'create' ? `${data.post.nickname}의 이야기를 남겼어요.` : editor.action === 'update' ? '글을 수정했어요.' : '글을 삭제했어요.')
    setEditor(null)
    await loadPosts()
  }

  return (
    <main id="main-content" className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <NavBar />
      <div className="mx-auto max-w-4xl px-5 pt-32 pb-24 sm:px-10 sm:pt-40">
        <header className="mb-12 border-b-2 border-[var(--ink)] pb-10 sm:mb-16 sm:pb-12">
          <p className="mb-5 font-mono text-xs tracking-[.15em] text-[var(--muted)]">SUNGBOK / ANONYMOUS</p>
          <div className="flex flex-wrap items-end justify-between gap-7">
            <div>
              <h1 className="text-5xl font-extrabold tracking-[-.07em] sm:text-7xl">대나무숲</h1>
              <p className="mt-5 text-sm leading-7 text-[var(--muted)] sm:text-base">방장도 절대 모르는 100% 익명 게시판</p>
            </div>
            <button type="button" onClick={() => openEditor({ action: 'create' })} disabled={!enabled || loading || editor !== null} className={`${buttonClass} bg-[var(--ink)] text-[var(--on-ink)]`}>게시글 등록<span aria-hidden="true">↗</span></button>
          </div>
        </header>

        {editor?.action === 'create' && <div className="mb-10"><PostForm key="create" {...editor} onSave={save} onCancel={() => setEditor(null)} /></div>}
        <p role="status" className="mb-5 min-h-5 text-sm text-[var(--positive)]">{notice}</p>
        {!enabled && <p className="mb-8 bg-[var(--surface)] p-5 text-sm leading-6 text-[var(--muted)]">{IS_PORTFOLIO ? '공개 데모에서는 대나무숲의 글을 조회하거나 작성할 수 없어요.' : '게시판 연결 설정이 필요해요. Supabase 환경변수를 확인해주세요.'}</p>}
        <section aria-label="대나무숲 글 목록" aria-busy={loading}>
          <div className="flex items-center justify-between border-b border-[var(--line)] pb-4">
            <h2 className="text-sm font-bold">게시글 목록</h2>
            <button type="button" className="min-h-11 px-2 text-xs text-[var(--muted)] disabled:opacity-50" onClick={() => void loadPosts()} disabled={!enabled || loading || editor !== null}>새로고침</button>
          </div>
          {posts.map(post => (
            <article key={post.id} className="border-b border-[var(--line)] py-7 sm:py-9">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                <span className="font-semibold text-[var(--ink)]">{post.nickname}</span>
                <span><time dateTime={post.created_at}>{dateFormat.format(new Date(post.created_at))}</time>{post.updated_at !== post.created_at && ' · 수정됨'}</span>
              </div>
              <h3 className="mb-3 text-lg font-bold wrap-anywhere sm:text-xl">{post.title}</h3>
              <p className="text-sm leading-7 whitespace-pre-wrap wrap-anywhere sm:text-base sm:leading-8">{post.content}</p>
              {editor?.post?.id === post.id ? (
                <div className="mt-5"><PostForm key={`${post.id}-${editor.action}`} {...editor} onSave={save} onCancel={() => setEditor(null)} /></div>
              ) : (
                <div className="mt-4 flex justify-end gap-4">
                  <button type="button" className="min-h-11 text-xs text-[var(--muted)] disabled:opacity-40" disabled={!enabled || editor !== null || loading} onClick={() => openEditor({ action: 'update', post })} aria-label={`${post.title} 수정`}>수정</button>
                  <button type="button" className="min-h-11 text-xs text-[var(--muted)] disabled:opacity-40" disabled={!enabled || editor !== null || loading} onClick={() => openEditor({ action: 'delete', post })} aria-label={`${post.title} 삭제`}>삭제</button>
                </div>
              )}
            </article>
          ))}
          {!loading && !listError && enabled && posts.length === 0 && <div className="py-20 text-center"><p className="text-lg font-semibold">아직 조용한 숲이에요.</p><p className="mt-3 text-sm text-[var(--muted)]">첫 번째 이야기를 남겨보세요.</p></div>}
          {listError && <div className="py-7"><p role="alert" className="text-sm text-[var(--negative)]">{listError}</p><button type="button" className={`${buttonClass} mt-4`} onClick={() => void loadPosts()} disabled={loading || editor !== null}>다시 불러오기</button></div>}
          {loading && <p role="status" className="py-10 text-center text-sm text-[var(--muted)]">이야기를 불러오는 중…</p>}
          {hasMore && !listError && <button type="button" className={`${buttonClass} mx-auto mt-8 block min-w-36`} onClick={() => void loadPosts(true)} disabled={loading || editor !== null}>이야기 더 보기</button>}
        </section>
      </div>
    </main>
  )
}
