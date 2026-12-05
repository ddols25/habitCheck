'use strict';

/* ---------- 상수 ---------- */
const LEGACY_KEY = 'habitcheck.v1';   // DB 도입 전 기기 저장 데이터
const EMOJIS = ['💧','🏃','📚','🧘','💊','🥗','😴','✍️','🎸','🧹','🦷','🚶','💪','🙏','💰','📵','☀️','🌱'];
const COLORS = ['#34c759','#007aff','#ff9500','#ff2d55','#af52de','#5ac8fa','#ffcc00','#8e8e93'];
const DAYS = ['일','월','화','수','목','금','토'];
const $ = id => document.getElementById(id);

/* ---------- Supabase ---------- */
const CFG = window.HABIT_CONFIG || {};
const configured = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase);
const sb = configured
  ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
    })
  : null;

let user = null;
let state = { habits: [], records: {} };   // records[날짜] = { 습관id: 체크시각(ms) | null }
let pending = 0;                           // 진행 중인 DB 쓰기 수

/** 예전 배열 형식 records → 객체 형식 */
function normalize(s) {
  for (const k of Object.keys(s.records)) {
    const v = s.records[k];
    if (Array.isArray(v)) s.records[k] = Object.fromEntries(v.map(id => [id, null]));
  }
  return s;
}

/* 빠른 시작/오프라인 조회용 기기 캐시 (원본은 DB) */
const cacheKey = () => `habitcheck.cache.${user.id}`;
function saveCache() { try { localStorage.setItem(cacheKey(), JSON.stringify(state)); } catch (e) {} }
function loadCache() {
  try { const s = JSON.parse(localStorage.getItem(cacheKey())); if (s && s.habits) return s; } catch (e) {}
  return { habits: [], records: {} };
}

const ok = res => { if (res.error) throw res.error; return res.data; };
const toRow = (h, i) => ({
  id: h.id, name: h.name, emoji: h.emoji, color: h.color, days: h.days, sort_order: i, created_on: h.createdAt,
});
const iso = ms => (ms == null ? null : new Date(ms).toISOString());

/** 1000행 제한을 넘는 테이블도 전부 읽기 */
async function fetchAll(table, cols, orders) {
  const out = [], size = 1000;
  for (let from = 0; ; from += size) {
    let q = sb.from(table).select(cols);
    orders.forEach(o => { q = q.order(o); });
    const data = ok(await q.range(from, from + size - 1));
    out.push(...data);
    if (data.length < size) return out;
  }
}

/** DB → 화면 상태 */
async function pull() {
  const [hs, cs] = await Promise.all([
    fetchAll('habits', 'id,name,emoji,color,days,sort_order,created_on', ['sort_order', 'created_at']),
    fetchAll('checks', 'habit_id,check_date,checked_at', ['check_date', 'habit_id']),
  ]);
  const records = {};
  cs.forEach(c => {
    (records[c.check_date] ||= {})[c.habit_id] = c.checked_at ? Date.parse(c.checked_at) : null;
  });
  state = {
    habits: hs.map(h => ({ id: h.id, name: h.name, emoji: h.emoji, color: h.color, days: h.days, createdAt: h.created_on })),
    records,
  };
  saveCache();
  renderAll();
}

/** 화면 먼저 반영 → DB 저장. 실패하면 DB 기준으로 되돌림 */
async function mutate(apply, remote) {
  const snapshot = JSON.stringify(state);
  apply(); saveCache(); renderAll();
  pending++;
  try { await remote(); return true; }
  catch (e) {
    console.error(e);
    const detail = e && (e.code || e.message) ? ` (${[e.code, e.message].filter(Boolean).join(' ').slice(0, 80)})` : '';
    toast('저장하지 못했어요' + detail, 6000);
    try { await pull(); } catch { state = JSON.parse(snapshot); saveCache(); renderAll(); }
    return false;
  } finally { pending--; }
}

