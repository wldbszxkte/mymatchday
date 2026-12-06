'use strict';
// 팀별 보기 › 기록: standings, record and recent results for one team (data from /.netlify/functions/records).
// Esports teams come back in "progress" mode (current/last tournament and stage) instead of a league table.

let recordTeam = 'lotte', recordScope = 0;
const recordData = new Map(), recordPending = new Map(), recordErrors = new Map();
const RECORDS_CACHE = 'matchday-records-progress-';
// SEASON_TEAMS is derived from the team list in app.js (football/baseball teams that have an off-season).

function selectRecordTeam(team) {
  recordTeam = team;
  recordScope = 0;
  renderRecords();
  loadRecordDetail(team);
}
const loadRecordDetail = team => recordDetailView === 'schedule' ? loadTeamSchedule(team) : loadRecords(team);

async function loadRecords(team, force = false) {
  if (recordPending.has(team)) return recordPending.get(team);
  if (!recordData.has(team)) {
    try { const saved = JSON.parse(localStorage.getItem(RECORDS_CACHE + team)); if (saved?.ok) recordData.set(team, saved); } catch {}
    if (team === recordTeam) renderRecords();
  }
  if (!force && Date.now() - (recordData.get(team)?.loadedAt || 0) < 900000) return;
  const showingThis = () => team === recordTeam && recordDetailView === 'records';
  const job = (async () => {
    try {
      if (showingThis()) $('records-status').textContent = '최신 기록 확인 중…';
      const response = await fetch('/.netlify/functions/records?team=' + encodeURIComponent(team), {signal: AbortSignal.timeout(60000)});
      const data = await response.json();
      if (!response.ok || !data.ok) throw Error(data.error || '기록 조회 실패');
      data.loadedAt = Date.now();
      recordData.set(team, data);
      recordErrors.delete(team);
      try { localStorage.setItem(RECORDS_CACHE + team, JSON.stringify(data)); } catch {}
      if (team === recordTeam) renderRecords();
    } catch {
      recordErrors.set(team, true);
      if (!showingThis()) return;
      if (recordData.has(team)) { renderRecords(); return; }
      $('records-status').textContent = '기록 연결 실패';
      $('record-body').innerHTML = '<div class="empty">기록을 불러오지 못했어요. <button id="retry-records">다시 시도</button></div>';
      $('retry-records').onclick = () => loadRecords(team, true);
    } finally {
      recordPending.delete(team);
    }
  })();
  recordPending.set(team, job);
  return job;
}

const resultClass = result => result === '승' ? 'win' : result === '패' ? 'loss' : 'draw';
const resultBadge = result => html`<span class="match-result result-${resultClass(result)}">${result}</span>`;

function renderRecords() {
  renderTeamTabs();
  if (recordDetailView === 'schedule') { renderTeamSchedule(); return; }
  const data = recordData.get(recordTeam);
  if (!data) { $('record-body').innerHTML = '<div class="empty">실제 기록을 불러오는 중이에요.</div>'; return; }
  const c = data.competitions[recordScope] || data.competitions[0];
  renderRecordStatus(data);
  if (c.mode === 'progress') renderProgress(c, teamOf(recordTeam));
  else if (c.mode === 'placement') renderPlacement(data, c, teamOf(recordTeam));
  else renderStandings(data, c, teamOf(recordTeam));
  fitLoadedLogos($('record-body'));
}

