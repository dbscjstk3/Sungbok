export interface BambooPost {
  id: string
  nickname: string
  title: string
  content: string
  created_at: string
  updated_at: string
}

export const BAMBOO_PAGE_SIZE = 20
export const BAMBOO_COLUMNS = 'id,nickname,title,content,created_at,updated_at'

export const BAMBOO_ERRORS: Record<string, string> = {
  invalid: '제목·내용과 숫자 4자리 비밀번호를 확인해주세요.',
  wrong_password: '비밀번호가 일치하지 않습니다.',
  locked: '비밀번호를 연속 5회 틀려 이 글의 수정·삭제가 15분 동안 제한됩니다.',
  rate_limited: '글이 짧은 시간에 많이 등록됐어요. 1분 뒤 다시 작성해주세요.',
  not_found: '이미 삭제된 글입니다. 목록을 새로고침해주세요.',
}
