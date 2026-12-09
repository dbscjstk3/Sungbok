# 성복내전

성복 친구들의 롤 내전 기록을 관리하는 웹앱입니다. 마블 룰렛으로 팀을 편성하고, 라운드별 승패와 챔피언을 기록해 개인·듀오·챔피언 통계를 확인할 수 있습니다.

서비스: [성복내전](https://sungboktime.vercel.app/) · 백엔드: Supabase **SungbokTime** · 웹 호스팅: Vercel **sungboktime**

## 주요 기능

- **선수 관리** — 참가자와 Riot ID(소환사명) 등록·수정·삭제
- **팀 편성** — 8명 또는 10명 선택, 고정 선수 배치 후 마블 룰렛으로 4:4 또는 5:5 팀 구성
- **내전 진행** — 판당 금액 설정, 라운드별 팀 재편성·진영 교대·승패 저장·마지막 결과 취소
- **진행 상태 복구** — 브라우저 로컬 스토리지를 이용해 진행 중인 내전 복원
- **챔피언 자동 기록** — Riot Spectator API로 현재 게임의 챔피언을 자동 조회
- **내전 기록** — 완료된 세션의 라운드·손익·챔피언 기록 조회, 판당 금액 수정 및 여러 세션 합치기
- **시즌 전적** — 시즌 1·2 보관 데이터와 시즌 3 실시간 데이터 전환, 승·패·승률·누적 수익·최근 폼·연승/연패·파트너·수익 추이 확인
- **듀오 랭킹** — 시즌별 50판 이상 함께한 조합의 승률 비교
- **챔피언 통계** — 시즌별 픽·승·패·승률·최다 플레이 선수 집계와 검색·필터·정렬

## 기술 스택

- Next.js 16 App Router
- React 19, TypeScript
- Tailwind CSS 4
- Recharts
- Supabase (Postgres, RLS)
- Vercel (Next.js 호스팅)
- [lazygyu/roulette](https://github.com/lazygyu/roulette) 기반 마블 룰렛 (Canvas, Box2D WASM)

## 로컬 실행

요구 사항은 Node.js와 npm입니다.

```bash
npm install
```

프로젝트 루트에 `.env.local`을 만들고 다음 값을 설정합니다.

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<supabase-publishable-key>
RIOT_API_KEY=<riot-api-key>
# 공개 데모에서만 설정: NEXT_PUBLIC_APP_MODE=portfolio
```

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: 실제 데이터 조회·저장에 필요합니다.
- `RIOT_API_KEY`: 진행 중인 게임과 챔피언 조회에 필요하며 서버에서만 사용됩니다.
- `NEXT_PUBLIC_APP_MODE=portfolio`: 실제 백엔드 대신 비식별 처리한 실제 운영 데이터를 사용하고 금액을 포인트로 표시합니다.

포트폴리오 데이터를 갱신할 때는 실제 DB 원본을 Git에서 제외된 `backups/portfolio-source.json`으로 내보낸 뒤 `npm run portfolio:data`를 실행합니다. 생성 결과에는 실명, Riot ID와 원본 ID가 포함되지 않으며, 판당 수치는 실제 통계와 동일하게 유지하되 공개 화면에서는 포인트로 표시합니다.
- `NEXT_PUBLIC_SUPABASE_URL`을 설정하지 않으면 선수·기록·전적 화면이 샘플 데이터 모드로 동작합니다.

개발 서버를 실행합니다.

```bash
npm run dev
```

브라우저에서 [http://localhost:3000](http://localhost:3000)을 엽니다.

## 명령어

| 명령어 | 설명 |
| --- | --- |
| `npm run dev` | 개발 서버 실행 |
| `npm run build` | 프로덕션 빌드 생성 |
| `npm run start` | 프로덕션 서버 실행 |
| `npm run lint` | ESLint 검사 |
| `npm test` | DB 마이그레이션·복원·권한 검사 |
| `npm run migration:prepare -- <backup.sql>` | 백업에서 앱 데이터 복원 SQL 생성 |
| `npm run deploy` | 빌드 후 Vercel 실제 서비스 프로젝트에 배포 |

## 화면 구성

| 경로 | 설명 |
| --- | --- |
| `/players` | 선수 명단 관리 |
| `/match` | 팀 편성 및 내전 진행 |
| `/history` | 완료된 내전 기록 조회·수정·병합 |
| `/standings` | 시즌별 개인 및 듀오 전적 |
| `/champions` | 시즌별 챔피언 통계 |
| `/bamboo` | 랜덤 챔피언 닉네임으로 글을 남기는 익명 게시판 |

### 대나무숲

로그인 없이 제목·내용·숫자 4자리 비밀번호로 글을 작성합니다. 닉네임은 글마다 서버에서 무작위로 배정하며 수정해도 유지합니다. 작성한 비밀번호가 일치하면 글을 수정·삭제할 수 있습니다. 비밀번호 분실 시 복구 기능은 없습니다.

- 새 프로젝트에는 기본 스키마 다음으로 `supabase/migrations/20261209041830_add_bamboo_board.sql`을 적용합니다. 기존 프로젝트에는 이 추가 마이그레이션만 적용합니다.
- 공개 글은 `bamboo_posts`에, bcrypt 해시는 직접 조회할 수 없는 `bamboo_post_secrets`에 저장합니다. 생성·수정·삭제는 `write_bamboo_post` RPC로만 처리하며 추가 서버 키는 필요하지 않습니다.
- 비밀번호 연속 5회 오류 시 해당 글의 수정·삭제를 15분 동안 제한합니다. 도배 방지를 위해 전체 게시판의 글 등록은 1분당 10개로 제한합니다.
- 목록은 최신순으로 20개씩 조회합니다. 포트폴리오 모드에서는 운영 게시판 조회·작성을 차단합니다.

## 데이터 구조

| 테이블·뷰 | 용도 | 주요 필드 |
| --- | --- | --- |
| `players` | 선수 정보 | `id`, `real_name`, `summoner_name`, `created_at` |
| `sessions` | 내전 세션 | `id`, `bet_amount`, `created_at`, `ended_at` |
| `rounds` | 라운드 결과 | `session_id`, `team1_ids`, `team2_ids`, `winner_team`, `team1_champions`, `team2_champions`, `team1_names`, `team2_names` |
| `rounds_readable` | 선수명이 포함된 읽기용 라운드 뷰 | 팀별 선수명·챔피언·승리 팀 |
| `app_event_logs` | 챔피언 조회와 라운드 저장 등의 진단 로그 | `event_type`, `status`, `session_id`, `round_id`, `metadata` |

Supabase 초기 스키마는 [`supabase/migrations`](./supabase/migrations)에 있습니다. 루트의 [`migrations`](./migrations)는 과거 InsForge 변경 이력이며 Supabase에 직접 적용하지 않습니다. 종료된 시즌 전적은 [`data`](./data)의 시즌별 JSON 파일에 보관되어 있습니다.

## Supabase 복원

새 프로젝트의 SQL Editor에서 아래 순서로 실행합니다.

1. `supabase/migrations/20261209020253_sungbok_initial_schema.sql`을 한 번 실행합니다. 기존 테이블이 있는 프로젝트에는 그대로 실행하지 않습니다.
2. 원본 백업을 Git 제외 폴더 `backups/`에 보관합니다.
3. 아래 명령으로 `backups/supabase-data.sql`을 생성하고 실행합니다. 이미 생성된 출력 파일은 덮어쓰지 않습니다.

```bash
npm run migration:prepare -- backups/20261208_085743.sql
```

선수·세션·라운드·진단 로그만 이전합니다. 기존 영상·하이라이트 정보·비밀번호와 InsForge 내부 auth/storage/system 설정은 제외합니다. 복원 SQL은 대상 테이블이 비어 있지 않으면 중단하며, 원본의 ID·시간·배열·당시 선수명 기록을 보존합니다.

2026-12-08 백업 검증 기준은 선수 24명, 세션 51개, 라운드 437개입니다. 시즌 1·2 보관 JSON은 기존 파일을 그대로 사용합니다. 실제 복원 후 경기 저장·취소·세션 병합을 확인합니다.

## 배포

Vercel 실제 서비스 프로젝트는 `sungboktime`입니다. 기존 `sungbok-portfolio`는 공개 데모용이므로 운영 데이터나 서버 키를 설정하지 않습니다.

```bash
npx vercel link --project sungboktime
```

Vercel 프로젝트의 Production 환경에 `.env.example`의 변수들을 설정합니다. 운영 프로젝트에는 `NEXT_PUBLIC_APP_MODE=portfolio`를 설정하지 않습니다. `RIOT_API_KEY`는 서버 전용입니다. 공개 변수는 빌드에 포함되므로 값을 바꾼 뒤에는 다시 배포해야 합니다.

```bash
npm test
npm run deploy
```

배포 스크립트는 연결된 프로젝트가 `sungboktime`인지 확인한 뒤 배포합니다. GitHub 자동 배포는 Vercel에서 저장소와 `main` 브랜치를 연결하여 사용합니다. GitHub Actions는 테스트와 빌드를 검사합니다.