// League table view (football, baseball, F1, VCT points).
function renderStandings(data, c, t) {
  const f1 = t.id === 'f1', ns = t.id === 'ns';
  const off = recordOffSeason(t.id, c, f1 || ns);
  const value = r => r.points !== null && r.points !== undefined ? r.points + '점' : r.wins !== null && r.wins !== undefined ? r.wins + '승 ' + r.losses + '패' : '—';
  const rows = c.rows.map(r => html`<tr class="${r.id === c.own?.id && !f1 ? 'my-row' : ''}"><td>${r.rank ?? '—'}</td><td>${koText(r.name)}${r.detail ? html`<small> · ${koText(r.detail)}</small>` : ''}</td><td>${value(r)}</td></tr>`);
  const recent = c.recent.map(g => html`<div class="recent-row"><div>vs ${koText(g.opponent)}<small>${g.date}</small></div><span class="recent-score" data-score>${g.score} ${resultBadge(g.result)}</span></div>`);
  const stats = [
    [off ? '최종 순위' : c.rankLabel, f1 ? koText(c.own?.name) : c.own?.rank ? c.own.rank + '위' : '미정', f1 ? '시즌 선두' : off ? '시즌 최종 기준' : '선택한 대회 기준'],
    [f1 || ns ? '포인트' : off ? '최종 전적' : '대회 전적', f1 ? c.own?.points + '점' : c.record, ns ? '연간 챔피언십 포인트' : '공식 출처 기준'],
    [f1 ? '참가 ' + (c.id === 'drivers' ? '드라이버' : '팀') : ns ? '최근 경기' : '승률', f1 ? c.rows.length : ns ? c.recent.length + '경기' : c.rate, t.id === 'lotte' ? '무승부 제외' : f1 ? '공식 순위표 기준' : ns ? '대회 전체 기준' : '승리 ÷ 전체 경기'],
  ];
  const pointsColumn = f1 || ns || ['daegu', 'barca'].includes(t.id);
  $('record-body').innerHTML = html`<div class="record-summary"><div class="record-context"><div class="record-identity"><img src="${teamLogo(t.id)}" alt=""><div><h3>${t.name}</h3></div></div><label><select id="record-league" aria-label="기록 기준 대회">${data.competitions.map((x, i) => html`<option value="${i}" ${i === recordScope ? 'selected' : ''}>${koText(x.name)}</option>`)}</select></label></div>${off ? html`<p class="season-over">${off} 시즌 종료</p>` : ''}<div class="record-stats">${stats.map(([label, big, note]) => html`<div class="record-stat"><small>${label}</small><strong>${big}</strong><p>${note}</p></div>`)}</div></div><div class="record-columns"><section class="record-panel"><h3>${f1 ? '시즌 순위' : '대회 순위'}</h3><table class="record-table"><thead><tr><th>순위</th><th>${f1 ? '이름' : '팀'}</th><th>${pointsColumn ? '포인트' : '전적'}</th></tr></thead><tbody>${rows}</tbody></table></section><section class="record-panel"><h3>${f1 ? '시즌 기록 안내' : '최근 5경기 · 선택 대회'}</h3>${f1 ? raw('<p>드라이버·팀 순위는 위에서 전환할 수 있어요. 승패 대신 누적 포인트를 표시합니다.</p>') : recent.length ? recent : raw('<p>이 대회의 완료 경기 결과가 아직 없어요.</p>')}${c.note ? html`<p>${c.note}</p>` : ''}<p><a href="${safeUrl(c.source)}" target="_blank" rel="noopener noreferrer">기록 출처</a></p></section></div>`;
  $('record-league').onchange = e => { recordScope = Number(e.target.value); renderRecords(); };
}

// Placement view (VALORANT): final placement per event, latest first; earlier events in the dropdown.
// VLR gives only the team's own placement (no peer table), so we show the placement text, not a league table.
function renderPlacement(data, c, t) {
  const recent = (c.recent || []).map(g => html`<div class="recent-row"><div>vs ${koText(g.opponent)}<small>${g.date}${g.stage ? ' · ' + koText(g.stage) : ''}</small></div><span class="recent-score" data-score>${g.score} ${resultBadge(g.result)}</span></div>`);
  $('record-body').innerHTML = html`<div class="record-summary"><div class="record-context"><div class="record-identity"><img src="${teamLogo(t.id)}" alt=""><div><h3>${t.name}</h3></div></div><label><select id="record-league" aria-label="기록 기준 대회">${data.competitions.map((x, i) => html`<option value="${i}" ${i === recordScope ? 'selected' : ''}>${koText(x.name)}</option>`)}</select></label></div><div class="record-stats"><div class="record-stat"><small>${c.rankLabel}</small><strong>${c.placement}</strong><p>${koText(c.name)}</p></div>${c.record ? html`<div class="record-stat"><small>대회 전적</small><strong>${c.record}</strong><p>대회 전체 기준</p></div>` : ''}</div></div><div class="record-columns"><section class="record-panel"><h3>최근 5경기 <small class="record-basis">· 선택 대회</small></h3>${recent.length ? recent : raw('<p>이 대회의 완료 경기 결과가 아직 없어요.</p>')}<p><a href="${safeUrl(c.source)}" target="_blank" rel="noopener noreferrer">기록 출처</a></p></section></div>`;
  $('record-league').onchange = e => { recordScope = Number(e.target.value); renderRecords(); };
}

