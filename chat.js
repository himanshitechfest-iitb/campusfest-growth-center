/* Embedded AI growth analyst.
   The model never sees raw tables and never does the maths itself: it calls the tools below,
   which run engine.js over the data currently loaded in the app (including edits and uploads). */
(function () {
  'use strict';
  const App = window.App, E = window.Engine, esc = App.esc;
  const $ = (s) => document.querySelector(s);
  const DEFAULT_MODEL = { gemini: 'gemini-3.5-flash', groq: 'openai/gpt-oss-120b' };
  const GROQ_FALLBACKS = ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
  const Chat = (window.Chat = { contents: [], pendingCards: [], proposals: {}, busy: false, server: { configured: false, provider: 'gemini', model: '' } });

  const round = (v) => { if (typeof v === 'number') return Number.isInteger(v) ? v : Math.round(v * 1000) / 1000; if (Array.isArray(v)) return v.map(round); if (v && typeof v === 'object') { const o = {}; for (const k in v) o[k] = round(v[k]); return o; } return v; };
  const validDate = (d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
  const asOfArg = (a) => { const d = validDate(a && a.as_of); if (!d) return App.state.asOf; return d < App.db.minDate ? App.db.minDate : d > App.db.maxDate ? App.db.maxDate : d; };

  /* ---------- tool declarations ---------- */
  const S = (d) => ({ type: 'string', description: d }), N = (d) => ({ type: 'number', description: d });
  const AS_OF = S('Optional date YYYY-MM-DD. Default: the app date.');
  const TOOLS = [
    { name: 'get_overview', description: 'Funnel totals, goals vs actuals, budget, projection, attendance summary, data-quality counts and task counts for a date. Start here for most questions.', parameters: { type: 'object', properties: { as_of: AS_OF } } },
    { name: 'get_campaign_metrics', description: 'Per-campaign metrics for a date: spend, events, identified, registrations by status, intent rate, attended, show rate, unit costs, run rate, projection, team decision.', parameters: { type: 'object', properties: { as_of: AS_OF, campaign_ids: { type: 'array', items: { type: 'string' }, description: 'Optional list of campaign_id values, e.g. ["C02"]. Omit for all.' } } } },
    { name: 'diagnose_campaigns', description: 'Runs the app\'s scale / fix / stop rules for a date and returns each campaign\'s verdict, the evidence, funnel bottlenecks and the thresholds in force.', parameters: { type: 'object', properties: { as_of: AS_OF } } },
    { name: 'compare_dates', description: 'Change in key metrics between two snapshot dates, in total and per campaign. Use for "what changed", trends and week-over-week questions.', parameters: { type: 'object', properties: { date_a: S('Earlier date YYYY-MM-DD'), date_b: S('Later date YYYY-MM-DD. Defaults to the app date.') }, required: ['date_a'] } },
    { name: 'get_timeseries', description: 'A metric over time, bucketed by day, week or month. Metrics: spend, impressions, clicks, sessions, form_starts, identified, registrations, attendees.', parameters: { type: 'object', properties: { metric: S('One of the listed metrics'), campaign_id: S('Optional campaign_id'), granularity: S('day, week or month (default week)'), from: S('Optional start date'), to: S('Optional end date; defaults to the app date') }, required: ['metric'] } },
    { name: 'query_records', description: 'Flexible filter / group / aggregate over the record-level tables as of a date. Use when the fixed metrics do not cover the question. Tables: people, registrations, registration_history, checkins, interactions, daily_marketing, campaigns, targets, tasks. An unknown field returns the list of real fields. Filter person_type = external for people counts.', parameters: { type: 'object', properties: { table: S('Table name'), filters: { type: 'array', items: { type: 'object', properties: { field: S('Field name'), op: S('One of =, !=, >, >=, <, <=, in, contains'), value: S('Value as text; for "in" use comma-separated values') }, required: ['field', 'value'] } }, group_by: { type: 'array', items: { type: 'string' } }, metrics: { type: 'array', items: { type: 'object', properties: { op: S('count, count_distinct, sum, avg, share_true, min or max'), field: S('Field for the op (not needed for count)') }, required: ['op'] } }, sort_by: S('Result column to sort by, e.g. count or sum_marketing_spend_inr'), sort_desc: { type: 'boolean' }, limit: N('Max groups to return (default 60)'), as_of: AS_OF }, required: ['table'] } },
    { name: 'simulate_plan', description: 'Projects attendance for a budget plan from this dataset\'s unit costs plus assumptions. Starts from the baseline (or a preset) and applies your changes. A projection, not an observation.', parameters: { type: 'object', properties: { preset: S('Optional starting point: actual_2025, base_2026, stretch_2026, or current (the plan saved in the Planner)'), shifts: { type: 'array', description: 'Move budget between campaigns', items: { type: 'object', properties: { from_campaign_id: S('Campaign losing budget; omit to add new money'), to_campaign_id: S('Campaign gaining budget; omit to remove money'), amount_inr: N('Rupees to move') }, required: ['amount_inr'] } }, set_budgets: { type: 'array', items: { type: 'object', properties: { campaign_id: S('Campaign'), budget_inr: N('New budget') }, required: ['campaign_id', 'budget_inr'] } }, show_uplift_pts: { type: 'array', items: { type: 'object', properties: { campaign_id: S('Campaign'), points: N('Percentage points added to show rate') }, required: ['campaign_id', 'points'] } }, marginal_cost_mult: N('Cost multiple for spend above baseline (default 1.6)'), waitlist_release: { type: 'boolean' }, friend_rate: N('New day-2 friends per day-1 attendee'), walkins: N('Walk-ins') } } },
    { name: 'list_tasks', description: 'Tasks in the management tool with owner, due date, status and whether each is overdue as of the app date.', parameters: { type: 'object', properties: { status: S('Optional: todo, in_progress, blocked, done or open'), campaign_id: S('Optional campaign_id'), owner: S('Optional owner name') } } },
    { name: 'propose_task', description: 'Propose a new task. This shows the user a confirmation card; the task is only created if they click Confirm. Never say a task exists until the user confirms.', parameters: { type: 'object', properties: { title: S('Short imperative title'), campaign_id: S('campaign_id, or empty for all campaigns'), owner: S('Owner name; prefer the campaign owner'), due: S('Due date YYYY-MM-DD'), priority: S('high, medium or low'), note: S('One or two sentences with the evidence (numbers) behind this task') }, required: ['title', 'note'] } },
    { name: 'propose_task_update', description: 'Propose a change to an existing task (status, owner, due date or priority). Needs user confirmation.', parameters: { type: 'object', properties: { task_id: S('Task id from list_tasks'), status: S('New status'), owner: S('New owner'), due: S('New due date'), priority: S('New priority'), reason: S('Why') }, required: ['task_id', 'reason'] } },
    { name: 'calculate', description: 'Evaluate an arithmetic expression exactly. Use this instead of mental arithmetic. Example: "(93000+59000)/274000".', parameters: { type: 'object', properties: { expression: S('Numbers and + - * / ( ) only') }, required: ['expression'] } },
    { name: 'get_data_dictionary', description: 'Metric definitions, caveats and the list of things this dataset cannot answer. Check it when unsure whether a question is answerable.' },
  ];
  Chat.TOOLS = TOOLS;

  /* ---------- tool implementations ---------- */
  const CAMP_FIELDS = ['campaign_id', 'campaign_name', 'owner_name', 'spend', 'impressions', 'clicks', 'sessions', 'form_starts', 'identified', 'registrations', 'confirmed', 'cancelled', 'waitlisted', 'attended', 'ctr', 'session_to_form_start', 'identified_to_registered', 'intent_rate', 'confirm_rate', 'cancel_rate', 'show_rate_of_registered', 'show_rate_of_confirmed', 'cost_per_registration', 'cost_per_attendee', 'cost_per_expected_attendee', 'assumed_show_rate', 'reg_run_rate_per_day', 'reg_trend_14d', 'projected_registrations', 'projected_attendees'];
  const slim = (c) => { const o = {}; CAMP_FIELDS.forEach((k) => { if (c[k] != null) o[k] = c[k]; }); return o; };
  const KEYS = ['spend', 'impressions', 'clicks', 'sessions', 'form_starts', 'identified', 'registrations', 'confirmed', 'cancelled', 'waitlisted', 'attended'];
  Chat.runTool = function (name, a) {
    a = a || {}; const st = App.state;
    try {
      if (name === 'get_overview') { const s = App.snap(asOfArg(a)); const o = Object.assign({}, s); delete o.campaigns; delete o.unattributed; o.totals = Object.assign(slim(s.totals), { unique_external_attendees: s.totals.unique_external_attendees, registered_attendees: s.totals.registered_attendees, walk_in_attendees: s.totals.walk_in_attendees, identified_external: s.totals.identified_external, registered_external: s.totals.registered_external, cost_per_attendee_all: s.totals.cost_per_attendee_all }); o.tasks = (({ total, open, done, overdue }) => ({ total, open, done, overdue }))(App.taskStats()); o.dataset = st.datasetName; o.manual_daily_entries = st.extra.daily.length; return o; }
      if (name === 'get_campaign_metrics') { const s = App.snap(asOfArg(a)); let c = s.campaigns; if (a.campaign_ids && a.campaign_ids.length) c = c.filter((x) => a.campaign_ids.includes(x.campaign_id)); return { as_of: s.as_of, phase: s.phase, campaigns: c.map((x) => Object.assign(slim(x), { team_decision: (st.decisions[x.campaign_id] || {}).decision || null })), all_campaigns_total: slim(s.totals), note: s.phase === 'pre_event' ? 'Pre-event: attended/show rate are not available; projected_attendees and cost_per_expected_attendee rest on assumed_show_rate (assumption).' : 'reported_reach_sum is a sum of daily platform reach and is NOT unique reach.' }; }
      if (name === 'diagnose_campaigns') { const d = asOfArg(a); return { as_of: d, phase: App.snap(d).phase, thresholds: st.thresholds, verdicts: App.diag(d) }; }
      if (name === 'compare_dates') {
        const da = validDate(a.date_a); if (!da) return { error: 'date_a must be YYYY-MM-DD' }; const db_ = asOfArg({ as_of: a.date_b }); const A = App.snap(da < App.db.minDate ? App.db.minDate : da), B = App.snap(db_);
        const delta = (x, y) => { const o = {}; KEYS.forEach((k) => (o[k] = { a: x[k], b: y[k], change: y[k] - x[k] })); o.cost_per_registration = { a: x.cost_per_registration, b: y.cost_per_registration }; o.confirm_rate = { a: x.confirm_rate, b: y.confirm_rate }; o.intent_rate = { a: x.intent_rate, b: y.intent_rate }; o.incremental_cost_per_registration = E.util.div(y.spend - x.spend, y.registrations - x.registrations); return o; };
        return { date_a: A.as_of, date_b: B.as_of, days: E.util.dayDiff(A.as_of, B.as_of), goals_a: A.goals, goals_b: B.goals, target_version_a: A.target_version, target_version_b: B.target_version, total: delta(A.totals, B.totals), unique_attendees: { a: A.attendance.unique_external_attendees, b: B.attendance.unique_external_attendees }, campaigns: B.campaigns.map((c, i) => Object.assign({ campaign_id: c.campaign_id, campaign_name: c.campaign_name }, delta(A.campaigns[i], c))) };
      }
      if (name === 'get_timeseries') return E.timeseries(App.db, { metric: a.metric, campaign_id: a.campaign_id || null, granularity: a.granularity || 'week', from: validDate(a.from) || undefined, to: validDate(a.to) || st.asOf });
      if (name === 'query_records') return E.query(App.db, asOfArg(a), a, tasksView());
      if (name === 'simulate_plan') {
        let p = a.preset === 'current' ? st.plan : a.preset && E.PRESETS[a.preset] ? E.PRESETS[a.preset].plan : {};
        p = JSON.parse(JSON.stringify(Object.assign(E.defaultPlan(App.db), p))); p.showUpliftPts = p.showUpliftPts || {};
        for (const s of a.shifts || []) { const amt = +s.amount_inr || 0; if (s.from_campaign_id) { if (!(s.from_campaign_id in p.budgets)) return { error: 'Unknown campaign ' + s.from_campaign_id }; p.budgets[s.from_campaign_id] = Math.max(0, p.budgets[s.from_campaign_id] - amt); } if (s.to_campaign_id) { if (!(s.to_campaign_id in p.budgets)) return { error: 'Unknown campaign ' + s.to_campaign_id }; p.budgets[s.to_campaign_id] += amt; } }
        for (const b of a.set_budgets || []) { if (!(b.campaign_id in p.budgets)) return { error: 'Unknown campaign ' + b.campaign_id }; p.budgets[b.campaign_id] = +b.budget_inr || 0; }
        for (const u of a.show_uplift_pts || []) p.showUpliftPts[u.campaign_id] = +u.points || 0;
        if (a.marginal_cost_mult != null) p.marginalCostMult = +a.marginal_cost_mult; if (a.waitlist_release != null) p.waitlistRelease = !!a.waitlist_release; if (a.friend_rate != null) p.friendRate = +a.friend_rate; if (a.walkins != null) p.walkins = +a.walkins;
        const r = E.plan(App.db, p); r.kind = 'PROJECTION from assumptions, not observed data'; return r;
      }
      if (name === 'list_tasks') { let t = tasksView(); if (a.status === 'open') t = t.filter((x) => x.status !== 'done'); else if (a.status) t = t.filter((x) => x.status === a.status); if (a.campaign_id) t = t.filter((x) => x.campaign_id === a.campaign_id); if (a.owner) t = t.filter((x) => (x.owner || '').toLowerCase().includes(String(a.owner).toLowerCase())); return { as_of: st.asOf, count: t.length, tasks: t }; }
      if (name === 'propose_task') {
        if (a.campaign_id && !App.db.campById[a.campaign_id]) return { error: 'Unknown campaign_id ' + a.campaign_id + '. Valid: ' + App.db.campaigns.map((c) => c.campaign_id).join(', ') };
        const id = 'P' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); const owner = a.owner || (a.campaign_id ? App.db.campById[a.campaign_id].owner_name : '');
        Chat.proposals[id] = { id, kind: 'create', state: 'pending', task: { title: a.title, campaign_id: a.campaign_id || '', owner, due: validDate(a.due) || '', priority: ['high', 'medium', 'low'].includes(a.priority) ? a.priority : 'medium', note: a.note || '', source: 'ai' } };
        Chat.pendingCards.push(id); return { status: 'AWAITING_USER_CONFIRMATION', proposal_id: id, message: 'A confirmation card is shown to the user. The task does not exist yet.' };
      }
      if (name === 'propose_task_update') {
        const t = st.tasks.find((x) => x.id === a.task_id); if (!t) return { error: 'No task with id ' + a.task_id + '. Call list_tasks first.' };
        const patch = {}; ['status', 'owner', 'due', 'priority'].forEach((k) => { if (a[k]) patch[k] = a[k]; }); if (!Object.keys(patch).length) return { error: 'Nothing to change.' };
        const id = 'P' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); Chat.proposals[id] = { id, kind: 'update', state: 'pending', task_id: t.id, title: t.title, patch, reason: a.reason || '' }; Chat.pendingCards.push(id);
        return { status: 'AWAITING_USER_CONFIRMATION', proposal_id: id, message: 'A confirmation card is shown to the user. Nothing has changed yet.' };
      }
      if (name === 'calculate') { const x = String(a.expression || '').replace(/,/g, '').replace(/₹/g, ''); if (!/^[\d\s+\-*/().eE]+$/.test(x)) return { error: 'Only numbers and + - * / ( ) are allowed.' }; const v = Function('"use strict";return (' + x + ')')(); return isFinite(v) ? { expression: x, result: v } : { error: 'Result is not a finite number (division by zero?).' }; }
      if (name === 'get_data_dictionary') return Object.assign({ tables: Object.fromEntries(Object.entries(E.views(App.db, st.asOf, tasksView())).map(([k, f]) => { const r = f(); return [k, r.length ? Object.keys(r[0]) : []]; })) }, E.DICTIONARY);
      return { error: 'Unknown tool ' + name };
    } catch (e) { return { error: 'Tool failed: ' + e.message }; }
  };
  function tasksView() { const asOf = App.state.asOf; return App.state.tasks.map((t) => ({ task_id: t.id, title: t.title, campaign_id: t.campaign_id, campaign_name: t.campaign_id ? App.campName(t.campaign_id) : 'All campaigns', owner: t.owner, due: t.due, priority: t.priority, status: t.status, overdue: t.status !== 'done' && !!t.due && t.due < asOf, source: t.source, note: t.note })); }

  /* ---------- live snapshot (recomputed on every model request) ---------- */
  Chat.snapshotBlock = function () {
    const s = App.snap(), d = App.diag(), t = s.totals, pick = (o, ks) => { const r = {}; ks.forEach((k) => (r[k] = o[k])); return r; };
    const CK = ['campaign_id', 'campaign_name', 'owner_name', 'spend', 'impressions', 'clicks', 'sessions', 'form_starts', 'identified', 'registrations', 'confirmed', 'cancelled', 'waitlisted', 'intent_rate', 'confirm_rate', 'cancel_rate', 'session_to_form_start', 'attended', 'show_rate_of_registered', 'show_rate_of_confirmed', 'cost_per_registration', 'cost_per_attendee', 'cost_per_expected_attendee', 'projected_attendees'];
    const r3 = (v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v), slim = (o) => { const x = {}; for (const k in o) x[k] = r3(o[k]); return x; };
    return JSON.stringify({
      as_of: s.as_of, phase: s.phase, days_to_event: s.days_to_event, target_version: s.target_version,
      goals: Object.fromEntries(Object.entries(s.goals).map(([k, g]) => [k, slim(g)])),
      totals: slim(pick(t, ['spend', 'impressions', 'clicks', 'sessions', 'form_starts', 'identified_external', 'registered_external', 'confirmed', 'cancelled', 'waitlisted', 'interested', 'registered_attendees', 'walk_in_attendees', 'unique_external_attendees', 'intent_rate', 'confirm_rate', 'cancel_rate', 'show_rate_of_registered', 'show_rate_of_confirmed', 'cost_per_registration', 'cost_per_attendee', 'cost_per_attendee_all', 'cost_per_expected_attendee', 'projected_registrations', 'projected_attendees'])),
      attendance: s.attendance, data_quality: s.data_quality, assumed_show_rate_before_event: s.assumptions.default_show_rate,
      campaigns: s.campaigns.map((c, i) => Object.assign(slim(pick(c, CK)), { rule_verdict: d[i].verdict, bottlenecks: d[i].bottlenecks.map((b) => b.step), team_decision: (App.state.decisions[c.campaign_id] || {}).decision || null })),
      thresholds: App.state.thresholds, tasks: (({ total, open, done, overdue }) => ({ total, open, done, overdue }))(App.taskStats()),
    });
  };

  /* ---------- prompt ---------- */
  Chat.systemPrompt = function () {
    const s = App.snap(), st = App.state, D = E.DICTIONARY;
    return `You are the growth analyst embedded in the CampusFest Growth Center, a tool a college-festival marketing team uses to run attendee acquisition. You help the team understand performance, diagnose problems, decide what to scale, fix or stop, and turn decisions into tasks.

CURRENT APP STATE
- Dataset loaded: ${st.datasetName}. Data covers ${App.db.minDate} to ${App.db.maxDate}. Event: ${App.db.eventStart} to ${App.db.eventEnd}.
- As-of date selected in the app: ${st.asOf} (phase: ${s.phase}). Unless the user names another date, answer for this date. Nothing after an as-of date is visible in a snapshot.
- Campaigns: ${App.db.campaigns.map((c) => `${c.campaign_id} ${c.campaign_name} (owner ${c.owner_name})`).join('; ')}.
- The user can edit data, goals, thresholds, tasks and upload a new dataset at any time. Numbers from earlier turns may be stale.

LIVE SNAPSHOT (computed by the app from the loaded data at the moment of this request, for the as-of date above; it is always current)
${Chat.snapshotBlock()}

HOW TO USE THE SNAPSHOT AND THE TOOLS
- If the LIVE SNAPSHOT already holds the numbers needed, answer directly from it and do not call a tool.
- Call a tool only for what the snapshot does not hold: another date or a comparison of dates (compare_dates, get_timeseries), record-level cuts (query_records), what-if budgets (simulate_plan), task lists and task proposals, exact arithmetic on large figures (calculate).
- When you need several tools, request them together in one step.
- If the snapshot now shows a different value from an earlier turn, the snapshot wins.

HARD RULES
1. Every number you state must come from the LIVE SNAPSHOT or from a tool result in this conversation. Never use outside knowledge, industry benchmarks or guesses as if they were this team's data. If you add general marketing reasoning, label it "General reasoning, not from the data".
2. Do not do arithmetic in your head. Use tool outputs or the calculate tool, and show the inputs (e.g. "₹93,000 / 340 attendees = ₹274").
3. Separate three things explicitly when they matter: Evidence (observed in the data), Assumption (e.g. the assumed show rate before the event, any planner input) and Inference (your interpretation).
4. If the data cannot answer the question, say so in the first sentence, say what is missing, and offer the closest thing the data can show. Do not fill the gap with an estimate unless the user asks for one, and then label it an assumption. Known gaps: unique reach across days or campaigns; causal or incremental impact; demographics (age, gender, college, city); ticket price or revenue; which individual ambassador, creator or post drove a sign-up; reasons for cancelling or not showing; venue capacity; anything outside the data's dates; multi-touch attribution. Call get_data_dictionary if unsure.
5. Campaign attribution is a recorded source, not proof of cause. Correlation in engagement data is not causation. Say this when a question is about impact or "what drove" something.
6. Impressions, clicks, sessions, form starts and reported reach are anonymous event counts, not people. Never present summed reach as unique people.
7. People counts mean distinct external people. Attendance means distinct external people with an admitted and verified check-in.
8. If a tool returns an error or a missing field, tell the user rather than switching to a different metric silently.

RECOMMENDATIONS
- Give a clear call (scale, fix, hold or stop), the two or three numbers behind it, the threshold it crosses, and the main risk. Prefer the diagnose_campaigns rules and say when you depart from them.
- For budget questions use simulate_plan and present the result as a projection with its assumptions.

TASKS
- When the user asks to act on something, or agrees to your suggestion, call propose_task (one call per task, at most three at a time) with a title, owner, due date and a note quoting the evidence. Due dates should make sense relative to the as-of date and the event date.
- A proposal is not a task. Say "I've proposed" and ask the user to confirm on the card. Only after a message says the user confirmed may you say it was created.

STYLE
- Lead with the answer in one or two sentences, then the supporting numbers. Keep it short. Use a small markdown table only when comparing three or more items. Amounts in ₹. Write percentages to the nearest whole number unless precision matters.`;
  };

  /* ---------- model transport (Gemini or Groq) ---------- */
  Chat.provider = function () { const ai = App.state.ai; if (ai.apiKey) return ai.provider || (ai.apiKey.startsWith('gsk_') ? 'groq' : 'gemini'); return Chat.server.provider || 'gemini'; };
  // History is kept in Gemini's shape. These two functions translate to and from the OpenAI-style API that Groq uses.
  function toOpenAI(body, model) {
    const msgs = [{ role: 'system', content: body.systemInstruction.parts[0].text }]; let lastIds = [];
    body.contents.forEach((c, ti) => {
      const calls = c.parts.filter((p) => p.functionCall), resps = c.parts.filter((p) => p.functionResponse), text = c.parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('');
      if (resps.length) resps.forEach((p, i) => msgs.push({ role: 'tool', tool_call_id: p.functionResponse.id || lastIds[i] || 'call_' + ti + '_' + i, content: JSON.stringify(p.functionResponse.response.result) }));
      else if (c.role === 'model') { const m = { role: 'assistant', content: text || null }; if (calls.length) { lastIds = calls.map((p, i) => p.functionCall.id || 'call_' + ti + '_' + i); m.tool_calls = calls.map((p, i) => ({ id: lastIds[i], type: 'function', function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args || {}) } })); } msgs.push(m); }
      else msgs.push({ role: 'user', content: text });
    });
    return { model, messages: msgs, tools: TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters || { type: 'object', properties: {} } } })), tool_choice: 'auto', temperature: 0.2 };
  }
  function fromOpenAI(j) {
    const ch = j.choices && j.choices[0]; const m = ch && ch.message; if (!m) return { candidates: [] };
    const parts = []; if (m.content) parts.push({ text: m.content });
    (m.tool_calls || []).forEach((tc) => { let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch (e) { /* leave empty */ } parts.push({ functionCall: { id: tc.id, name: tc.function.name, args } }); });
    return { candidates: [{ content: { role: 'model', parts }, finishReason: ch.finish_reason }] };
  }
  async function post(provider, model, body) {
    const key = App.state.ai.apiKey;
    if (provider === 'groq') {
      const payload = toOpenAI(body, model);
      if (key) return fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(payload) });
      return fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, model, body: payload }) });
    }
    if (key) return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) });
    return fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, model, body }) });
  }
  async function alternatives(provider, current, allowLite) {
    if (provider === 'groq') return GROQ_FALLBACKS.filter((m) => m !== current);
    const key = App.state.ai.apiKey; const r = key ? await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } }) : await fetch('/api/chat?list=1');
    if (!r.ok) return []; const j = await r.json();
    const all = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', '')).filter((n) => /flash/.test(n) && !/(image|tts|audio|live|embedding)/.test(n) && (allowLite || !/lite/.test(n)) && n !== current).sort().reverse();
    return all.filter((m) => !/preview|exp/.test(m)).concat(all.filter((m) => /preview|exp/.test(m)));
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  Chat.callModel = async function (body, onStep) {
    const provider = Chat.provider(); const sameAsServer = !App.state.ai.apiKey && provider === Chat.server.provider;
    let model = Chat._picked || App.state.ai.model || (sameAsServer && Chat.server.model) || DEFAULT_MODEL[provider];
    let r = await post(provider, model, body);
    if (r.status === 404 || r.status === 400) {
      const txt = await r.clone().text();
      if (r.status === 404 || /model.*(not found|not supported|not available|does not exist|decommissioned)/i.test(txt)) { for (const alt of (await alternatives(provider, model)).slice(0, 3)) { const r2 = await post(provider, alt, body); if (r2.ok || r2.status === 429) { r = r2; model = alt; Chat._picked = alt; break; } } }
    }
    let daily = false;
    if (r.status === 429) { const txt = await r.clone().text(); daily = /per day|per_day|perday|daily/i.test(txt);
      if (daily) { Chat._dailyOut = (Chat._dailyOut || []).concat(model); for (const alt of (await alternatives(provider, model, true)).filter((m) => !Chat._dailyOut.includes(m)).slice(0, 5)) { if (onStep) onStep(`today's free quota for ${model} is used up, trying ${alt}`); const r2 = await post(provider, alt, body); if (r2.ok) { r = r2; model = alt; Chat._picked = alt; daily = false; break; } if (r2.status === 429) Chat._dailyOut.push(alt); } } }
    for (let attempt = 0; attempt < 2 && r.status === 429 && !daily; attempt++) { const wait = Math.min(30, Math.max(5, parseFloat(r.headers.get('retry-after')) || 15)); if (onStep) onStep(`waiting ${Math.round(wait)}s for the model's rate limit`); await sleep(wait * 1000); r = await post(provider, model, body); }
    // Provider overloaded (HTTP 500/503/529): wait and retry, then fall back to another model.
    const busy = (st) => st === 503 || st === 500 || st === 529;
    for (let attempt = 0; attempt < 2 && busy(r.status); attempt++) { if (onStep) onStep('the model is busy, retrying'); await sleep(2000 * (attempt + 1)); r = await post(provider, model, body); }
    if (busy(r.status)) { for (const alt of (await alternatives(provider, model, true)).slice(0, 3)) { if (onStep) onStep('the model is busy, trying another model'); const r2 = await post(provider, alt, body); if (r2.ok) { r = r2; model = alt; Chat._picked = alt; break; } } }
    if (!r.ok) { let msg = ''; try { const j = await r.json(); msg = (j.error && (j.error.message || j.error)) || JSON.stringify(j); } catch (e) { msg = r.statusText; } const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg)); err.status = r.status; throw err; }
    const j = await r.json(); return provider === 'groq' ? fromOpenAI(j) : j;
  };

  /* ---------- agent loop ---------- */
  Chat.ask = async function (text, onStep) {
    Chat.pendingCards = []; const trace = [];
    Chat.contents.push({ role: 'user', parts: [{ text }] });
    const start = Chat.contents.length - 1;
    try {
      for (let i = 0; i < 10; i++) {
        const res = await Chat.callModel({ systemInstruction: { parts: [{ text: Chat.systemPrompt() }] }, contents: Chat.contents, tools: [{ functionDeclarations: TOOLS }], generationConfig: { temperature: 0.2 } }, onStep);
        const cand = res.candidates && res.candidates[0];
        if (!cand || !cand.content || !cand.content.parts || !cand.content.parts.length) { const why = (cand && cand.finishReason) || (res.promptFeedback && res.promptFeedback.blockReason) || 'empty response'; throw new Error('The model returned no answer (' + why + '). Try rephrasing.'); }
        Chat.contents.push(cand.content); // keep parts verbatim so thought signatures survive
        const calls = cand.content.parts.filter((p) => p.functionCall);
        if (!calls.length) { const out = cand.content.parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim(); return { text: out || '(no text returned)', trace, cards: Chat.pendingCards }; }
        const parts = calls.map((p) => { const fc = p.functionCall; const result = round(Chat.runTool(fc.name, fc.args || {})); trace.push({ tool: fc.name, args: fc.args || {}, result }); if (onStep) onStep(fc.name); const fr = { name: fc.name, response: { result } }; if (fc.id) fr.id = fc.id; return { functionResponse: fr }; });
        Chat.contents.push({ role: 'user', parts });
      }
      throw new Error('Stopped after too many tool steps. Try a narrower question.');
    } catch (e) { Chat.contents.length = start; throw e; }
  };

  /* ---------- UI ---------- */
  function md(src) {
    const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:]|$)/g, '$1<i>$2</i>');
    const lines = String(src).split('\n'); let out = '', i = 0;
    while (i < lines.length) {
      const l = lines[i];
      if (/^\s*\|.*\|\s*$/.test(l)) { const rows = []; while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]); const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()); const body = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r)); out += '<table>' + body.map((r, k) => '<tr>' + cells(r).map((c) => (k === 0 ? `<th class="l">${inline(c)}</th>` : `<td class="l">${inline(c)}</td>`)).join('') + '</tr>').join('') + '</table>'; continue; }
      if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) { const ord = /^\s*\d+[.)]\s+/.test(l); const items = []; while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, '')); out += `<${ord ? 'ol' : 'ul'}>` + items.map((x) => `<li>${inline(x)}</li>`).join('') + `</${ord ? 'ol' : 'ul'}>`; continue; }
      if (/^#{1,4}\s+/.test(l)) { out += `<p><b>${inline(l.replace(/^#{1,4}\s+/, ''))}</b></p>`; i++; continue; }
      if (!l.trim()) { i++; continue; }
      const para = []; while (i < lines.length && lines[i].trim() && !/^\s*\|.*\|\s*$/.test(lines[i]) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]) && !/^#{1,4}\s+/.test(lines[i])) para.push(lines[i++]); out += `<p>${inline(para.join(' '))}</p>`;
    }
    return out;
  }
  Chat.md = md;
  const log = () => $('#chatLog');
  function add(html, cls) { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; log().appendChild(d); log().scrollTop = log().scrollHeight; return d; }
  function traceHtml(trace) { if (!trace.length) return `<details class="trace"><summary>Data used: the live snapshot for ${esc(App.state.asOf)} (no extra lookups needed)</summary><div>The app recomputes this snapshot from the loaded data on every question: goals, totals, attendance and each campaign's numbers and rule verdict.</div></details>`; return `<details class="trace"><summary>Data used: ${trace.length} lookup${trace.length > 1 ? 's' : ''} (${esc([...new Set(trace.map((t) => t.tool))].join(', '))})</summary>${trace.map((t) => { const r = JSON.stringify(t.result); return `<div><b>${esc(t.tool)}</b> ${esc(JSON.stringify(t.args))}<pre>${esc(r.length > 1800 ? r.slice(0, 1800) + ' … (truncated in this view)' : r)}</pre></div>`; }).join('')}</details>`; }
  function cardHtml(p) {
    const done = p.state !== 'pending'; const foot = done ? `<span class="chip ${p.state === 'confirmed' ? 'good' : ''}">${p.state === 'confirmed' ? 'Confirmed and saved' : 'Dismissed'}</span>` : `<button class="btn primary small" data-act="prop-ok" data-id="${p.id}">Confirm</button>${p.kind === 'create' ? `<button class="btn small" data-act="prop-edit" data-id="${p.id}">Edit first</button>` : ''}<button class="btn small" data-act="prop-no" data-id="${p.id}">Dismiss</button>`;
    if (p.kind === 'update') return `<b>Proposed change to task</b><dl><dt>Task</dt><dd>${esc(p.title)}</dd>${Object.entries(p.patch).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}<dt>Why</dt><dd>${esc(p.reason)}</dd></dl><div class="row">${foot}</div>`;
    const t = p.task; return `<b>Proposed task</b><dl><dt>Title</dt><dd>${esc(t.title)}</dd><dt>Campaign</dt><dd>${esc(App.campName(t.campaign_id))}</dd><dt>Owner</dt><dd>${esc(t.owner || '–')}</dd><dt>Due</dt><dd>${esc(t.due || '–')}</dd><dt>Priority</dt><dd>${esc(t.priority)}</dd><dt>Evidence</dt><dd>${esc(t.note)}</dd></dl><div class="row">${foot}</div>`;
  }
  function renderCard(id) { const p = Chat.proposals[id]; let el = document.getElementById('card-' + id); if (!el) { el = add('', 'proposal'); el.id = 'card-' + id; } el.innerHTML = cardHtml(p); }
  function resolve(id, state, note) { const p = Chat.proposals[id]; if (!p || p.state !== 'pending') return; p.state = state; renderCard(id); Chat.contents.push({ role: 'user', parts: [{ text: `[App event, not typed by the user] Proposal ${id} (${p.kind === 'create' ? 'new task "' + p.task.title + '"' : 'update to task ' + p.task_id}) was ${state} by the user. ${note || ''}` }] }); Chat.contents.push({ role: 'model', parts: [{ text: 'Noted.' }] }); }

  Chat.send = async function (text) {
    text = (text || '').trim(); if (!text || Chat.busy) return; Chat.busy = true; $('#chatSugg').style.display = 'none';
    add(esc(text), 'msg user'); const wait = add('Looking at the data…', 'msg bot');
    try { const r = await Chat.ask(text, (tool) => (wait.textContent = (/^(waiting|the model)/.test(tool) ? tool[0].toUpperCase() + tool.slice(1) : 'Running ' + tool.replace(/_/g, ' ')) + '…')); wait.innerHTML = md(r.text) + traceHtml(r.trace); r.cards.forEach(renderCard); }
    catch (e) { wait.className = 'msg err'; const noKey = !App.state.ai.apiKey && !Chat.server.configured; wait.innerHTML = noKey ? 'The analyst is not connected to a model yet. Open <b>Settings</b> above and paste a Gemini key (Google AI Studio) or a Groq key (console.groq.com), or set <code>GEMINI_API_KEY</code> or <code>GROQ_API_KEY</code> on the server.' : (e.status === 429 && /per day|daily/i.test(e.message) ? quotaMsg(e.message) : esc(e.status === 429 || e.status === 413 ? 'The model\'s free-tier limit was hit. Wait a minute, ask a narrower question, or press Clear to shorten the conversation. ' : '')) + esc(e.status === 503 || e.status === 500 || e.status === 529 ? 'The model provider is overloaded right now. I retried and tried other models. Please ask again in a minute. ' : '') + esc(e.message); }
    Chat.busy = false; log().scrollTop = log().scrollHeight;
  };
  function quotaMsg(m) {
    const model = (m.match(/model: ([\w.\-\/]+)/) || [])[1], lim = (m.match(/limit: (\d+)/) || [])[1], w = (m.match(/retry in ([\dhms.]+)/i) || [])[1];
    const nice = w ? w.replace(/(\d+h)(\d+m).*/, '$1 $2').replace(/(\d+)\.\d+s/, '$1s') : '';
    return `<b>Today's free quota is used up.</b> The free tier allows ${lim ? esc(lim) : 'a limited number of'} requests per day${model ? ' for ' + esc(model) : ''}${nice ? ' and resets in about ' + esc(nice) : ''}. I also tried other models on this key. To continue now, open Settings and paste a different key (a Groq key works too), or use a key with billing turned on. The dashboard, planner and tasks are not affected.<br><span class="sub">Provider message: </span>`;
  }
  const SUGG = ['Did we hit our attendee goal, and why or why not?', 'Which campaign should get the next ₹20,000?', 'What changed in the last 14 days?', 'Propose tasks for the two biggest problems', 'How many unique people did we reach?'];
  Chat.refreshHeader = function () { const st = App.state; $('#chatSub').textContent = `Answers use the data as of ${st.asOf} · ${st.ai.apiKey ? 'your ' + Chat.provider() + ' key' : Chat.server.configured ? 'server key (' + Chat.server.provider + ')' : 'not connected'}`; };
  function welcome() { log().innerHTML = ''; add('<p>I answer from the data loaded in this app, as of the date you have selected. I show the lookups behind each answer, I can run what-if budget projections, and I can propose tasks that are saved only when you confirm.</p>', 'msg bot'); $('#chatSugg').style.display = 'flex'; $('#chatSugg').innerHTML = SUGG.map((s) => `<button data-act="sugg">${esc(s)}</button>`).join(''); }
  function settingsModal() {
    const ai = App.state.ai, p = ai.provider || '';
    $('#modal').innerHTML = `<div class="modal-bg" data-act="close-bg"><div class="modal"><h2>AI analyst settings</h2><div class="form" style="margin-top:12px">
      <label>Provider</label><select id="ai_provider"><option value="" ${p === '' ? 'selected' : ''}>Detect from the key</option><option value="gemini" ${p === 'gemini' ? 'selected' : ''}>Google Gemini</option><option value="groq" ${p === 'groq' ? 'selected' : ''}>Groq</option></select>
      <label>API key</label><input type="password" id="ai_key" value="${esc(ai.apiKey)}" placeholder="${Chat.server.configured ? 'A server key is set; leave blank to use it' : 'Gemini key, or Groq key starting with gsk_'}">
      <label>Model</label><input type="text" id="ai_model" value="${esc(ai.model)}" placeholder="Leave blank for the default (${esc(DEFAULT_MODEL[Chat.provider()])})"></div>
      <div class="note" style="margin-top:10px">A key entered here is stored only in this browser and sent directly to the provider. On a deployed copy, set GEMINI_API_KEY or GROQ_API_KEY as a server environment variable so visitors do not need a key.</div>
      <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="ai-save">Save</button></div></div></div>`;
  }
  Chat.onAction = function (a, el) {
    if (a === 'toggle-chat') { $('#chat').classList.toggle('closed'); if (!$('#chat').classList.contains('closed')) $('#chatInput').focus(); }
    else if (a === 'chat-send') { const i = $('#chatInput'); const v = i.value; i.value = ''; Chat.send(v); }
    else if (a === 'sugg') Chat.send(el.textContent);
    else if (a === 'ask') { App.closeModal(); $('#chat').classList.remove('closed'); Chat.send(el.dataset.q); }
    else if (a === 'chat-clear') { Chat.contents = []; Chat.proposals = {}; welcome(); }
    else if (a === 'chat-settings') settingsModal();
    else if (a === 'ai-save') { App.state.ai = { apiKey: $('#ai_key').value.trim(), model: $('#ai_model').value.trim(), provider: $('#ai_provider').value }; Chat._picked = null; App.save(); App.closeModal(); Chat.refreshHeader(); App.toast('Settings saved.'); }
    else if (a === 'prop-ok') { const p = Chat.proposals[el.dataset.id]; if (!p || p.state !== 'pending') return; if (p.kind === 'create') { const t = App.createTask(p.task); resolve(p.id, 'confirmed', t ? `Task created with id ${t.id}.` : ''); App.toast('Task created.'); } else { App.updateTask(p.task_id, p.patch); resolve(p.id, 'confirmed', 'Task updated.'); App.toast('Task updated.'); } }
    else if (a === 'prop-no') resolve(el.dataset.id, 'dismissed', 'No change was made.');
    else if (a === 'prop-edit') { const p = Chat.proposals[el.dataset.id]; if (!p || p.state !== 'pending') return; const title = prompt('Task title', p.task.title); if (title === null) return; const owner = prompt('Owner', p.task.owner); if (owner === null) return; const due = prompt('Due date (YYYY-MM-DD)', p.task.due); if (due === null) return; Object.assign(p.task, { title: title.trim() || p.task.title, owner: owner.trim(), due: validDate(due.trim()) || p.task.due }); renderCard(p.id); }
  };
  document.addEventListener('keydown', (e) => { if (e.target.id === 'chatInput' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); Chat.onAction('chat-send'); } });

  fetch('/api/chat').then((r) => (r.ok ? r.json() : null)).then((j) => { if (j && j.configured) { Chat.server = { configured: true, provider: j.provider || 'gemini', model: j.model || '' }; Chat.refreshHeader(); } }).catch(() => {});
  App.ready.then(() => { welcome(); Chat.refreshHeader(); });
})();
