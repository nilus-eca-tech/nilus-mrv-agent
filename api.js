/* Dual backend: Express+SQLite when /api/config answers, else browser-local (localStorage). */
(function () {
  'use strict';
  var C = window.NilusCore, mode = 'local', cfg = { default_reviewer: C.DEFAULT_REVIEWER, live_imagery: false, pin_required: false };
  var KEY = 'nilus_mrv_runs_v1';
  var memory = null;
  function load() {
    if (memory) return memory;
    try { memory = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { memory = {}; }
    return memory;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(load())); } catch (e) { /* storage full/blocked: keep in memory */ } }
  function http(method, url, body) {
    return fetch(url, { method: method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error('http'); e.payload = j; throw e; } return j; }); });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function rid() { return 'run_' + Math.random().toString(16).slice(2, 12); }

  var API = {
    get mode() { return mode; }, get config() { return cfg; },
    init: function () {
      var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 2500);
      return fetch('api/config', { signal: ctl.signal }).then(function (r) { clearTimeout(t); if (!r.ok) throw 0; return r.json(); })
        .then(function (j) { if (!j || j.mode !== 'server') throw 0; mode = 'server'; cfg = j; })
        .catch(function () { mode = 'local'; clearTimeout(t); });
    },
    presets: function () { return Promise.resolve(C.getPresets()); },
    startRun: function (body) {
      if (mode === 'server') return http('POST', 'api/runs', body);
      var v = C.validateInput(body);
      if (!v.ok) { var e = new Error('v'); e.payload = { errors: v.errors }; return Promise.reject(e); }
      var id = rid(), runs = load();
      runs[id] = { id: id, created_at: new Date().toISOString(), plot_name: v.input.plot.name, input: v.input, status: 'running', events: [], result: null, review: null, data_mode: null, confidence: null, abstained: false };
      save();
      var run = runs[id], pace = v.input.options.pace === 'fast' ? 0.15 : 1;
      C.runAgent(v.input, {
        emit: function (ev) { run.events.push({ id: run.events.length + 1, ts: new Date().toISOString(), step: ev.step, kind: ev.kind, en: ev.en, ar: ev.ar, data: ev.data }); save(); },
        sleep: function (ms) { return sleep(ms); },
        imagery: function (plot, geo, opts) {
          return Promise.resolve({ mode: 'synthetic', scenes: C.generateSyntheticScenes(Object.assign({}, plot, { mixedFraction: geo.mixedFraction }), opts),
            notes: [{ en: 'Browser-only demo mode: using SYNTHETIC demo data (labelled).', ar: 'وضع العرض داخل المتصفح: استخدام بيانات اصطناعية تجريبية (موسومة).' }] });
        }
      }).then(function (r) {
        run.result = r.result; run.data_mode = r.result.data_mode; run.confidence = r.result.confidence.score; run.abstained = r.result.confidence.abstain; run.status = 'awaiting_review'; save();
      }).catch(function (err) {
        run.status = 'failed'; run.error = String(err && err.message || err); run.events.push({ id: run.events.length + 1, ts: new Date().toISOString(), step: 0, kind: 'error', en: 'Agent error: ' + run.error, ar: 'خطأ في الوكيل: ' + run.error }); save();
      });
      return Promise.resolve({ id: id });
    },
    getRun: function (id, after) {
      if (mode === 'server') return http('GET', 'api/runs/' + encodeURIComponent(id) + '?after=' + (after || 0));
      var r = load()[id];
      if (!r) return Promise.reject(new Error('nf'));
      var c = JSON.parse(JSON.stringify(r)); c.events = c.events.filter(function (e) { return !after || e.id > after; });
      return Promise.resolve(c);
    },
    review: function (id, payload) {
      if (mode === 'server') return http('POST', 'api/runs/' + encodeURIComponent(id) + '/review', payload);
      var run = load()[id];
      if (!run) return Promise.reject(new Error('nf'));
      var r = C.applyReview(run, payload);
      if (!r.ok) { var e = new Error('v'); e.payload = { errors: r.errors }; return Promise.reject(e); }
      run.review = r.review; run.status = 'reviewed';
      r.events.forEach(function (ev) { run.events.push({ id: run.events.length + 1, ts: new Date().toISOString(), step: ev.step, kind: ev.kind, en: ev.en, ar: ev.ar, data: ev.data }); });
      save(); return Promise.resolve({ ok: true, review: r.review });
    },
    list: function () {
      if (mode === 'server') return http('GET', 'api/runs?limit=500');
      var runs = load();
      return Promise.resolve(Object.keys(runs).map(function (k) { var r = runs[k]; return {
        id: r.id, created_at: r.created_at, plot_name: r.plot_name, data_mode: r.data_mode, status: r.status, confidence: r.confidence, abstained: r.abstained,
        review_decision: r.review && r.review.decision, reviewer: r.review && r.review.reviewer, reviewed_at: r.review && r.review.reviewed_at, override_abstention: r.review && r.review.override_of_abstention }; })
        .sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; }));
    },
    dossierHtml: function (id, lang) { // local mode builds client-side
      return API.getRun(id).then(function (run) { return C.buildDossier(run, lang); });
    },
    dossierUrl: function (id, lang, download) { return 'api/runs/' + encodeURIComponent(id) + '/dossier?lang=' + lang + (download ? '&download=1' : ''); },
    jsonUrl: function (id) { return 'api/runs/' + encodeURIComponent(id) + '/export.json'; }
  };
  window.NilusAPI = API;
})();