// Tournament view (LoL, VALORANT): where the team is now, or its final placement once the season is over.
function renderProgress(c, t) {
  const so = c.seasonOver;
  const recent = c.recent.map(g => html`<div class="recent-row"><div>vs ${koText(g.opponent)}<small>${g.date} · ${koText(g.competition)}<br>${koText(g.stage)}</small></div><span class="recent-score" data-score>${g.score} ${resultBadge(g.result)}</span></div>`);
  const first = so
    ? html`<div class="record-stat"><small>최종 순위 · ${so.event}</small><strong>${so.final || so.reason}</strong><p>${koText(c.name)}</p></div>`
    : html`<div class="record-stat"><small>${c.rankLabel}</small><strong>${koText(c.name)}</strong></div>`;
  $('record-body').innerHTML = html`<div class="record-summary"><div class="record-identity"><img src="${teamLogo(t.id)}" alt=""><div><h3>${t.name}</h3></div></div>${so ? html`<p class="season-over">${so.year} 시즌 종료</p>` : ''}<div class="record-stats progress-stats">${first}<div class="record-stat"><small>${c.stageLabel}</small><strong>${koText(c.stage)}</strong></div><div class="record-stat"><small>최근 ${c.recent.length}경기 전적</small><strong>${c.record}</strong><p>대회 전체 기준</p></div></div></div><div class="record-columns"><section class="record-panel"><h3>다음 경기</h3><p class="progress-next">${so ? '시즌 종료' : koText(c.next)}</p><p class="record-note">${c.note}</p><a href="${safeUrl(c.source)}" target="_blank" rel="noopener noreferrer">대회·경기 출처</a></section><section class="record-panel"><h3>최근 5경기 <small class="record-basis">· 전체 대회</small></h3>${recent.length ? recent : raw('<p>완료 경기 결과가 없어요.</p>')}</section></div>`;
}

function renderRecordStatus(data) {
  const failed = recordErrors.has(recordTeam), status = $('records-status');
  status.classList.toggle('update-delayed', failed);
  status.innerHTML = html`${failed ? '업데이트 지연 · 마지막 확인 ' : '마지막 확인 '}${shortTime(data.checkedAt)}${failed ? raw(' <button id="retry-records" type="button">다시 시도</button>') : ''}`;
  if (failed) $('retry-records').onclick = () => loadRecords(recordTeam, true);
}

// Football/baseball season end: last match over two weeks ago and nothing scheduled in the next three months.
// Returns the season label (e.g. "2026") when the season is over, else ''. Looks ahead once, in the background.
const offSeasonChecked = new Set();
function recordOffSeason(team, c, skip) {
  if (skip || !SEASON_TEAMS.includes(team)) return '';
  const last = c.recent?.[0]?.date;
  if (last && Date.parse(last) >= Date.now() - 14 * 864e5) return '';
  if (!teamScheduleKnown(team)) {
    if (!offSeasonChecked.has(team)) {
      offSeasonChecked.add(team);
      Promise.resolve(loadTeamSchedule(team)).then(() => { if (recordTeam === team && recordDetailView === 'records') renderRecords(); });
    }
    return '';
  }
  if (teamHasUpcoming(team)) return '';
  return (String(c.name).match(/\d{4}(?:\/\d{2})?/) || [''])[0] || '이번';
}
