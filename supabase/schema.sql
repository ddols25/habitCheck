-- 습관체크 DB 스키마 — Supabase 대시보드 → SQL Editor에 붙여넣고 Run

-- 습관
create table if not exists public.habits (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 30),
  emoji       text not null,
  color       text not null,
  days        smallint[] not null,            -- 반복 요일 (0=일 ~ 6=토)
  sort_order  integer not null default 0,     -- 화면 출력 순서
  created_on  date not null default current_date,
  created_at  timestamptz not null default now()
);
create index if not exists habits_user_idx on public.habits (user_id, sort_order);

-- 일별 체크 내역 (습관 + 날짜당 1건)
create table if not exists public.checks (
  habit_id    uuid not null references public.habits(id) on delete cascade,
  check_date  date not null,                  -- 체크한 대상 날짜
  checked_at  timestamptz default now(),      -- 체크한 시점 (시분초)
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  primary key (habit_id, check_date)
);
create index if not exists checks_user_date_idx on public.checks (user_id, check_date);

-- Data API 권한: 로그인한 사용자(authenticated)만 접근. 비로그인(anon)은 접근 불가
grant select, insert, update, delete on public.habits, public.checks to authenticated;
revoke all on public.habits, public.checks from anon;

-- 행 단위 보안: 본인 데이터만 조회/수정
alter table public.habits enable row level security;
alter table public.checks enable row level security;

drop policy if exists "own habits" on public.habits;
create policy "own habits" on public.habits
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "own checks" on public.checks;
create policy "own checks" on public.checks
  for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.habits h where h.id = habit_id and h.user_id = auth.uid())
  );

-- 조회용 뷰: 습관별로 '해야 하는 날' 하나당 한 행 (생성일 ~ 오늘), 완료 여부와 체크 시점 포함
create or replace view public.habit_days with (security_invoker = true) as
select h.user_id,
       h.id            as habit_id,
       h.name,
       d::date         as day,
       c.check_date is not null as done,
       c.checked_at
from public.habits h
cross join lateral generate_series(h.created_on, current_date, interval '1 day') as d
left join public.checks c on c.habit_id = h.id and c.check_date = d::date
where extract(dow from d)::smallint = any (h.days);

grant select on public.habit_days to authenticated;
revoke all on public.habit_days from anon;
