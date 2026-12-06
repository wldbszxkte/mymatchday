'use strict';
// 마이 매치데이 — shared helpers, the 일정 view, and switching between views.
// Load order (all `defer`): ko.js → app.js → records.js → team-schedule.js → overview.js. init() runs on DOMContentLoaded,
// after every file has loaded, so functions from the later files can be used freely.

// ── Teams ──────────────────────────────────────────────────────────
// SINGLE SOURCE OF TRUTH for the screen. To swap a team, edit (or replace) one entry here and drop its
// logo in dist/logos/<id>.png. For a LoL team you must ALSO update LOL_TEAMS in sources.mjs (the server
// needs the team's lolesports ID) — those are the only two places a swap touches.
//   id    : internal key; the logo is /logos/<id>.png (f1 uses .svg)
//   feed  : which data source this team comes from — daegu | barca | lotte | lol | vlr | f1
//   alias : matches our team inside a match's participant names (to find our side / win-loss). omit for f1.
const teams = [
  {id: 'daegu', name: '대구 FC', short: '대구', sport: '축구 · K리그', color: '#58a8db', feed: 'daegu', alias: /대구|daegu/i, source: 'https://www.kleague.com/schedule.do?leagueId=2'},
  {id: 'barca', name: 'FC 바르셀로나', short: '바르사', sport: '축구 · 라리가 / UCL', color: '#aa508d', feed: 'barca', alias: /바르셀로나|barcelona/i, source: 'https://www.fcbarcelona.com/en/futbol/primer-equipo/calendario'},
  {id: 'lotte', name: '롯데 자이언츠', short: '롯데', sport: '야구 · KBO', color: '#15345f', feed: 'lotte', alias: /롯데|lotte/i, source: 'https://www.koreabaseball.com/Schedule/Schedule.aspx'},
  {id: 'krx', name: 'KRX', short: 'KRX', sport: 'LoL · LCK', color: '#2563eb', feed: 'lol', alias: /^KRX$|DRX/i, source: 'https://lolesports.com/ko-KR/'},
  {id: 'blg', name: 'BLG', short: 'BLG', sport: 'LoL · LPL', color: '#62bbd1', feed: 'lol', alias: /^BLG$|Bilibili/i, source: 'https://lolesports.com/ko-KR/'},
  {id: 'ns', name: '농심 레드포스', short: '농심', sport: '발로란트 · VCT', color: '#c76b73', feed: 'vlr', alias: /농심|Nongshim/i, source: 'https://www.vlr.gg/team/11060/nongshim-redforce'},
  {id: 'f1', name: 'Formula 1', short: 'F1', sport: '모터스포츠', color: '#7f77c5', feed: 'f1', source: 'https://www.formula1.com/en/racing/2026'},
];
const teamOf = id => teams.find(t => t.id === id);
const teamLogo = id => `/logos/${id}.${id === 'f1' ? 'svg' : 'png'}`;
// Everything below is derived from `teams`, so adding/removing a team needs no other change here.
const sourceOf = id => teamOf(id)?.feed;                        // team → its data feed
const SOURCES = [...new Set(teams.map(t => t.feed))];           // distinct feeds to load for a month
const isEsportsTeam = t => t.feed === 'lol' || t.feed === 'vlr';
// Football/baseball teams have an off-season (judged from the schedule); esports/F1 do not.
const SEASON_TEAMS = teams.filter(t => !isEsportsTeam(t) && t.id !== 'f1').map(t => t.id);
// Which side of a match is "our" team, from the source's participant names.
const OWN_ALIASES = Object.fromEntries(teams.filter(t => t.alias).map(t => [t.id, t.alias]));
const ownIndex = e => (e.participants || []).findIndex(p => OWN_ALIASES[e.team]?.test(p.name));
const OFF_STATUSES = ['취소', '연기'];
const DONE_OR_OFF = ['종료', '취소', '연기'];

