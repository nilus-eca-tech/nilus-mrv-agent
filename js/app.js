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
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n-aria]'), function (n) { n.setAttribute('aria-label', I.t(n.getAttribute('data-i18n-aria'))); });
    $('langBtn').textContent = I.t('lang_toggle');
    $('winLock').setAttribute('aria-pressed', st.win === 'lock'); $('winRoll').setAttribute('aria-pressed', st.win === 'roll');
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
  /* ---------- audit helpers (client-side only; nothing is sent anywhere) ---------- */
  var BS = { ndvi: 0.35, nbr2: 0.125, bsi: 0.021 };
  function fmt(k, v) { var t = I.t(k); Object.keys(v).forEach(function (x) { t = t.split('{' + x + '}').join(v[x]); }); return t; }
  function stacSpec(r) {
    var xs = r.plot.ring.map(function (p) { return p[0]; }), ys = r.plot.ring.map(function (p) { return p[1]; });
    var b = function (x) { return Math.round(x * 1e6) / 1e6; };
    return {
      collections: ['sentinel-2-l2a'],
      bbox: [b(Math.min.apply(null, xs)), b(Math.min.apply(null, ys)), b(Math.max.apply(null, xs)), b(Math.max.apply(null, ys))],
      datetime: r.window.from + 'T00:00:00Z/' + r.window.to + 'T23:59:59Z',
      query: { 'eo:cloud_cover': { lt: 20 } },
      sortby: [{ field: 'properties.datetime', direction: 'asc' }],
      limit: 100
    };
  }
  function bareSoil(r) {
    var v = r.scenes.filter(function (s) { return s.status === 'valid'; });
    var below = v.filter(function (s) { return s.ndvi_raw < BS.ndvi; });
    var mn = v.length ? Math.min.apply(null, v.map(function (s) { return s.ndvi_raw; })) : null;
    return { rule: { ndvi_lt: BS.ndvi, nbr2_lt: BS.nbr2, bsi_gt: BS.bsi }, usable_scenes: v.length, scenes_below_ndvi_threshold: below.length,
      min_ndvi: mn == null ? null : C.util.round(mn, 3), nbr2: 'not_simulated', bsi: 'not_simulated', label: 'Screening Rule / Synthetic Demo Values',
      source: 'Farzamian, M. et al. (2025) Remote Sensing 17(16), 2877, https://doi.org/10.3390/rs17162877 (filter attributed there to Castaldi et al.)' };
  }

  /* ---------- SHA-256 (pure JS, works on http/file/https) + canonical JSON ---------- */
  function sha256(str) {
    var bytes = new TextEncoder().encode(str), K = [], H = [], i, j;
    function primes(cnt, root, out) { var n = 2, c = 0; while (c < cnt) { var p = true; for (var d = 2; d * d <= n; d++) if (n % d === 0) { p = false; break; } if (p) { out[c++] = (Math.pow(n, root) % 1) * 4294967296 | 0; } n++; } }
    primes(64, 1 / 3, K); primes(8, 1 / 2, H);
    var l = bytes.length, total = ((l + 9 + 63) >> 6) << 6, buf = new Uint8Array(total); buf.set(bytes); buf[l] = 0x80;
    var dv = new DataView(buf.buffer); dv.setUint32(total - 8, Math.floor(l * 8 / 4294967296)); dv.setUint32(total - 4, (l * 8) >>> 0);
    var w = new Array(64), rr = function (x, n) { return (x >>> n) | (x << (32 - n)); };
    for (var off = 0; off < total; off += 64) {
      for (i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (i = 16; i < 64; i++) { var s0 = rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0; }
      var a = H[0], b = H[1], c = H[2], d2 = H[3], e = H[4], f = H[5], g = H[6], hh = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25), ch = (e & f) ^ (~e & g), t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
        var S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22), mj = (a & b) ^ (a & c) ^ (b & c), t2 = (S0 + mj) | 0;
        hh = g; g = f; f = e; e = (d2 + t1) | 0; d2 = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H = [(H[0] + a) | 0, (H[1] + b) | 0, (H[2] + c) | 0, (H[3] + d2) | 0, (H[4] + e) | 0, (H[5] + f) | 0, (H[6] + g) | 0, (H[7] + hh) | 0];
    }
    var out = ''; for (j = 0; j < 8; j++) out += ('00000000' + (H[j] >>> 0).toString(16)).slice(-8); return out;
  }
  function canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; }).map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  }
  function sealObject(obj) {
    var body = JSON.parse(JSON.stringify(obj)); delete body.integrity;
    var hash = sha256(canon(body));
    body.integrity = { algorithm: 'SHA-256', sha256: hash, scope: 'All fields except "integrity"; keys sorted alphabetically, compact JSON (UTF-8).',
      limits: 'Detects changes after export only. Not a digital signature: it does not prove authorship or that the data is real.' };
    return { obj: body, hash: hash };
  }
  /* ---------- live STAC availability check (scene metadata only) ---------- */
  var STAC_URL = 'https://earth-search.aws.element84.com/v1/search';
  function liveCheck(spec) {
    var ctl = ('AbortController' in window) ? new AbortController() : null, tid;
    var body = JSON.parse(JSON.stringify(spec)); body.limit = 100; body.fields = { include: ['id', 'properties.datetime', 'properties.eo:cloud_cover'] };
    var timeout = new Promise(function (_, rej) { tid = setTimeout(function () { if (ctl) ctl.abort(); rej(new Error('timeout')); }, 12000); });
    var req;
    try {
      req = fetch(STAC_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/geo+json' }, body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined })
        .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
        .then(function (j) {
          if (!j || !Array.isArray(j.features)) throw new Error('bad response');
          var items = j.features.map(function (x) { var pr = x.properties || {}; return { id: x.id, date: String(pr.datetime || '').slice(0, 10), cloud: pr['eo:cloud_cover'] }; }).filter(function (x) { return x.date; });
          var more = (j.links || []).some(function (l) { return l.rel === 'next'; });
          var matched = typeof j.numberMatched === 'number' ? j.numberMatched : (j.context && typeof j.context.matched === 'number' ? j.context.matched : null);
          var cl = items.map(function (x) { return x.cloud; }).filter(function (x) { return typeof x === 'number'; });
          var ds = items.map(function (x) { return x.date; }).sort();
          return { status: 'ok', at: new Date().toISOString(), service: STAC_URL, count: matched != null ? matched : items.length, at_least: matched == null && more, returned: items.length,
            first: ds[0] || null, last: ds[ds.length - 1] || null, cloud_min: cl.length ? Math.min.apply(null, cl) : null, cloud_max: cl.length ? Math.max.apply(null, cl) : null,
            cloud_mean: cl.length ? cl.reduce(function (a, b) { return a + b; }, 0) / cl.length : null, sample: items.slice(0, 8) };
        });
    } catch (e) { req = Promise.reject(e); }
    return Promise.race([req, timeout]).then(function (x) { clearTimeout(tid); return x; },
      function (e) { clearTimeout(tid); return { status: 'unavailable', at: new Date().toISOString(), service: STAC_URL, reason: String((e && e.message) || e).slice(0, 80) }; });
  }
  function liveHtml(lv) {
    if (!lv) return '';
    if (lv.status === 'busy') return '<p class="small" role="status">' + esc(I.t('live_busy')) + '</p>';
    if (lv.status !== 'ok') return '<div class="err" role="status">' + esc(I.t('live_fail')) + '</div>';
    var r1 = lv.count === 0 ? esc(I.t('live_zero')) : esc(fmt('live_ok', { n: lv.count + (lv.at_least ? '+' : ''), first: lv.first, last: lv.last, min: C.util.round(lv.cloud_min, 1), max: C.util.round(lv.cloud_max, 1), mean: C.util.round(lv.cloud_mean, 1) }));
    var cols = I.t('live_cols').split('|');
    var rows = lv.sample.map(function (x) { return '<tr><td dir="ltr">' + esc(x.date) + '</td><td dir="ltr">' + esc(typeof x.cloud === 'number' ? C.util.round(x.cloud, 1) : '-') + '</td><td dir="ltr">' + esc(x.id) + '</td></tr>'; }).join('');
    return '<div class="live-res"><p><span class="tag l">' + esc(I.t('live_tag')) + '</span></p><p>' + r1 + (lv.at_least ? ' ' + esc(fmt('live_more', { n: lv.count })) : '') + '</p>' +
      (rows ? '<div class="tw"><table class="bs-tbl"><thead><tr><th>' + esc(cols[0]) + '</th><th>' + esc(cols[1]) + '</th><th>' + esc(cols[2]) + '</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '') + '</div>';
  }
  var sealCache = {};
  function sealedAudit(run) {
    var k = run.id + '|' + (run.review ? run.review.reviewed_at : '') + '|' + (st.live ? st.live.status + (st.live.at || '') : '');
    if (!sealCache[k]) { sealCache = {}; sealCache[k] = sealObject(auditObject(run)); }
    return sealCache[k];
  }

  /* ---------- quick (headless) agent runs: used by the what-if sliders and by Portfolio mode ---------- */
  function quickRun(inp) {
    var v = C.validateInput(inp);
    if (!v.ok) return Promise.reject(new Error('invalid'));
    return C.runAgent(v.input, {
      emit: function () { }, sleep: function () { return Promise.resolve(); },
      imagery: function (plot, geo, opts) { return Promise.resolve({ mode: 'synthetic', scenes: C.generateSyntheticScenes(Object.assign({}, plot, { mixedFraction: geo.mixedFraction }), opts), notes: [] }); }
    }).then(function (r) { return r.result; });
  }
  function inputFromResult(r, cloud, conf) {
    return { plot: { name: r.plot.name, crop: r.plot.crop, irrigation: r.plot.irrigation, presetId: r.plot.preset, geojson: { type: 'Polygon', coordinates: [r.plot.ring] } },
      options: { from: r.window.from, to: r.window.to, cloudThreshold: cloud, confidenceThreshold: conf, simulateCloudy: !!r.params.simulate_cloudy, pace: 'fast' } };
  }
  /* ---------- What-if sliders (simulation only; never touches the official run, the Audit JSON or the seal) ---------- */
  var wiTok = 0;
  function wiHtml(r, run) {
    if (!st.wi || st.wi.rid !== run.id) st.wi = { rid: run.id, cloud: r.params.cloud_threshold, conf: r.params.confidence_threshold };
    var h = '<div class="card wi-card"><h2>' + esc(I.t('wi_h')) + '</h2><p><span class="tag s">' + esc(I.t('wi_badge')) + '</span></p>';
    if (r.data_mode !== 'synthetic') return h + '<p class="small">' + esc(I.t('wi_na')) + '</p></div>';
    h += '<p class="small">' + esc(I.t('wi_intro')) + '</p><div class="wi-grid">' +
      '<label><span>' + esc(I.t('wi_cloud')) + '</span> <b class="wi-val" id="wiCv">' + st.wi.cloud + '</b><input type="range" id="wiCloud" min="5" max="80" step="1" value="' + st.wi.cloud + '"></label>' +
      '<label><span>' + esc(I.t('wi_conf')) + '</span> <b class="wi-val" id="wiFv">' + st.wi.conf + '</b><input type="range" id="wiConf" min="40" max="80" step="1" value="' + st.wi.conf + '"></label></div>' +
      '<button type="button" class="btn ghost" id="wiReset">' + esc(I.t('wi_reset')) + '</button><div id="wiOut" aria-live="polite"></div></div>';
    return h;
  }
  function wiDec(c) { return I.t(c.abstain ? 'wi_abs' : 'wi_pass'); }
  function wiLine(res) {
    var v = res.scenes.filter(function (s) { return s.status === 'valid'; }).length;
    return esc(fmt('wi_res', { score: res.confidence.score, dec: wiDec(res.confidence), v: v, t: res.scenes.length }));
  }
  function wiUpdate(r) {
    var out = $('wiOut'); if (!out) return;
    var tok = ++wiTok;
    quickRun(inputFromResult(r, st.wi.cloud, st.wi.conf)).then(function (sim) {
      if (tok !== wiTok || !$('wiOut')) return;
      var L = I.lang, same = sim.confidence.abstain === r.confidence.abstain;
      var h = '<div class="wi-cmp"><div><small>' + esc(I.t('wi_off')) + '</small><br>' + wiLine(r) + '</div><div class="sim"><small>' + esc(I.t('wi_sim')) + '</small><br>' + wiLine(sim) + '</div></div>' +
        '<p><b>' + esc(I.t(same ? 'wi_same' : 'wi_flip')) + '</b></p>';
      if (sim.confidence.abstain) {
        h += '<p class="small">' + esc(I.t('wi_why')) + '</p><ul class="small">' + sim.confidence.reasons.map(function (x) { return '<li>' + esc(x[L]) + '</li>'; }).join('') + '</ul>';
        if (sim.confidence.reasons.some(function (x) { return x.code === 'AREA_LT_1HA' || x.code === 'LOW_PURE_PIXELS'; })) h += '<p class="small">' + esc(I.t('wi_phys')) + '</p>';
      }
      out.innerHTML = h;
    }, function () { });
  }
  function wiWire(r) {
    var c = $('wiCloud'), f = $('wiConf'); if (!c || !f) return;
    var t = null, go = function () { st.wi.cloud = Number(c.value); st.wi.conf = Number(f.value); $('wiCv').textContent = c.value; $('wiFv').textContent = f.value; clearTimeout(t); t = setTimeout(function () { wiUpdate(r); }, 90); };
    c.addEventListener('input', go); f.addEventListener('input', go);
    $('wiReset').addEventListener('click', function () { c.value = r.params.cloud_threshold; f.value = r.params.confidence_threshold; go(); });
    wiUpdate(r);
  }

  /* ---------- Portfolio mode (synthetic imagery; browser only) ---------- */
  var PF_MAX = 60, PF_SAMPLE = [
    ['S01', 30.741, 28.112, 0.45, 'vegetables', 'flood'], ['S02', 30.752, 28.098, 0.62, 'wheat', 'flood'], ['S03', 30.730, 28.121, 0.80, 'maize', 'flood'],
    ['S04', 30.766, 28.087, 0.95, 'vegetables', 'drip'], ['S05', 30.723, 28.104, 1.20, 'mango', 'drip'], ['S06', 30.759, 28.116, 1.45, 'wheat', 'flood'],
    ['S07', 30.748, 28.079, 1.70, 'olive', 'drip'], ['S08', 30.735, 28.093, 1.90, 'grapes', 'drip'], ['S09', 30.771, 28.108, 2.40, 'citrus', 'drip'],
    ['S10', 30.718, 28.115, 3.60, 'mango', 'drip'], ['S11', 30.745, 28.071, 5.20, 'wheat', 'pivot'], ['S12', 30.782, 28.095, 8.10, 'sugarcane', 'flood']];
  var PF = { res: [], skipped: 0, capped: false, sample: false, map: null, group: null, markers: [], opts: null, busy: false };
  function rectRing(lon, lat, ha) {
    var side = Math.sqrt(ha * 10000), w = side * 1.2, hh = side / 1.2, dLat = hh / 2 / 111320, dLon = w / 2 / (111320 * Math.cos(lat * Math.PI / 180));
    return [[lon - dLon, lat - dLat], [lon + dLon, lat - dLat], [lon + dLon, lat + dLat], [lon - dLon, lat + dLat], [lon - dLon, lat - dLat]];
  }
  function parseCsv(text) {
    var rows = [], row = [], cur = '', q = false, i, ch;
    text = String(text).replace(/^\uFEFF/, '');
    for (i = 0; i < text.length; i++) {
      ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(function (x) { return x.trim(); })) rows.push(row); row = []; }
      else cur += ch;
    }
    row.push(cur); if (row.some(function (x) { return x.trim(); })) rows.push(row);
    return rows;
  }
  function pfPlotsFromText(text) {
    var plots = [], skipped = 0, t = String(text).trim();
    if (!t) throw new Error('empty');
    if (t[0] === '{' || t[0] === '[') {
      var j = JSON.parse(t), feats = j.type === 'FeatureCollection' ? j.features : (j.type === 'Feature' ? [j] : (j.type === 'Polygon' || j.type === 'MultiPolygon' ? [{ type: 'Feature', properties: {}, geometry: j }] : []));
      feats.forEach(function (f, n) {
        var g = f && f.geometry, pr = (f && f.properties) || {};
        if (g && g.type === 'MultiPolygon' && g.coordinates && g.coordinates[0]) g = { type: 'Polygon', coordinates: g.coordinates[0] };
        if (!g || g.type !== 'Polygon') { skipped++; return; }
        plots.push({ name: String(pr.name || pr.Name || ('P' + ('0' + (n + 1)).slice(-2))), crop: pr.crop || 'other', irrigation: pr.irrigation || 'drip', geojson: g });
      });
    } else {
      var rows = parseCsv(t), hd = rows.shift().map(function (x) { return x.trim().toLowerCase(); });
      var ix = function () { for (var a = 0; a < arguments.length; a++) { var k = hd.indexOf(arguments[a]); if (k >= 0) return k; } return -1; };
      var iN = ix('name', 'plot', 'id'), iLo = ix('lon', 'lng', 'longitude'), iLa = ix('lat', 'latitude'), iA = ix('area_ha', 'area'), iC = ix('crop'), iI = ix('irrigation'), iK = ix('coords');
      rows.forEach(function (r, n) {
        var o = { name: (iN >= 0 && r[iN] && r[iN].trim()) || ('P' + ('0' + (n + 1)).slice(-2)), crop: (iC >= 0 && r[iC] && r[iC].trim()) || 'other', irrigation: (iI >= 0 && r[iI] && r[iI].trim()) || 'drip' };
        if (iK >= 0 && r[iK] && r[iK].trim()) o.coordsText = r[iK].trim();
        else {
          var lo = Number(r[iLo]), la = Number(r[iLa]), a = Number(r[iA]);
          if (iLo < 0 || iLa < 0 || iA < 0 || !isFinite(lo) || !isFinite(la) || !(a > 0) || a > 500) { skipped++; return; }
          o.geojson = { type: 'Polygon', coordinates: [rectRing(lo, la, a)] };
        }
        plots.push(o);
      });
    }
    return { plots: plots, skipped: skipped };
  }
  function pfRunAll(plots, skipped, sample) {
    if (PF.busy) return;
    PF.busy = true; PF.sample = sample; PF.skipped = skipped; PF.capped = plots.length > PF_MAX; plots = plots.slice(0, PF_MAX);
    var o = { from: $('oFrom').value, to: $('oTo').value, cloud: Number($('oCloud').value) || 30, conf: Number($('oConf').value) || 60 };
    PF.opts = o; PF.res = [];
    var i = 0, bad = 0;
    function next() {
      if (i >= plots.length) { PF.busy = false; $('pfProg').textContent = ''; PF.skipped += bad; renderPortfolio(); return; }
      $('pfProg').textContent = fmt('pf_running', { i: i + 1, n: plots.length });
      var p = plots[i++];
      quickRun({ plot: { name: p.name, crop: C.CROPS.indexOf(p.crop) >= 0 ? p.crop : 'other', irrigation: C.IRRIGATION.indexOf(p.irrigation) >= 0 ? p.irrigation : 'drip', geojson: p.geojson, coordsText: p.coordsText },
        options: { from: o.from, to: o.to, cloudThreshold: o.cloud, confidenceThreshold: o.conf, pace: 'fast' } })
        .then(function (r) { PF.res.push({ name: r.plot.name, crop: r.plot.crop, area: r.plot.area_ha, conf: r.confidence.score, abstain: r.confidence.abstain, reasons: r.confidence.reasons, ring: r.plot.ring, centroid: r.plot.centroid }); }, function () { bad++; })
        .then(function () { setTimeout(next, 0); });
    }
    next();
  }
  function pfLoad(text, sample) {
    try { var x = pfPlotsFromText(text); if (!x.plots.length) throw new Error('0'); pfRunAll(x.plots, x.skipped, sample); }
    catch (e) { var m = String((e && e.message) || e); $('pfProg').textContent = (m === '0' || m === 'empty') ? I.t('pf_none') : fmt('pf_err', { e: m.slice(0, 80) }); }
  }
  function pfSampleText() { return 'name,lon,lat,area_ha,crop,irrigation\n' + PF_SAMPLE.map(function (r) { return r.join(','); }).join('\n'); }
  function pfDec(x) { return I.t(x.abstain ? 'pf_s_abs' : 'pf_s_pass'); }
  function pfCsvDownload() {
    var q = function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; };
    var lines = ['name,area_ha,size_class,confidence,decision,reason_codes,data_mode,window_from,window_to,label'];
    PF.res.forEach(function (x) { lines.push([q(x.name), x.area, x.area < 2 ? 'under_2ha' : 'ge_2ha', x.conf, x.abstain ? 'ABSTAIN' : 'PASS', q(x.reasons.map(function (r) { return r.code; }).join('|')), 'synthetic', PF.opts.from, PF.opts.to, q('SYNTHETIC DEMO DATA - monitoring signal only, not an issued credit')].join(',')); });
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = 'nilus-portfolio-synthetic.csv'; document.body.appendChild(a); a.click(); a.remove();
  }
  var PFC = { pass: '#0E8A63', abs: '#D98E04' };
  function pfOpacity(x) { return 0.25 + 0.65 * Math.max(0, Math.min(100, x.conf)) / 100; }
  function pfDrawMap() {
    var wrap = $('pfMapBox'); if (!wrap || !PF.res.length) return;
    var okMap = typeof window.L !== 'undefined' && navigator.onLine !== false;
    if (!okMap) { pfDrawSvg(); return; }
    var el = $('pfMap');
    try {
      if (PF.map) { PF.map.remove(); PF.map = null; }
      PF.map = L.map(el, { scrollWheelZoom: false }).setView([28.1, 30.75], 11);
      L.tileLayer(ESRI, { maxZoom: 19, attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community' }).addTo(PF.map);
      var grp = L.featureGroup().addTo(PF.map); PF.markers = [];
      PF.res.forEach(function (x, k) {
        var col = x.abstain ? PFC.abs : PFC.pass, op = pfOpacity(x);
        var tip = fmt('pf_pop', { name: x.name, area: x.area, conf: x.conf, dec: pfDec(x) });
        L.polygon(x.ring.map(function (p) { return [p[1], p[0]]; }), { color: col, weight: 2, fillColor: col, fillOpacity: op }).bindPopup(esc(tip)).addTo(grp);
        var m = L.circleMarker([x.centroid[1], x.centroid[0]], { radius: 8, color: '#fff', weight: 2, fillColor: col, fillOpacity: Math.max(op, 0.55) }).bindPopup(esc(tip)).addTo(grp);
        PF.markers[k] = m;
      });
      PF.map.invalidateSize(); PF.map.fitBounds(grp.getBounds(), { padding: [30, 30], maxZoom: 15, animate: false });
    } catch (e) { pfDrawSvg(); }
  }
  function pfDrawSvg() {
    setHidden($('pfMap'), true); var svg = $('pfSvg'); setHidden(svg, false);
    var xs = PF.res.map(function (x) { return x.centroid[0]; }), ys = PF.res.map(function (x) { return x.centroid[1]; });
    var minx = Math.min.apply(null, xs), maxx = Math.max.apply(null, xs), miny = Math.min.apply(null, ys), maxy = Math.max.apply(null, ys), dx = (maxx - minx) || 1e-6, dy = (maxy - miny) || 1e-6;
    svg.innerHTML = PF.res.map(function (x) {
      var cx = 20 + (x.centroid[0] - minx) / dx * 280, cy = 140 - (x.centroid[1] - miny) / dy * 120;
      return '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="7" fill="' + (x.abstain ? PFC.abs : PFC.pass) + '" fill-opacity="' + pfOpacity(x).toFixed(2) + '" stroke="#fff" stroke-width="2"><title>' + esc(fmt('pf_pop', { name: x.name, area: x.area, conf: x.conf, dec: pfDec(x) })) + '</title></circle>';
    }).join('');
  }
  function renderPortfolio() {
    var out = $('pfOut'); if (!out) return;
    if (!PF.res.length) { out.innerHTML = '<div class="card"><p>' + esc(I.t('pf_empty')) + '</p></div>'; return; }
    var n = PF.res.length, pass = PF.res.filter(function (x) { return !x.abstain; }).length, small = PF.res.filter(function (x) { return x.area < 2; }).length;
    var area = PF.res.reduce(function (a, x) { return a + x.area; }, 0), mc = PF.res.reduce(function (a, x) { return a + x.conf; }, 0) / n;
    var pct = Math.round(small / n * 100), L = I.lang;
    var h = '<div class="card"><p><span class="tag s">' + esc(I.t('pf_syn')) + '</span></p>' +
      '<div class="pf-sum"><div><b>' + I.num(n) + '</b><span>' + esc(I.t('pf_s_total')) + '</span></div><div class="pass"><b>' + I.num(pass) + '</b><span>' + esc(I.t('pf_s_pass')) + '</span></div><div class="abs"><b>' + I.num(n - pass) + '</b><span>' + esc(I.t('pf_s_abs')) + '</span></div>' +
      '<div><b>' + I.num(small) + ' / ' + I.num(n) + ' (' + I.num(pct) + '%)</b><span>' + esc(I.t('pf_s_small')) + '</span></div><div><b>' + I.num(C.util.round(area, 1)) + '</b><span>' + esc(I.t('pf_s_area')) + '</span></div><div><b>' + I.num(C.util.round(mc, 0)) + '</b><span>' + esc(I.t('pf_s_conf')) + '</span></div></div>' +
      '<p class="small">' + esc(fmt('pf_window', { a: PF.opts.from, b: PF.opts.to, c: PF.opts.cloud, d: PF.opts.conf })) + '</p>' +
      (PF.sample ? '<p class="small">' + esc(I.t('pf_note_sample')) + '</p>' : '') + (PF.capped ? '<p class="small">' + esc(I.t('pf_max')) + '</p>' : '') + (PF.skipped ? '<p class="small">' + esc(fmt('pf_skip', { n: PF.skipped })) + '</p>' : '') + '</div>';
    h += '<div class="card" id="pfMapBox"><p class="small">' + esc(I.t('pf_legend')) + '</p><div id="pfMap" role="img" aria-label="' + esc(I.t('pf_legend')) + '"></div><svg id="pfSvg" viewBox="0 0 320 160" hidden="" role="img" aria-label="' + esc(I.t('pf_map_fb')) + '"></svg></div>';
    h += '<div class="card"><div class="tw"><table class="bs-tbl pf-tbl"><thead><tr><th>' + esc(I.t('pf_c_name')) + '</th><th>' + esc(I.t('pf_c_area')) + '</th><th>' + esc(I.t('pf_c_size')) + '</th><th>' + esc(I.t('pf_c_conf')) + '</th><th>' + esc(I.t('pf_c_dec')) + '</th><th>' + esc(I.t('pf_c_why')) + '</th></tr></thead><tbody>' +
      PF.res.map(function (x, k) {
        return '<tr tabindex="0" data-k="' + k + '"><td>' + esc(x.name) + '</td><td dir="ltr">' + x.area + '</td><td>' + esc(I.t(x.area < 2 ? 'pf_lt2' : 'pf_ge2')) + '</td><td dir="ltr">' + x.conf + '</td><td><span class="dot ' + (x.abstain ? 'abs' : 'pass') + '"></span>' + esc(pfDec(x)) + '</td><td>' + esc(x.reasons.length ? x.reasons.map(function (r) { return I.raw('rc_' + r.code) ? I.t('rc_' + r.code) : r.code; }).join(I.lang === 'ar' ? '، ' : ', ') : '-') + '</td></tr>';
      }).join('') + '</tbody></table></div><p class="small">' + esc(I.t('pf_label')) + '</p><button type="button" class="btn ghost" id="pfCsv">' + esc(I.t('pf_export')) + '</button></div>';
    out.innerHTML = h;
    $('pfCsv').addEventListener('click', pfCsvDownload);
    Array.prototype.forEach.call(out.querySelectorAll('tr[data-k]'), function (tr) {
      var go = function () { var m = PF.markers[Number(tr.getAttribute('data-k'))]; if (m && PF.map) { PF.map.setView(m.getLatLng(), 15, { animate: false }); m.openPopup(); } };
      tr.addEventListener('click', go); tr.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    if (st.tab === 'portfolio') pfDrawMap();
  }
  function pfWire() {
    $('pfSample').addEventListener('click', function () { pfLoad(pfSampleText(), true); });
    $('pfClear').addEventListener('click', function () { PF.res = []; $('pfProg').textContent = ''; if (PF.map) { PF.map.remove(); PF.map = null; } renderPortfolio(); });
    $('pfFile').addEventListener('change', function (e) {
      var f = e.target.files[0]; if (!f) return; var rd = new FileReader();
      rd.onload = function () { pfLoad(rd.result, false); }; rd.onerror = function () { $('pfProg').textContent = fmt('pf_err', { e: 'read' }); }; rd.readAsText(f); e.target.value = '';
    });
    renderPortfolio();
  }
  function signoffLine(run) {
    var rv = run.review, L = I.lang;
    return rv ? fmt('signoff_done', { decision: C.DECISIONS[rv.decision][L], reviewer: rv.reviewer, time: rv.reviewed_at }) : I.t('signoff_pending');
  }
  function auditObject(run) {
    var r = run.result, rv = run.review, live = r.data_mode === 'live_sentinel2';
    return {
      report: 'Nilus MRV Agent - Parcel Audit', run_id: run.id, exported_at: new Date().toISOString(), app_version: r.version,
      transparency_badges: [live ? 'LIVE SENTINEL-2' : 'SYNTHETIC', 'Planned Q1 2027 Calibration', 'Monitoring Signal Only \u2014 Not an Issued Credit'],
      narrative_source: r.explanation ? (r.explanation.source === 'llm' ? 'LLM Reasoning' : 'Deterministic Fallback') : null,
      plot: { name: r.plot.name, crop: r.plot.crop, irrigation: r.plot.irrigation, area_ha: r.plot.area_ha, area_feddan: r.plot.area_feddan, pure_pixels: r.plot.pure_pixels, total_pixels: r.plot.total_pixels, centroid_lon_lat: r.plot.centroid, vertices: r.plot.vertices },
      window: r.window, parameters: r.params,
      confidence: r.confidence, readiness: r.readiness,
      scenes: { total: r.scenes.length, valid: r.scenes.filter(function (s) { return s.status === 'valid'; }).length,
        valid_scenes: r.scenes.filter(function (s) { return s.status === 'valid'; }).map(function (s) { return { date: s.date, cloud_pct: s.cloud_pct, ndvi: s.ndvi_raw }; }) },
      ndvi_summary: r.summary, anomaly_flags: r.anomalies.map(function (a) { return { type: a.type, date: a.date, magnitude: a.magnitude, en: a.en, ar: a.ar }; }),
      bare_soil_screening: bareSoil(r), stac_query_preview: { status: 'Live-Ready Query Spec (Preview Only)', request: stacSpec(r) },
      live_availability_check: st.live && st.live.status !== 'busy' ? Object.assign({ label: 'Live Metadata - Scene Availability Only (no pixels read, no analysis)' }, st.live) : { status: 'not_run' },
      human_in_the_loop: rv ? { status: 'signed_off', decision: rv.decision, reviewer: rv.reviewer, note: rv.note, reviewed_at: rv.reviewed_at, override_of_abstention: !!rv.override_of_abstention } :
        { status: 'pending', signoff_line: 'Human-in-the-loop sign-off: PENDING' },
      disclaimers: ['Monitoring signal only - not an issued carbon credit.', 'SOC laboratory calibration is planned for Q1 2027 and has not been performed.', live ? 'Imagery labelled live.' : 'Imagery is SYNTHETIC demo data, not an observation of this plot.']
    };
  }
  function downloadAudit() {
    if (!st.run || !st.run.result) return;
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(sealedAudit(st.run).obj, null, 2)], { type: 'application/json' }));
    a.download = 'nilus-mrv-audit-' + st.runId + '.json'; document.body.appendChild(a); a.click(); a.remove();
  }
  function copyText(text, btn) {
    var done = function (ok) { btn.textContent = I.t(ok ? 'copied' : 'copy_fail'); setTimeout(function () { btn.textContent = I.t('copy'); }, 1800); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    else { try { var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); var ok = document.execCommand('copy'); ta.remove(); done(ok); } catch (e) { done(false); } }
  }

  function renderResults() {
    var run = st.run, box = $('results');
    if (!run || !run.result) { box.innerHTML = ''; return; }
    var r = run.result, cf = r.confidence, L = I.lang, live = r.data_mode === 'live_sentinel2';
    var valid = r.scenes.filter(function (s) { return s.status === 'valid'; }).length;
    var meanC = C.util.round(C.util.mean(r.scenes.map(function (s) { return s.cloud_pct; })), 1);
    var h = '<div class="printonly rep-head"><b>' + esc(I.t('rep_h')) + '</b><br>' + esc(I.t('rep_run')) + ': ' + esc(run.id || st.runId) + ' &middot; ' + esc(r.plot.name) + ' &middot; ' + esc(r.window.from) + ' &rarr; ' + esc(r.window.to) + '</div>';
    h += '<div class="card"><h2>' + esc(I.t('results')) + ' <span class="tag ' + (live ? 'l' : 's') + '">' + esc(I.t(live ? 'data_live' : 'data_synth')) + '</span></h2>';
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

    var bs = bareSoil(r), spec = stacSpec(r), specTxt = JSON.stringify(spec, null, 2);
    h += '<div class="card bs-card"><h2>' + esc(I.t('bs_h')) + '</h2><p><span class="tag s">' + esc(I.t('bs_tag')) + '</span></p><div class="tw"><table class="bs-tbl"><thead><tr><th>' + esc(I.t('bs_idx')) + '</th><th>' + esc(I.t('bs_rule')) + '</th><th>' + esc(I.t('bs_val')) + '</th></tr></thead><tbody>' +
      '<tr><td>NDVI</td><td dir="ltr">&lt; ' + BS.ndvi + '</td><td>' + (bs.min_ndvi == null ? esc(I.t('bs_na')) : esc(fmt('bs_ndvi_res', { n: bs.scenes_below_ndvi_threshold, m: bs.usable_scenes, min: bs.min_ndvi }))) + '</td></tr>' +
      '<tr><td>NBR2</td><td dir="ltr">&lt; ' + BS.nbr2 + '</td><td>' + esc(I.t('bs_na')) + '</td></tr>' +
      '<tr><td>BSI</td><td dir="ltr">&gt; ' + BS.bsi + '</td><td>' + esc(I.t('bs_na')) + '</td></tr></tbody></table></div><p class="small">' + esc(I.t('bs_note')) + '</p><p class="small bs-src">' + esc(I.t('bs_src')) + ' <a href="https://doi.org/10.3390/rs17162877" target="_blank" rel="noopener noreferrer" dir="ltr">doi:10.3390/rs17162877</a></p></div>';
    h += '<div class="card stac-card"><details id="stacBox"' + (st.stacOpen ? ' open' : '') + '><summary><span class="sum-t">' + esc(I.t('stac_h')) + '</span> <span class="tag n">' + esc(I.t('stac_tag')) + '</span></summary>' +
      '<p class="small">' + esc(I.t('stac_note')) + '</p><div class="stac-tools"><button type="button" class="btn ghost" id="stacCopy">' + esc(I.t('copy')) + '</button> <button type="button" class="btn primary" id="liveBtn"' + (st.live && st.live.status === 'busy' ? ' disabled' : '') + '>' + esc(I.t('live_btn')) + '</button></div>' +
      '<div id="liveOut" aria-live="polite">' + liveHtml(st.live) + '</div><p class="small">' + esc(I.t('live_note')) + '</p>' +
      '<pre class="stac-pre" dir="ltr" tabindex="0">' + esc(specTxt) + '</pre></details>' +
      '<pre class="printonly stac-pre" dir="ltr">' + esc(I.t('stac_h') + ' - ' + I.t('stac_tag') + '\n' + specTxt) + '</pre></div>';
    h += wiHtml(r, run);
    var seal = sealedAudit(run);
    h += '<div class="card seal-card"><b>' + esc(I.t('seal_h')) + '</b><div class="hash" dir="ltr" tabindex="0">' + seal.hash + '</div><p class="small">' + esc(I.t('seal_note')) + '</p></div>';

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
    h += '<div class="exports audit-actions"><button class="btn primary" type="button" data-a="audit">' + esc(I.t('act_json')) + '</button><button class="btn ghost" type="button" data-a="print">' + esc(I.t('act_print')) + '</button></div>';
    if (!run.review) h += '<p><small>' + esc(I.t('preview_prelim')) + '</small></p>';
    h += '</div>';
    h += '<div class="printonly signoff"><b>' + esc(signoffLine(run)) + '</b><br><small>' + esc(I.t('chip_cal')) + ' &middot; ' + esc(I.t('chip_sig')) + ' &middot; ' + esc(I.t(live ? 'data_live' : 'data_synth')) + '</small><br><small dir="ltr">SHA-256: ' + seal.hash + '</small></div>';
    box.innerHTML = h;
    var sb = $('stacBox'); if (sb) sb.addEventListener('toggle', function () { st.stacOpen = sb.open; });
    var sc = $('stacCopy'); if (sc) sc.addEventListener('click', function () { copyText(specTxt, sc); });
    wiWire(r);
    var lb = $('liveBtn'); if (lb) lb.addEventListener('click', function () {
      var rid = run.id; st.live = { status: 'busy' }; st.stacOpen = true; renderResults();
      liveCheck(spec).then(function (res) { if (st.run && st.run.id === rid) { st.live = res; st.stacOpen = true; renderResults(); } });
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-a]'), function (b) { b.addEventListener('click', function () { if (b.getAttribute('data-a') === 'audit') downloadAudit(); else window.print(); }); });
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
      st.runId = r.id; st.live = null; st.wi = null; st.events = []; st.run = null; renderTrace(); renderStepper(); renderResults(); poll();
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
    st.runId = id; st.live = null; st.wi = null; st.events = []; st.run = null; setTab('agent');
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
    Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) { var on = b.getAttribute('data-tab') === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; });
    ['agent', 'portfolio', 'audit', 'roadmap', 'about'].forEach(function (x) { $('tab-' + x).hidden = x !== t; });
    if (t === 'audit') loadAudit();
    if (t === 'portfolio') setTimeout(function () { if (PF.res.length) pfDrawMap(); }, 30);
    if (t === 'agent' && M.map) setTimeout(function () { M.map.invalidateSize(); if (M.poly) M.map.fitBounds(M.poly.getBounds(), { padding: [28, 28], maxZoom: 18, animate: false }); }, 50);
  }
  function rerender() { applyStatic(); updateMapText(); renderStepper(); renderTrace(false); renderResults(); renderAudit(); renderPortfolio(); }

  function setWindow(mode) {
    st.win = mode;
    if (mode === 'lock') { $('oFrom').value = '2025-12-01'; $('oTo').value = '2026-11-30'; }
    else { var today = new Date(); $('oTo').value = isoDay(today); $('oFrom').value = isoDay(new Date(today.getTime() - 365 * 86400000)); }
    $('winLock').setAttribute('aria-pressed', mode === 'lock'); $('winRoll').setAttribute('aria-pressed', mode === 'roll');
    $('winLock').classList.toggle('on', mode === 'lock'); $('winRoll').classList.toggle('on', mode === 'roll');
  }
  function init() {
    I.set(I.lang);
    setWindow('lock');
    pfWire();
    (function () {
      var out = $('vOut'), show = function (k, cls, extra) { out.className = 'vout ' + cls; out.textContent = I.t(k) + (extra ? ' ' + extra : ''); out.setAttribute('data-k', k); };
      var verify = function (txt) {
        var o; try { o = JSON.parse(txt); } catch (e) { return show('verify_err', 'bad'); }
        if (!o || !o.integrity || !o.integrity.sha256) return show('verify_none', 'bad');
        var body = JSON.parse(JSON.stringify(o)); delete body.integrity; var calc = sha256(canon(body));
        show(calc === o.integrity.sha256 ? 'verify_ok' : 'verify_bad', calc === o.integrity.sha256 ? 'ok' : 'bad', fmt('verify_hash', { a: o.integrity.sha256.slice(0, 12) + '...', b: calc.slice(0, 12) + '...' }));
      };
      $('vBtn').addEventListener('click', function () { verify($('vText').value); });
      $('vFile').addEventListener('change', function (e) { var f = e.target.files[0]; if (!f) return; var rd = new FileReader(); rd.onload = function () { $('vText').value = rd.result; verify(rd.result); }; rd.readAsText(f); });
    })();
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
    $('winLock').addEventListener('click', function () { setWindow('lock'); });
    $('winRoll').addEventListener('click', function () { setWindow('roll'); });
    ['oFrom', 'oTo'].forEach(function (id) { $(id).addEventListener('change', function () { var l = $('oFrom').value === '2025-12-01' && $('oTo').value === '2026-11-30'; st.win = l ? 'lock' : 'custom'; $('winLock').classList.toggle('on', l); $('winRoll').classList.remove('on'); $('winLock').setAttribute('aria-pressed', l); $('winRoll').setAttribute('aria-pressed', false); }); });
    var tabsEl = document.querySelector('.tabs');
    tabsEl.addEventListener('keydown', function (e) {
      var bs = Array.prototype.slice.call(tabsEl.querySelectorAll('button')), i = bs.indexOf(document.activeElement), rtl = document.documentElement.dir === 'rtl';
      if (i < 0) return;
      var d = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : e.key === 'Home' ? -99 : e.key === 'End' ? 99 : 0;
      if (!d) return; e.preventDefault();
      var n = d === -99 ? 0 : d === 99 ? bs.length - 1 : (i + d + bs.length) % bs.length; bs[n].focus(); setTab(bs[n].getAttribute('data-tab'));
    });
    $('fStatus').addEventListener('change', renderAudit); $('fSearch').addEventListener('input', renderAudit);
    $('fRefresh').addEventListener('click', loadAudit); $('fCsv').addEventListener('click', exportCsv);
  }
  document.addEventListener('DOMContentLoaded', init);
})();