/** 전체 교체 (백업 불러오기 · 기기 데이터 이전). 습관 id는 새 uuid로 발급 */
function replaceAll(src) {
  const idMap = {};
  const habits = src.habits.map(h => { const id = crypto.randomUUID(); idMap[h.id] = id; return { ...h, id }; });
  const records = {};
  for (const [d, rec] of Object.entries(src.records || {})) {
    const r = {};
    for (const [hid, t] of Object.entries(rec)) if (idMap[hid]) r[idMap[hid]] = t;
    if (Object.keys(r).length) records[d] = r;
  }
  return mutate(() => { state = { habits, records }; }, async () => {
    ok(await sb.from('habits').delete().eq('user_id', user.id));
    if (habits.length) ok(await sb.from('habits').insert(habits.map(toRow)));
    const rows = [];
    for (const [d, rec] of Object.entries(records))
      for (const [hid, t] of Object.entries(rec)) rows.push({ habit_id: hid, check_date: d, checked_at: iso(t) });
    for (let i = 0; i < rows.length; i += 500) ok(await sb.from('checks').insert(rows.slice(i, i + 500)));
  });
}

/* ---------- 날짜 유틸 ---------- */
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const todayStr = () => ymd(new Date());

/* ---------- 도메인 ---------- */
const isScheduled = (h, dateStr) =>
  dateStr >= h.createdAt && h.days.includes(parse(dateStr).getDay());
const isDone = (h, dateStr) => Object.prototype.hasOwnProperty.call(state.records[dateStr] || {}, h.id);
const checkedAt = (h, dateStr) => (state.records[dateStr] || {})[h.id];


function toggle(h, dateStr) {
  const wasDone = isDone(h, dateStr);
  const ts = Date.now();
  mutate(() => {
    const rec = state.records[dateStr] || {};
    if (wasDone) delete rec[h.id]; else rec[h.id] = ts;
    if (Object.keys(rec).length) state.records[dateStr] = rec; else delete state.records[dateStr];
  }, async () => {
    if (wasDone) ok(await sb.from('checks').delete().eq('habit_id', h.id).eq('check_date', dateStr));
    else ok(await sb.from('checks').upsert({ habit_id: h.id, check_date: dateStr, checked_at: iso(ts) }));
  });
  return !wasDone;
}

/** 체크 시각 표시: 같은 날이면 시:분:초, 다른 날 체크했으면 월/일 포함 */
function timeText(ms, dateStr) {
  if (ms == null) return '';
  const d = new Date(ms);
  const hms = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return ymd(d) === dateStr ? hms : `${d.getMonth() + 1}/${d.getDate()} ${hms}`;
}

/** 연속 달성일: 예정된 날 기준. 오늘 미완료면 어제부터 셈 */
function streak(h) {
  let d = new Date(), n = 0, first = true;
  for (let guard = 0; guard < 3660; guard++, d = addDays(d, -1)) {
    const s = ymd(d);
    if (s < h.createdAt) break;
    if (!isScheduled(h, s)) { first = false; continue; }
    if (isDone(h, s)) n++;
    else if (first) { /* 오늘 아직 안했으면 패스 */ }
    else break;
    first = false;
  }
  return n;
}
function bestStreak(h) {
  let best = 0, cur = 0;
  const end = todayStr();
  for (let d = parse(h.createdAt); ymd(d) <= end; d = addDays(d, 1)) {
    const s = ymd(d);
    if (!isScheduled(h, s)) continue;
    if (isDone(h, s)) { cur++; best = Math.max(best, cur); }
    else if (s !== end) cur = 0;
  }
  return best;
}
/** 하루 달성률 (예정된 습관 중 완료 비율), 예정이 없으면 null */
function dayRate(dateStr) {
  const hs = state.habits.filter(h => isScheduled(h, dateStr));
  if (!hs.length) return null;
  return hs.filter(h => isDone(h, dateStr)).length / hs.length;
}

/* ---------- 오늘 화면 ---------- */
let viewDate = todayStr();