// ── Safe HTML ──────────────────────────────────────────────────────
// Every value interpolated with html`` is escaped unless it is itself html`` (or raw()). Data from the sources
// (team names, venues, dates, scores) therefore can never inject markup.
class SafeHTML { constructor(s) { this.s = s; } toString() { return this.s; } }
const escapeHTML = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const htmlValue = v => v instanceof SafeHTML ? v.s : Array.isArray(v) ? v.map(htmlValue).join('') : v === null || v === undefined || v === false ? '' : escapeHTML(v);
const html = (strings, ...values) => new SafeHTML(strings.reduce((out, s, i) => out + htmlValue(values[i - 1]) + s));
const raw = s => new SafeHTML(String(s));
// Links and images from the sources: only http(s) URLs or our own paths, never javascript: or data:.
function safeUrl(value) {
  if (typeof value === 'string' && /^\/(?!\/)/.test(value)) return value;
  try { const u = new URL(value); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : ''; } catch { return ''; }
}

// ── Dates (always Korea time) ──────────────────────────────────────
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const toKst = d => new Date(d.toLocaleString('en-US', {timeZone: 'Asia/Seoul'}));
const dateKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
let kstNow = toKst(new Date());
let today = dateKey(kstNow);
const byKickoff = (a, b) => (a.date + (a.time || '99:99')).localeCompare(b.date + (b.time || '99:99'));
const dayLabel = date => new Date(`${date}T12:00:00+09:00`).toLocaleDateString('ko-KR', {timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short'});
const shortTime = iso => new Date(iso).toLocaleString('ko-KR', {timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'});
const longToday = () => kstNow.toLocaleDateString('ko-KR', {year: 'numeric', month: 'long', day: 'numeric', weekday: 'long'});

// ── Logos ──────────────────────────────────────────────────────────
const sigil = t => html`<span class="team-sigil" style="--color:${t.color}"><img src="${teamLogo(t.id)}" alt="${t.name} 로고"></span>`;
// VLR logos are served through our /logo proxy (VLR blocks hotlinking).
function logoURL(src) {
  const url = safeUrl(src);
  if (!url || url.startsWith('/')) return url;
  return new URL(url).hostname === 'owcdn.net' ? '/.netlify/functions/logo?src=' + encodeURIComponent(url) : url;
}
// Logos come in every shape (round badges, tall crests, wide wordmarks). Size each by its aspect ratio so they read as the same visual weight.
function fitLogo(img) {
  const r = img.naturalWidth / img.naturalHeight;
  if (!img.naturalWidth || !isFinite(r) || !r) return;
  const base = parseFloat(getComputedStyle(img).getPropertyValue('--logo')) || 26;
  let w = base * Math.sqrt(r), h = base / Math.sqrt(r);
  const maxW = base * 1.5, maxH = base * 1.12;
  if (w > maxW) { w = maxW; h = w / r; }
  if (h > maxH) { h = maxH; w = h * r; }
  img.style.width = w.toFixed(1) + 'px';
  img.style.height = h.toFixed(1) + 'px';
}
const LOGO_SELECTOR = '.opponent-logo,.team-sigil img,.record-identity img';
document.addEventListener('load', ev => { const img = ev.target; if (img instanceof HTMLImageElement && img.matches(LOGO_SELECTOR)) fitLogo(img); }, true);
function fitLoadedLogos(root = document) { root.querySelectorAll(LOGO_SELECTOR).forEach(img => { if (img.complete) fitLogo(img); }); }
// Replace opponent logos that fail to load with the blank placeholder (VLR's Nongshim logo falls back to ours).
// Must keep a node in the logo grid cell — display:none would shift the name label into the 34px logo column.
function hideBrokenLogos(root) {
  root.querySelectorAll('.opponent-logo').forEach(img => img.addEventListener('error', () => {
    if (img.src.includes('6399bb707aacb.png')) { img.src = teamLogo('ns'); return; }
    const blank = document.createElement('span');
    blank.className = 'logo-blank';
    blank.setAttribute('aria-hidden', 'true');
    img.replaceWith(blank);
  }, {once: true}));
}

// ── Match card (일정 list and 팀별 보기 › 경기 일정) ─────────────────
const LOL_LOGOS = {G2: '/logos/lol/g2.png', KRX: '/logos/lol/krx.png', DK: '/logos/lol/dk.png', TSW: '/logos/lol/tsw.png'};
const SCORE = /^(\d+)\s*:\s*(\d+)$/;
function matchResult(e) {
  if (e.status !== '종료' || !e.score || e.team === 'f1') return '';
  const score = String(e.score).match(SCORE), index = ownIndex(e);
  if (!score || index < 0) return '';
  const own = Number(score[index + 1]), other = Number(score[2 - index]);
  const result = own === other ? '무' : own > other ? '승' : '패';
  return html`<span class="match-result result-${result === '승' ? 'win' : result === '패' ? 'loss' : 'draw'}" aria-label="응원팀 ${result}">${result}</span>`;
}
// Two teams stacked, each with its own score; our team's row carries the 승/패 badge. One-line events (F1) show the title.
function matchup(e) {
  if (!Array.isArray(e.participants) || e.participants.length !== 2) {
    return html`<span class="match-title">${koText(e.title)}</span>${e.score ? html`<strong class="score">${e.score}</strong>` : ''}`;
  }
  const sc = String(e.score || '').match(SCORE), mine = ownIndex(e);
  const rows = e.participants.map((p, i) => {
    const logo = teamOf(e.team)?.feed === 'lol' && LOL_LOGOS[p.name] ? LOL_LOGOS[p.name] : logoURL(p.logo);
    const own = sc ? Number(sc[i + 1]) : null, other = sc ? Number(sc[2 - i]) : null;
    const name = p.name === 'Nongshim RedForce' ? '농심 레드포스' : p.name;
    return html`<span class="match-team${sc && own > other ? ' is-winner' : ''}">${logo ? html`<img class="opponent-logo" src="${logo}" alt="" loading="lazy" referrerpolicy="no-referrer">` : raw('<span class="logo-blank" aria-hidden="true"></span>')}<span class="team-label">${koText(name)}</span>${sc ? html`<span class="team-score">${own}</span>` : raw('<span></span>')}<span class="row-result">${i === mine ? matchResult(e) : ''}</span></span>`;
  });
  return html`${rows}${e.score && !sc ? html`<strong class="score">${e.score}</strong>` : ''}`;
}
// One match = one <article> (positionAgenda indexes agenda.children by match); the date header lives inside the first match of each day.
function matchCard(e, firstOfDay, upcoming) {
  const t = teamOf(e.team);
  const state = e.status === '종료' ? 'done' : OFF_STATUSES.includes(e.status) ? 'off' : 'plan';
  const pair = e.participants?.length === 2;
  return html`<article class="match-card${firstOfDay ? ' first-of-day' : ''}${e.date === today ? ' agenda-today' : ''}${upcoming ? ' agenda-upcoming' : ''}" data-match-date="${e.date}">${firstOfDay ? html`<h3 class="day-head">${dayLabel(e.date)}${e.date === today ? raw('<span class="agenda-today-badge">오늘</span>') : ''}</h3>` : ''}<div class="match-row${pair ? '' : ' single'}"><div class="match-when"><time datetime="${e.date}T${e.time || '00:00'}:00+09:00">${e.time || '미정'}</time><span class="match-status status-${state}">${upcoming ? '다음 경기' : e.status || '예정'}</span></div><div class="match-main">${pair ? '' : sigil(t)}<div class="matchup">${matchup(e)}</div></div></div><p class="match-foot"><span class="match-league">${t.short}</span><span>${koText(e.venue)}</span><a href="${safeUrl(e.source) || t.source}" target="_blank" rel="noopener noreferrer">출처</a></p></article>`;
}

// ── 일정 view state ────────────────────────────────────────────────
let events = [];
let year = kstNow.getFullYear(), month = kstNow.getMonth(), selectedDay = null;
let active = new Set(teams.map(t => t.id));
const statuses = new Map();
const monthKey = () => `${year}-${pad(month + 1)}`;

// ── Views: 일정 / 팀별 보기 / 모아보기 ──────────────────────────────
let view = 'schedule';
function showView(name) {
  view = name;
  $('schedule-view').hidden = name !== 'schedule';
  $('records-view').hidden = name !== 'records';
  $('overview-view').hidden = name !== 'overview';
  $('schedule-tab').setAttribute('aria-pressed', String(name === 'schedule'));
  $('records-tab').setAttribute('aria-pressed', String(name === 'records'));
  $('overview-tab').setAttribute('aria-pressed', String(name === 'overview'));
  if (name === 'records') { renderRecords(); loadRecordDetail(recordTeam); }
  else render();
  if (name === 'overview') { renderOverview(); loadOverview(); }
}
function openTeamView(team) {
  showView('records');
  selectRecordTeam(team);
  if (recordDetailView !== 'records') selectRecordDetail('records');
  scrollTo(0, 0);
}
// The team tabs/sidebar: on 일정 they filter the calendar, on 팀별 보기 they pick the team, on 모아보기 they open that team.
function renderTeamTabs() {
  const pressed = t => String(view === 'schedule' ? active.has(t.id) : view === 'records' ? t.id === recordTeam : true);
  $('teams').innerHTML = html`${teams.map(t => html`<button class="team-filter" style="--color:${t.color}" data-team="${t.id}" aria-pressed="${pressed(t)}" aria-label="${t.name} 일정만 보기">${sigil(t)}<span class="team-name"><span class="team-full">${t.name}</span><span class="team-short">${t.short}</span><small>${t.sport}</small></span></button>`)}`;
  document.querySelectorAll('#teams [data-team]').forEach(b => b.onclick = () => {
    const id = b.dataset.team;
    if (view === 'records') selectRecordTeam(id);
    else if (view === 'overview') openTeamView(id);
    else { active = active.size === 1 && active.has(id) ? new Set(teams.map(t => t.id)) : new Set([id]); render(); }
  });
  $('all-teams').hidden = view === 'records';
  $('all-teams').setAttribute('aria-pressed', String(active.size === teams.length));
}

// ── 일정 view rendering ────────────────────────────────────────────
function render() {
  renderTeamTabs();
  $('month').textContent = `${year}년 ${month + 1}월`;
  $('month-picker').value = monthKey();
  const visible = events.filter(e => active.has(e.team)).sort(byKickoff);
  const monthly = visible.filter(e => e.date.startsWith(monthKey()));
  renderCalendar(visible);
  $('count').textContent = `등록된 일정 ${monthly.length}개`;
  renderAgenda(visible, monthly);
  renderNext(visible);
}
function renderCalendar(visible) {
  const first = new Date(year, month, 1).getDay(), days = new Date(year, month + 1, 0).getDate(), cells = Math.ceil((first + days) / 7) * 7;
  $('calendar').innerHTML = html`${Array.from({length: cells}, (_, i) => {
    const d = new Date(year, month, i - first + 1), date = dateKey(d), dayEvents = visible.filter(e => e.date === date);
    const chips = dayEvents.slice(0, 2).map(e => { const t = teamOf(e.team); return html`<span class="event-chip" style="--color:${t.color}" data-status="${e.status === '종료' ? 'done' : 'plan'}" title="${e.time || '시간 미정'} ${e.title}"><img class="chip-logo" src="${teamLogo(e.team)}" alt=""><span class="chip-team">${t.short}</span><span class="chip-time">${e.time || '미정'}</span></span>`; });
    return html`<button class="day ${d.getMonth() !== month ? 'dim' : ''} ${date === today ? 'is-today' : ''} ${date === selectedDay ? 'selected' : ''}" data-date="${date}" aria-pressed="${String(date === selectedDay)}" aria-label="${dayLabel(date)}, 등록된 일정 ${dayEvents.length}개"><span class="day-number">${d.getDate()}</span>${chips}${dayEvents.length > 2 ? html`<span class="more">+${dayEvents.length - 2}</span>` : ''}</button>`;
  })}`;
  document.querySelectorAll('#calendar [data-date]').forEach(b => b.onclick = () => {
    selectedDay = selectedDay === b.dataset.date ? null : b.dataset.date;
    const [y, m] = b.dataset.date.split('-').map(Number);
    if (y !== year || m - 1 !== month) { year = y; month = m - 1; render(); loadMonth(); } else render();
  });
}
// Which matches the list shows, and which one is "다음 경기" when today has none.
function agendaPresentation(monthly, visible) {
  if (selectedDay) return {list: visible.filter(e => e.date === selectedDay), nextId: null};
  if (!today.startsWith(monthKey())) return {list: monthly, nextId: null};
  const available = e => !OFF_STATUSES.includes(e.status);
  const hasToday = monthly.some(e => e.date === today && available(e));
  const next = hasToday ? null : monthly.find(e => e.date > today && available(e) && e.status !== '종료');
  return {list: monthly, nextId: next?.id ?? null};
}
function renderAgenda(visible, monthly) {
  const {list, nextId} = agendaPresentation(monthly, visible);
  $('agenda-title').textContent = selectedDay ? dayLabel(selectedDay) : `${month + 1}월 경기 일정`;
  $('reset-day').hidden = !selectedDay;
  const agenda = $('agenda'), previousScroll = agenda.scrollTop;
  agenda.innerHTML = list.length
    ? html`${list.map((e, i) => matchCard(e, !i || list[i - 1].date !== e.date, e.id === nextId))}`
    : html`<div class="empty">${raw(emptyAgendaMessage())}</div>`;
  agenda.scrollTop = previousScroll;
  const mobile = matchMedia('(max-width:700px)').matches;
  positionAgenda(agenda, list, `${year}-${month}|${selectedDay || ''}|${[...active].sort().join(',')}|${mobile}|${nextId || list.find(e => e.date === today)?.id || ''}`);
  hideBrokenLogos(agenda);
  fitLoadedLogos(agenda);
}
function emptyAgendaMessage() {
  if (!active.size) return '선택한 팀이 없어요.<br>보고 싶은 팀을 눌러 주세요.';
  const sources = [...statuses.values()];
  if (sources.some(r => r.loading)) return '경기 일정을 불러오는 중이에요.';
  if (sources.some(r => !r.ok)) return '일부 출처를 확인하지 못했어요.<br>아래 연결 상태를 확인해 주세요.';
  return '이 기간에 확인된 경기가 없어요.';
}
function renderNext(visible) {
  const upcoming = visible.find(e => e.time && !DONE_OR_OFF.includes(e.status) && new Date(`${e.date}T${e.time}:00+09:00`) > new Date());
  const t = upcoming && teamOf(upcoming.team);
  $('next-title').innerHTML = upcoming ? html`${sigil(t)}<span>${koText(upcoming.title)}</span>` : '다음 경기를 기다리는 중';
  $('next-meta').textContent = upcoming ? `${t.name} · ${koText(upcoming.venue)}` : '등록된 일정 중 다가오는 경기가 없습니다.';
  $('next-time').innerHTML = upcoming ? html`<small>${dayLabel(upcoming.date)}</small>${upcoming.time}` : '';
  fitLoadedLogos(document.querySelector('.next'));
}

// Scroll the list to today's (or the next) match, until the user scrolls it themselves.
let agendaPositionKey = '', agendaAutoPosition = true, agendaPositionFrame = null;
function positionAgenda(agenda, list, key) {
  agenda.style.paddingBottom = '15px'; // never leave artificial empty space after the final match
  if (agendaPositionKey !== key) { agendaPositionKey = key; agendaAutoPosition = true; }
  if (!agendaAutoPosition) return;
  cancelAnimationFrame(agendaPositionFrame);
  const align = () => {
    if (agendaPositionKey !== key || !agendaAutoPosition || !agenda.clientHeight) return;
    if (selectedDay || !today.startsWith(monthKey())) { agenda.scrollTop = 0; return; }
    const index = list.findIndex(e => e.date >= today && !OFF_STATUSES.includes(e.status) && (e.date === today || e.status !== '종료'));
    const target = index < 0 ? null : agenda.children[index];
    if (!target) return;
    const offset = target.getBoundingClientRect().top - agenda.getBoundingClientRect().top;
    agenda.scrollTop = Math.max(0, Math.min(agenda.scrollHeight - agenda.clientHeight, agenda.scrollTop + offset));
  };
  align();
  agendaPositionFrame = requestAnimationFrame(align); // mobile layout can settle after the DOM is replaced
}

// 일정 연결 상태
function renderStatus() {
  $('source-list').innerHTML = html`${teams.map(t => {
    const r = statuses.get(sourceOf(t.id));
    const message = !r ? '대기 중' : r.loading ? '불러오는 중…' : r.ok ? `연결됨 · ${r.events.filter(e => e.team === t.id).length}경기` : r.stale ? '업데이트 지연 · 이전 기록 표시' : '연결 실패 · 재시도 필요';
    return html`<div class="source-row"><a href="${t.source}" target="_blank" rel="noopener noreferrer">${t.name}</a><span title="${r?.error || r?.scope || ''}" class="${r && !r.ok && !r.loading ? 'error' : ''}">${message}${r?.checkedAt ? html`<small>마지막 확인 ${shortTime(r.checkedAt)}</small>` : ''}</span></div>`;
  })}`;
}

// ── Loading a month (6 sources in parallel, cached in localStorage) ──
const SNAPSHOT = 'matchday-schedule-v3-';
const monthSnapshots = new Map(), lastLoaded = new Map();
let loadSequence = 0, currentMonthRequest = null;
const knownEvents = list => (list || []).filter(e => teamOf(e.team) && typeof e.date === 'string');
function readMonthSnapshot(key) {
  if (monthSnapshots.has(key)) return monthSnapshots.get(key);
  try {
    const saved = JSON.parse(localStorage.getItem(SNAPSHOT + key));
    if (saved && Array.isArray(saved.sources)) {
      const rows = new Map(saved.sources.filter(([source, data]) => SOURCES.includes(source) && Array.isArray(data?.events)));
      monthSnapshots.set(key, rows);
      return rows;
    }
  } catch {}
  return new Map();
}
function saveMonthSnapshot(key, rows) {
  monthSnapshots.set(key, new Map(rows));
  try {
    localStorage.setItem(SNAPSHOT + key, JSON.stringify({sources: [...rows]}));
    const keys = Object.keys(localStorage).filter(k => k.startsWith(SNAPSHOT)).sort();
    while (keys.length > 12) localStorage.removeItem(keys.shift());
  } catch {}
}
const mergeEvents = rows => [...new Map(knownEvents([...rows.values()].flatMap(r => r.events)).map(e => [e.id, e])).values()];
async function loadMonth(force = false) {
  const key = monthKey();
  if (currentMonthRequest?.key === key) return currentMonthRequest.promise;
  if (currentMonthRequest) { currentMonthRequest.controller.abort(); currentMonthRequest = null; ++loadSequence; }
  if (!force && Date.now() - (lastLoaded.get(key) || 0) < 300000) {
    const saved = readMonthSnapshot(key);
    statuses.clear();
    saved.forEach((data, source) => statuses.set(source, data));
    events = mergeEvents(saved);
    render(); renderStatus();
    return;
  }
  const seq = ++loadSequence, controller = new AbortController(), rows = new Map(readMonthSnapshot(key));
  events = mergeEvents(rows);
  statuses.clear();
  SOURCES.forEach(s => statuses.set(s, {...rows.get(s), loading: true}));
  render(); renderStatus();
  $('refresh').disabled = true;
  $('sync-label').textContent = events.length ? '이전 확인 일정을 표시하며 최신 자료 확인 중…' : '경기 일정을 불러오는 중…';
  const job = (async () => {
    await Promise.all(SOURCES.map(async source => {
      let data;
      try {
        const response = await fetch(`/api/schedule?source=${source}&month=${key}${force ? '&refresh=1' : ''}`, {signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]), cache: force ? 'no-store' : 'default'});
        if (!response.ok) throw Error('서버 연결 실패');
        data = await response.json();
        if (!Array.isArray(data.events)) throw Error('잘못된 응답');
      } catch (error) {
        if (controller.signal.aborted) return;
        data = {ok: false, events: [], error: error.message};
      }
      if (seq !== loadSequence) return;
      const previous = rows.get(source);
      if (!data.ok && previous) data = {...data, events: previous.events, checkedAt: previous.checkedAt, scope: previous.scope, stale: true};
      const changed = JSON.stringify(previous?.events) !== JSON.stringify(data.events);
      rows.set(source, data);
      statuses.set(source, data);
      if (changed) { events = mergeEvents(rows); render(); }
      renderStatus();
      saveMonthSnapshot(key, rows);
    }));
    if (seq !== loadSequence) return;
    const failed = [...statuses.values()].filter(r => !r.ok).length;
    if (!failed) lastLoaded.set(key, Date.now());
    $('sync-label').textContent = failed ? failed + '개 출처 갱신 실패 · 기존 확인 자료는 유지됩니다.' : '최신 일정 확인 완료 · 5분마다 갱신';
  })().finally(() => { if (seq === loadSequence) { $('refresh').disabled = false; currentMonthRequest = null; } });
  currentMonthRequest = {key, promise: job, controller};
  return job;
}
function goToMonth(y, m) { year = y; month = m; selectedDay = null; render(); loadMonth(); }

// ── Keeping the page current (KST midnight, tab focus, every 5 minutes) ──
let midnightRefreshTimer = null;
function syncKstDate(now = new Date()) {
  const previousToday = today, previousMonth = kstNow.getFullYear() * 12 + kstNow.getMonth();
  kstNow = toKst(now);
  today = dateKey(kstNow);
  if (today === previousToday) return false;
  if (year * 12 + month === previousMonth && (!selectedDay || selectedDay === previousToday)) { year = kstNow.getFullYear(); month = kstNow.getMonth(); }
  if (selectedDay === previousToday) selectedDay = today;
  agendaPositionKey = '';
  $('today-label').textContent = longToday();
  rollTeamSchedules(previousMonth);
  render();
  if (view === 'records') renderRecords();
  return true;
}
function scheduleKstMidnight() {
  clearTimeout(midnightRefreshTimer);
  if (document.hidden) return;
  const next = Date.parse(today + 'T00:00:00+09:00') + 86400000;
  midnightRefreshTimer = setTimeout(resumeVisiblePage, Math.max(1000, next - Date.now() + 100));
}
function refreshVisibleData() {
  if (view === 'records') { loadRecordDetail(recordTeam); return; }
  if (!currentMonthRequest && Date.now() - (lastLoaded.get(monthKey()) || 0) >= 300000) loadMonth();
}
function resumeVisiblePage() {
  if (document.hidden) return;
  syncKstDate(); scheduleKstMidnight(); refreshVisibleData();
}

// ── Start ──────────────────────────────────────────────────────────
function init() {
  $('today-label').textContent = longToday();
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    $('agenda').addEventListener(type, () => { agendaAutoPosition = false; cancelAnimationFrame(agendaPositionFrame); }, {passive: true});
  }
  $('schedule-tab').onclick = () => showView('schedule');
  $('records-tab').onclick = () => showView('records');
  $('overview-tab').onclick = () => showView('overview');
  $('prev').onclick = () => { const d = new Date(year, month - 1, 1); goToMonth(d.getFullYear(), d.getMonth()); };
  $('next').onclick = () => { const d = new Date(year, month + 1, 1); goToMonth(d.getFullYear(), d.getMonth()); };
  $('today').onclick = () => { syncKstDate(); year = kstNow.getFullYear(); month = kstNow.getMonth(); selectedDay = today; render(); loadMonth(); };
  $('reset-day').onclick = () => { selectedDay = null; render(); };
  $('all-teams').onclick = () => { active = new Set(teams.map(t => t.id)); render(); };
  $('refresh').onclick = () => { syncKstDate(); loadMonth(true); };
  $('month-picker').onchange = e => {
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(e.target.value)) return;
    const [y, m] = e.target.value.split('-').map(Number);
    goToMonth(y, m - 1);
  };
  matchMedia('(max-width:700px)').addEventListener('change', () => { agendaPositionKey = ''; render(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(midnightRefreshTimer); else resumeVisiblePage(); });
  addEventListener('focus', resumeVisiblePage);
  addEventListener('pageshow', resumeVisiblePage);
  setInterval(resumeVisiblePage, 300000);
  $('team-record-detail').onclick = () => selectRecordDetail('records');
  $('team-schedule-detail').onclick = () => selectRecordDetail('schedule');
  render();
  scheduleKstMidnight();
  loadMonth();
  // Lets an in-browser AI agent read the visible schedule (WebMCP); read-only.
  if (document.modelContext?.registerTool) {
    try {
      document.modelContext.registerTool({
        name: 'read_matchday_schedule',
        description: '현재 달의 팀별 경기 및 연결 상태를 조회합니다.',
        inputSchema: {type: 'object', properties: {}, additionalProperties: false},
        annotations: {readOnlyHint: true, untrustedContentHint: true},
        execute(input) {
          if (!input || Object.keys(input).length) throw Error('빈 객체를 입력하세요.');
          return {month: monthKey(), events: events.filter(e => active.has(e.team)), sources: Object.fromEntries(statuses)};
        },
      });
    } catch {}
  }
}
document.addEventListener('DOMContentLoaded', init);
