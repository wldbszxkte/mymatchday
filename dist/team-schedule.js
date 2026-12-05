'use strict';
// 팀별 보기 › 경기 일정: one team's matches over a sliding window of months (3 by default), extendable both ways.

let recordDetailView = 'records';
const teamScheduleStates = new Map(), teamScheduleCache = new Map(), teamSchedulePending = new Map();
const TEAM_SCHEDULE_CACHE = 'matchday-team-schedule-';
const currentScheduleMonth = () => kstNow.getFullYear() * 12 + kstNow.getMonth();
const scheduleMonthKey = n => Math.floor(n / 12) + '-' + pad(n % 12 + 1);
const koMonth = key => { const [y, m] = key.split('-'); return y + '년 ' + Number(m) + '월'; };

function teamScheduleState(team) {
  if (!teamScheduleStates.has(team)) teamScheduleStates.set(team, {start: currentScheduleMonth(), end: currentScheduleMonth() + 2, loading: false, errors: [], showPast: false});
  return teamScheduleStates.get(team);
}
// After KST midnight crosses into a new month, slide windows that were still on the default range.
function rollTeamSchedules(previousMonth) {
  for (const state of teamScheduleStates.values()) {
    if (state.start === previousMonth && state.end === previousMonth + 2) { state.start = currentScheduleMonth(); state.end = state.start + 2; }
  }
}
function teamScheduleRows(team) {
  const state = teamScheduleState(team), source = sourceOf(team), found = new Map();
  for (let m = state.start; m <= state.end; m++) {
    for (const e of teamScheduleCache.get(source + '|' + scheduleMonthKey(m))?.events || []) if (e.team === team) found.set(e.id, e);
  }
  return [...found.values()].sort(byKickoff);
}
// Off-season helpers (records.js): is the window loaded, and does it hold an upcoming match?
function teamScheduleKnown(team) {
  const s = teamScheduleState(team), source = sourceOf(team);
  for (let m = s.start; m <= s.end; m++) if (!teamScheduleCache.has(source + '|' + scheduleMonthKey(m))) return false;
  return true;
}
const teamHasUpcoming = team => teamScheduleRows(team).some(e => e.date >= today && !DONE_OR_OFF.includes(e.status));

function selectRecordDetail(detail) {
  recordDetailView = detail;
  $('team-record-detail').setAttribute('aria-pressed', String(detail === 'records'));
  $('team-schedule-detail').setAttribute('aria-pressed', String(detail === 'schedule'));
  renderRecords();
  loadRecordDetail(recordTeam);
}

function readCachedMonth(key) {
  if (teamScheduleCache.has(key)) return;
  try { const saved = JSON.parse(localStorage.getItem(TEAM_SCHEDULE_CACHE + key)); if (Array.isArray(saved?.events)) teamScheduleCache.set(key, saved); } catch {}
}
async function fetchTeamScheduleMonth(source, month, force) {
  const key = source + '|' + month;
  if (teamSchedulePending.has(key)) return teamSchedulePending.get(key);
  readCachedMonth(key);
  const saved = teamScheduleCache.get(key);
  if (!force && saved && Date.now() - (saved.loadedAt || 0) < 300000) return saved;
  const job = (async () => {
    const response = await fetch(`/api/schedule?source=${source}&month=${month}${force ? '&refresh=1' : ''}`, {signal: AbortSignal.timeout(60000)});
    const data = await response.json();
    if (!response.ok || !data.ok || !Array.isArray(data.events)) throw Error('출처 연결 지연');
    const fresh = {...data, events: knownEvents(data.events), loadedAt: Date.now()};
    teamScheduleCache.set(key, fresh);
    try { localStorage.setItem(TEAM_SCHEDULE_CACHE + key, JSON.stringify(fresh)); } catch {}
    return fresh;
  })().finally(() => teamSchedulePending.delete(key));
  teamSchedulePending.set(key, job);
  return job;
}
async function loadTeamSchedule(team, force = false) {
  const state = teamScheduleState(team);
  if (state.loading) return;
  state.loading = true;
  state.errors = [];
  const source = sourceOf(team), months = [];
  for (let m = state.start; m <= state.end; m++) months.push(scheduleMonthKey(m));
  months.forEach(month => readCachedMonth(source + '|' + month)); // show saved results before any request completes
  const update = () => { if (recordTeam === team && recordDetailView === 'schedule' && view === 'records') renderTeamSchedule(); };
  update();
  let cursor = 0; // at most three months in flight at once
  await Promise.all(Array.from({length: Math.min(3, months.length)}, async () => {
    while (cursor < months.length) {
      const month = months[cursor++];
      try { await fetchTeamScheduleMonth(source, month, force); } catch { state.errors.push(month); }
      update();
    }
  }));
  state.loading = false;
  update();
}

