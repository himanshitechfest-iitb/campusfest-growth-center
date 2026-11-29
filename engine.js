/* Growth Center metric engine.
   Pure functions over the raw source tables. Runs in the browser and in Node (tests).
   Every number in the dashboard, planner and chatbot comes from here. */
(function (root) {
  'use strict';
  const E = {};

  const ID_FIELD = { daily: 'activity_id', people: 'person_id', interactions: 'interaction_id', registrations: 'registration_id', history: 'history_id', checkins: 'event_id', campaigns: 'campaign_id' };
  const div = (a, b) => (b ? a / b : null);
  const sum = (arr, f) => arr.reduce((s, r) => s + (Number(f(r)) || 0), 0);
  const median = (xs) => { const v = xs.filter((x) => x != null && isFinite(x)).sort((a, b) => a - b); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  const dstr = (ts) => (ts ? String(ts).slice(0, 10) : null);
  const addDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const dayDiff = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
  const weekStart = (d) => { const t = new Date(d + 'T00:00:00Z'); const wd = (t.getUTCDay() + 6) % 7; t.setUTCDate(t.getUTCDate() - wd); return t.toISOString().slice(0, 10); };
  E.util = { div, sum, median, dstr, addDays, dayDiff, weekStart };

  function toObjects(t) {
    if (!t) return [];
    if (Array.isArray(t)) return t;
    return t.rows.map((r) => { const o = {}; t.cols.forEach((c, i) => (o[c] = r[i])); return o; });
  }

  /* prepare: columnar raw -> de-duplicated, indexed tables. extra = manual entries made in the app. */
  E.prepare = function (raw, extra) {
    extra = extra || {};
    const db = { dq: { duplicates_removed: {} } };
    for (const k of ['event', 'targets', 'campaigns', 'daily', 'people', 'interactions', 'registrations', 'history', 'checkins']) {
      let rows = toObjects(raw[k]);
      if (k === 'daily' && extra.daily) rows = rows.concat(extra.daily);
      if (k === 'targets' && extra.targets) rows = rows.concat(extra.targets);
      const idf = ID_FIELD[k];
      if (idf) {
        const seen = new Set(); const out = [];
        for (const r of rows) { if (seen.has(r[idf])) continue; seen.add(r[idf]); out.push(r); }
        if (out.length !== rows.length) db.dq.duplicates_removed[k] = rows.length - out.length;
        rows = out;
      }
      db[k] = rows;
    }
    db.event = db.event[0] || {};
    db.targets.sort((a, b) => (a.effective_at < b.effective_at ? -1 : 1));
    db.campById = {}; db.campaigns.forEach((c) => (db.campById[c.campaign_id] = c));
    db.personById = {}; db.people.forEach((p) => (db.personById[p.person_id] = p));
    db.histByReg = {};
    db.history.sort((a, b) => (a.effective_at === b.effective_at ? (a.history_id < b.history_id ? -1 : 1) : a.effective_at < b.effective_at ? -1 : 1));
    db.history.forEach((h) => (db.histByReg[h.registration_id] = db.histByReg[h.registration_id] || []).push(h));
    db.regByPerson = {}; db.registrations.forEach((r) => (db.regByPerson[r.person_id] = r));
    db.eventStart = dstr(db.event.event_starts_at); db.eventEnd = dstr(db.event.event_ends_at);
    db.minDate = dstr(db.event.history_start); db.maxDate = dstr(db.event.history_end);
    for (const d of db.daily) { const x = dstr(d.activity_date); if (x && (!db.maxDataDate || x > db.maxDataDate)) db.maxDataDate = x; }
    if (!db.maxDate || (db.maxDataDate && db.maxDataDate > db.maxDate)) db.maxDate = db.maxDataDate;
    return db;
  };

  const isExt = (db, pid) => { const p = db.personById[pid]; return !!p && p.person_type === 'external'; };

  function statusAt(db, regId, cut) {
    const h = db.histByReg[regId]; if (!h) return 'no_status';
    let s = null; for (const v of h) { if (v.effective_at <= cut) s = v.status; else break; }
    return s || 'no_status';
  }
  E.statusAt = statusAt;

  /* Verified external attendees as of cut: distinct external person with >=1 admitted+verified check-in. */
  function attendeeSet(db, cut) {
    const s = new Map();
    for (const c of db.checkins) {
      if (c.occurred_at > cut) continue;
      if (c.result !== 'admitted' || c.verification !== 'verified') continue;
      if (!isExt(db, c.person_id)) continue;
      const d = dstr(c.occurred_at); if (!s.has(c.person_id)) s.set(c.person_id, new Set()); s.get(c.person_id).add(d);
    }
    return s;
  }

  E.snapshot = function (db, asOf, assumptions) {
    asOf = asOf || db.maxDate; assumptions = assumptions || {};
    const cut = asOf + 'T23:59:59';
    const defShow = assumptions.defaultShowRate != null ? assumptions.defaultShowRate : 0.75;
    const showAss = assumptions.showRate || {};
    let target = null; for (const t of db.targets) if (t.effective_at <= cut) target = t;
    const att = attendeeSet(db, cut);
    const phase = asOf < db.eventStart ? 'pre_event' : asOf < db.eventEnd ? 'during_event' : 'post_event';
    const mk = () => ({ impressions: 0, clicks: 0, reported_reach_sum: 0, sessions: 0, form_starts: 0, spend: 0, identified: 0, registrations: 0, confirmed: 0, cancelled: 0, waitlisted: 0, interested: 0, no_status: 0, intent: 0, attended: 0, attended_confirmed: 0, regs_last14: 0, regs_prev14: 0, spend_last14: 0 });
    const per = {}; db.campaigns.forEach((c) => (per[c.campaign_id] = mk()));
    const un = mk(); // rows with no/unknown campaign
    const slot = (cid) => per[cid] || un;
    const d14 = addDays(asOf, -13), d28 = addDays(asOf, -27);
    for (const r of db.daily) {
      const d = dstr(r.activity_date); if (d > asOf) continue; const s = slot(r.campaign_id);
      s.impressions += +r.impressions || 0; s.clicks += +r.clicks || 0; s.reported_reach_sum += +r.reported_reach || 0;
      s.sessions += +r.landing_page_sessions || 0; s.form_starts += +r.registration_starts || 0; s.spend += +r.marketing_spend_inr || 0;
      if (d >= d14) s.spend_last14 += +r.marketing_spend_inr || 0;
    }
    let identifiedExt = 0; const excluded = { internal: 0, staff: 0, test: 0 };
    for (const p of db.people) {
      if (p.first_seen_at > cut) continue;
      if (p.person_type !== 'external') { excluded[p.person_type] = (excluded[p.person_type] || 0) + 1; continue; }
      identifiedExt++; if (p.first_campaign_id) slot(p.first_campaign_id).identified++; else un.identified++;
    }
    const intentSet = new Set(); for (const i of db.interactions) if (i.event_type === 'brochure_download' && i.occurred_at <= cut) intentSet.add(i.person_id);
    const regPersons = new Set(); let nonExtRegs = 0;
    for (const r of db.registrations) {
      if (r.registered_at > cut) continue;
      if (!isExt(db, r.person_id)) { nonExtRegs++; continue; }
      regPersons.add(r.person_id);
      const s = slot(r.campaign_id); s.registrations++; if (intentSet.has(r.person_id)) s.intent++;
      const st = statusAt(db, r.registration_id, cut); s[st] = (s[st] || 0) + 1;
      const d = dstr(r.registered_at); if (d >= d14) s.regs_last14++; else if (d >= d28) s.regs_prev14++;
      if (att.has(r.person_id)) { s.attended++; if (st === 'confirmed') s.attended_confirmed++; }
    }
    let walkins = 0; const byDay = {}; let bothDays = 0;
    att.forEach((days, pid) => { if (!regPersons.has(pid)) walkins++; days.forEach((d) => (byDay[d] = (byDay[d] || 0) + 1)); if (days.size > 1) bothDays++; });
    // check-in quality
    const ck = { events: 0, admitted_verified: 0, denied: 0, pending_unverified: 0, non_external_events: 0, manual: 0 };
    for (const c of db.checkins) { if (c.occurred_at > cut) continue; ck.events++; if (c.result === 'admitted' && c.verification === 'verified') ck.admitted_verified++; if (c.result === 'denied') ck.denied++; if (c.result === 'pending' || c.verification === 'unverified') ck.pending_unverified++; if (!isExt(db, c.person_id)) ck.non_external_events++; if (c.source === 'manual') ck.manual++; }

    const daysToEvent = Math.max(0, dayDiff(asOf, db.eventStart));
    const rates = (s, cid) => {
      const show = showAss[cid] != null ? showAss[cid] : defShow;
      const o = Object.assign({}, s);
      o.ctr = div(s.clicks, s.impressions); o.click_to_session = div(s.sessions, s.clicks); o.session_to_form_start = div(s.form_starts, s.sessions);
      o.identified_to_registered = div(s.registrations, s.identified); o.confirm_rate = div(s.confirmed, s.registrations);
      o.intent_rate = div(s.intent, s.registrations); o.cancel_rate = div(s.cancelled, s.registrations); o.waitlist_rate = div(s.waitlisted, s.registrations);
      o.show_rate_of_registered = phase === 'pre_event' ? null : div(s.attended, s.registrations);
      o.show_rate_of_confirmed = phase === 'pre_event' ? null : div(s.attended_confirmed, s.confirmed);
      o.cost_per_registration = div(s.spend, s.registrations); o.cost_per_confirmed = div(s.spend, s.confirmed);
      o.cost_per_attendee = phase === 'pre_event' ? null : div(s.spend, s.attended);
      o.assumed_show_rate = show;
      const runRate = s.regs_last14 / 14;
      o.reg_run_rate_per_day = runRate; o.reg_trend_14d = div(s.regs_last14 - s.regs_prev14, s.regs_prev14);
      o.projected_registrations = phase === 'pre_event' ? Math.round(s.registrations + runRate * daysToEvent) : s.registrations;
      const cr = o.confirm_rate != null ? o.confirm_rate : 0.85;
      o.projected_attendees = phase === 'post_event' ? s.attended : Math.round(o.projected_registrations * cr * show);
      o.cost_per_expected_attendee = phase === 'post_event' ? o.cost_per_attendee : div(s.spend, s.confirmed * show);
      return o;
    };
    const campaigns = db.campaigns.map((c) => Object.assign({ campaign_id: c.campaign_id, campaign_name: c.campaign_name, channel: c.channel, owner_name: c.owner_name, started: dstr(c.planned_start_at) <= asOf }, rates(per[c.campaign_id], c.campaign_id)));
    const tot = mk(); for (const k of Object.keys(tot)) tot[k] = sum(campaigns, (c) => c[k]) + (un[k] || 0);
    const totals = rates(tot, '_all');
    totals.projected_registrations = sum(campaigns, (c) => c.projected_registrations);
    const assumedWalkins = assumptions.walkins != null ? assumptions.walkins : 0;
    totals.unique_external_attendees = att.size; totals.walk_in_attendees = walkins; totals.registered_attendees = att.size - walkins;
    totals.projected_attendees = phase === 'post_event' ? att.size : sum(campaigns, (c) => c.projected_attendees) + (phase === 'pre_event' ? assumedWalkins : walkins);
    totals.identified_external = identifiedExt; totals.registered_external = regPersons.size;
    totals.cost_per_attendee_all = phase === 'pre_event' ? null : div(tot.spend, att.size);
    const tg = target || {};
    const pace = (actual, goal) => ({ actual, goal: goal || null, pct: div(actual, goal), gap: goal ? actual - goal : null });
    return {
      as_of: asOf, phase, days_to_event: daysToEvent, event_start: db.eventStart, event_end: db.eventEnd,
      target_version: tg.target_version || null, target_effective_at: tg.effective_at || null,
      goals: {
        identified: pace(identifiedExt, tg.identified_external_people_goal), registrations: pace(regPersons.size, tg.registration_goal),
        attendees: pace(att.size, tg.unique_external_visitors_goal), budget: pace(tot.spend, tg.marketing_budget_inr),
        projected_attendees_vs_goal: pace(totals.projected_attendees, tg.unique_external_visitors_goal),
      },
      totals, campaigns, unattributed: rates(un, '_un'),
      attendance: { unique_external_attendees: att.size, by_day: byDay, attended_both_days: bothDays, walk_ins_without_registration: walkins },
      data_quality: { duplicates_removed: db.dq.duplicates_removed, non_external_people_excluded: excluded, non_external_registrations_excluded: nonExtRegs, checkins: ck },
      assumptions: { default_show_rate: defShow, show_rate_overrides: showAss, assumed_walkins: assumedWalkins, note: 'Before the event, projected attendees = projected registrations x current confirm rate x ASSUMED show rate. Show rate is a planning assumption until check-ins exist.' },
    };
  };

  /* Scale / fix / stop rules. Thresholds are editable in the app. */
  E.defaultThresholds = { minRegs: 30, scaleCostRatio: 0.85, stopCostRatio: 1.75, bottleneckRatio: 0.75, cancelRateMax: 0.08, budgetPaceWarn: 1.15 };
  const STEPS = [['click_to_session', 'click → landing session'], ['session_to_form_start', 'landing session → form start'], ['identified_to_registered', 'identified → registered'], ['intent_rate', 'registrants who downloaded the brochure (intent proxy)'], ['confirm_rate', 'registered → confirmed'], ['show_rate_of_confirmed', 'confirmed → attended']];
  E.diagnose = function (snap, th) {
    th = Object.assign({}, E.defaultThresholds, th || {});
    const live = snap.campaigns.filter((c) => c.registrations > 0);
    const blended = snap.totals.cost_per_expected_attendee;
    const qKey = snap.phase === 'pre_event' ? 'confirm_rate' : 'show_rate_of_registered';
    const blendedQ = snap.totals[qKey];
    const med = {}; STEPS.forEach(([k]) => (med[k] = median(live.map((c) => c[k]))));
    return snap.campaigns.map((c) => {
      const r = { campaign_id: c.campaign_id, campaign_name: c.campaign_name, verdict: 'HOLD', reasons: [], bottlenecks: [], evidence: {} };
      const ratio = div(c.cost_per_expected_attendee, blended);
      r.evidence = { cost_per_expected_attendee: c.cost_per_expected_attendee, blended_cost_per_expected_attendee: blended, cost_ratio_vs_blended: ratio, quality_metric: qKey, quality: c[qKey], blended_quality: blendedQ, registrations: c.registrations, basis: snap.phase === 'post_event' ? 'actual verified attendance' : 'confirmed registrations x assumed show rate (assumption)' };
      STEPS.forEach(([k, label]) => { if (c[k] != null && med[k] != null && c[k] < th.bottleneckRatio * med[k]) r.bottlenecks.push({ step: label, value: c[k], median_of_campaigns: med[k] }); });
      if (c.cancel_rate != null && c.cancel_rate > th.cancelRateMax) r.bottlenecks.push({ step: 'cancellations', value: c.cancel_rate, threshold: th.cancelRateMax });
      if (c.registrations < th.minRegs) { r.verdict = 'INSUFFICIENT DATA'; r.reasons.push(`Only ${c.registrations} registrations (< ${th.minRegs}); too few to judge.`); return r; }
      if (ratio != null && ratio >= th.stopCostRatio) { r.verdict = 'STOP / CUT'; r.reasons.push(`Cost per expected attendee is ${ratio.toFixed(2)}x the blended figure (stop threshold ${th.stopCostRatio}x).`); }
      else if (ratio != null && ratio <= th.scaleCostRatio && (c[qKey] == null || blendedQ == null || c[qKey] >= blendedQ)) { r.verdict = 'SCALE'; r.reasons.push(`Cost per expected attendee is ${ratio.toFixed(2)}x blended (scale threshold ${th.scaleCostRatio}x) and ${qKey.replace(/_/g, ' ')} is at or above blended.`); }
      else if (r.bottlenecks.length) { r.verdict = 'FIX'; r.reasons.push('Unit cost is acceptable but a funnel step is well below the campaign median.'); }
      else r.reasons.push('Within normal range on cost and quality.');
      if (r.bottlenecks.length && r.verdict !== 'FIX') r.reasons.push('Also has a funnel bottleneck: ' + r.bottlenecks.map((b) => b.step).join(', ') + '.');
      return r;
    });
  };

  /* Time series of a metric, optionally for one campaign. */
  E.SERIES = ['spend', 'impressions', 'clicks', 'sessions', 'form_starts', 'identified', 'registrations', 'attendees'];
  E.timeseries = function (db, o) {
    const to = o.to || db.maxDate, from = o.from || db.minDate, cid = o.campaign_id || null, gran = o.granularity || 'week';
    const b = {}; const key = (d) => (gran === 'day' ? d : gran === 'month' ? d.slice(0, 7) : weekStart(d));
    const add = (d, v) => { if (!d || d < from || d > to) return; const k = key(d); b[k] = (b[k] || 0) + v; };
    const m = o.metric;
    const dm = { spend: 'marketing_spend_inr', impressions: 'impressions', clicks: 'clicks', sessions: 'landing_page_sessions', form_starts: 'registration_starts' }[m];
    if (dm) db.daily.forEach((r) => { if (!cid || r.campaign_id === cid) add(dstr(r.activity_date), +r[dm] || 0); });
    else if (m === 'identified') db.people.forEach((p) => { if (p.person_type === 'external' && (!cid || p.first_campaign_id === cid)) add(dstr(p.first_seen_at), 1); });
    else if (m === 'registrations') db.registrations.forEach((r) => { if (isExt(db, r.person_id) && (!cid || r.campaign_id === cid)) add(dstr(r.registered_at), 1); });
    else if (m === 'attendees') { const first = {}; db.checkins.forEach((c) => { if (c.result === 'admitted' && c.verification === 'verified' && isExt(db, c.person_id)) { const reg = db.regByPerson[c.person_id]; if (cid && (!reg || reg.campaign_id !== cid)) return; if (!first[c.person_id] || c.occurred_at < first[c.person_id]) first[c.person_id] = c.occurred_at; } }); Object.values(first).forEach((t) => add(dstr(t), 1)); }
    else return { error: 'Unknown metric. Available: ' + E.SERIES.join(', ') };
    const points = Object.keys(b).sort().map((k) => ({ period: k, value: b[k] }));
    return { metric: m, campaign_id: cid, granularity: gran, from, to, points, total: sum(points, (p) => p.value), note: m === 'attendees' ? 'Distinct external people by first verified admission date.' : undefined };
  };

  /* Generic record query for questions the fixed metrics do not cover. Always respects the as-of date. */
  E.views = function (db, asOf, tasks) {
    const cut = asOf + 'T23:59:59'; const att = attendeeSet(db, cut); const cn = (id) => (db.campById[id] ? db.campById[id].campaign_name : null);
    const ptype = (id) => (db.personById[id] ? db.personById[id].person_type : 'unknown');
    const d1 = db.eventStart, d2 = db.eventEnd;
    return {
      people: () => db.people.filter((p) => p.first_seen_at <= cut).map((p) => { const r = db.regByPerson[p.person_id]; const reg = r && r.registered_at <= cut; return { person_id: p.person_id, person_name: p.person_name, person_type: p.person_type, first_seen_date: dstr(p.first_seen_at), first_seen_week: weekStart(dstr(p.first_seen_at)), first_touch_source: p.first_touch_source, first_campaign_id: p.first_campaign_id, first_campaign_name: cn(p.first_campaign_id), registered: !!reg, registration_status: reg ? statusAt(db, r.registration_id, cut) : null, attended: att.has(p.person_id), attended_day1: att.has(p.person_id) && att.get(p.person_id).has(d1), attended_day2: att.has(p.person_id) && att.get(p.person_id).has(d2) }; }),
      registrations: () => db.registrations.filter((r) => r.registered_at <= cut).map((r) => ({ registration_id: r.registration_id, person_id: r.person_id, person_type: ptype(r.person_id), campaign_id: r.campaign_id, campaign_name: cn(r.campaign_id), registered_date: dstr(r.registered_at), registered_week: weekStart(dstr(r.registered_at)), registered_month: dstr(r.registered_at).slice(0, 7), days_before_event: dayDiff(dstr(r.registered_at), d1), status: statusAt(db, r.registration_id, cut), status_versions: (db.histByReg[r.registration_id] || []).filter((h) => h.effective_at <= cut).length, attended: att.has(r.person_id), attended_day1: att.has(r.person_id) && att.get(r.person_id).has(d1), attended_day2: att.has(r.person_id) && att.get(r.person_id).has(d2) })),
      registration_history: () => db.history.filter((h) => h.effective_at <= cut).map((h) => ({ history_id: h.history_id, registration_id: h.registration_id, person_id: h.person_id, campaign_id: h.campaign_id, campaign_name: cn(h.campaign_id), status: h.status, effective_date: dstr(h.effective_at), effective_week: weekStart(dstr(h.effective_at)) })),
      checkins: () => db.checkins.filter((c) => c.occurred_at <= cut).map((c) => ({ event_id: c.event_id, person_id: c.person_id, person_type: ptype(c.person_id), registration_id: c.registration_id, has_registration: !!c.registration_id, campaign_id: c.campaign_id, campaign_name: cn(c.campaign_id), result: c.result, verification: c.verification, source: c.source, date: dstr(c.occurred_at), hour: +String(c.occurred_at).slice(11, 13) })),
      interactions: () => db.interactions.filter((i) => i.occurred_at <= cut).map((i) => ({ interaction_id: i.interaction_id, person_id: i.person_id, person_type: ptype(i.person_id), campaign_id: i.campaign_id, campaign_name: cn(i.campaign_id), event_type: i.event_type, date: dstr(i.occurred_at), week: weekStart(dstr(i.occurred_at)), person_registered: !!(db.regByPerson[i.person_id] && db.regByPerson[i.person_id].registered_at <= cut), person_attended: att.has(i.person_id) })),
      daily_marketing: () => db.daily.filter((r) => dstr(r.activity_date) <= asOf).map((r) => ({ activity_id: r.activity_id, campaign_id: r.campaign_id, campaign_name: cn(r.campaign_id), date: dstr(r.activity_date), week: weekStart(dstr(r.activity_date)), month: dstr(r.activity_date).slice(0, 7), platform: r.platform, impressions: +r.impressions || 0, clicks: +r.clicks || 0, reported_reach: +r.reported_reach || 0, landing_page_sessions: +r.landing_page_sessions || 0, registration_starts: +r.registration_starts || 0, marketing_spend_inr: +r.marketing_spend_inr || 0 })),
      campaigns: () => db.campaigns.map((c) => Object.assign({}, c)),
      targets: () => db.targets.map((t) => Object.assign({}, t)),
      tasks: () => (tasks || []).map((t) => Object.assign({}, t)),
    };
  };
  const OPS = { '=': (a, b) => String(a) === String(b), '!=': (a, b) => String(a) !== String(b), '>': (a, b) => a > b, '>=': (a, b) => a >= b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, in: (a, b) => (Array.isArray(b) ? b : String(b).split(',')).map(String).includes(String(a)), contains: (a, b) => String(a || '').toLowerCase().includes(String(b).toLowerCase()) };
  E.query = function (db, asOf, q, tasks) {
    const views = E.views(db, asOf, tasks); const maker = views[q.table];
    if (!maker) return { error: `Unknown table "${q.table}". Available: ${Object.keys(views).join(', ')}` };
    let rows = maker(); const fields = rows.length ? Object.keys(rows[0]) : [];
    const coerce = (v, sample) => (typeof sample === 'number' ? Number(v) : typeof sample === 'boolean' ? (v === true || v === 'true') : v);
    for (const f of q.filters || []) {
      if (rows.length && !(f.field in rows[0])) return { error: `Field "${f.field}" does not exist in ${q.table}. Fields: ${fields.join(', ')}` };
      const op = OPS[f.op || '=']; if (!op) return { error: `Unknown operator ${f.op}` };
      rows = rows.filter((r) => { const s = r[f.field]; const v = f.op === 'in' || f.op === 'contains' ? f.value : coerce(f.value, s); return op(typeof s === 'boolean' && (f.op || '=') === '=' ? s : s, typeof s === 'boolean' ? v : v); });
    }
    const gb = q.group_by || []; for (const g of gb) if (rows.length && !(g in rows[0])) return { error: `Field "${g}" does not exist in ${q.table}. Fields: ${fields.join(', ')}` };
    const metrics = q.metrics && q.metrics.length ? q.metrics : [{ op: 'count' }];
    const groups = new Map();
    for (const r of rows) { const k = gb.map((g) => r[g]).join('\u0001'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    if (!gb.length && !groups.size) groups.set('', []);
    const out = [];
    for (const [, rs] of groups) {
      const o = {}; gb.forEach((g) => (o[g] = rs[0][g]));
      for (const m of metrics) {
        const name = m.op + (m.field ? '_' + m.field : '');
        if (m.field && rs.length && !(m.field in rs[0])) return { error: `Field "${m.field}" does not exist in ${q.table}. Fields: ${fields.join(', ')}` };
        const vals = m.field ? rs.map((r) => r[m.field]) : [];
        if (m.op === 'count') o[name] = rs.length;
        else if (m.op === 'count_distinct') o[name] = new Set(vals).size;
        else if (m.op === 'sum') o[name] = vals.reduce((s, v) => s + (Number(v) || 0), 0);
        else if (m.op === 'avg' || m.op === 'share_true') o[name] = vals.length ? vals.reduce((s, v) => s + (v === true ? 1 : Number(v) || 0), 0) / vals.length : null;
        else if (m.op === 'min') o[name] = vals.reduce((a, v) => (a == null || v < a ? v : a), null);
        else if (m.op === 'max') o[name] = vals.reduce((a, v) => (a == null || v > a ? v : a), null);
        else return { error: `Unknown metric op ${m.op}. Use count, count_distinct, sum, avg, share_true, min, max.` };
      }
      out.push(o);
    }
    if (q.sort_by && out.length && q.sort_by in out[0]) out.sort((a, b) => (a[q.sort_by] < b[q.sort_by] ? -1 : a[q.sort_by] > b[q.sort_by] ? 1 : 0) * (q.sort_desc ? -1 : 1));
    const limit = Math.min(q.limit || 60, 200);
    return { table: q.table, as_of: asOf, rows_matched: rows.length, groups: out.length, truncated: out.length > limit, result: out.slice(0, limit), fields_available: fields };
  };

  /* Planner: project next year's attendance from this dataset's unit economics plus explicit assumptions. */
  E.defaultPlan = function (db) {
    const base = E.snapshot(db, db.maxDate);
    const budgets = {}; base.campaigns.forEach((c) => (budgets[c.campaign_id] = Math.round(c.spend / 1000) * 1000));
    return { budgets, showUpliftPts: {}, regUpliftPct: {}, marginalCostMult: 1.6, waitlistRelease: false, friendRate: 0, walkins: base.attendance.walk_ins_without_registration, otherCost: 0 };
  };
  E.plan = function (db, p) {
    const base = E.snapshot(db, db.maxDate); const d = E.defaultPlan(db);
    p = Object.assign({}, d, p || {}); p.budgets = Object.assign({}, d.budgets, p.budgets || {}); p.showUpliftPts = p.showUpliftPts || {}; p.regUpliftPct = p.regUpliftPct || {};
    const rows = base.campaigns.map((c) => {
      const b = +p.budgets[c.campaign_id] || 0; const cpr = c.cost_per_registration; const baseShow = c.show_rate_of_registered || 0;
      let regs;
      if (b <= c.spend) regs = c.spend ? c.registrations * (b / c.spend) : c.registrations;
      else regs = c.registrations + (b - c.spend) / (cpr * p.marginalCostMult);
      regs *= 1 + (+p.regUpliftPct[c.campaign_id] || 0) / 100;
      const show = Math.min(0.95, baseShow + (+p.showUpliftPts[c.campaign_id] || 0) / 100);
      const wl = p.waitlistRelease ? regs * (c.waitlist_rate || 0) * (c.show_rate_of_confirmed || 0) : 0;
      const attendees = regs * show + wl;
      return { campaign_id: c.campaign_id, campaign_name: c.campaign_name, base_spend: c.spend, base_registrations: c.registrations, base_attendees: c.attended, base_cost_per_registration: cpr, base_show_rate: baseShow, planned_budget: b, planned_show_rate: show, projected_registrations: Math.round(regs), projected_attendees: Math.round(attendees), waitlist_release_attendees: Math.round(wl), projected_cost_per_attendee: div(b, attendees) };
    });
    const regAtt = sum(rows, (r) => r.projected_attendees);
    const day1Share = div(base.attendance.by_day[base.event_start] || 0, base.attendance.unique_external_attendees) || 0;
    const friends = Math.round((regAtt + (+p.walkins || 0)) * day1Share * (+p.friendRate || 0));
    const total = regAtt + (+p.walkins || 0) + friends; const budget = sum(rows, (r) => r.planned_budget) + (+p.otherCost || 0);
    return {
      campaigns: rows, totals: { budget, projected_registrations: sum(rows, (r) => r.projected_registrations), registered_attendees: regAtt, walk_ins: +p.walkins || 0, day2_friend_attendees: friends, projected_attendees: total, cost_per_attendee: div(budget, total) },
      baseline: { attendees: base.attendance.unique_external_attendees, spend: base.totals.spend, cost_per_attendee: base.totals.cost_per_attendee_all, day1_share: day1Share },
      delta_vs_baseline: { attendees: total - base.attendance.unique_external_attendees, pct: div(total - base.attendance.unique_external_attendees, base.attendance.unique_external_attendees) },
      inputs: p,
      assumptions: ['Cutting a budget below the historical spend reduces registrations proportionally.', `Each rupee above the historical spend buys registrations at ${p.marginalCostMult}x the historical cost per registration (diminishing returns; assumption, not observed).`, 'Registration uplift % multiplies registrations at the same spend (a conversion-rate improvement; assumption until tested).', 'Show rate = historical registered-to-attended rate for that campaign plus any uplift you enter (uplift is an assumption until tested).', 'Waitlist release assumes waitlisted registrants would attend at the confirmed show rate.', 'Day-2 friend rate applies to day-1 attendees; it is an assumption.'],
    };
  };

  E.DICTIONARY = {
    definitions: {
      unique_external_attendees: 'Distinct person_id with person_type = external and at least one check-in with result = admitted AND verification = verified. Duplicate event_ids counted once. Denied, pending, unverified, internal, staff and test records excluded.',
      registrations: 'Distinct external people with a registration created on or before the as-of date. Campaign = the registration\'s recorded acquisition source (campaign_id).',
      identified: 'Distinct external people first seen on or before the as-of date, attributed to first_campaign_id.',
      status: 'Latest registration-history version effective on or before the as-of date (interested, confirmed, cancelled, waitlisted).',
      spend: 'Sum of net posted marketing ledger amounts up to the as-of date. Negative rows are vendor credits. Duplicate activity_ids counted once.',
      intent_rate: 'Share of registered external people who downloaded the brochure on or before the as-of date. Used as a pre-event intent proxy; it correlates with show-up in this dataset but is not proof of cause.',
      show_rate_of_registered: 'Registered external people who attended / registered external people. Only meaningful once check-ins exist.',
      cost_per_attendee: 'Campaign spend / registered attendees attributed to that campaign. Walk-ins have no campaign.',
      impressions_clicks_sessions_form_starts: 'Anonymous event counts, not people. reported_reach summed across days is NOT unique reach.',
    },
    cannot_answer: ['Unique or de-duplicated reach across days or campaigns (identity overlap is not supplied).', 'Causal or incremental impact of any campaign, email or sponsor activation (attribution is a recorded source relationship only).', 'Demographics: age, gender, college, city, course of any person.', 'Ticket price, ticket revenue, sponsor revenue or profit.', 'Which individual ambassador, creator or post drove a registration.', 'Reasons for cancellation or no-show.', 'Venue capacity.', 'Anything after the last date in the data or about other years.', 'Multi-touch attribution (only first campaign and registration campaign are recorded).'],
    caveats: ['Before the event there are no check-ins, so attendance is a projection built on an assumed show rate.', 'Correlation between an engagement action and attendance does not prove the action caused attendance.', 'Planner outputs are projections from stated assumptions, not observed results.'],
  };

  E.PRESETS = {
    actual_2025: { label: '2025 actual (baseline)', plan: {} },
    base_2026: { label: '2026 base case', plan: { budgets: { C01: 80000, C02: 30000, C03: 12000, C04: 60000, C05: 50000, C06: 14000, C07: 24000 }, showUpliftPts: { C02: 10, C03: 10 }, regUpliftPct: {}, marginalCostMult: 1.6, waitlistRelease: true, friendRate: 0.05, walkins: 125, otherCost: 30000 } },
    stretch_2026: { label: '2026 stretch case', plan: { budgets: { C01: 80000, C02: 30000, C03: 12000, C04: 60000, C05: 50000, C06: 14000, C07: 24000 }, showUpliftPts: { C01: 5, C02: 20, C03: 20, C04: 3, C05: 5, C06: 5, C07: 5 }, regUpliftPct: { C04: 30, C05: 20 }, marginalCostMult: 1.3, waitlistRelease: true, friendRate: 0.12, walkins: 200, otherCost: 30000 } },
  };

  root.Engine = E;
  if (typeof module !== 'undefined' && module.exports) module.exports = E;
})(typeof window !== 'undefined' ? window : globalThis);
