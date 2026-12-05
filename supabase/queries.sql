-- 습관체크 조회 예시 — SQL Editor에서 실행
-- (SQL Editor는 관리자 권한이라 모든 사용자 데이터가 보입니다. 필요하면 user_id 조건을 추가하세요)

-- 주간 습관별 현황 (주 시작: 일요일)
select (day - extract(dow from day)::int) as week_start,
       name,
       count(*) filter (where done)                         as done_cnt,
       count(*)                                             as planned_cnt,
       round(100.0 * count(*) filter (where done) / count(*)) as pct
from public.habit_days
group by 1, 2
order by 1 desc, 2;

-- 월간 습관별 현황
select to_char(day, 'YYYY-MM') as month,
       name,
       count(*) filter (where done)                         as done_cnt,
       count(*)                                             as planned_cnt,
       round(100.0 * count(*) filter (where done) / count(*)) as pct
from public.habit_days
group by 1, 2
order by 1 desc, 2;

-- 일별 체크 내역 (체크 시점 포함)
select c.check_date, h.name, c.checked_at at time zone 'Asia/Seoul' as checked_at_kst
from public.checks c join public.habits h on h.id = c.habit_id
order by c.check_date desc, c.checked_at desc;
