import type { Metadata } from 'next'
import BambooBoard from './BambooBoard'

export const metadata: Metadata = {
  title: '대나무숲',
  description: '익명 게시판(방장도 진짜 모름)',
}

export default function BambooPage() {
  return <BambooBoard />
}
