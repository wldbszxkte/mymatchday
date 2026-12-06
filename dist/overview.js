'use strict';
// 모아보기: one row per team — competition, standing, record, last five results, next match.
// Reuses the 팀별 보기 record data (loadRecords/recordData) and the schedule already loaded for the calendar.

let overviewLoading = false;
async function loadOverview(force = false) {
  if (overviewLoading) return;
  overviewLoading = true;
  $('overview-status').textContent = '기록 확인 중…';
  const refresh = () => { if (view === 'overview') renderOverview(); };
  await Promise.all(teams.map(t => Promise.resolve(loadRecords(t.id, force)).catch(() => {}).then(refresh)));
  // Next match outside the current month: look three months ahead, only for teams that need it.
  await Promise.all(teams.filter(t => !nextMatch(t.id) && !isEsportsTeam(t)).map(t => Promise.resolve(loadTeamSchedule(t.id)).catch(() => {})));
  overviewLoading = false;
  refresh();
}

const isUpcoming = e => e.date >= today && !DONE_OR_OFF.includes(e.status);
function nextMatch(team) {
  return events.filter(e => e.team === team && isUpcoming(e)).sort(byKickoff)[0]
    || teamScheduleRows(team).filter(isUpcoming).sort(byKickoff)[0]
    || null;
}
const shortDay = date => { const d = new Date(date + 'T12:00:00+09:00'); return (d.getMonth() + 1) + '/' + d.getDate() + ' (' + '일월화수목금토'[d.getDay()] + ')'; };
const muted = text => html`<span class="ov-muted">${text}</span>`;
function nextText(team, c) {
  const e = nextMatch(team);
  if (e) {
    const mine = ownIndex(e), opponent = e.participants?.length === 2 && mine >= 0 ? e.participants[1 - mine].name : null;
    return html`<strong>${shortDay(e.date)} ${e.time || '시간 미정'}</strong><span>${koText(opponent ? 'vs ' + opponent : e.title)}</span>`;
  }
  if (c?.mode === 'progress' && c.next) return muted(koText(c.next));
  return muted('예정된 경기 없음');
}
function formChips(recent) {
  if (!recent?.length) return muted('—');
  return html`${recent.slice(0, 5).reverse().map(g => html`<span class="ov-form ${resultClass(g.result)}" title="${g.date + ' vs ' + koText(g.opponent) + ' ' + g.score}">${g.result}</span>`)}`;
}

// Each row: [competition, standing, record, last five, next match].
function overviewCells(t) {
  const data = recordData.get(t.id), c = data?.competitions?.[0];
  if (!c) return [muted(recordErrors.has(t.id) ? '기록을 불러오지 못했어요' : '불러오는 중…'), '', '', '', nextText(t.id, c)];
  if (t.id === 'f1') return f1Cells(data, c);
  if (c.mode === 'progress') {
    const so = c.seasonOver;
    return [koText(c.name), html`<strong>${so ? so.final || so.reason : koText(c.stage || '')}</strong>`, c.record || '', formChips(c.recent), so ? muted(so.year + ' 시즌 종료') : nextText(t.id, c)];
  }
  if (c.mode === 'placement') return [koText(c.name), html`<strong>${c.placement}</strong>`, c.record || '', formChips(c.recent), nextText(t.id, c)];
  const off = recordOffSeason(t.id, c, false);
  return [koText(c.name), html`<strong>${c.own?.rank ? (off ? '최종 ' : '') + c.own.rank + '위' : '—'}</strong>`, c.record || '', formChips(c.recent), off ? muted(off + ' 시즌 종료') : nextText(t.id, c)];
}
// F1 has no "own" team. Phone: constructors' leader top-right, drivers' leader bottom-left. PC (table): drivers first, constructors after.
function f1Cells(data, c) {
  const drivers = (data.competitions.find(x => x.id === 'drivers') || c).own, constructors = data.competitions.find(x => x.id === 'team')?.own;
  const top = leader => leader ? html`<strong>1위</strong> ${koText(leader.name)}` : '—';
  const pts = leader => leader?.points != null ? leader.points + '점' : '';
  const line = leader => leader ? html`<span class="ov-f1">${top(leader)} <span>${pts(leader)}</span></span>` : '—';
  const pc = s => html`<span class="only-pc">${s}</span>`, mo = s => html`<span class="only-mo">${s}</span>`;
  return [
    (String(c.name).match(/\d{4}/) || [''])[0] + ' 시즌',
    html`${mo(top(constructors))}${pc(top(drivers))}`,
    html`${mo(pts(constructors))}${pc(pts(drivers))}`,
    html`${mo(line(drivers))}${pc(line(constructors))}`,
    nextText('f1', c),
  ];
}
function overviewRow(t) {
  const [comp, rank, record, form, next] = overviewCells(t);
  return html`<button class="ov-row" style="--color:${t.color}" data-overview-team="${t.id}" aria-label="${t.name} 자세히 보기"><span class="ov-team"><span class="team-sigil"><img src="${teamLogo(t.id)}" alt=""></span><span>${t.name}</span></span><span class="ov-comp">${comp}</span><span class="ov-rank">${rank}</span><span class="ov-record">${record}</span><span class="ov-formbox">${form}</span><span class="ov-next">${next}</span></button>`;
}
function renderOverview() {
  const head = raw('<div class="ov-row ov-head" aria-hidden="true"><span class="ov-team">팀</span><span class="ov-comp">대회</span><span class="ov-rank">순위·단계</span><span class="ov-record">성적</span><span class="ov-formbox">최근 5경기</span><span class="ov-next">다음 경기</span></div>');
  $('overview-body').innerHTML = html`${head}${teams.map(overviewRow)}`;
  document.querySelectorAll('[data-overview-team]').forEach(b => b.onclick = () => openTeamView(b.dataset.overviewTeam));
  fitLoadedLogos($('overview-body'));
  const times = teams.map(t => recordData.get(t.id)?.checkedAt).filter(Boolean).sort();
  $('overview-status').textContent = overviewLoading ? '기록 확인 중…' : times.length ? '마지막 확인 ' + shortTime(times[0]) : '';
}