function renderToday() {
  const d = parse(viewDate), t = todayStr();
  const diff = Math.round((parse(t) - d) / 86400000);
  const rel = diff === 0 ? '오늘' : diff === 1 ? '어제' : diff === -1 ? '내일' : '';
  $('dateLabel').textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 (${DAYS[d.getDay()]})${rel ? ' · ' + rel : ''}`;
  $('goToday').classList.toggle('hidden', diff === 0);
  $('nextDay').style.visibility = viewDate >= t ? 'hidden' : 'visible';

  const list = $('todayList');
  list.innerHTML = '';
  const scheduled = state.habits.filter(h => isScheduled(h, viewDate));
  const others = state.habits.filter(h => !isScheduled(h, viewDate) && viewDate >= h.createdAt);

  [...scheduled, ...others].forEach(h => {
    const done = isDone(h, viewDate), on = scheduled.includes(h);
    const li = document.createElement('li');
    li.className = 'habit' + (done ? ' done' : '') + (on ? '' : ' off');
    const st = streak(h);
    const at = done ? timeText(checkedAt(h, viewDate), viewDate) : '';
    li.innerHTML = `
      <input type="checkbox" class="cb" ${done ? 'checked' : ''} style="--c:${h.color}" aria-label="${h.name.replace(/"/g, '&quot;')} 완료">
      <div class="emoji" style="background:${h.color}22">${h.emoji}</div>
      <div class="info">
        <div class="name"></div>
        <div class="meta">${on ? (st ? `🔥 ${st}일 연속` : '시작해 볼까요?') : '쉬는 날'}</div>
      </div>
      ${done ? `<div class="when"><span>체크</span><b>${at || '시각 없음'}</b></div>` : ''}`;
    li.querySelector('.name').textContent = h.name;
    li.querySelector('.cb').addEventListener('click', e => e.preventDefault());
    li.addEventListener('click', () => {
      const nowDone = toggle(h, viewDate);
      if (nowDone && navigator.vibrate) navigator.vibrate(15);
      renderToday();
      if (nowDone && dayRate(viewDate) === 1) toast('🎉 오늘 할 일을 모두 끝냈어요!');
    });
    list.appendChild(li);
  });

  $('todayEmpty').classList.toggle('hidden', state.habits.length > 0);

  const done = scheduled.filter(h => isDone(h, viewDate)).length;
  const total = scheduled.length;
  const pct = total ? Math.round(done / total * 100) : 0;
  $('pctText').textContent = `${pct}%`;
  $('countText').textContent = `${done} / ${total} 완료`;
  $('cheerText').textContent = !total ? '' : pct === 100 ? '완벽한 하루! 👏' : pct >= 50 ? '절반 넘었어요, 조금만 더!' : done ? '좋은 출발이에요' : '하나씩 체크해 봐요';
  $('ringFg').style.strokeDashoffset = 326.73 * (1 - pct / 100);
}

$('prevDay').onclick = () => { viewDate = ymd(addDays(parse(viewDate), -1)); renderToday(); };
$('nextDay').onclick = () => { if (viewDate < todayStr()) { viewDate = ymd(addDays(parse(viewDate), 1)); renderToday(); } };
$('goToday').onclick = () => { viewDate = todayStr(); renderToday(); };

/* ---------- 현황 화면 (주간 / 월간) ---------- */
let statMode = 'week';
let anchor = new Date();   // 조회 기준일

function level(r) {
  if (r == null || r === 0) return 0;
  if (r < .34) return 1; if (r < .67) return 2; if (r < 1) return 3; return 4;
}

/** 현재 모드의 기간 [시작, 끝] (주: 일~토, 월: 1일~말일) */
function period() {
  if (statMode === 'week') {
    const s = addDays(new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate()), -anchor.getDay());
    return [s, addDays(s, 6)];
  }
  return [new Date(anchor.getFullYear(), anchor.getMonth(), 1), new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)];
}

function periodLabel(s, e) {
  if (statMode === 'month') return `${s.getFullYear()}년 ${s.getMonth() + 1}월`;
  const f = d => `${d.getMonth() + 1}/${d.getDate()}`;
  return `${s.getFullYear()}년 ${f(s)}(일) ~ ${f(e)}(토)`;
}

function renderStats() {
  const [start, end] = period();
  const t = todayStr();
  $('periodLabel').textContent = periodLabel(start, end);
  $('nextPeriod').style.visibility = ymd(end) >= t ? 'hidden' : 'visible';
  document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('sel', b.dataset.mode === statMode));

  // 기간 내 날짜 목록
  const dates = [];
  for (let d = new Date(start); d <= end; d = addDays(d, 1)) dates.push(ymd(d));

  // 달력
  const cal = $('calendar');
  cal.innerHTML = '';
  for (let i = 0; i < start.getDay(); i++) cal.insertAdjacentHTML('beforeend', '<div class="day blank"></div>');
  let perfect = 0, activeDays = 0;
  dates.forEach(s => {
    const el = document.createElement('div');
    el.textContent = parse(s).getDate();
    if (s > t) el.className = 'day future';
    else {
      const r = dayRate(s);
      el.className = `day l${level(r)}`;
      if (r != null) { activeDays++; if (r === 1) perfect++; }
      el.addEventListener('click', () => { viewDate = s; switchTab('today'); });
    }
    if (s === t) el.classList.add('today');
    cal.appendChild(el);
  });

  // 습관별 건수 / 백분율 (오늘 이후 날짜는 제외)
  const past = dates.filter(s => s <= t);
  let totalDone = 0, totalSched = 0;
  const ul = $('habitStats');
  ul.innerHTML = '';
  $('habitStatsTitle').textContent = `습관별 현황 (${statMode === 'week' ? '주간' : '월간'})`;
  if (!state.habits.length) ul.innerHTML = '<li class="empty">습관을 추가하면 현황이 보여요.</li>';

  state.habits.forEach(h => {
    let sched = 0, done = 0, cells = '';
    dates.forEach(s => {
      const on = s <= t && isScheduled(h, s);
      const ok = on && isDone(h, s);
      if (on) sched++;
      if (ok) done++;
      const label = statMode === 'week' ? `<em>${DAYS[parse(s).getDay()]}</em>` : '';
      cells += `<i class="${on ? '' : 'na'}" style="${ok ? `background:${h.color}` : ''}">${label}</i>`;
    });
    totalDone += done; totalSched += sched;
    const rate = sched ? Math.round(done / sched * 100) : 0;
    const li = document.createElement('li');
    li.className = 'stat-item';
    li.innerHTML = `
      <div class="row"><span>${h.emoji}</span><span class="name"></span>
        <span class="cnt">${done} / ${sched}건</span>
        <span class="rate" style="color:${h.color}">${sched ? rate + '%' : '-'}</span></div>
      <div class="bar"><i style="width:${rate}%;background:${h.color}"></i></div>
      <div class="dots ${statMode}" style="--n:${dates.length}">${cells}</div>
      <div class="meta"><span>완료 ${done}건</span><span>미완료 ${sched - done}건</span><span>🔥 현재 ${streak(h)}일</span><span>🏆 최고 ${bestStreak(h)}일</span></div>`;
    li.querySelector('.name').textContent = h.name;
    ul.appendChild(li);
  });

  $('statRate').textContent = totalSched ? `${Math.round(totalDone / totalSched * 100)}%` : '-';
  $('statCount').textContent = `${statMode === 'week' ? '주간' : '월간'} 달성률 · ${totalDone}/${totalSched}건`;
  $('statPerfect').textContent = activeDays ? `${perfect}일` : '-';
}

function shiftPeriod(dir) {
  anchor = statMode === 'week'
    ? addDays(anchor, 7 * dir)
    : new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
  renderStats();
}
$('prevPeriod').onclick = () => shiftPeriod(-1);
$('nextPeriod').onclick = () => shiftPeriod(1);
$('modeSeg').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  statMode = b.dataset.mode; anchor = new Date(); renderStats();
};

/* ---------- 관리 화면 ---------- */
function daysText(days) {
  if (days.length === 7) return '매일';
  const s = [...days].sort().join('');
  if (s === '12345') return '평일';
  if (s === '06') return '주말';
  return [...days].sort().map(d => DAYS[d]).join('·');
}

function renderManage() {
  const ul = $('manageList');
  ul.innerHTML = '';
  if (!state.habits.length) ul.innerHTML = '<li class="empty">오른쪽 위 + 버튼으로 습관을 추가하세요.</li>';
  state.habits.forEach((h, i) => {
    const li = document.createElement('li');
    li.className = 'manage-item';
    li.innerHTML = `
      <div class="emoji" style="background:${h.color}22">${h.emoji}</div>
      <div class="info"><div class="name"></div><div class="meta">${daysText(h.days)}</div></div>
      <button class="move" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="위로">▲</button>
      <button class="move" data-dir="1" ${i === state.habits.length - 1 ? 'disabled' : ''} aria-label="아래로">▼</button>
      <span class="chev">›</span>`;
    li.querySelector('.name').textContent = h.name;
    li.addEventListener('click', e => {
      const mv = e.target.closest('.move');
      if (mv) {
        e.stopPropagation();
        const j = i + Number(mv.dataset.dir);
        const a = state.habits[i], b = state.habits[j];
        mutate(() => { [state.habits[i], state.habits[j]] = [b, a]; }, async () => {
          const [r1, r2] = await Promise.all([
            sb.from('habits').update({ sort_order: j }).eq('id', a.id),
            sb.from('habits').update({ sort_order: i }).eq('id', b.id),
          ]);
          ok(r1); ok(r2);
        });
        return;
      }
      openSheet(h);
    });
    ul.appendChild(li);
  });
}

/* ---------- 편집 시트 ---------- */
let editing = null, form = {};

function openSheet(h) {
  editing = h || null;
  form = h ? { name: h.name, emoji: h.emoji, color: h.color, days: [...h.days] }
           : { name: '', emoji: EMOJIS[0], color: COLORS[state.habits.length % COLORS.length], days: [0,1,2,3,4,5,6] };
  $('sheetTitle').textContent = h ? '습관 수정' : '새 습관';
  $('fName').value = form.name;
  $('deleteHabit').classList.toggle('hidden', !h);
  renderPickers();
  $('sheet').classList.remove('hidden');
  if (!h) setTimeout(() => $('fName').focus(), 250);
}
function closeSheet() { $('sheet').classList.add('hidden'); $('fName').blur(); }

function renderPickers() {
  $('emojiPicker').innerHTML = EMOJIS.map(e => `<button type="button" class="${e === form.emoji ? 'sel' : ''}" data-v="${e}">${e}</button>`).join('');
  $('colorPicker').innerHTML = COLORS.map(c => `<button type="button" class="${c === form.color ? 'sel' : ''}" data-v="${c}" style="background:${c}"></button>`).join('');
  $('dayPicker').innerHTML = DAYS.map((d, i) => `<button type="button" class="${form.days.includes(i) ? 'sel' : ''}" data-v="${i}">${d}</button>`).join('');
}
$('emojiPicker').onclick = e => { const b = e.target.closest('button'); if (b) { form.emoji = b.dataset.v; renderPickers(); } };
$('colorPicker').onclick = e => { const b = e.target.closest('button'); if (b) { form.color = b.dataset.v; renderPickers(); } };
$('dayPicker').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const v = Number(b.dataset.v);
  form.days = form.days.includes(v) ? form.days.filter(x => x !== v) : [...form.days, v];
  renderPickers();
};
document.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', closeSheet));

$('habitForm').onsubmit = e => {
  e.preventDefault();
  const name = $('fName').value.trim();
  if (!name) return toast('이름을 입력해 주세요');
  if (!form.days.length) return toast('요일을 하나 이상 골라 주세요');
  const fields = { name, emoji: form.emoji, color: form.color, days: [...form.days].sort() };
  if (editing) {
    const h = editing;
    mutate(() => Object.assign(h, fields),
      async () => ok(await sb.from('habits').update(fields).eq('id', h.id)));
  } else {
    const h = { id: crypto.randomUUID(), ...fields, createdAt: todayStr() };
    const idx = state.habits.length;
    mutate(() => state.habits.push(h),
      async () => ok(await sb.from('habits').insert(toRow(h, idx))));
  }
  closeSheet();
  toast(editing ? '수정했어요' : '추가했어요');
};

$('deleteHabit').onclick = () => {
  if (!editing || !confirm(`'${editing.name}' 습관과 기록을 삭제할까요?`)) return;
  const id = editing.id;
  mutate(() => {
    state.habits = state.habits.filter(h => h.id !== id);
    for (const k of Object.keys(state.records)) {
      delete state.records[k][id];
      if (!Object.keys(state.records[k]).length) delete state.records[k];
    }
  }, async () => ok(await sb.from('habits').delete().eq('id', id)));   // 체크 내역은 cascade 삭제
  closeSheet(); toast('삭제했어요');
};

document.querySelectorAll('[data-action="add"]').forEach(b => b.addEventListener('click', () => openSheet()));

/* ---------- 백업 ---------- */
$('exportBtn').onclick = async () => {
  const json = JSON.stringify(state, null, 2);
  const name = `habitcheck-${todayStr()}.json`;
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: '습관체크 백업' }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('importInput').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let s;
  try {
    s = JSON.parse(await f.text());
    if (!Array.isArray(s.habits) || typeof s.records !== 'object') throw 0;
  } catch { return toast('올바른 백업 파일이 아니에요'); }
  if (!confirm('DB의 현재 데이터를 백업 파일 내용으로 바꿀까요?')) return;
  if (await replaceAll(normalize(s))) toast('불러왔어요');
};
$('resetBtn').onclick = async () => {
  if (!confirm('DB의 모든 습관과 기록을 삭제할까요? 되돌릴 수 없어요.')) return;
  if (await mutate(() => { state = { habits: [], records: {} }; },
    async () => ok(await sb.from('habits').delete().eq('user_id', user.id)))) toast('초기화했어요');
};
$('syncBtn').onclick = async () => {
  try { await pull(); toast('DB에서 다시 불러왔어요'); } catch { toast('불러오지 못했어요'); }
};
$('logoutBtn').onclick = async () => {
  if (!confirm('로그아웃할까요?')) return;
  await sb.auth.signOut().catch(() => {});
  onSignedOut();
};

/* ---------- 로그인 ---------- */
function showLogin() {
  document.body.classList.add('logged-out');
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-login'));
  $('setupMsg').classList.toggle('hidden', configured);
  $('loginForm').classList.toggle('hidden', !configured);
}
function showApp() {
  document.body.classList.remove('logged-out');
  $('accountEmail').textContent = user.email || '';
  switchTab('today');
}

async function onSignedIn(u) {
  if (user && user.id === u.id) return;
  user = u;
  state = loadCache();
  showApp();
  if (location.hash.includes('access_token')) history.replaceState(null, '', location.pathname);
  try {
    await pull();
    await offerLegacyMigration();
  } catch (e) {
    console.error(e);
    toast('DB에 연결하지 못해 저장된 화면을 보여드려요');
  }
}
function onSignedOut() {
  if (user) { try { localStorage.removeItem(cacheKey()); } catch (e) {} }
  user = null; state = { habits: [], records: {} };
  showLogin();
}

/** DB가 비어 있고 이 기기에 예전 데이터가 있으면 DB로 옮기기 제안 */
async function offerLegacyMigration() {
  let legacy;
  try { legacy = JSON.parse(localStorage.getItem(LEGACY_KEY)); } catch (e) { return; }
  if (!legacy || !Array.isArray(legacy.habits) || !legacy.habits.length || state.habits.length) return;
  if (!confirm(`이 기기에 저장된 습관 ${legacy.habits.length}개와 체크 기록을 DB로 옮길까요?`)) return;
  if (await replaceAll(normalize(legacy))) {
    try { localStorage.setItem(LEGACY_KEY + '.migrated', JSON.stringify(legacy)); localStorage.removeItem(LEGACY_KEY); } catch (e) {}
    toast('DB로 옮겼어요');
  }
}

const AUTH_MSG = [
  [/invalid login credentials/i, '이메일 또는 비밀번호가 맞지 않아요'],
  [/email not confirmed/i, '가입 확인 메일의 링크를 먼저 눌러 주세요'],
  [/already registered|already exists/i, '이미 가입된 이메일이에요. 로그인해 주세요'],
  [/password should be|weak/i, '비밀번호는 6자 이상으로 정해 주세요'],
  [/rate|seconds|too many/i, '잠시 후 다시 시도해 주세요'],
];
const authMsg = err => (AUTH_MSG.find(([re]) => re.test(err.message)) || [, '로그인하지 못했어요'])[1];
function note(msg) { $('loginNote').textContent = msg; $('loginNote').classList.toggle('hidden', !msg); }

$('loginForm').onsubmit = async e => {
  e.preventDefault();
  const mode = e.submitter ? e.submitter.dataset.mode : 'in';
  const email = $('lEmail').value.trim(), password = $('lPw').value;
  const btns = $('loginForm').querySelectorAll('button');
  btns.forEach(b => { b.disabled = true; });
  note('');
  try {
    if (mode === 'up') {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) return toast(authMsg(error));
      if (data.session) return onSignedIn(data.user);
      note('가입 확인 메일을 보냈어요. 메일의 링크를 한 번 누른 뒤(Safari로 열려도 괜찮아요) 여기로 돌아와 로그인하세요.');
    } else {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) return toast(authMsg(error));
      $('lPw').value = '';
      onSignedIn(data.user);
    }
  } finally { btns.forEach(b => { b.disabled = false; }); }
};
$('forgotPw').onclick = async () => {
  const email = $('lEmail').value.trim();
  if (!email) return toast('이메일을 먼저 입력해 주세요');
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) return toast(authMsg(error));
  note('비밀번호 재설정 메일을 보냈어요. 메일의 링크를 누르면 열리는 화면에서 새 비밀번호를 정하세요.');
};
/** 재설정 메일 링크로 들어왔을 때 새 비밀번호 받기 */
async function askNewPassword() {
  const pw = prompt('새 비밀번호를 입력하세요 (6자 이상)');
  if (!pw) return;
  const { error } = await sb.auth.updateUser({ password: pw });
  toast(error ? authMsg(error) : '비밀번호를 바꿨어요. 홈 화면 앱에서도 새 비밀번호로 로그인하세요');
}

/* ---------- 탭 / 공통 ---------- */
function switchTab(name) {
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
  renderAll();
  window.scrollTo(0, 0);
}
document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

function renderAll() { renderToday(); renderStats(); renderManage(); }

function toast(msg, ms = 2200) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
}

// 앱으로 돌아오면: 날짜 바뀜 반영 + 다른 기기에서 바뀐 내용 DB에서 다시 읽기
let lastToday = todayStr();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !user) return;
  if (todayStr() !== lastToday) {
    if (viewDate === lastToday) viewDate = todayStr();
    lastToday = todayStr();
    renderAll();
  }
  if (!pending) pull().catch(() => {});
});

// iOS Safari에서 열면 홈 화면 추가 안내
(function safariNotice() {
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let dismissed = false;
  try { dismissed = localStorage.getItem('habitcheck.bannerClosed2') === '1'; } catch (e) {}
  if (ios && !standalone && !dismissed) $('safariBanner').classList.remove('hidden');
  $('bannerClose').onclick = () => {
    $('safariBanner').classList.add('hidden');
    try { localStorage.setItem('habitcheck.bannerClosed2', '1'); } catch (e) {}
  };
})();

/* ---------- 시작 ---------- */
(async function init() {
  if (!configured) return showLogin();
  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_IN' && session) onSignedIn(session.user);
    if (event === 'PASSWORD_RECOVERY') setTimeout(askNewPassword, 300);
    if (event === 'SIGNED_OUT' && user) onSignedOut();
  });
  const { data: { session } } = await sb.auth.getSession();
  if (session) onSignedIn(session.user); else if (!user) showLogin();
})();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