function renderTeamSchedule() {
  const team = recordTeam, state = teamScheduleState(team), rows = teamScheduleRows(team), t = teamOf(team);
  const past = rows.filter(e => e.date < today || e.status === '종료'), upcoming = rows.filter(e => e.date >= today && e.status !== '종료');
  const card = (e, i, list) => matchCard(e, !i || list[i - 1].date !== e.date, false);
  const at = rows.length ? [...teamScheduleCache.values()].filter(r => r.events?.some(e => e.team === team)).map(r => r.checkedAt).filter(Boolean).sort().at(0) : null;
  const status = $('records-status');
  status.classList.toggle('update-delayed', state.errors.length > 0);
  status.textContent = state.loading ? '일정 확인 중…' : state.errors.length ? '업데이트 지연 · 이전 확인 일정 유지' : at ? '마지막 확인 ' + shortTime(at) : '일정 조회 완료';
  const seasonOver = SEASON_TEAMS.includes(team) && (!past.length || Date.parse(past.at(-1).date) < Date.now() - 14 * 864e5);
  const empty = state.loading ? '경기 일정을 불러오는 중이에요.'
    : state.errors.length ? '일부 기간을 확인하지 못했어요. 다시 확인해 주세요.'
    : seasonOver ? '시즌이 끝났어요.<br>' + (past.length ? '지난 경기는 아래에서 볼 수 있어요.' : '지난 경기는 아래 「이전 3개월 불러오기」로 볼 수 있어요.')
    : '조회한 기간에 공개된 다음 경기가 없어요.';
  const disabled = state.loading ? raw(' disabled') : '';
  const pastCards = past.slice().reverse().map(card);
  $('record-body').innerHTML = html`<section class="team-schedule-panel"><h3>${t.name} 경기 일정</h3><p class="team-schedule-note">${koMonth(scheduleMonthKey(state.start))} ~ ${koMonth(scheduleMonthKey(state.end))} · 공개된 일정만 표시해요. 더 먼 일정도 아래에서 이어서 볼 수 있어요.</p>${upcoming.length ? upcoming.map(card) : html`<div class="team-schedule-empty">${raw(empty)}</div>`}<div class="team-schedule-actions"><button id="team-more-future"${disabled}>다음 3개월 더 보기</button><button id="team-more-past"${disabled}>이전 3개월 불러오기</button><button id="team-refresh-schedule"${disabled}>${state.errors.length ? '다시 확인' : '새로고침'}</button></div><details class="team-schedule-past"${state.showPast ? raw(' open') : ''}><summary>지난 경기 ${past.length}개</summary>${pastCards.length ? pastCards : raw('<p class="team-schedule-note">이전 기간을 불러오면 과거 경기와 결과도 볼 수 있어요.</p>')}</details></section>`;
  $('team-more-future').onclick = () => { state.end += 3; loadTeamSchedule(team); };
  $('team-more-past').onclick = () => { state.start -= 3; state.showPast = true; loadTeamSchedule(team); };
  $('team-refresh-schedule').onclick = () => loadTeamSchedule(team, true);
  document.querySelector('.team-schedule-past').ontoggle = e => { state.showPast = e.target.open; };
  hideBrokenLogos($('record-body'));
  fitLoadedLogos($('record-body'));
}
