# 습관체크

매일 할 일을 체크하고 주간/월간 현황을 보는 아이폰 웹앱(PWA). 데이터는 Supabase(PostgreSQL)에 저장됩니다.

- 앱: https://ddols25.github.io/habitCheck/
- 구성: 정적 파일(GitHub Pages) + Supabase(DB, 이메일+비밀번호 로그인)

## 파일

| 파일 | 내용 |
|---|---|
| `index.html`, `style.css`, `app.js` | 앱 화면과 동작 |
| `config.js` | Supabase 연결 정보 (URL, anon key) |
| `supabase/schema.sql` | 테이블·보안 정책·조회용 뷰 |
| `supabase/queries.sql` | 주간/월간 현황, 체크 내역 조회 SQL 예시 |
| `sw.js`, `manifest.json`, `icons/` | 홈 화면 설치·오프라인 지원 |

## DB 구조

- `habits`: 습관 (이름, 아이콘, 색상, 반복 요일 `days`, 출력 순서 `sort_order`, 시작일 `created_on`)
- `checks`: 일별 체크 내역 (습관, 대상 날짜 `check_date`, 체크 시점 `checked_at`). 습관+날짜당 1건
- `habit_days` (뷰): 습관별로 해야 하는 날 하나당 한 행과 완료 여부. 주간/월간 집계에 사용
- RLS(행 단위 보안)로 로그인한 본인 데이터만 읽고 쓸 수 있음

## Supabase 설정 (처음 한 번)

1. https://supabase.com 에서 프로젝트 생성 (Region: Northeast Asia (Seoul))
2. **SQL Editor**에 `supabase/schema.sql` 내용을 붙여넣고 Run
3. **Authentication → URL Configuration**
   - Site URL: `https://ddols25.github.io/habitCheck/`
   - Redirect URLs에 같은 주소 추가
4. (선택) **Authentication → Sign In / Providers → Email**의 **Confirm email**을 끄면 가입 확인 메일 없이 바로 로그인됩니다
5. **Project Settings → API**의 Project URL과 publishable key(또는 legacy `anon` key)를 `config.js`에 입력 — Connect 버튼 또는 Project Settings → Data API / API Keys

## 참고

- Supabase 기본 메일 발송(가입 확인, 비밀번호 재설정)은 시간당 몇 통으로 제한됩니다. 메일이 안 오면 잠시 후 다시 시도하세요.
- 무료 프로젝트는 일주일간 접속이 없으면 일시정지됩니다. 대시보드에서 Restore하면 데이터는 그대로입니다.
- 본인 계정을 만든 뒤 다른 사람의 가입을 막으려면 Authentication → Sign In / Providers에서 **Allow new users to sign up**을 끄세요.
- 코드 수정 후 `main`에 push하면 GitHub Pages에 자동 배포됩니다. 캐시되는 파일을 바꿨다면 `sw.js`의 `CACHE` 버전을 올리세요.
