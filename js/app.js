(function () {
  'use strict';
  var C = window.NilusCore, I = window.NilusI18n, API = window.NilusAPI;
  var $ = function (id) { return document.getElementById(id); };
  var esc = C.util.esc;
  var st = { presets: [], presetId: null, runId: null, events: [], run: null, timer: null, busy: false, tab: 'agent', audit: [] };

  function isoDay(d) { return d.toISOString().slice(0, 10); }

  /* ---------- static text / selects ---------- */
  function fillSelect(sel, items, keep) {
    var cur = keep ? sel.value : null;
    sel.innerHTML = items.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('');
    if (cur != null && items.some(function (o) { return o[0] === cur; })) sel.value = cur;
  }
  function applyStatic() {
    document.title = I.t('app_title') + ' | ' + (I.lang === 'ar' ? 'Nilus MRV Agent' : 'وكيل نيلوس MRV');
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n]'), function (n) { n.textContent = I.t(n.getAttribute('data-i18n')); });
    $('langBtn').textContent = I.t('lang_toggle');
    $('modeBadge').textContent = I.t(API.mode === 'server' ? 'mode_server' : 'mode_local');
    var L = I.lang;
    fillSelect($('pCrop'), C.CROPS.map(function (c) { return [c, C.CROP_L[c][L]]; }), true);
    fillSelect($('pIrr'), C.IRRIGATION.map(function (c) { return [c, C.IRR_L[c][L]]; }), true);
    fillSelect($('pUnit'), [['ha', I.t('unit_ha')], ['feddan', I.t('unit_fed')]], true);
    var pv = $('preset').value;
    fillSelect($('preset'), [['', I.t('preset_none')]].concat(st.presets.map(function (p) { return [p.id, p.name[L]]; })));
    $('preset').value = pv;
    $('runBtn').textContent = st.busy ? I.t('running') : I.t('run');
    $('edgeBtn').textContent = I.t('edge');
    $('fSearch').placeholder = I.t('f_search');
    fillSelect($('fStatus'), [['', I.t('f_all')], ['running', I.t('st_running')], ['awaiting_review', I.t('st_awaiting_review')], ['reviewed', I.t('st_reviewed')], ['failed', I.t('st_failed')]], true);
    $('aboutList').innerHTML = I.raw('about')[L === 'ar' ? 1 : 0].map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
  }

  /* ---------- polygon preview ---------- */
  function geoText() { return $('pGeo').value.trim(); }
  function parseGeoField() {
    var t = geoText();
    if (!t) return null;
    if (/^[\[{]/.test(t)) return { geojson: t };
    return { coordsText: t };
  }
  /* ---- map: Leaflet (CDN, no key) with automatic SVG fallback ---- */
  var M = { map: null, casing: null, poly: null, layers: {}, active: 'sat', ok: false, errs: 0, failed: false, timer: null };
  var ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  var OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  function setHidden(el, h) { if (h) el.setAttribute('hidden', ''); else el.removeAttribute('hidden'); }
  function mapAvailable() { return typeof window.L !== 'undefined' && !M.failed && navigator.onLine !== false; }
  function useFallback() {
    if (M.failed) return;
    M.failed = true; setHidden($('map'), true); setHidden($('polyPrev'), false); updateMapText();
  }
  function wireLayer(layer) {
    layer.on('tileload', function () { M.ok = true; M.errs = 0; });
    layer.on('tileerror', function () { M.errs++; if (!M.ok && M.errs >= 4) useFallback(); });
    return layer;
  }
  function initMap() {
    if (M.map || !mapAvailable()) return !!M.map;
    try {
      M.map = L.map('map', { zoomControl: true, attributionControl: true, scrollWheelZoom: false, worldCopyJump: false }).setView([28.105, 30.745], 15);
      M.layers.sat = wireLayer(L.tileLayer(ESRI, { maxZoom: 19, attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community' }));
      M.layers.street = wireLayer(L.tileLayer(OSM, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }));
      M.layers.sat.addTo(M.map);
      // if no tile ever loads (silent block / very slow network), fall back after 8 s
      clearTimeout(M.timer); M.timer = setTimeout(function () { if (!M.ok) useFallback(); }, 8000);
      window.addEventListener('offline', useFallback);
      return true;
    } catch (e) { useFallback(); return false; }
  }
  function setBase(which) {
    M.active = which;
    $('mapSat').classList.toggle('on', which === 'sat'); $('mapStreet').classList.toggle('on', which === 'street');
    if (!M.map) return;
    M.map.removeLayer(M.layers[which === 'sat' ? 'street' : 'sat']); M.layers[which].addTo(M.map);
  }
  function updateMapText(r) {
    if (r !== undefined) M.last = r;
    r = M.last;
    var a = $('mapArea');
    a.textContent = r && r.ok ? I.t('map_area') + ': ' + (r.areaM2 / 10000).toFixed(2) + ' ha / ' + (r.areaM2 / 4200).toFixed(1) + ' ' + I.t('unit_fed') : I.t('map_invalid');
    var n = esc(I.t('map_honesty'));
    if (st.presetId && r && r.ok) n = '<em>' + esc(I.t('map_illus')) + '</em>' + n;
    if (M.failed) n = '<em>' + esc(I.t('map_fallback')) + '</em>' + n;
    $('mapNote').innerHTML = n;
    $('map').setAttribute('aria-label', I.t('map_honesty'));
  }
  function drawSvg(r) {
    var svg = $('polyPrev');
    if (!r || !r.ok) { svg.innerHTML = ''; return; }
    var xs = r.ring.map(function (p) { return p[0]; }), ys = r.ring.map(function (p) { return p[1]; });
    var minx = Math.min.apply(null, xs), maxx = Math.max.apply(null, xs), miny = Math.min.apply(null, ys), maxy = Math.max.apply(null, ys);
    var k = Math.cos(r.centroid[1] * Math.PI / 180), w = (maxx - minx) * k || 1e-9, h = (maxy - miny) || 1e-9, s = Math.min(180 / w, 90 / h);
    var ox = 100 - w * s / 2, oy = 55 + h * s / 2;
    var pts = r.ring.map(function (p) { return (ox + (p[0] - minx) * k * s).toFixed(1) + ',' + (oy - (p[1] - miny) * s).toFixed(1); }).join(' ');
    svg.innerHTML = '<polygon points="' + pts + '" fill="rgba(16,122,87,.25)" stroke="#107A57" stroke-width="2"/>';
  }
  function drawMap(r) {
    if (!r || !r.ok) { if (M.poly) { M.map.removeLayer(M.poly); M.map.removeLayer(M.casing); M.poly = M.casing = null; } return; }
    if (!initMap() || M.failed) return;
    // GeoJSON is [lng, lat]; Leaflet wants [lat, lng]
    var ll = r.ring.map(function (p) { return [p[1], p[0]]; });
    if (M.poly) { M.casing.setLatLngs(ll); M.poly.setLatLngs(ll); }
    else {
      M.casing = L.polygon(ll, { color: '#ffffff', weight: 6, opacity: .9, fill: false, interactive: false }).addTo(M.map);
      M.poly = L.polygon(ll, { color: '#107A57', weight: 3, fillColor: '#107A57', fillOpacity: .28, interactive: false }).addTo(M.map);
    }
    M.map.invalidateSize();
    M.map.fitBounds(M.poly.getBounds(), { padding: [28, 28], maxZoom: 18, animate: false });
  }
  function drawPreview() {
    var g = parseGeoField(), r = g ? C.parsePlot(g) : null;
    drawSvg(r);
    if (typeof window.L === 'undefined' && document.readyState === 'complete') M.failed = true; // CDN blocked / offline
    var useMap = mapAvailable();
    setHidden($('map'), !useMap); setHidden($('polyPrev'), useMap);
    if (useMap) drawMap(r);
    updateMapText(r || { ok: false });
    return r;
  }
  var drawTimer = null;
  function drawPreviewSoon() { clearTimeout(drawTimer); drawTimer = setTimeout(drawPreview, 250); }

  /* ---------- stepper & trace ---------- */
  function stepStates() {
    var s = [0, 0, 0, 0, 0, 0].map(function () { return 'pending'; });
    st.events.forEach(function (e) {
      if (!e.step || e.step < 1 || e.step > 6) return;
      var i = e.step - 1;
      if (e.kind === 'step' && e.data && e.data.state === 'start') s[i] = 'active';
      else if (e.data && e.data.state === 'ok') s[i] = 'ok';
      else if (e.data && e.data.state === 'warn') s[i] = 'warn';
      else if (e.data && e.data.state === 'paused') s[i] = 'paused';
    });
    return s;
  }
  function renderStepper() {
    var s = stepStates(), L = I.lang === 'ar' ? 1 : 0, steps = I.raw('steps');
    $('stepper').innerHTML = steps.map(function (x, i) {
      var cls = s[i], mark = cls === 'ok' ? '&#10003;' : cls === 'warn' ? '!' : cls === 'paused' ? '&#10074;&#10074;' : (i + 1);
      return '<li class="' + cls + '"><div class="dot">' + mark + '</div>' + esc(x[L]) + '</li>';
    }).join('');
  }
  function renderTrace(scroll) {
    var box = $('trace');
    box.className = 'trace' + (I.lang === 'ar' ? ' ar' : '');
    if (!st.events.length) { box.innerHTML = '<div class="trace-empty">' + esc(I.t('trace_empty')) + '</div>'; return; }
    box.innerHTML = st.events.map(function (e) {
      var d = new Date(e.ts), ts = ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2) + ':' + ('0' + d.getUTCSeconds()).slice(-2);
      return '<div class="ev ' + esc(e.kind) + '"><span class="ts">' + ts + '</span>' + esc(e[I.lang]) + '</div>';
    }).join('');
    if (scroll !== false) box.scrollTop = box.scrollHeight;
  }

  /* ---------- results ---------- */
  function openDossier(lang, preview) {
    var id = st.runId;
    if (API.mode === 'server') { window.open(API.dossierUrl(id, lang, false), '_blank', 'noopener'); return; }
    API.dossierHtml(id, lang).then(function (html) {
      var url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' })); window.open(url, '_blank');
    });
  }
  function downloadJson() {
    if (API.mode === 'server') { window.open(API.jsonUrl(st.runId), '_blank', 'noopener'); return; }
    API.getRun(st.runId).then(function (r) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }));
      a.download = 'nilus-mrv-' + st.runId + '.json'; a.click();
    });
  }
  function renderResults() {
    var run = st.run, box = $('results');
    if (!run || !run.result) { box.innerHTML = ''; return; }
    var r = run.result, cf = r.confidence, L = I.lang, live = r.data_mode === 'live_sentinel2';
    var valid = r.scenes.filter(function (s) { return s.status === 'valid'; }).length;
    var meanC = C.util.round(C.util.mean(r.scenes.map(function (s) { return s.cloud_pct; })), 1);
    var h = '<div class="card"><h2>' + esc(I.t('results')) + ' <span class="tag ' + (live ? 'l' : 's') + '">' + esc(I.t(live ? 'data_live' : 'data_synth')) + '</span></h2>';
    h += '<p><span class="tag s">' + esc(I.t(live ? 'data_live' : 'data_synth')) + '</span> <span class="tag n">' + esc(I.t('chip_cal')) + '</span> <span class="tag w">' + esc(I.t('chip_sig')) + '</span></p>';
    var fcls = cf.abstain ? 'low' : (r.readiness === 'REVIEW_ANOMALIES_FIRST' ? 'mid' : 'good');
    h += '<div class="flagbox ' + fcls + '">' + (cf.abstain ? esc(I.t('lowconf')) + '<small>' + esc(I.t('not_scored')) + '</small>' : esc(C.READINESS[r.readiness][L]));
    if (cf.abstain) h += '<small>' + cf.reasons.map(function (x) { return esc(x[L]); }).join(' &middot; ') + '</small>';
    h += '</div>';
    var pct = Math.max(0, Math.min(100, cf.score));
    h += '<div><b>' + esc(I.t('conf')) + ': ' + cf.score + '/100</b> <small>(' + esc(I.t('threshold')) + ' ' + cf.threshold + ')</small><div class="confbar"><i style="width:' + pct + '%;background:' + (cf.abstain ? '#b3261e' : '#107A57') + '"></i><u style="inset-inline-start:' + cf.threshold + '%"></u></div></div>';
    h += '<div class="kpis"><div class="kpi"><b>' + r.plot.area_ha + ' ha</b><span>' + esc(I.t('area_lbl')) + ' (' + r.plot.area_feddan + ' ' + esc(I.t('unit_fed')) + ')</span></div>' +
      '<div class="kpi"><b>' + r.plot.pure_pixels + '</b><span>' + esc(I.t('pure_px')) + '</span></div>' +
      '<div class="kpi"><b>' + valid + '/' + r.scenes.length + '</b><span>' + esc(I.t('scenes_used')) + '</span></div>' +
      '<div class="kpi"><b>' + meanC + '%</b><span>' + esc(I.t('cloud_mean')) + '</span></div>' +
      (r.summary ? '<div class="kpi"><b>' + r.summary.mean + '</b><span>NDVI ' + (L === 'ar' ? 'المتوسط' : 'mean') + ' (' + esc(C.TRENDS[r.summary.trend][L]) + ')</span></div>' : '') + '</div>';
    h += '<div class="chartbox">' + C.chartSVG(r, L) + '</div>';
    h += '<b>' + esc(I.t('anomalies')) + '</b>' + (r.anomalies.length ? '<ul class="flags">' + r.anomalies.map(function (f) { return '<li>' + esc(f[L]) + '</li>'; }).join('') + '</ul>' : '<p>' + esc(I.t('none')) + '</p>');
    if (r.explanation) h += '<div class="expl"><b>' + esc(I.t('expl_h')) + '</b> <span class="tag ' + (r.explanation.source === 'llm' ? 'l' : 'n') + '">' + esc(I.t(r.explanation.source === 'llm' ? 'expl_llm' : 'expl_fb')) + '</span><p dir="auto" style="white-space:pre-line;margin:6px 0 2px">' + esc(r.explanation[L]) + '</p><small>' + esc(I.t('expl_note')) + '</small></div>';
    h += '</div>';

    h += '<div class="card"><h2>' + esc(I.t('review_h')) + '</h2>';
    if (run.review) {
      var rv = run.review;
      h += '<div class="reviewed"><b>' + esc(C.DECISIONS[rv.decision][L]) + '</b><br>' + esc(I.t('reviewed_by')) + ' <b>' + esc(rv.reviewer) + '</b> ' + esc(I.t('at')) + ' ' + esc(rv.reviewed_at) +
        (rv.override_of_abstention ? '<br><span class="tag s">' + esc(I.t('override_flag')) + '</span>' : '') + (rv.note ? '<br>' + esc(rv.note) : '') + '</div>';
    } else if (run.status === 'awaiting_review') {
      h += '<p>' + esc(I.t('review_wait')) + '</p>' +
        '<label><span>' + esc(I.t('rv_name')) + '</span><input id="rvName" maxlength="80" value="' + esc(r.reviewer_assigned || '') + '"></label>' +
        '<label><span>' + esc(I.t('rv_note')) + '</span><textarea id="rvNote" rows="3" maxlength="1000" dir="auto"></textarea></label>' +
        (API.config.pin_required ? '<label><span>' + esc(I.t('rv_pin')) + '</span><input id="rvPin" type="password" autocomplete="off"></label>' : '') +
        '<div id="rvErr" class="err" hidden></div><div class="rv-btns">' +
        '<button class="btn apv" data-d="approve_sampling">' + esc(I.t('d_approve_sampling')) + '</button>' +
        '<button class="btn chk2" data-d="request_physical_check">' + esc(I.t('d_request_physical_check')) + '</button>' +
        '<button class="btn flg" data-d="flag_data_issue">' + esc(I.t('d_flag_data_issue')) + '</button></div>';
    }
    h += '</div>';
    h += '<div class="card"><h2>' + esc(I.t('export_h')) + '</h2>';
    if (!run.review) h += '<p><small>' + esc(I.t('export_locked')) + '</small></p>';
    h += '<div class="exports"><button class="btn ghost" data-x="en">' + esc(I.t('ex_en')) + '</button><button class="btn ghost" data-x="ar">' + esc(I.t('ex_ar')) + '</button><button class="btn ghost" data-x="both">' + esc(I.t('ex_both')) + '</button><button class="btn ghost" data-x="json">' + esc(I.t('ex_json')) + '</button></div>';
    if (!run.review) h += '<p><small>' + esc(I.t('preview_prelim')) + '</small></p>';
    h += '</div>';
    box.innerHTML = h;
    Array.prototype.forEach.call(box.querySelectorAll('[data-d]'), function (b) { b.addEventListener('click', function () { submitReview(b.getAttribute('data-d')); }); });
    Array.prototype.forEach.call(box.querySelectorAll('[data-x]'), function (b) {
      b.disabled = !run.review;
      b.addEventListener('click', function () { var x = b.getAttribute('data-x'); if (x === 'json') downloadJson(); else openDossier(x); });
    });
  }
  function showErr(el, errs) {
    var L = I.lang;
    var msgs = (errs || []).map(function (e) { return e[L] || e.en || String(e); });
    el.textContent = msgs.join(' | ') || I.t('err_net'); el.hidden = false;
  }
  function submitReview(decision) {
    var err = $('rvErr'); err.hidden = true;
    var payload = { decision: decision, reviewer: $('rvName').value, note: $('rvNote').value, pin: $('rvPin') ? $('rvPin').value : undefined };
    API.review(st.runId, payload).then(function () { return refreshRun(); })
      .catch(function (e) { showErr(err, e.payload && (e.payload.errors || [e.payload.error])); });
  }

  /* ---------- run lifecycle ---------- */
  function refreshRun() {
    return API.getRun(st.runId, st.events.length ? st.events[st.events.length - 1].id : 0).then(function (run) {
      var evs = run.events || []; delete run.events;
      if (evs.length) { st.events = st.events.concat(evs); renderTrace(); }
      st.run = run; renderStepper(); renderResults();
      return run;
    });
  }
  function poll() {
    clearTimeout(st.timer);
    refreshRun().then(function (run) {
      if (run.status === 'running') st.timer = setTimeout(poll, 500);
      else { setBusy(false); loadAudit(); }
    }).catch(function () {
      var n = (st.failCount = (st.failCount || 0) + 1);
      if (n < 6) st.timer = setTimeout(poll, 1000); else { setBusy(false); showErr($('formErr'), [{ en: I.t('poll_fail'), ar: I.t('poll_fail') }]); }
    });
  }
  function setBusy(b) { st.busy = b; $('runBtn').disabled = b; $('edgeBtn').disabled = b; $('runBtn').textContent = I.t(b ? 'running' : 'run'); }
  function collect(extra) {
    var g = parseGeoField() || {}, area = parseFloat($('pArea').value);
    return {
      plot: { name: $('pName').value, crop: $('pCrop').value, irrigation: $('pIrr').value, geojson: g.geojson, coordsText: g.coordsText, presetId: st.presetId,
        area: isFinite(area) && area > 0 ? { value: area, unit: $('pUnit').value } : undefined },
      options: Object.assign({ from: $('oFrom').value, to: $('oTo').value, cloudThreshold: $('oCloud').value, confidenceThreshold: $('oConf').value,
        reviewer: $('oReviewer').value, pace: $('oFast').checked ? 'fast' : 'normal', simulateCloudy: false }, extra || {})
    };
  }
  function start(extra) {
    if (st.busy) return;
    $('formErr').hidden = true;
    var body = collect(extra);
    st.failCount = 0;
    setBusy(true);
    API.startRun(body).then(function (r) {
      st.runId = r.id; st.events = []; st.run = null; renderTrace(); renderStepper(); renderResults(); poll();
    }).catch(function (e) { setBusy(false); showErr($('formErr'), e.payload && (e.payload.errors || [e.payload.error])); });
  }
  function applyPreset(p) {
    st.presetId = p ? p.id : null;
    if (!p) return;
    $('pName').value = p.name[I.lang]; $('pCrop').value = p.crop; $('pIrr').value = p.irrigation; $('pGeo').value = JSON.stringify(p.geojson);
    $('pArea').value = ''; drawPreview();
  }

  /* ---------- audit ---------- */
  function loadAudit() { return API.list().then(function (rows) { st.audit = rows; renderAudit(); }).catch(function () { }); }
  function filtered() {
    var s = $('fStatus').value, q = $('fSearch').value.trim().toLowerCase();
    return st.audit.filter(function (r) { return (!s || r.status === s) && (!q || ((r.plot_name || '') + ' ' + (r.reviewer || '')).toLowerCase().indexOf(q) >= 0); });
  }
  function renderAudit() {
    var rows = filtered(), L = I.lang;
    var head = ['th_time', 'th_plot', 'th_data', 'th_status', 'th_conf', 'th_decision', 'th_reviewer', 'th_open'].map(function (k) { return '<th>' + esc(I.t(k)) + '</th>'; }).join('');
    var body = rows.length ? rows.map(function (r) {
      return '<tr><td>' + esc((r.created_at || '').replace('T', ' ').slice(0, 19)) + '</td><td>' + esc(r.plot_name) + '</td><td>' + esc(r.data_mode ? I.t(r.data_mode === 'live_sentinel2' ? 'data_live' : 'data_synth') : '-') + '</td><td>' + esc(I.t('st_' + r.status)) +
        '</td><td>' + (r.confidence == null ? '-' : r.confidence + (r.abstained ? ' &#9888;' : '')) + '</td><td>' + esc(r.review_decision ? C.DECISIONS[r.review_decision][L] + (r.override_abstention ? ' *' : '') : '-') + '</td><td>' + esc(r.reviewer || '-') +
        '</td><td><button class="lnk" data-open="' + esc(r.id) + '">' + esc(I.t('open')) + '</button></td></tr>';
    }).join('') : '<tr><td colspan="8">' + esc(I.t('empty_log')) + '</td></tr>';
    $('auditTbl').innerHTML = '<thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody>';
    Array.prototype.forEach.call($('auditTbl').querySelectorAll('[data-open]'), function (b) {
      b.addEventListener('click', function () { openRun(b.getAttribute('data-open')); });
    });
  }
  function openRun(id) {
    st.runId = id; st.events = []; st.run = null; setTab('agent');
    API.getRun(id, 0).then(function (run) { st.events = run.events || []; delete run.events; st.run = run; renderTrace(); renderStepper(); renderResults(); });
  }
  function csvCell(v) { v = v == null ? '' : String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }
  function exportCsv() {
    var cols = ['id', 'created_at', 'plot_name', 'data_mode', 'status', 'confidence', 'abstained', 'review_decision', 'reviewer', 'reviewed_at', 'override_abstention'];
    var lines = [cols.join(',')].concat(filtered().map(function (r) { return cols.map(function (c) { return csvCell(r[c]); }).join(','); }));
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })); a.download = 'nilus-mrv-audit-log.csv'; a.click();
  }

  /* ---------- tabs / lang ---------- */
  function setTab(t) {
    st.tab = t;
    Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === t); });
    ['agent', 'audit', 'about'].forEach(function (x) { $('tab-' + x).hidden = x !== t; });
    if (t === 'audit') loadAudit();
    if (t === 'agent' && M.map) setTimeout(function () { M.map.invalidateSize(); if (M.poly) M.map.fitBounds(M.poly.getBounds(), { padding: [28, 28], maxZoom: 18, animate: false }); }, 50);
  }
  function rerender() { applyStatic(); updateMapText(); renderStepper(); renderTrace(false); renderResults(); renderAudit(); }

  function init() {
    I.set(I.lang);
    var today = new Date(); $('oTo').value = isoDay(today); $('oFrom').value = isoDay(new Date(today.getTime() - 365 * 86400000));
    $('oReviewer').value = C.DEFAULT_REVIEWER;
    API.init().then(function () { return API.presets(); }).then(function (p) {
      st.presets = p; if (API.config.default_reviewer) $('oReviewer').value = API.config.default_reviewer;
      applyStatic(); renderStepper(); renderTrace(); renderAudit(); applyPreset(p[0]); $('preset').value = p[0].id;
    });
    applyStatic(); renderStepper(); renderTrace();
    $('langBtn').addEventListener('click', function () { I.set(I.lang === 'ar' ? 'en' : 'ar'); rerender(); });
    $('preset').addEventListener('change', function () { var p = st.presets.filter(function (x) { return x.id === $('preset').value; })[0]; applyPreset(p || null); });
    $('pGeo').addEventListener('input', function () { st.presetId = null; drawPreviewSoon(); });
    $('mapSat').addEventListener('click', function () { setBase('sat'); });
    $('mapStreet').addEventListener('click', function () { setBase('street'); });
    window.addEventListener('load', function () { drawPreview(); });
    $('plotForm').addEventListener('submit', function (e) { e.preventDefault(); start(); });
    $('edgeBtn').addEventListener('click', function () {
      var p = st.presets.filter(function (x) { return x.id === 'C'; })[0]; if (p) { $('preset').value = 'C'; applyPreset(p); }
      start({ simulateCloudy: true });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) { b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); }); });
    $('fStatus').addEventListener('change', renderAudit); $('fSearch').addEventListener('input', renderAudit);
    $('fRefresh').addEventListener('click', loadAudit); $('fCsv').addEventListener('click', exportCsv);
  }
  document.addEventListener('DOMContentLoaded', init);
})();
