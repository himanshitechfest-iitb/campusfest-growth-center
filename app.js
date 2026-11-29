/* Growth Center UI: dashboard, campaign diagnostics, planner, tasks, data. All numbers come from engine.js. */
(function () {
  'use strict';
  const E = window.Engine;
  const KEY = 'gc_state_v1';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = (v) => (v == null || !isFinite(v) ? '–' : Math.round(v).toLocaleString('en-IN'));
  const inr = (v) => (v == null || !isFinite(v) ? '–' : '₹' + Math.round(v).toLocaleString('en-IN'));
  const pct = (v, d) => (v == null || !isFinite(v) ? '–' : (v * 100).toFixed(d == null ? 0 : d) + '%');
  const today = () => new Date().toISOString().slice(0, 10);
  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  const SEED_TASKS = [
    { title: 'Add group sign-up path to College Partnerships landing page', campaign_id: 'C04', owner: 'Meera Iyer', due: '2025-02-20', priority: 'high', status: 'in_progress', note: 'Landing session → form start is the lowest of all campaigns.', source: 'manual' },
    { title: 'Send WhatsApp QR pass to Paid Social registrants at T-3 days', campaign_id: 'C02', owner: 'Arjun Verma', due: '2025-04-09', priority: 'high', status: 'todo', note: 'Low brochure-download rate among registrants; show-up risk.', source: 'manual' },
    { title: 'Review Creator Partners contract: move to pay-per-confirmed-registration', campaign_id: 'C03', owner: 'Nisha Rao', due: '2025-03-05', priority: 'medium', status: 'todo', note: '', source: 'manual' },
    { title: 'Release waitlisted registrations when a confirmed registrant cancels', campaign_id: '', owner: 'Dev Malhotra', due: '2025-03-28', priority: 'medium', status: 'todo', note: '', source: 'manual' },
    { title: 'Launch referral leaderboard for confirmed registrants', campaign_id: 'C05', owner: 'Dev Malhotra', due: '2025-02-28', priority: 'medium', status: 'done', note: '', source: 'manual' },
  ];
  const defaults = () => ({ asOf: null, view: 'overview', tasks: SEED_TASKS.map((t, i) => Object.assign({ id: 'T' + (i + 1), created: '2025-01-20' }, t)), decisions: {}, thresholds: Object.assign({}, E.defaultThresholds), assumptions: { defaultShowRate: 0.75, showRate: {}, walkins: 0 }, plan: null, planPreset: 'base_2026', extra: { daily: [], targets: [] }, datasetName: 'Original dataset (CampusFest 2025)', ai: { apiKey: '', model: '' }, theme: 'dark', chartMetric: 'registrations', chartCampaign: '', taskFilter: { status: '', campaign: '', owner: '' } });

  const App = (window.App = { state: defaults(), raw: window.ORIGINAL_DATA, db: null, esc, fmt: { n, inr, pct } });

  /* ---------- persistence ---------- */
  App.save = function () { try { localStorage.setItem(KEY, JSON.stringify(App.state)); } catch (e) { console.warn('save failed', e); } };
  function load() { try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) App.state = Object.assign(defaults(), s, { extra: Object.assign({ daily: [], targets: [] }, s.extra || {}) }); } catch (e) { /* start fresh */ } }
  function idb(mode, fn) {
    return new Promise((res) => { try { const rq = indexedDB.open('gc_db', 1); rq.onupgradeneeded = () => rq.result.createObjectStore('kv'); rq.onerror = () => res(null); rq.onsuccess = () => { const tx = rq.result.transaction('kv', mode); const r = fn(tx.objectStore('kv')); tx.oncomplete = () => res(r && r.result); tx.onerror = () => res(null); }; } catch (e) { res(null); } });
  }
  const saveRaw = (raw) => idb('readwrite', (s) => s.put(raw, 'raw'));
  const loadRaw = () => idb('readonly', (s) => s.get('raw'));
  const clearRaw = () => idb('readwrite', (s) => s.delete('raw'));

  /* ---------- derived ---------- */
  App.rebuild = function () {
    App.db = E.prepare(App.raw, App.state.extra);
    const st = App.state;
    if (!st.asOf || st.asOf < App.db.minDate || st.asOf > App.db.maxDate) st.asOf = App.db.maxDate;
    if (!st.plan) st.plan = JSON.parse(JSON.stringify(Object.assign(E.defaultPlan(App.db), E.PRESETS[st.planPreset] ? E.PRESETS[st.planPreset].plan : {})));
    ['budgets', 'showUpliftPts', 'regUpliftPct'].forEach((k) => (st.plan[k] = st.plan[k] || {}));
    App._snap = null;
  };
  App.snap = function (asOf) { if (asOf && asOf !== App.state.asOf) return E.snapshot(App.db, asOf, App.state.assumptions); if (!App._snap || App._snap.as_of !== App.state.asOf) App._snap = E.snapshot(App.db, App.state.asOf, App.state.assumptions); return App._snap; };
  App.diag = function (asOf) { return E.diagnose(App.snap(asOf), App.state.thresholds); };
  App.owners = function () { const s = new Set(App.db.campaigns.map((c) => c.owner_name)); App.state.tasks.forEach((t) => t.owner && s.add(t.owner)); return [...s].filter(Boolean).sort(); };
  App.campName = (id) => (App.db.campById[id] ? App.db.campById[id].campaign_name : id ? id : 'All campaigns');
  App.taskStats = function () {
    const asOf = App.state.asOf; const t = App.state.tasks;
    const open = t.filter((x) => x.status !== 'done'); const overdue = open.filter((x) => x.due && x.due < asOf);
    return { total: t.length, open: open.length, done: t.length - open.length, overdue: overdue.length, overdue_list: overdue };
  };

  /* ---------- mutations (used by UI and by the AI analyst after user confirmation) ---------- */
  App.createTask = function (t) {
    const task = { id: uid('T'), title: String(t.title || '').trim(), campaign_id: t.campaign_id || '', owner: t.owner || '', due: t.due || '', priority: t.priority || 'medium', status: t.status || 'todo', note: t.note || '', source: t.source || 'manual', created: today() };
    if (!task.title) return null; App.state.tasks.unshift(task); App.save(); App.render(); return task;
  };
  App.updateTask = function (id, patch) { const t = App.state.tasks.find((x) => x.id === id); if (!t) return null; Object.assign(t, patch); App.save(); App.render(); return t; };
  App.deleteTask = function (id) { App.state.tasks = App.state.tasks.filter((x) => x.id !== id); App.save(); App.render(); };
  App.setDecision = function (cid, decision, note) { App.state.decisions[cid] = { decision, note: note || (App.state.decisions[cid] || {}).note || '', as_of: App.state.asOf }; App.save(); App.render(); };
  App.toast = function (m) { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(App._tt); App._tt = setTimeout(() => (t.style.display = 'none'), 2600); };

  /* ---------- small components ---------- */
  const verdictChip = (v) => `<span class="chip ${v === 'SCALE' ? 'good' : v === 'STOP / CUT' ? 'bad' : v === 'FIX' ? 'warn' : ''}">${esc(v)}</span>`;
  function kpi(label, value, goal, share, sub, overIsBad) {
    const r = 22, c = 2 * Math.PI * r, s = Math.max(0, Math.min(1, share || 0)), over = overIsBad && share > 1;
    const ring = goal ? `<svg class="ring" width="58" height="58" viewBox="0 0 58 58" role="img" aria-label="${pct(share)} of goal"><circle cx="29" cy="29" r="${r}" fill="none" style="stroke:var(--bar-bg)" stroke-width="5"/><circle class="arc" cx="29" cy="29" r="${r}" fill="none" stroke-width="5" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - s)}" style="--c:${c};stroke:var(${over ? '--bad' : s >= 1 ? '--good' : '--bar'})" transform="rotate(-90 29 29)"/><text x="29" y="33" text-anchor="middle">${pct(share)}</text></svg>` : '';
    return `<div class="card kpi"><div class="l">${esc(label)}</div>${ring}<div class="v">${value}</div><div class="sub">${goal ? `of goal ${goal}` : 'No goal set'}${sub ? ' · ' + esc(sub) : ''}</div></div>`;
  }
  function barChart(points, fmt) {
    if (!points.length) return '<div class="sub">No data in this period.</div>';
    const W = 640, H = 190, pl = 44, pb = 22, pt = 8; const max = Math.max(1, ...points.map((p) => p.value)); const min = Math.min(0, ...points.map((p) => p.value));
    const bw = (W - pl - 6) / points.length; const y = (v) => pt + (H - pt - pb) * (1 - (v - min) / (max - min || 1)); const y0 = y(0);
    const ticks = [0, max / 2, max].map((v) => `<line x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}" style="stroke:var(--line)" stroke-dasharray="2 4"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`).join('');
    const step = Math.ceil(points.length / 7);
    const bars = points.map((p, i) => { const yy = y(Math.max(0, p.value)), h = Math.max(1, Math.abs(y(p.value) - y0)); return `<rect x="${pl + i * bw + 1}" y="${p.value >= 0 ? yy : y0}" width="${Math.max(1, bw - 2)}" height="${h}" rx="3" fill="url(#barg)" data-tip="${esc(p.period)}: ${esc(fmt(p.value))}"/>` + (i % step === 0 ? `<text x="${pl + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(p.period.slice(5))}</text>` : ''); }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Bar chart"><defs><linearGradient id="barg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--bar)"/><stop offset="1" style="stop-color:var(--bar2)"/></linearGradient></defs>${ticks}${bars}</svg>`;
  }
  function funnelRow(label, value, max, rate, anon, cls) { return `<div class="f ${cls || ''}"><div>${esc(label)}</div><div class="bar"><i class="${anon ? 'anon' : ''}" style="width:${max ? Math.max(0.5, (value / max) * 100) : 0}%"></i></div><div><span class="n">${n(value)}</span> <span class="r">${rate || ''}</span></div></div>`; }

  /* ---------- views ---------- */
  function viewOverview() {
    const s = App.snap(), d = App.diag(), t = s.totals, g = s.goals, ts = App.taskStats(); const pre = s.phase === 'pre_event';
    const proj = g.projected_attendees_vs_goal;
    const alerts = [];
    d.forEach((x) => { if (x.verdict === 'STOP / CUT' || x.verdict === 'FIX') alerts.push(`<div class="alert">${verdictChip(x.verdict)}<div class="t"><b>${esc(x.campaign_name)}</b><div class="sub">${esc(x.reasons[0] || '')}${x.bottlenecks.length ? ' Weak step: ' + esc(x.bottlenecks.map((b) => b.step).join('; ')) + '.' : ''}</div></div><button class="btn small" data-act="task-from" data-cid="${esc(x.campaign_id)}" data-title="${esc((x.verdict === 'FIX' ? 'Fix ' : 'Review budget for ') + x.campaign_name + (x.bottlenecks[0] ? ': ' + x.bottlenecks[0].step : ''))}">+ Task</button></div>`); });
    if (g.budget.goal && g.budget.pct > 1) alerts.push(`<div class="alert"><span class="chip bad">OVER BUDGET</span><div class="t">Spend is ${inr(g.budget.gap)} above the approved budget.</div></div>`);
    if (pre && proj.goal && proj.pct < 0.95) alerts.push(`<div class="alert"><span class="chip warn">OFF PACE</span><div class="t">Projected attendees ${n(proj.actual)} vs goal ${n(proj.goal)} (${pct(proj.pct)}). <span class="sub">Projection uses an assumed ${pct(s.assumptions.default_show_rate)} show rate.</span></div></div>`);
    if (ts.overdue) alerts.push(`<div class="alert"><span class="chip warn">OVERDUE</span><div class="t">${ts.overdue} task${ts.overdue > 1 ? 's are' : ' is'} past due as of ${esc(s.as_of)}: ${esc(ts.overdue_list.slice(0, 3).map((x) => x.title).join('; '))}</div><button class="btn small" data-act="nav" data-view="tasks">Open</button></div>`);
    const series = E.timeseries(App.db, { metric: App.state.chartMetric, campaign_id: App.state.chartCampaign || null, to: s.as_of, granularity: 'week' });
    const money = App.state.chartMetric === 'spend';
    const dq = s.data_quality;
    return `
    <div class="grid g4">
      ${kpi('Identified people', n(g.identified.actual), n(g.identified.goal), g.identified.pct)}
      ${kpi('Registered people', n(g.registrations.actual), n(g.registrations.goal), g.registrations.pct, pre ? `on pace for ${n(t.projected_registrations)}` : '')}
      ${pre ? kpi('Projected attendees', n(proj.actual), n(proj.goal), proj.pct, 'assumption-based') : kpi('Unique verified attendees', n(g.attendees.actual), n(g.attendees.goal), g.attendees.pct, `${n(s.attendance.walk_ins_without_registration)} walk-ins`)}
      ${kpi('Marketing spend', inr(g.budget.actual), inr(g.budget.goal), g.budget.pct, pre ? '' : `${inr(t.cost_per_attendee_all)} per attendee`, true)}
    </div>
    <div class="sub" style="margin:8px 2px">Goals: ${esc(s.target_version || 'none')} (effective ${esc((s.target_effective_at || '').slice(0, 10))}). ${s.days_to_event ? s.days_to_event + ' days to the event.' : ''}</div>
    <div class="grid g2">
      <div class="card funnel"><h2>Growth funnel</h2>
        <div class="sub">Anonymous platform events (not people)</div>
        ${funnelRow('Impressions', t.impressions, t.impressions, '', true)}
        ${funnelRow('Clicks', t.clicks, t.impressions, pct(t.ctr, 1) + ' CTR', true)}
        ${funnelRow('Landing sessions', t.sessions, t.clicks, pct(t.click_to_session) + ' of clicks', true)}
        ${funnelRow('Form starts', t.form_starts, t.clicks, pct(t.session_to_form_start) + ' of sessions', true)}
        <div class="sub" style="margin-top:10px">Identified external people (de-duplicated)</div>
        ${funnelRow('Identified', t.identified_external, t.identified_external, '', false, 'ppl')}
        ${funnelRow('Registered', t.registered_external, t.identified_external, pct(div(t.registered_external, t.identified_external)) + ' of identified', false, 'ppl')}
        ${funnelRow('Confirmed', t.confirmed, t.identified_external, pct(t.confirm_rate) + ' of registered', false, 'ppl')}
        ${pre ? `<div class="note" style="margin-top:8px">No check-ins yet. Attendance appears here from the event date.</div>` : funnelRow('Attended (verified)', s.attendance.unique_external_attendees, t.identified_external, pct(t.show_rate_of_registered) + ' of registered + walk-ins', false, 'ppl last')}
      </div>
      <div class="card"><div class="spread"><h2>What needs attention</h2><button class="btn small" data-act="ask" data-q="What are the biggest problems in the funnel right now and what should we do about them?">Ask the analyst</button></div>
        ${alerts.length ? alerts.join('') : '<div class="sub">Nothing is breaching a threshold on this date.</div>'}
      </div>
    </div>
    <div class="grid g2" style="margin-top:12px">
      <div class="card"><div class="spread"><h2>Weekly trend</h2><div class="row">
        <select data-chg="chartMetric">${E.SERIES.map((m) => `<option value="${m}" ${m === App.state.chartMetric ? 'selected' : ''}>${m.replace('_', ' ')}</option>`).join('')}</select>
        <select data-chg="chartCampaign"><option value="">All campaigns</option>${App.db.campaigns.map((c) => `<option value="${esc(c.campaign_id)}" ${c.campaign_id === App.state.chartCampaign ? 'selected' : ''}>${esc(c.campaign_name)}</option>`).join('')}</select></div></div>
        ${barChart(series.points, money ? inr : n)}<div class="sub">Week starting (MM-DD). Total ${money ? inr(series.total) : n(series.total)} up to ${esc(s.as_of)}.</div>
      </div>
      <div class="card"><h2>Execution and data quality</h2>
        <div class="row" style="margin-bottom:10px"><span class="chip blue">${ts.open} open tasks</span><span class="chip ${ts.overdue ? 'warn' : ''}">${ts.overdue} overdue</span><span class="chip good">${ts.done} done</span><button class="btn small" data-act="nav" data-view="tasks">Manage tasks</button></div>
        <table><tr><th class="l">Data rule applied</th><th>Count</th></tr>
        <tr><td class="l">Duplicate import rows removed</td><td>${n(Object.values(dq.duplicates_removed).reduce((a, b) => a + b, 0))}</td></tr>
        <tr><td class="l">Internal, staff and test people excluded</td><td>${n(Object.values(dq.non_external_people_excluded).reduce((a, b) => a + b, 0))}</td></tr>
        <tr><td class="l">Check-in events to date</td><td>${n(dq.checkins.events)}</td></tr>
        <tr><td class="l">… denied or pending (not counted)</td><td>${n(dq.checkins.denied + dq.checkins.pending_unverified)}</td></tr>
        <tr><td class="l">Unique verified external attendees</td><td>${n(s.attendance.unique_external_attendees)}</td></tr>
        <tr><td class="l">… attended both days</td><td>${n(s.attendance.attended_both_days)}</td></tr></table>
      </div>
    </div>`;
  }
  const div = E.util.div;

  function viewCampaigns() {
    const s = App.snap(), d = App.diag(), pre = s.phase === 'pre_event', th = App.state.thresholds;
    const rows = s.campaigns.map((c, i) => {
      const x = d[i]; const dec = (App.state.decisions[c.campaign_id] || {}).decision || '';
      const open = App.state.tasks.filter((t) => t.campaign_id === c.campaign_id && t.status !== 'done').length;
      return `<tr class="click" data-act="camp" data-cid="${esc(c.campaign_id)}"><td class="l"><b>${esc(c.campaign_name)}</b><div class="sub">${esc(c.owner_name)}</div></td>
      <td>${inr(c.spend)}</td><td>${n(c.identified)}</td><td>${n(c.registrations)}</td><td>${n(c.confirmed)}</td><td><span class="mb"><i class="${c.intent_rate != null && c.intent_rate < 0.45 ? 'low' : ''}" style="width:${(c.intent_rate || 0) * 100}%"></i></span>${pct(c.intent_rate)}</td><td>${pct(c.cancel_rate, 1)}</td>
      <td>${pre ? '–' : n(c.attended)}</td><td>${pre ? '–' : `<span class="mb"><i class="${c.show_rate_of_registered < 0.6 ? 'low' : ''}" style="width:${(c.show_rate_of_registered || 0) * 100}%"></i></span>` + pct(c.show_rate_of_registered)}</td><td>${inr(c.cost_per_registration)}</td><td>${inr(c.cost_per_expected_attendee)}</td>
      <td class="l">${verdictChip(x.verdict)}</td>
      <td class="l"><select data-chg="decision" data-cid="${esc(c.campaign_id)}" data-stop="1"><option value="">Not decided</option>${['Scale', 'Hold', 'Fix', 'Stop'].map((o) => `<option ${dec === o ? 'selected' : ''}>${o}</option>`).join('')}</select></td>
      <td>${open}</td></tr>`;
    }).join('');
    const t = s.totals;
    return `<div class="card"><div class="spread"><h2>Campaign performance as of ${esc(s.as_of)}</h2><button class="btn small" data-act="ask" data-q="Compare all campaigns on cost and quality. Which should we scale, fix or stop, and what is the evidence?">Ask the analyst</button></div>
      <div class="scroll"><table><tr><th class="l">Campaign</th><th>Spend</th><th>Identified</th><th>Registered</th><th>Confirmed</th><th title="Share of registrants who downloaded the brochure">Intent</th><th>Cancelled</th><th>Attended</th><th>Show rate</th><th>₹ / reg</th><th>₹ / ${pre ? 'expected ' : ''}attendee</th><th class="l">Rule says</th><th class="l">Team decision</th><th>Open tasks</th></tr>${rows}
      <tr><td class="l"><b>All campaigns</b></td><td>${inr(t.spend)}</td><td>${n(t.identified)}</td><td>${n(t.registrations)}</td><td>${n(t.confirmed)}</td><td>${pct(t.intent_rate)}</td><td>${pct(t.cancel_rate, 1)}</td><td>${pre ? '–' : n(t.attended)}</td><td>${pre ? '–' : pct(t.show_rate_of_registered)}</td><td>${inr(t.cost_per_registration)}</td><td>${inr(t.cost_per_expected_attendee)}</td><td></td><td></td><td></td></tr></table></div>
      <div class="sub" style="margin-top:8px">Click a row for the step-by-step diagnosis. Campaign = the registration's recorded source. ${pre ? `Before the event, ₹ per expected attendee uses an assumed ${pct(s.assumptions.default_show_rate)} show rate.` : `Walk-ins (${n(s.attendance.walk_ins_without_registration)}) have no campaign.`}</div></div>
    <div class="grid g2" style="margin-top:12px">
      <div class="card"><h2>Scale / fix / stop thresholds</h2><div class="form">
        <label>Scale when cost ≤</label><div><input class="num" type="number" step="0.05" data-th="scaleCostRatio" value="${th.scaleCostRatio}"> × blended ₹ per expected attendee, with quality at or above blended</div>
        <label>Stop when cost ≥</label><div><input class="num" type="number" step="0.05" data-th="stopCostRatio" value="${th.stopCostRatio}"> × blended</div>
        <label>Fix when a step &lt;</label><div><input class="num" type="number" step="0.05" data-th="bottleneckRatio" value="${th.bottleneckRatio}"> × the median campaign</div>
        <label>Cancel rate above</label><div><input class="num" type="number" step="0.01" data-th="cancelRateMax" value="${th.cancelRateMax}"> flags a bottleneck</div>
        <label>Minimum sample</label><div><input class="num" type="number" step="5" data-th="minRegs" value="${th.minRegs}"> registrations before judging</div></div></div>
      <div class="card"><h2>Projection assumption</h2><div class="form">
        <label>Assumed show rate</label><div><input class="num" type="number" step="0.01" min="0" max="1" data-as="defaultShowRate" value="${App.state.assumptions.defaultShowRate}"> of confirmed registrants (used only before check-ins exist)</div>
        <label>Assumed walk-ins</label><div><input class="num" type="number" step="10" min="0" data-as="walkins" value="${App.state.assumptions.walkins}"> added to the pre-event projection</div></div>
        <div class="note" style="margin-top:10px">These are planning assumptions, not observed data. Changing them updates projected attendees, ₹ per expected attendee and the rule verdicts.</div></div>
    </div>`;
  }

  function campaignModal(cid) {
    const s = App.snap(), c = s.campaigns.find((x) => x.campaign_id === cid), x = App.diag().find((y) => y.campaign_id === cid); if (!c) return;
    const live = s.campaigns.filter((k) => k.registrations > 0);
    const steps = [['ctr', 'Impression → click'], ['click_to_session', 'Click → landing session'], ['session_to_form_start', 'Landing session → form start'], ['identified_to_registered', 'Identified → registered'], ['intent_rate', 'Registrants with brochure download'], ['confirm_rate', 'Registered → confirmed'], ['show_rate_of_confirmed', 'Confirmed → attended']];
    const st = steps.map(([k, label]) => { const med = E.util.median(live.map((q) => q[k])); const v = c[k]; if (v == null) return `<div class="s"><div>${label}</div><div class="sub">not available yet</div><div></div></div>`; const scale = Math.max(v, med || 0) * 1.25 || 1; const low = med != null && v < App.state.thresholds.bottleneckRatio * med; return `<div class="s"><div>${label}</div><div class="track"><i class="${low ? 'low' : ''}" style="width:${(v / scale) * 100}%"></i>${med != null ? `<b style="left:${(med / scale) * 100}%" title="Median of campaigns"></b>` : ''}</div><div><b>${pct(v, 1)}</b> <span class="sub">med ${pct(med, 1)}</span></div></div>`; }).join('');
    const series = E.timeseries(App.db, { metric: 'registrations', campaign_id: cid, to: s.as_of, granularity: 'week' });
    const tasks = App.state.tasks.filter((t) => t.campaign_id === cid);
    modal(`<div class="spread"><h2>${esc(c.campaign_name)} ${verdictChip(x.verdict)}</h2><button class="btn small" data-act="close">Close</button></div>
      <div class="sub">${esc(App.db.campById[cid].objective || '')}</div>
      <p>${x.reasons.map(esc).join(' ')}</p>
      <h3>Funnel steps vs the median campaign <span class="sub">(black line = median)</span></h3><div class="steps">${st}</div>
      <h3 style="margin-top:12px">Weekly registrations</h3>${barChart(series.points, n)}
      <h3 style="margin-top:12px">Tasks (${tasks.length})</h3>${tasks.length ? tasks.map((t) => `<div class="row" style="margin:3px 0"><span class="chip ${t.status === 'done' ? 'good' : ''}">${esc(t.status)}</span> ${esc(t.title)} <span class="sub">${esc(t.owner)} · due ${esc(t.due || '–')}</span></div>`).join('') : '<div class="sub">No tasks yet.</div>'}
      <div class="row" style="margin-top:10px"><button class="btn primary" data-act="task-new" data-cid="${esc(cid)}">Add task</button><button class="btn" data-act="entry-new" data-cid="${esc(cid)}">Log daily numbers</button><button class="btn" data-act="ask" data-q="Diagnose ${esc(c.campaign_name)}: where is it losing people and what should we change?">Ask the analyst</button></div>`);
  }

  function viewPlanner() {
    const p = E.plan(App.db, App.state.plan), t = p.totals, pl = App.state.plan;
    const rows = p.campaigns.map((c) => `<tr><td class="l"><b>${esc(c.campaign_name)}</b></td><td>${inr(c.base_spend)}</td><td>${n(c.base_attendees)}</td><td>${pct(c.base_show_rate)}</td>
      <td><input class="num" type="number" step="1000" min="0" data-plan="budgets" data-cid="${esc(c.campaign_id)}" value="${c.planned_budget}"></td>
      <td><input class="num" style="width:64px" type="number" step="5" data-plan="regUpliftPct" data-cid="${esc(c.campaign_id)}" value="${pl.regUpliftPct[c.campaign_id] || 0}"></td>
      <td><input class="num" style="width:64px" type="number" step="1" data-plan="showUpliftPts" data-cid="${esc(c.campaign_id)}" value="${pl.showUpliftPts[c.campaign_id] || 0}"></td>
      <td>${n(c.projected_registrations)}</td><td>${pct(c.planned_show_rate)}</td><td><b>${n(c.projected_attendees)}</b></td><td>${inr(c.projected_cost_per_attendee)}</td></tr>`).join('');
    return `<div class="card"><div class="spread"><div><h2>Next-edition planner</h2><div class="sub">Projects attendance from this dataset's unit economics plus the assumptions below. Baseline = full history of the loaded dataset.</div></div>
      <div class="row">${Object.keys(E.PRESETS).map((k) => `<button class="btn small ${App.state.planPreset === k ? 'primary' : ''}" data-act="preset" data-k="${k}">${esc(E.PRESETS[k].label)}</button>`).join('')}</div></div></div>
    <div class="grid g4" style="margin-top:12px">
      <div class="card kpi"><div class="l">Projected attendees</div><div class="v">${n(t.projected_attendees)}</div><div class="sub">${p.delta_vs_baseline.attendees >= 0 ? '+' : ''}${n(p.delta_vs_baseline.attendees)} (${pct(p.delta_vs_baseline.pct)}) vs baseline ${n(p.baseline.attendees)}</div></div>
      <div class="card kpi"><div class="l">Total budget</div><div class="v">${inr(t.budget)}</div><div class="sub">baseline spend ${inr(p.baseline.spend)}</div></div>
      <div class="card kpi"><div class="l">Cost per attendee</div><div class="v">${inr(t.cost_per_attendee)}</div><div class="sub">baseline ${inr(p.baseline.cost_per_attendee)}</div></div>
      <div class="card kpi"><div class="l">Make-up</div><div class="v" style="font-size:16px;line-height:1.5">${n(t.registered_attendees)} registered<br>${n(t.walk_ins)} walk-ins · ${n(t.day2_friend_attendees)} day-2 friends</div></div>
    </div>
    <div class="card" style="margin-top:12px"><div class="scroll"><table><tr><th class="l">Campaign</th><th>Baseline spend</th><th>Baseline attendees</th><th>Baseline show</th><th>Planned budget ₹</th><th>Reg. uplift %</th><th>Show uplift pts</th><th>Proj. registrations</th><th>Planned show</th><th>Proj. attendees</th><th>₹ / attendee</th></tr>${rows}</table></div></div>
    <div class="grid g2" style="margin-top:12px"><div class="card"><h2>Global assumptions</h2><div class="form">
      <label>Marginal cost multiple</label><div><input class="num" type="number" step="0.1" min="1" data-plan="marginalCostMult" value="${pl.marginalCostMult}"> × historical ₹/registration for spend above baseline</div>
      <label>Release waitlist</label><div><input type="checkbox" data-plan="waitlistRelease" ${pl.waitlistRelease ? 'checked' : ''}> admit waitlisted registrants instead of leaving them out</div>
      <label>Day-2 friend rate</label><div><input class="num" type="number" step="0.01" min="0" max="1" data-plan="friendRate" value="${pl.friendRate}"> new friend per day-1 attendee</div>
      <label>Walk-ins</label><div><input class="num" type="number" step="5" min="0" data-plan="walkins" value="${pl.walkins}"></div>
      <label>Other costs ₹</label><div><input class="num" type="number" step="1000" min="0" data-plan="otherCost" value="${pl.otherCost}"> tooling and reserve (no direct registrations)</div></div></div>
      <div class="card"><h2>What this model assumes</h2><ul style="margin:0;padding-left:18px">${p.assumptions.map((a) => `<li class="sub" style="margin:3px 0">${esc(a)}</li>`).join('')}</ul></div></div>`;
  }

  function viewTasks() {
    const f = App.state.taskFilter, asOf = App.state.asOf;
    const list = App.state.tasks.filter((t) => (!f.status || t.status === f.status) && (!f.campaign || t.campaign_id === f.campaign) && (!f.owner || t.owner === f.owner));
    const rows = list.map((t) => { const od = t.status !== 'done' && t.due && t.due < asOf; return `<tr><td class="l" style="white-space:normal;min-width:260px"><b>${esc(t.title)}</b>${t.note ? `<div class="sub">${esc(t.note)}</div>` : ''}</td><td class="l">${esc(App.campName(t.campaign_id))}</td><td class="l">${esc(t.owner || '–')}</td><td class="l">${esc(t.due || '–')} ${od ? '<span class="chip warn">overdue</span>' : ''}</td><td class="l"><span class="chip ${t.priority === 'high' ? 'bad' : ''}">${esc(t.priority)}</span></td>
      <td class="l"><select data-chg="task-status" data-id="${esc(t.id)}">${['todo', 'in_progress', 'blocked', 'done'].map((o) => `<option ${t.status === o ? 'selected' : ''}>${o}</option>`).join('')}</select></td><td class="l">${t.source === 'ai' ? '<span class="chip blue">AI analyst</span>' : ''}</td>
      <td><button class="btn small" data-act="task-edit" data-id="${esc(t.id)}">Edit</button> <button class="btn small danger" data-act="task-del" data-id="${esc(t.id)}">Delete</button></td></tr>`; }).join('');
    const opt = (v, cur, label) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label || v)}</option>`;
    return `<div class="card"><div class="spread"><h2>Tasks and action items</h2><div class="row">
      <select data-chg="tf-status">${opt('', f.status, 'Any status')}${['todo', 'in_progress', 'blocked', 'done'].map((o) => opt(o, f.status)).join('')}</select>
      <select data-chg="tf-campaign">${opt('', f.campaign, 'Any campaign')}${App.db.campaigns.map((c) => opt(c.campaign_id, f.campaign, c.campaign_name)).join('')}</select>
      <select data-chg="tf-owner">${opt('', f.owner, 'Any owner')}${App.owners().map((o) => opt(o, f.owner)).join('')}</select>
      <button class="btn primary" data-act="task-new">Add task</button></div></div>
      <div class="scroll"><table><tr><th class="l">Task</th><th class="l">Campaign</th><th class="l">Owner</th><th class="l">Due</th><th class="l">Priority</th><th class="l">Status</th><th class="l">Source</th><th></th></tr>${rows || '<tr><td class="l" colspan="8">No tasks match.</td></tr>'}</table></div>
      <div class="sub" style="margin-top:8px">Overdue is judged against the selected as-of date (${esc(asOf)}). Changes are saved in this browser.</div></div>`;
  }

  function viewData() {
    const x = App.state.extra, D = E.DICTIONARY;
    return `<div class="grid g2"><div class="card"><h2>Dataset</h2><p>Loaded: <b>${esc(App.state.datasetName)}</b> · ${esc(App.db.minDate)} to ${esc(App.db.maxDate)}</p>
      <div class="row"><label class="btn primary">Upload changed dataset (.xlsx)<input type="file" accept=".xlsx" id="upload" hidden></label><button class="btn" data-act="reset-data">Restore original dataset</button><a class="btn" href="Attendee_Dataset_original.xlsx" download>Download original</a></div>
      <div class="note" style="margin-top:10px">Upload a workbook with the same sheet names as the original (Targets, Campaigns, Daily Marketing, People, Interest and Engagement, Registrations, Registration History, Check-ins). Every chart, rule and chatbot answer is recomputed from it.</div>
      <div class="row" style="margin-top:12px"><button class="btn danger" data-act="reset-all">Reset everything (tasks, decisions, entries, plan)</button></div></div>
    <div class="card"><h2>Goals and budget versions</h2><table><tr><th class="l">Effective</th><th class="l">Version</th><th>Identified</th><th>Registrations</th><th>Attendees</th><th>Budget</th></tr>
      ${App.db.targets.map((t) => `<tr><td class="l">${esc(String(t.effective_at).slice(0, 10))}</td><td class="l">${esc(t.target_version)}</td><td>${n(t.identified_external_people_goal)}</td><td>${n(t.registration_goal)}</td><td>${n(t.unique_external_visitors_goal)}</td><td>${inr(t.marketing_budget_inr)}</td></tr>`).join('')}</table>
      <div class="row" style="margin-top:10px"><button class="btn" data-act="target-new">Add a revised goal</button>${x.targets.length ? `<button class="btn danger" data-act="target-clear">Remove ${x.targets.length} added</button>` : ''}</div></div></div>
    <div class="card" style="margin-top:12px"><div class="spread"><h2>Manually logged daily numbers (${x.daily.length})</h2><button class="btn" data-act="entry-new">Log daily numbers</button></div>
      ${x.daily.length ? `<div class="scroll"><table><tr><th class="l">Date</th><th class="l">Campaign</th><th>Spend</th><th>Impressions</th><th>Clicks</th><th>Sessions</th><th>Form starts</th><th></th></tr>${x.daily.map((r) => `<tr><td class="l">${esc(r.activity_date)}</td><td class="l">${esc(App.campName(r.campaign_id))}</td><td>${inr(r.marketing_spend_inr)}</td><td>${n(r.impressions)}</td><td>${n(r.clicks)}</td><td>${n(r.landing_page_sessions)}</td><td>${n(r.registration_starts)}</td><td><button class="btn small danger" data-act="entry-del" data-id="${esc(r.activity_id)}">Delete</button></td></tr>`).join('')}</table></div>` : '<div class="sub">None. Entries added here flow into spend, budget pacing, unit costs and the rule verdicts.</div>'}</div>
    <div class="grid g2" style="margin-top:12px"><div class="card"><h2>Metric definitions</h2>${Object.entries(D.definitions).map(([k, v]) => `<p style="margin:6px 0"><b>${esc(k.replace(/_/g, ' '))}</b><br><span class="sub">${esc(v)}</span></p>`).join('')}</div>
      <div class="card"><h2>What this data cannot answer</h2><ul style="margin:0;padding-left:18px">${D.cannot_answer.map((a) => `<li style="margin:4px 0">${esc(a)}</li>`).join('')}</ul></div></div>`;
  }

  /* ---------- modals ---------- */
  function modal(html) { $('#modal').innerHTML = `<div class="modal-bg" data-act="close-bg"><div class="modal">${html}</div></div>`; }
  App.closeModal = () => ($('#modal').innerHTML = '');
  function taskModal(t) {
    t = t || {}; const o = (v, cur, l) => `<option value="${esc(v)}" ${v === (cur || '') ? 'selected' : ''}>${esc(l || v)}</option>`;
    modal(`<h2>${t.id ? 'Edit task' : 'New task'}</h2><div class="form" style="margin-top:12px">
      <label>Title</label><input type="text" id="t_title" value="${esc(t.title || '')}">
      <label>Campaign</label><select id="t_camp">${o('', t.campaign_id, 'All campaigns')}${App.db.campaigns.map((c) => o(c.campaign_id, t.campaign_id, c.campaign_name)).join('')}</select>
      <label>Owner</label><input type="text" id="t_owner" list="owners" value="${esc(t.owner || '')}"><datalist id="owners">${App.owners().map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <label>Due date</label><input type="date" id="t_due" value="${esc(t.due || '')}">
      <label>Priority</label><select id="t_pri">${['high', 'medium', 'low'].map((p) => o(p, t.priority || 'medium')).join('')}</select>
      <label>Status</label><select id="t_status">${['todo', 'in_progress', 'blocked', 'done'].map((p) => o(p, t.status || 'todo')).join('')}</select>
      <label>Note</label><textarea id="t_note" rows="3">${esc(t.note || '')}</textarea></div>
      <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="task-save" data-id="${esc(t.id || '')}" data-source="${esc(t.source || 'manual')}">Save task</button></div>`);
  }
  function entryModal(cid) {
    modal(`<h2>Log daily numbers</h2><div class="sub">Adds a row to the daily marketing data. Use a negative spend for a vendor credit.</div><div class="form" style="margin-top:12px">
      <label>Campaign</label><select id="e_camp">${App.db.campaigns.map((c) => `<option value="${esc(c.campaign_id)}" ${c.campaign_id === cid ? 'selected' : ''}>${esc(c.campaign_name)}</option>`).join('')}</select>
      <label>Date</label><input type="date" id="e_date" value="${esc(App.state.asOf)}">
      <label>Spend ₹</label><input class="num" type="number" id="e_spend" value="0">
      <label>Impressions</label><input class="num" type="number" id="e_imp" value="0">
      <label>Clicks</label><input class="num" type="number" id="e_clk" value="0">
      <label>Landing sessions</label><input class="num" type="number" id="e_ses" value="0">
      <label>Form starts</label><input class="num" type="number" id="e_fs" value="0"></div>
      <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="entry-save">Save entry</button></div>`);
  }
  function targetModal() {
    const last = App.db.targets[App.db.targets.length - 1] || {};
    modal(`<h2>Add a revised goal</h2><div class="form" style="margin-top:12px">
      <label>Effective date</label><input type="date" id="g_date" value="${esc(App.state.asOf)}">
      <label>Label</label><input type="text" id="g_label" value="Revised plan">
      <label>Identified goal</label><input class="num" type="number" id="g_id" value="${last.identified_external_people_goal || 0}">
      <label>Registration goal</label><input class="num" type="number" id="g_reg" value="${last.registration_goal || 0}">
      <label>Attendee goal</label><input class="num" type="number" id="g_att" value="${last.unique_external_visitors_goal || 0}">
      <label>Budget ₹</label><input class="num" type="number" id="g_bud" value="${last.marketing_budget_inr || 0}"></div>
      <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="target-save">Save goal</button></div>`);
  }

  /* ---------- dataset upload ---------- */
  const SHEETS = { Event: 'event', Targets: 'targets', Campaigns: 'campaigns', 'Daily Marketing': 'daily', People: 'people', 'Interest and Engagement': 'interactions', Registrations: 'registrations', 'Registration History': 'history', 'Check-ins': 'checkins' };
  const isDateCol = (c) => /(_at|_date)$/.test(c) || c === 'history_start' || c === 'history_end';
  const toIso = (v) => { if (v == null || v === '') return null; if (typeof v === 'number') return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 19); if (v instanceof Date) return v.toISOString().slice(0, 19); const s = String(v).trim(); return s.length >= 19 ? s.slice(0, 19).replace(' ', 'T') : s.length === 10 ? s + 'T00:00:00' : s; };
  App.parseWorkbook = function (buf) {
    const wb = XLSX.read(buf, { type: 'array' }); const raw = {}; const missing = [];
    for (const [sheet, key] of Object.entries(SHEETS)) {
      const ws = wb.Sheets[sheet]; if (!ws) { missing.push(sheet); continue; }
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null }); const cols = (aoa[0] || []).map(String);
      const dc = cols.map(isDateCol);
      raw[key] = { cols, rows: aoa.slice(1).filter((r) => r.some((v) => v != null && v !== '')).map((r) => cols.map((_, i) => (dc[i] ? toIso(r[i]) : r[i] === undefined ? null : r[i]))) };
    }
    if (missing.length) throw new Error('Missing sheets: ' + missing.join(', '));
    return raw;
  };
  async function handleUpload(file) {
    try { const raw = App.parseWorkbook(await file.arrayBuffer()); E.prepare(raw); await saveRaw(raw); App.raw = raw; App.state.datasetName = 'Uploaded: ' + file.name; App.state.asOf = null; App.state.plan = null; App.rebuild(); App.save(); App.render(); App.toast('Dataset loaded. All analytics recomputed.'); }
    catch (e) { App.toast('Could not load that file: ' + e.message); }
  }

  /* ---------- render ---------- */
  const ICON = { overview: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>', campaigns: '<path d="M4 19V10M10 19V5M16 19v-7M21 19H3"/>', planner: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>', tasks: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 12l3 3 5-6"/>', data: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>' };
  const VIEWS = { overview: ['Overview', viewOverview], campaigns: ['Campaigns', viewCampaigns], planner: ['Planner', viewPlanner], tasks: ['Tasks', viewTasks], data: ['Data and definitions', viewData] };
  App.render = function () {
    const st = App.state; App._snap = null; const s = App.snap();
    $('#nav').innerHTML = Object.entries(VIEWS).map(([k, v]) => `<button class="${k === st.view ? 'on' : ''}" data-act="nav" data-view="${k}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>${v[0]}</button>`).join('') + '<div class="foot"><span class="eyebrow">Built by</span><b>Himanshi Garg</b>Roll no. 23B0433<br><a href="mailto:23b0433@iitb.ac.in">23b0433@iitb.ac.in</a><small>Growth APM assignment. Changes are saved in this browser. People counts are unique external people.</small></div>';
    const keep = document.activeElement && document.activeElement.dataset ? Object.assign({}, document.activeElement.dataset) : null;
    $('#main').innerHTML = (VIEWS[st.view] || VIEWS.overview)[1]();
    $('#main').classList.toggle('anim', App._lastView !== st.view); App._lastView = st.view;
    if (keep && (keep.plan || keep.th || keep.as)) { const sel = Object.entries(keep).map(([k, v]) => `[data-${k}="${v}"]`).join(''); try { const el = document.querySelector(sel); if (el) el.focus(); } catch (e) { /* ignore */ } }
    const a = $('#asof'), r = $('#asofRange'); a.min = App.db.minDate; a.max = App.db.maxDate; a.value = st.asOf; r.max = E.util.dayDiff(App.db.minDate, App.db.maxDate); r.value = E.util.dayDiff(App.db.minDate, st.asOf);
    $('#phase').textContent = s.phase.replace('_', ' '); $('#source').textContent = st.datasetName + (st.extra.daily.length ? ` + ${st.extra.daily.length} manual` : '');
    App.applyTheme();
    if (window.Chat) window.Chat.refreshHeader();
  };
  const SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  App.applyTheme = function () { const t = App.state.theme === 'light' ? 'light' : 'dark'; document.documentElement.setAttribute('data-theme', t); const b = $('#themeBtn'); if (b) b.innerHTML = t === 'dark' ? SUN + 'Light mode' : MOON + 'Dark mode'; };
  App.setAsOf = function (d) { if (!d) return; if (d < App.db.minDate) d = App.db.minDate; if (d > App.db.maxDate) d = App.db.maxDate; App.state.asOf = d; App.save(); App.render(); };

  /* ---------- events ---------- */
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-act]'); if (!el) return; if (ev.target.closest('[data-stop]')) return;
    const a = el.dataset.act, st = App.state;
    if (a === 'close-bg') { if (ev.target === el) App.closeModal(); return; }
    if (a === 'theme') { st.theme = st.theme === 'light' ? 'dark' : 'light'; App.save(); App.applyTheme(); }
    else if (a === 'nav') { st.view = el.dataset.view; App.save(); App.render(); }
    else if (a === 'close') App.closeModal();
    else if (a === 'camp') campaignModal(el.dataset.cid);
    else if (a === 'task-new') taskModal({ campaign_id: el.dataset.cid || '' });
    else if (a === 'task-from') taskModal({ campaign_id: el.dataset.cid || '', title: el.dataset.title || '', priority: 'high' });
    else if (a === 'task-edit') taskModal(st.tasks.find((t) => t.id === el.dataset.id));
    else if (a === 'task-del') { if (confirm('Delete this task?')) App.deleteTask(el.dataset.id); }
    else if (a === 'task-save') { const t = { title: $('#t_title').value, campaign_id: $('#t_camp').value, owner: $('#t_owner').value, due: $('#t_due').value, priority: $('#t_pri').value, status: $('#t_status').value, note: $('#t_note').value, source: el.dataset.source }; if (!t.title.trim()) return App.toast('A task needs a title.'); App.closeModal(); if (el.dataset.id) App.updateTask(el.dataset.id, t); else App.createTask(t); App.toast('Task saved.'); }
    else if (a === 'entry-new') entryModal(el.dataset.cid || App.db.campaigns[0].campaign_id);
    else if (a === 'entry-save') { st.extra.daily.push({ activity_id: uid('MAN-'), campaign_id: $('#e_camp').value, activity_date: $('#e_date').value + 'T00:00:00', marketing_spend_inr: +$('#e_spend').value || 0, impressions: +$('#e_imp').value || 0, clicks: +$('#e_clk').value || 0, reported_reach: 0, landing_page_sessions: +$('#e_ses').value || 0, registration_starts: +$('#e_fs').value || 0, platform: 'manual entry' }); App.closeModal(); App.rebuild(); App.save(); App.render(); App.toast('Entry saved. Analytics updated.'); }
    else if (a === 'entry-del') { st.extra.daily = st.extra.daily.filter((r) => r.activity_id !== el.dataset.id); App.rebuild(); App.save(); App.render(); }
    else if (a === 'target-new') targetModal();
    else if (a === 'target-save') { st.extra.targets.push({ effective_at: $('#g_date').value + 'T09:00:00', target_version: $('#g_label').value || 'Revised plan', identified_external_people_goal: +$('#g_id').value, registration_goal: +$('#g_reg').value, unique_external_visitors_goal: +$('#g_att').value, marketing_budget_inr: +$('#g_bud').value }); App.closeModal(); App.rebuild(); App.save(); App.render(); App.toast('Goal saved.'); }
    else if (a === 'target-clear') { st.extra.targets = []; App.rebuild(); App.save(); App.render(); }
    else if (a === 'preset') { st.planPreset = el.dataset.k; st.plan = JSON.parse(JSON.stringify(Object.assign(E.defaultPlan(App.db), E.PRESETS[el.dataset.k].plan))); App.save(); App.render(); }
    else if (a === 'reset-data') { clearRaw().then(() => { App.raw = window.ORIGINAL_DATA; st.datasetName = defaults().datasetName; st.asOf = null; st.plan = null; App.rebuild(); App.save(); App.render(); App.toast('Original dataset restored.'); }); }
    else if (a === 'reset-all') { if (confirm('Reset tasks, decisions, manual entries, goals and plan to their starting state?')) { const ai = st.ai, th = st.theme; clearRaw().then(() => { App.raw = window.ORIGINAL_DATA; App.state = defaults(); App.state.ai = ai; App.state.theme = th; App.state.view = 'data'; App.rebuild(); App.save(); App.render(); }); } }
    else if (window.Chat && window.Chat.onAction) window.Chat.onAction(a, el);
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target, st = App.state, d = el.dataset || {};
    if (el.id === 'asof') return App.setAsOf(el.value);
    if (el.id === 'upload' && el.files[0]) return handleUpload(el.files[0]);
    if (d.chg === 'chartMetric' || d.chg === 'chartCampaign') { st[d.chg] = el.value; App.save(); App.render(); }
    else if (d.chg === 'decision') App.setDecision(d.cid, el.value);
    else if (d.chg === 'task-status') App.updateTask(d.id, { status: el.value });
    else if (d.chg && d.chg.startsWith('tf-')) { st.taskFilter[d.chg.slice(3)] = el.value; App.save(); App.render(); }
    else if (d.th) { const v = parseFloat(el.value); if (isFinite(v)) { st.thresholds[d.th] = v; App.save(); App.render(); } }
    else if (d.as) { const v = parseFloat(el.value); if (isFinite(v)) { st.assumptions[d.as] = v; App.save(); App.render(); } }
    else if (d.plan) { const v = el.type === 'checkbox' ? el.checked : parseFloat(el.value) || 0; if (d.cid) { st.plan[d.plan] = st.plan[d.plan] || {}; st.plan[d.plan][d.cid] = v; } else st.plan[d.plan] = v; st.planPreset = 'custom'; App.save(); App.render(); }
  });
  document.addEventListener('input', (ev) => { if (ev.target.id === 'asofRange') { const d = E.util.addDays(App.db.minDate, +ev.target.value); App.state.asOf = d; $('#asof').value = d; clearTimeout(App._rt); App._rt = setTimeout(() => { App.save(); App.render(); }, 60); } });
  document.addEventListener('mousemove', (ev) => { const t = ev.target.closest && ev.target.closest('[data-tip]'); const tip = $('#tip'); if (t) { tip.textContent = t.dataset.tip; tip.style.display = 'block'; tip.style.left = Math.min(window.innerWidth - 160, ev.clientX + 12) + 'px'; tip.style.top = ev.clientY - 28 + 'px'; } else tip.style.display = 'none'; });

  /* ---------- boot ---------- */
  load();
  App.ready = loadRaw().then((raw) => { if (raw && App.state.datasetName.startsWith('Uploaded')) App.raw = raw; else if (!raw) App.state.datasetName = defaults().datasetName; try { App.rebuild(); } catch (e) { App.raw = window.ORIGINAL_DATA; App.state.datasetName = defaults().datasetName; App.rebuild(); } App.render(); });
})();
