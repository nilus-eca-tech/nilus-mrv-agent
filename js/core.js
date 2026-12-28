/*
 * Nilus MRV Agent - core engine (isomorphic: Node.js server + browser static mode)
 *
 * Everything here is deterministic, rule-based and dependency-free:
 *   geometry -> imagery (synthetic or injected live provider) -> NDVI series
 *   -> anomaly detection -> confidence guardrail (abstain) -> human review gate
 *   -> bilingual dossier.
 *
 * HONESTY: outputs are "Monitoring Signals / Verification Readiness" only.
 * Nothing in this file issues, certifies or estimates carbon credits.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NilusCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = 'nilus-mrv-agent/1.0.0';
  var ALGO = 'heuristic-guardrail-v1';
  var FEDDAN_M2 = 4200; // 1 feddan = 4,200 m2 (0.42 ha) used for display conversion
  var HA_M2 = 10000;
  var PIXEL_M = 10; // Sentinel-2 10 m bands (B04/B08)
  var DEFAULT_REVIEWER = 'Lead Agronomist Reviewer (ARC Minya — Planned)';

  // ---------------------------------------------------------------- utils
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function round(x, d) { var m = Math.pow(10, d || 0); return Math.round(x * m) / m; }
  function T(en, ar) { return { en: en, ar: ar }; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function xmur3(str) {
    var h = 1779033703 ^ str.length;
    for (var i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
    return function () { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return (h ^= h >>> 16) >>> 0; };
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function makeRng(seedStr) { return mulberry32(xmur3(String(seedStr))()); }
  function gauss(rng) {
    var u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  }
  function median(a) {
    if (!a.length) return NaN;
    var b = a.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(b.length / 2);
    return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
  }
  function mean(a) { if (!a.length) return NaN; var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function quantile(a, q) {
    if (!a.length) return NaN;
    var b = a.slice().sort(function (x, y) { return x - y; });
    var pos = (b.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return b[lo] + (b[hi] - b[lo]) * (pos - lo);
  }
  var DAY = 86400000;
  function parseDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return NaN;
    var t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    return isNaN(t) ? NaN : t;
  }
  function fmtDate(t) {
    var d = new Date(t);
    return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2);
  }
  function doy(t) { var d = new Date(t); return Math.floor((t - Date.UTC(d.getUTCFullYear(), 0, 0)) / DAY); }
  function haOf(m2) { return m2 / HA_M2; }
  function feddanOf(m2) { return m2 / FEDDAN_M2; }

  // ------------------------------------------------------------- geometry
  function projectRing(ring) {
    var lat0 = mean(ring.map(function (p) { return p[1]; }));
    var lon0 = mean(ring.map(function (p) { return p[0]; }));
    var R = 6378137, k = Math.cos(lat0 * Math.PI / 180);
    return {
      lat0: lat0, lon0: lon0,
      pts: ring.map(function (p) {
        return [R * (p[0] - lon0) * Math.PI / 180 * k, R * (p[1] - lat0) * Math.PI / 180];
      })
    };
  }
  function shoelace(pts) {
    var a = 0;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = pts[(i + 1) % pts.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return Math.abs(a) / 2;
  }
  function perimeterOf(pts) {
    var s = 0;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = pts[(i + 1) % pts.length];
      s += Math.hypot(q[0] - p[0], q[1] - p[1]);
    }
    return s;
  }
  function segInter(a, b, c, d) {
    function o(p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); }
    var o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
    return (o1 * o2 < 0) && (o3 * o4 < 0);
  }
  function selfIntersects(pts) {
    var n = pts.length;
    for (var i = 0; i < n; i++) {
      for (var j = i + 1; j < n; j++) {
        if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
        if (segInter(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return true;
      }
    }
    return false;
  }
  function parseGeoJSON(input) {
    var g = input, warn = [];
    if (typeof g === 'string') { try { g = JSON.parse(g); } catch (e) { return { error: T('GeoJSON is not valid JSON.', 'صيغة GeoJSON غير صالحة.') }; } }
    if (g && g.type === 'FeatureCollection') g = g.features && g.features[0];
    if (g && g.type === 'Feature') g = g.geometry;
    if (!g || !g.type || !g.coordinates) return { error: T('GeoJSON must contain a Polygon.', 'يجب أن يحتوي GeoJSON على مضلع (Polygon).') };
    var ring;
    if (g.type === 'Polygon') ring = g.coordinates[0];
    else if (g.type === 'MultiPolygon') { ring = g.coordinates[0] && g.coordinates[0][0]; warn.push(T('MultiPolygon: only the first polygon is analysed.', 'مضلع متعدد: يتم تحليل المضلع الأول فقط.')); }
    else return { error: T('Geometry type must be Polygon.', 'نوع الشكل يجب أن يكون مضلعًا (Polygon).') };
    return { ring: ring, warnings: warn };
  }
  function parseCoordsText(text) {
    var rows = String(text || '').split(/[\n;]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    var ring = [];
    for (var i = 0; i < rows.length; i++) {
      var m = rows[i].split(/[\s,]+/).map(Number);
      if (m.length < 2 || !isFinite(m[0]) || !isFinite(m[1])) return { error: T('Line ' + (i + 1) + ' is not a coordinate pair.', 'السطر ' + (i + 1) + ' ليس زوج إحداثيات.') };
      var a = m[0], b = m[1];
      // auto-detect order: Egypt lat 21-32, lon 24-37
      if (a >= 21 && a <= 32 && b >= 24 && b <= 37) ring.push([b, a]); // lat,lon
      else ring.push([a, b]); // lon,lat
    }
    return { ring: ring, warnings: [] };
  }
  function parsePlot(plotInput) {
    var parsed;
    if (plotInput.geojson) parsed = parseGeoJSON(plotInput.geojson);
    else if (plotInput.coordsText) parsed = parseCoordsText(plotInput.coordsText);
    else return { ok: false, error: T('Provide GeoJSON or coordinates.', 'أدخل GeoJSON أو إحداثيات.') };
    if (parsed.error) return { ok: false, error: parsed.error };
    var ring = (parsed.ring || []).map(function (p) { return [Number(p[0]), Number(p[1])]; });
    for (var i = 0; i < ring.length; i++) {
      if (!isFinite(ring[i][0]) || !isFinite(ring[i][1]) || Math.abs(ring[i][1]) > 90 || Math.abs(ring[i][0]) > 180)
        return { ok: false, error: T('Coordinates out of range.', 'الإحداثيات خارج النطاق الصحيح.') };
    }
    if (ring.length > 1) {
      var f = ring[0], l = ring[ring.length - 1];
      if (f[0] === l[0] && f[1] === l[1]) ring.pop();
    }
    if (ring.length < 3) return { ok: false, error: T('A polygon needs at least 3 distinct vertices.', 'المضلع يحتاج 3 رؤوس مختلفة على الأقل.') };
    if (ring.length > 500) return { ok: false, error: T('Too many vertices (max 500).', 'عدد الرؤوس كبير (الحد الأقصى 500).') };
    var pr = projectRing(ring);
    if (selfIntersects(pr.pts)) return { ok: false, error: T('Polygon edges cross each other.', 'أضلاع المضلع تتقاطع.') };
    var area = shoelace(pr.pts), per = perimeterOf(pr.pts);
    if (area < 100) return { ok: false, error: T('Plot is smaller than one 10 m pixel (100 m2).', 'القطعة أصغر من بكسل واحد (100 م2).') };
    if (area > 5e7) return { ok: false, error: T('Plot exceeds the 5,000 ha demo limit.', 'القطعة تتجاوز حد العرض (5000 هكتار).') };
    var lons = ring.map(function (p) { return p[0]; }), lats = ring.map(function (p) { return p[1]; });
    var warnings = (parsed.warnings || []).slice();
    var cen = [mean(lons), mean(lats)];
    if (cen[1] < 21 || cen[1] > 32 || cen[0] < 24 || cen[0] > 37)
      warnings.push(T('Location is outside Egypt; demo calibration assumptions are Egypt-oriented.', 'الموقع خارج مصر؛ افتراضات العرض موجهة لمصر.'));
    // Pure (inner) pixel estimate: inward offset by one pixel (10 m): A - P*d + 4*d^2
    var d = PIXEL_M;
    var inner = Math.max(0, area - per * d + 4 * d * d);
    return {
      ok: true, ring: ring, vertices: ring.length, areaM2: area, perimeterM: per, centroid: cen,
      bbox: [Math.min.apply(null, lons), Math.min.apply(null, lats), Math.max.apply(null, lons), Math.max.apply(null, lats)],
      purePixels: Math.round(inner / (PIXEL_M * PIXEL_M)), totalPixels: Math.round(area / (PIXEL_M * PIXEL_M)),
      mixedFraction: clamp(1 - inner / area, 0, 1), warnings: warnings
    };
  }

  // -------------------------------------------------------------- presets
  var PRESETS = [
    { id: 'A', crop: 'mango', irrigation: 'drip', center: [30.745, 28.105], w: 300, h: 140, rot: 8,
      name: T('Demo Plot A - mango orchard (4.2 ha)', 'قطعة تجريبية أ - بستان مانجو (4.2 هكتار)') },
    { id: 'B', crop: 'wheat', irrigation: 'flood', center: [30.712, 28.312], w: 500, h: 240, rot: -5,
      name: T('Demo Plot B - wheat field (12 ha)', 'قطعة تجريبية ب - حقل قمح (12 هكتار)') },
    { id: 'C', crop: 'vegetables', irrigation: 'flood', center: [30.756, 28.083], w: 80, h: 75, rot: 12,
      name: T('Demo Plot C - smallholder vegetables (0.6 ha)', 'قطعة تجريبية ج - خضروات حائز صغير (0.6 هكتار)') },
    { id: 'D', crop: 'olive', irrigation: 'drip', center: [30.540, 28.020], w: 220, h: 95, rot: 0, event: 'stress',
      name: T('Demo Plot D - olive, synthetic stress event (2.1 ha)', 'قطعة تجريبية د - زيتون مع حدث إجهاد اصطناعي (2.1 هكتار)') }
  ];
  function presetPolygon(p) {
    var rng = makeRng('preset-' + p.id), lat = p.center[1], lon = p.center[0];
    var corners = [[-p.w / 2, -p.h / 2], [p.w / 2, -p.h / 2], [p.w / 2, p.h / 2], [-p.w / 2, p.h / 2]];
    var th = p.rot * Math.PI / 180, ring = [];
    corners.forEach(function (c, i) {
      var jx = (rng() - 0.5) * 6, jy = (rng() - 0.5) * 6; // few metres of irregularity
      var x = c[0] + jx, y = c[1] + jy;
      var xr = x * Math.cos(th) - y * Math.sin(th), yr = x * Math.sin(th) + y * Math.cos(th);
      ring.push([round(lon + xr / (111320 * Math.cos(lat * Math.PI / 180)), 6), round(lat + yr / 110574, 6)]);
    });
    ring.push(ring[0].slice());
    return { type: 'Polygon', coordinates: [ring] };
  }
  function getPresets() {
    return PRESETS.map(function (p) {
      return { id: p.id, name: p.name, crop: p.crop, irrigation: p.irrigation, geojson: presetPolygon(p),
        note: T('Illustrative coordinates in Minya governorate; not a surveyed farm boundary.', 'إحداثيات توضيحية في محافظة المنيا؛ ليست حدود مزرعة مسوحة.') };
    });
  }

  var CROPS = ['mango', 'olive', 'citrus', 'date_palm', 'banana', 'grapes', 'wheat', 'maize', 'sugarcane', 'vegetables', 'other'];
  var IRRIGATION = ['drip', 'sprinkler', 'flood', 'pivot', 'rainfed'];

  // ---------------------------------------------------- synthetic imagery
  function bump(d, peak, sigma) { var x = (d - peak) / sigma; return Math.exp(-0.5 * x * x); }
  // Illustrative phenology curves for SYNTHETIC data only. Not an agronomic reference.
  function cropBase(crop, d) {
    switch (crop) {
      case 'mango': return 0.52 + 0.06 * Math.sin(2 * Math.PI * (d - 100) / 365);
      case 'citrus': return 0.55 + 0.04 * Math.sin(2 * Math.PI * (d - 90) / 365);
      case 'olive': return 0.40 + 0.04 * Math.sin(2 * Math.PI * (d - 110) / 365);
      case 'date_palm': return 0.36 + 0.03 * Math.sin(2 * Math.PI * (d - 120) / 365);
      case 'banana': return 0.62 + 0.05 * Math.sin(2 * Math.PI * (d - 120) / 365);
      case 'grapes': return 0.20 + 0.45 * bump(d, 190, 55);
      case 'wheat': return 0.15 + 0.62 * (bump(d, 60, 32) + bump(d, 425, 32));
      case 'maize': return 0.15 + 0.65 * bump(d, 210, 30);
      case 'sugarcane': return 0.38 + 0.32 * Math.sin(2 * Math.PI * (d - 150) / 365);
      case 'vegetables': return 0.20 + 0.50 * (bump(d, 45, 38) + bump(d, 410, 38));
      default: return 0.35 + 0.20 * Math.sin(2 * Math.PI * (d - 120) / 365);
    }
  }
  function smoothstep(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }

  function generateSyntheticScenes(plot, opts) {
    var fromT = parseDate(opts.from), toT = parseDate(opts.to);
    // seed uses the English preset name so Arabic and English runs of the same preset are identical
    var pre = plot.presetId ? PRESETS.filter(function (x) { return x.id === plot.presetId; })[0] : null;
    var rng = makeRng([pre ? pre.name.en : plot.name, plot.crop, opts.from, opts.to, plot.presetId || '', opts.simulateCloudy ? 'cloudy' : 'normal'].join('|'));
    var offset = Math.floor(rng() * 5);
    var scenes = [], span = toT - fromT;
    var eventOn = plot.presetId && (PRESETS.filter(function (p) { return p.id === plot.presetId; })[0] || {}).event === 'stress';
    for (var t = fromT + offset * DAY; t <= toT; t += 5 * DAY) {
      var r = rng(), cloud;
      if (opts.simulateCloudy) cloud = r < 0.85 ? 45 + rng() * 55 : rng() * 20;
      else cloud = r < 0.72 ? rng() * 6 : r < 0.9 ? 6 + rng() * 30 : 36 + rng() * 60;
      var d = doy(t), base = cropBase(plot.crop, d);
      if (eventOn) { var f = (t - fromT) / span; base *= 1 - 0.8 * smoothstep((f - 0.5) / 0.05) * (1 - smoothstep((f - 0.74) / 0.08)); }
      var m = plot.mixedFraction, w = 0.7 * m;
      var obs = (1 - w) * base + w * 0.12 + gauss(rng) * (0.012 + 0.06 * m);
      var raw = obs * (1 - 0.65 * cloud / 100) + gauss(rng) * (0.01 + 0.002 * cloud);
      if (cloud > 5 && cloud <= 30 && rng() < 0.12) raw *= 0.7; // undetected cloud shadow
      scenes.push({ date: fmtDate(t), cloud_pct: round(cloud, 1), ndvi_raw: round(clamp(raw, -0.1, 0.95), 3) });
    }
    return scenes;
  }

  // ------------------------------------------------------- series + stats
  function applyCloudMask(scenes, thr) {
    return scenes.map(function (s) {
      var o = { date: s.date, cloud_pct: s.cloud_pct, ndvi_raw: s.ndvi_raw, status: 'valid', reason: null };
      if (s.cloud_pct > thr) { o.status = 'cloud_masked'; o.reason = 'cloud>' + thr; }
      return o;
    });
  }
  function applyTemporalFilter(scenes) {
    var valid = scenes.filter(function (s) { return s.status === 'valid'; });
    var removed = 0;
    valid.forEach(function (s, i) {
      var nb = [];
      for (var k = Math.max(0, i - 2); k <= Math.min(valid.length - 1, i + 2); k++) if (k !== i) nb.push(valid[k].ndvi_raw);
      if (nb.length >= 3) {
        var med = median(nb);
        if (s.ndvi_raw < med - 0.18 && s.cloud_pct > 2) { s.status = 'temporal_filtered'; s.reason = 'suspected cloud shadow / contamination'; removed++; }
      }
    });
    return removed;
  }
  function solve(A, b) {
    var n = b.length, i, j, k;
    for (i = 0; i < n; i++) {
      var piv = i;
      for (j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[piv][i])) piv = j;
      var tmp = A[i]; A[i] = A[piv]; A[piv] = tmp; var tb = b[i]; b[i] = b[piv]; b[piv] = tb;
      if (Math.abs(A[i][i]) < 1e-12) return null;
      for (j = i + 1; j < n; j++) {
        var f = A[j][i] / A[i][i];
        for (k = i; k < n; k++) A[j][k] -= f * A[i][k];
        b[j] -= f * b[i];
      }
    }
    var x = new Array(n);
    for (i = n - 1; i >= 0; i--) {
      var s = b[i];
      for (j = i + 1; j < n; j++) s -= A[i][j] * x[j];
      x[i] = s / A[i][i];
    }
    return x;
  }
  function harmonicFeat(t, K) {
    var w = 2 * Math.PI / 365.25, f = [1];
    for (var k = 1; k <= K; k++) { f.push(Math.cos(k * w * t)); f.push(Math.sin(k * w * t)); }
    return f;
  }
  function fitOnce(pts, K) {
    var n = pts.length, p = 1 + 2 * K, i, j, r, A = [], b = [];
    for (i = 0; i < p; i++) { A.push(new Array(p).fill(0)); b.push(0); }
    for (r = 0; r < n; r++) {
      var x = harmonicFeat(pts[r].t, K);
      for (i = 0; i < p; i++) { b[i] += x[i] * pts[r].y; for (j = 0; j < p; j++) A[i][j] += x[i] * x[j]; }
    }
    for (i = 0; i < p; i++) A[i][i] += 1e-6;
    var coef = solve(A, b);
    if (!coef) return null;
    return { K: K, coef: coef, predict: function (t) { var f = harmonicFeat(t, K), s = 0; for (var q = 0; q < p; q++) s += coef[q] * f[q]; return s; } };
  }
  // Robust seasonal baseline: 1 harmonic, iteratively trimming strong negative outliers so that
  // multi-week stress events are not absorbed into the baseline.
  function fitHarmonic(pts) {
    if (pts.length < 8) return null;
    var K = (pts.length >= 25 && pts[pts.length - 1].t - pts[0].t >= 250) ? 2 : 1, fit = fitOnce(pts, K), it;
    for (it = 0; it < 4 && fit; it++) {
      var res = pts.map(function (q) { return q.y - fit.predict(q.t); });
      var sg = Math.max(1.4826 * median(res.map(function (x) { return Math.abs(x - median(res)); })), 0.015);
      var keep = pts.filter(function (q, i) { return res[i] > -1.1 * sg && res[i] < 3 * sg; });
      if (keep.length < Math.max(8, pts.length * 0.6)) break;
      var nf = fitOnce(keep, K);
      if (!nf) break;
      fit = nf;
    }
    return fit;
  }
  function slopePer30(pts) {
    var n = pts.length;
    if (n < 3) return NaN;
    var mt = mean(pts.map(function (p) { return p.t; })), my = mean(pts.map(function (p) { return p.y; })), num = 0, den = 0;
    pts.forEach(function (p) { num += (p.t - mt) * (p.y - my); den += (p.t - mt) * (p.t - mt); });
    return den ? 30 * num / den : NaN;
  }

  // ----------------------------------------------------- anomaly + guard
  function detectAnomalies(validPts, fit, windowDays) {
    var flags = [], i;
    var resid = null, sigma = NaN;
    if (fit) {
      resid = validPts.map(function (p) { return p.y - fit.predict(p.t); });
      var med = median(resid);
      sigma = 1.4826 * median(resid.map(function (r) { return Math.abs(r - med); }));
      sigma = Math.max(sigma, 0.01);
      var thr = Math.max(3 * sigma, 0.09), sus = Math.max(1.2 * sigma, 0.05), used = {};
      var run = [];
      var closeRun = function () {
        if (run.length >= 3) {
          var a = validPts[run[0]], z = validPts[run[run.length - 1]];
          flags.push({ type: 'sustained_decline', date: a.date, from: a.date, to: z.date,
            magnitude: round(mean(run.map(function (k) { return resid[k]; })), 3),
            en: 'Sustained NDVI decline below the seasonal baseline (' + a.date + ' to ' + z.date + ').',
            ar: 'انخفاض مستمر في NDVI عن خط الأساس الموسمي (' + a.date + ' إلى ' + z.date + ').' });
          run.forEach(function (k) { used[k] = true; });
        }
        run = [];
      };
      for (i = 0; i < resid.length; i++) { if (resid[i] < -sus) run.push(i); else closeRun(); }
      closeRun();
      for (i = 0; i < resid.length; i++) {
        if (used[i]) continue;
        if (resid[i] < -thr) flags.push({ type: 'drop', date: validPts[i].date, magnitude: round(resid[i], 3),
          en: 'Abrupt NDVI drop on ' + validPts[i].date + ' (' + round(resid[i], 2) + ' vs baseline).',
          ar: 'انخفاض حاد في NDVI بتاريخ ' + validPts[i].date + ' (' + round(resid[i], 2) + ' مقابل خط الأساس).' });
        else if (resid[i] > thr) flags.push({ type: 'spike', date: validPts[i].date, magnitude: round(resid[i], 3),
          en: 'Unusual NDVI spike on ' + validPts[i].date + ' (+' + round(resid[i], 2) + ' vs baseline).',
          ar: 'ارتفاع غير معتاد في NDVI بتاريخ ' + validPts[i].date + ' (+' + round(resid[i], 2) + ' مقابل خط الأساس).' });
      }
    }
    return { flags: flags, sigma: sigma, resid: resid };
  }
  function longestGapDays(validPts, startT, endT) {
    var pts = [startT].concat(validPts.map(function (p) { return startT + p.t * DAY; }), [endT]);
    var g = 0;
    for (var i = 1; i < pts.length; i++) g = Math.max(g, (pts[i] - pts[i - 1]) / DAY);
    return Math.round(g);
  }

  function confidenceCheck(ctx) {
    var cov = ctx.total ? ctx.valid / ctx.total : 0;
    var comp = {
      coverage: clamp(cov / 0.8, 0, 1),
      gaps: clamp(1 - (ctx.gap - 15) / 60, 0, 1),
      purity: clamp(ctx.purePixels / 100, 0, 1),
      noise: isFinite(ctx.sigma) ? clamp(1 - (ctx.sigma - 0.02) / 0.08, 0, 1) : 0
    };
    var score = round(100 * (0.35 * comp.coverage + 0.20 * comp.gaps + 0.30 * comp.purity + 0.15 * comp.noise), 0);
    var reasons = [];
    if (ctx.areaM2 < HA_M2) reasons.push({ code: 'AREA_LT_1HA', en: 'Plot area is below 1 ha (mixed-pixel risk at 10 m resolution).', ar: 'مساحة القطعة أقل من 1 هكتار (خطر البكسلات المختلطة بدقة 10 م).' });
    if (ctx.purePixels < 30) reasons.push({ code: 'LOW_PURE_PIXELS', en: 'Fewer than 30 pure pixels remain after removing edge pixels.', ar: 'أقل من 30 بكسلاً نقياً بعد استبعاد بكسلات الحافة.' });
    if (cov < 0.5) reasons.push({ code: 'LOW_COVERAGE', en: 'Fewer than 50% of scenes are usable after cloud masking.', ar: 'أقل من 50% من المشاهد صالحة بعد حجب الغيوم.' });
    if (ctx.valid < 6) reasons.push({ code: 'TOO_FEW_SCENES', en: 'Fewer than 6 clear scenes in the window.', ar: 'أقل من 6 مشاهد صافية في الفترة.' });
    if (ctx.gap > 60) reasons.push({ code: 'LONG_GAP', en: 'A gap longer than 60 days without a clear scene.', ar: 'فجوة تزيد على 60 يومًا بدون مشهد صافٍ.' });
    if (score < ctx.threshold) reasons.push({ code: 'LOW_SCORE', en: 'Confidence score is below the threshold (' + score + ' < ' + ctx.threshold + ').', ar: 'درجة الثقة أقل من الحد (' + score + ' < ' + ctx.threshold + ').' });
    return { score: score, threshold: ctx.threshold, components: {
      coverage: round(comp.coverage, 2), gaps: round(comp.gaps, 2), purity: round(comp.purity, 2), noise: round(comp.noise, 2) },
      weights: { coverage: 0.35, gaps: 0.20, purity: 0.30, noise: 0.15 }, abstain: reasons.length > 0, reasons: reasons };
  }


  // ---------------------------------------------------------- explanation
  function buildFacts(result) {
    var sc = result.scenes;
    return {
      data_mode: result.data_mode,
      plot: { crop: result.plot.crop, irrigation: result.plot.irrigation, area_ha: result.plot.area_ha, pure_pixels: result.plot.pure_pixels },
      imagery: { scenes: sc.length, used: sc.filter(function (x) { return x.status === 'valid'; }).length,
        cloud_masked: sc.filter(function (x) { return x.status === 'cloud_masked'; }).length,
        temporal_filtered: sc.filter(function (x) { return x.status === 'temporal_filtered'; }).length,
        mean_cloud_pct: round(mean(sc.map(function (x) { return x.cloud_pct; })), 1), longest_gap_days: result.longest_gap_days },
      ndvi: result.summary, anomalies: result.anomalies.map(function (a) { return { type: a.type, date: a.date, magnitude: a.magnitude }; }),
      confidence: { score: result.confidence.score, threshold: result.confidence.threshold, abstain: result.confidence.abstain, reasons: result.confidence.reasons.map(function (r) { return r.code; }) },
      readiness: result.readiness
    };
  }
  function deterministicExplain(f) {
    var en = [], ar = [], n = f.imagery;
    en.push('Imagery: ' + n.used + ' of ' + n.scenes + ' scenes were usable (' + n.cloud_masked + ' cloud-masked, ' + n.temporal_filtered + ' removed by the temporal filter; mean cloud ' + n.mean_cloud_pct + '%).');
    ar.push('الصور: ' + n.used + ' من ' + n.scenes + ' مشهدًا صالحًا (' + n.cloud_masked + ' محجوبًا بالغيوم، و' + n.temporal_filtered + ' مستبعدًا بالمرشح الزمني؛ متوسط الغيوم ' + n.mean_cloud_pct + '%).');
    if (f.confidence.abstain) {
      en.push('The agent ABSTAINED (confidence ' + f.confidence.score + '/100; reasons: ' + f.confidence.reasons.join(', ') + '). No NDVI trend is reported as a signal.');
      ar.push('امتنع الوكيل (الثقة ' + f.confidence.score + '/100؛ الأسباب: ' + f.confidence.reasons.join('، ') + '). لا يُعرض اتجاه NDVI كإشارة.');
      en.push('Priority: 1) physical field check of the plot boundary and crop status; 2) re-run when a larger verified boundary or clearer scenes exist; 3) do not design soil sampling from this run alone.');
      ar.push('الأولويات: 1) فحص ميداني لحدود القطعة وحالة المحصول؛ 2) إعادة التشغيل عند توفر حدود أكبر موثقة أو مشاهد أصفى؛ 3) عدم تصميم أخذ العينات اعتمادًا على هذه العملية وحدها.');
    } else {
      var T_ = f.ndvi ? C_TRENDS[f.ndvi.trend] : null;
      if (f.ndvi) {
        en.push('NDVI: mean ' + f.ndvi.mean + ', peak ' + f.ndvi.peak + ' on ' + f.ndvi.peak_date + '; trend ' + T_.en + '.');
        ar.push('NDVI: المتوسط ' + f.ndvi.mean + '، الذروة ' + f.ndvi.peak + ' بتاريخ ' + f.ndvi.peak_date + '؛ الاتجاه: ' + T_.ar + '.');
      }
      var hard = f.anomalies.filter(function (a) { return a.type !== 'data_gap'; });
      if (hard.length) {
        en.push(hard.length + ' anomaly flag(s): ' + hard.map(function (a) { return a.type + (a.date ? ' ' + a.date : ''); }).join('; ') + '.');
        ar.push(hard.length + ' علامة شذوذ: ' + hard.map(function (a) { return a.type + (a.date ? ' ' + a.date : ''); }).join('؛ ') + '.');
        en.push('Priority: 1) agronomist to check the flagged dates against irrigation / management records; 2) request a physical check if the cause is unexplained; 3) design soil sampling only after the flags are explained.');
        ar.push('الأولويات: 1) أن يطابق المهندس التواريخ المعلّمة مع سجلات الري والإدارة؛ 2) طلب فحص ميداني إن لم يُفسَّر السبب؛ 3) تصميم أخذ العينات بعد تفسير العلامات.');
      } else {
        en.push('No anomaly flags. Priority: 1) agronomist confirms the plot boundary; 2) proceed to soil-sampling design pending human approval; 3) SOC laboratory calibration is planned for Q1 2027.');
        ar.push('لا توجد علامات شذوذ. الأولويات: 1) تأكيد المهندس لحدود القطعة؛ 2) الانتقال لتصميم أخذ العينات بعد الموافقة البشرية؛ 3) معايرة SOC المعملية مخططة للربع الأول 2027.');
      }
    }
    en.push('Monitoring signal only - not an issued credit.'); ar.push('إشارة مراقبة فقط - ليست رصيدًا صادرًا.');
    return { en: en.join('\n'), ar: ar.join('\n') };
  }
  var C_TRENDS = { greening: T('greening', 'اخضرار متزايد'), stable: T('stable', 'مستقر'), declining: T('declining', 'تراجع') };
  function saneNarrative(x) {
    if (!x || typeof x.en !== 'string' || typeof x.ar !== 'string') return false;
    if (x.en.length < 40 || x.ar.length < 20 || x.en.length > 2500 || x.ar.length > 2800) return false;
    var en = x.en.replace(/not an issued credit/gi, '');
    return !/\b(issued? (a )?(carbon )?credits?|certif(y|ied|ies)|tCO2|tons? of carbon)\b/i.test(en);
  }

  // ------------------------------------------------------------ labels
  var DECISIONS = {
    approve_sampling: T('Approve for Soil Sampling', 'الموافقة على أخذ عينات التربة'),
    request_physical_check: T('Request Physical Check', 'طلب فحص ميداني'),
    flag_data_issue: T('Flag Data Issue', 'الإبلاغ عن مشكلة في البيانات')
  };
  var READINESS = {
    ABSTAINED_MANUAL_CHECK: T('Low Confidence - Manual Check Required', 'ثقة منخفضة - مطلوب فحص يدوي'),
    READY_FOR_SAMPLING_DESIGN: T('Ready for soil-sampling design (pending human review)', 'جاهزة لتصميم أخذ العينات (بانتظار المراجعة البشرية)'),
    REVIEW_ANOMALIES_FIRST: T('Review anomaly flags before sampling', 'راجع علامات الشذوذ قبل أخذ العينات')
  };
  var TRENDS = { greening: T('greening', 'اخضرار متزايد'), stable: T('stable', 'مستقر'), declining: T('declining', 'تراجع') };

  // ------------------------------------------------------------ validate
  function validateInput(body) {
    var errs = [], b = body || {}, p = b.plot || {}, o = b.options || {};
    var name = String(p.name || '').trim().slice(0, 80);
    if (!name) errs.push(T('Farm / plot name is required.', 'اسم المزرعة / القطعة مطلوب.'));
    if (CROPS.indexOf(p.crop) < 0) errs.push(T('Choose a crop type.', 'اختر نوع المحصول.'));
    if (IRRIGATION.indexOf(p.irrigation) < 0) errs.push(T('Choose an irrigation method.', 'اختر طريقة الري.'));
    var from = String(o.from || ''), to = String(o.to || '');
    var fT = parseDate(from), tT = parseDate(to);
    if (isNaN(fT) || isNaN(tT)) errs.push(T('Dates must be YYYY-MM-DD.', 'التواريخ بصيغة YYYY-MM-DD.'));
    else if (tT <= fT) errs.push(T('End date must be after start date.', 'تاريخ النهاية يجب أن يكون بعد البداية.'));
    else if ((tT - fT) / DAY > 400) errs.push(T('Date window is limited to 400 days.', 'نافذة التاريخ محدودة بـ 400 يوم.'));
    var geo = parsePlot({ geojson: p.geojson, coordsText: p.coordsText });
    if (!geo.ok) errs.push(geo.error);
    if (errs.length) return { ok: false, errors: errs };
    var area = null;
    if (p.area && isFinite(Number(p.area.value)) && Number(p.area.value) > 0)
      area = { value: Number(p.area.value), unit: p.area.unit === 'feddan' ? 'feddan' : 'ha' };
    var preset = PRESETS.filter(function (x) { return x.id === p.presetId; })[0];
    var thr = clamp(Number(o.cloudThreshold) || 30, 5, 80), cthr = clamp(Number(o.confidenceThreshold) || 60, 40, 80);
    return { ok: true, input: {
      plot: { name: name, crop: p.crop, irrigation: p.irrigation, geojson: p.geojson || null, coordsText: p.coordsText || null,
        declaredArea: area, presetId: preset ? preset.id : null },
      options: { from: from, to: to, cloudThreshold: thr, confidenceThreshold: cthr, simulateCloudy: !!o.simulateCloudy,
        pace: o.pace === 'fast' ? 'fast' : 'normal', reviewer: String(o.reviewer || DEFAULT_REVIEWER).trim().slice(0, 80) || DEFAULT_REVIEWER }
    } };
  }

  // -------------------------------------------------------------- agent
  async function runAgent(input, hooks) {
    var emit = hooks.emit, sleep = hooks.sleep || function () { return Promise.resolve(); };
    var provider = hooks.imagery;
    var pace = input.options.pace === 'fast' ? 0.15 : 1;
    var delay = function (ms) { return sleep(ms * pace); };
    var ev = async function (step, kind, en, ar, data, ms) {
      await emit({ step: step, kind: kind, en: en, ar: ar, data: data || null });
      await delay(ms == null ? 320 : ms);
    };
    var opts = input.options, geo = parsePlot({ geojson: input.plot.geojson, coordsText: input.plot.coordsText });
    var plot = { name: input.plot.name, crop: input.plot.crop, irrigation: input.plot.irrigation, presetId: input.plot.presetId,
      mixedFraction: geo.mixedFraction };
    var cropLabel = input.plot.crop;

    // ---- Step 1
    await ev(1, 'step', 'Step 1 - Ingest plot', 'الخطوة 1 - استقبال القطعة', { state: 'start' }, 150);
    await ev(1, 'tool', 'tool: plot.validate_geometry -> ' + geo.vertices + ' vertices; polygon area ' + round(haOf(geo.areaM2), 2) + ' ha (' + round(feddanOf(geo.areaM2), 1) + ' feddan); crop=' + cropLabel + ', irrigation=' + input.plot.irrigation + '.',
      'أداة: plot.validate_geometry -> ' + geo.vertices + ' رأس؛ مساحة المضلع ' + round(haOf(geo.areaM2), 2) + ' هكتار (' + round(feddanOf(geo.areaM2), 1) + ' فدان)؛ المحصول=' + cropLabel + '، الري=' + input.plot.irrigation + '.');
    var da = input.plot.declaredArea;
    if (da) {
      var declM2 = da.unit === 'feddan' ? da.value * FEDDAN_M2 : da.value * HA_M2;
      var diff = Math.abs(declM2 - geo.areaM2) / geo.areaM2 * 100;
      if (diff > 15) await ev(1, 'warn', 'Declared area differs from polygon area by ' + round(diff, 0) + '% - the polygon area is used.',
        'المساحة المُدخلة تختلف عن مساحة المضلع بنسبة ' + round(diff, 0) + '% - سيتم اعتماد مساحة المضلع.');
    }
    geo.warnings.forEach(function (w) { /* emitted below */ });
    for (var wi = 0; wi < geo.warnings.length; wi++) await ev(1, 'warn', geo.warnings[wi].en, geo.warnings[wi].ar);
    await ev(1, 'tool', 'tool: plot.estimate_pure_pixels -> ' + geo.purePixels + ' pure 10 m pixels of ' + geo.totalPixels + ' (' + round(geo.mixedFraction * 100, 0) + '% edge / mixed).',
      'أداة: plot.estimate_pure_pixels -> ' + geo.purePixels + ' بكسل نقي (10 م) من ' + geo.totalPixels + ' (' + round(geo.mixedFraction * 100, 0) + '% حافة / مختلط).');
    if (geo.areaM2 < HA_M2) await ev(1, 'warn', 'Plot is below 1 ha: mixed-pixel risk is high; the safety guardrail will be strict.',
      'القطعة أقل من 1 هكتار: خطر البكسلات المختلطة مرتفع؛ سيتم تشديد حاجز الأمان.');
    await ev(1, 'step', 'Step 1 complete.', 'اكتملت الخطوة 1.', { state: 'ok' }, 120);

    // ---- Step 2
    await ev(2, 'step', 'Step 2 - Fetch & cloud-mask imagery', 'الخطوة 2 - جلب الصور وحجب الغيوم', { state: 'start' }, 150);
    if (opts.simulateCloudy) await ev(2, 'warn', 'Edge-case simulation is ON: heavy synthetic cloud cover is injected (demo only).',
      'محاكاة الحالة الحدّية مفعّلة: يتم حقن غطاء سحابي اصطناعي كثيف (للعرض فقط).');
    await ev(2, 'tool', 'tool: s2.search_scenes(product=Sentinel-2 L2A, window=' + opts.from + ' -> ' + opts.to + ', bbox=[' + geo.bbox.map(function (x) { return round(x, 4); }).join(', ') + '])',
      'أداة: s2.search_scenes(المنتج=Sentinel-2 L2A، الفترة=' + opts.from + ' -> ' + opts.to + ')');
    var img = await provider(plot, geo, opts);
    (img.notes || []).forEach(function () { });
    for (var ni = 0; ni < (img.notes || []).length; ni++) await ev(2, 'warn', img.notes[ni].en, img.notes[ni].ar);
    var live = img.mode === 'live_sentinel2';
    var scenes = applyCloudMask(img.scenes, opts.cloudThreshold);
    var meanCloud = mean(scenes.map(function (s) { return s.cloud_pct; }));
    await ev(2, 'tool', 'result: ' + scenes.length + ' acquisitions found; mean cloud cover ' + round(meanCloud, 1) + '%. Data source: ' + (live ? 'LIVE Sentinel-2 (Copernicus Data Space)' : 'SYNTHETIC DEMO DATA (not an observation of this plot)') + '.',
      'النتيجة: ' + scenes.length + ' مشهد؛ متوسط الغيوم ' + round(meanCloud, 1) + '%. المصدر: ' + (live ? 'بيانات حية Sentinel-2 (Copernicus Data Space)' : 'بيانات اصطناعية تجريبية (ليست رصدًا لهذه القطعة)') + '.');
    var kept1 = scenes.filter(function (s) { return s.status === 'valid'; }).length;
    await ev(2, 'tool', 'tool: s2.cloud_mask(cloud <= ' + opts.cloudThreshold + '%) -> kept ' + kept1 + ', masked ' + (scenes.length - kept1) + '.',
      'أداة: s2.cloud_mask(الغيوم <= ' + opts.cloudThreshold + '%) -> تم الإبقاء على ' + kept1 + ' وحجب ' + (scenes.length - kept1) + '.');
    var removedT = applyTemporalFilter(scenes);
    await ev(2, 'tool', 'tool: s2.temporal_filter(window=+/-2 scenes) -> ' + removedT + ' scene(s) removed as suspected cloud shadow / contamination.',
      'أداة: s2.temporal_filter(نافذة=±2 مشهد) -> تمت إزالة ' + removedT + ' مشهد (اشتباه ظل سحاب / تلوث).');
    var valid = scenes.filter(function (s) { return s.status === 'valid'; });
    await ev(2, valid.length ? 'ok' : 'warn', 'Usable clear scenes: ' + valid.length + ' of ' + scenes.length + '.', 'المشاهد الصافية الصالحة: ' + valid.length + ' من ' + scenes.length + '.');
    await ev(2, 'step', 'Step 2 complete.', 'اكتملت الخطوة 2.', { state: 'ok' }, 120);

    // ---- Step 3
    await ev(3, 'step', 'Step 3 - Compute NDVI time series', 'الخطوة 3 - حساب السلسلة الزمنية لـ NDVI', { state: 'start' }, 150);
    var startT = parseDate(opts.from), endT = parseDate(opts.to);
    var pts = valid.map(function (s) { return { date: s.date, t: (parseDate(s.date) - startT) / DAY, y: s.ndvi_raw }; });
    await ev(3, 'tool', 'tool: ndvi.compute_series -> ' + pts.length + ' NDVI values from clear scenes (NDVI = (B08 - B04) / (B08 + B04)).',
      'أداة: ndvi.compute_series -> ' + pts.length + ' قيمة NDVI من المشاهد الصافية (NDVI = (B08 - B04) / (B08 + B04)).');
    var summary = null, trend = 'stable';
    if (pts.length >= 3) {
      var ys = pts.map(function (p) { return p.y; });
      var imax = ys.indexOf(Math.max.apply(null, ys)), imin = ys.indexOf(Math.min.apply(null, ys));
      var third = Math.max(1, Math.floor(pts.length / 3));
      var dTrend = mean(ys.slice(-third)) - mean(ys.slice(0, third));
      trend = dTrend > 0.05 ? 'greening' : dTrend < -0.05 ? 'declining' : 'stable';
      summary = { n: pts.length, mean: round(mean(ys), 3), peak: round(ys[imax], 3), peak_date: pts[imax].date, trough: round(ys[imin], 3), trough_date: pts[imin].date,
        amplitude_p10_p90: round(quantile(ys, 0.9) - quantile(ys, 0.1), 3), slope_per_30d: round(slopePer30(pts), 4), trend: trend };
      await ev(3, 'tool', 'tool: ndvi.seasonal_summary -> peak ' + summary.peak + ' on ' + summary.peak_date + '; mean ' + summary.mean + '; amplitude (p90-p10) ' + summary.amplitude_p10_p90 + '; trend: ' + TRENDS[trend].en + '.',
        'أداة: ndvi.seasonal_summary -> الذروة ' + summary.peak + ' بتاريخ ' + summary.peak_date + '؛ المتوسط ' + summary.mean + '؛ السعة (p90-p10) ' + summary.amplitude_p10_p90 + '؛ الاتجاه: ' + TRENDS[trend].ar + '.');
    } else await ev(3, 'warn', 'Too few clear scenes for a seasonal summary.', 'عدد المشاهد الصافية قليل جدًا لإعداد ملخص موسمي.');
    var fit = fitHarmonic(pts);
    var fitCurve = null;
    if (fit) {
      fitCurve = [];
      for (var tt = 0; tt <= (endT - startT) / DAY; tt += 5) fitCurve.push({ date: fmtDate(startT + tt * DAY), y: round(fit.predict(tt), 3) });
      await ev(3, 'tool', 'tool: ndvi.fit_baseline(harmonics=' + fit.K + ') -> seasonal baseline fitted.', 'أداة: ndvi.fit_baseline(توافقيات=' + fit.K + ') -> تم ضبط خط الأساس الموسمي.');
    } else await ev(3, 'warn', 'Too few clear scenes to fit a seasonal baseline.', 'عدد المشاهد الصافية قليل جدًا لضبط خط أساس موسمي.');
    await ev(3, 'step', 'Step 3 complete.', 'اكتملت الخطوة 3.', { state: 'ok' }, 120);

    // ---- Step 4
    await ev(4, 'step', 'Step 4 - Anomaly detection & safety guardrail', 'الخطوة 4 - كشف الشذوذ وحاجز الأمان', { state: 'start' }, 150);
    var an = detectAnomalies(pts, fit, (endT - startT) / DAY);
    var flags = an.flags.slice();
    var gap = longestGapDays(pts, startT, endT);
    if (gap > 30) flags.push({ type: 'data_gap', date: null, magnitude: gap, en: 'Longest gap without a clear scene: ' + gap + ' days.', ar: 'أطول فجوة بدون مشهد صافٍ: ' + gap + ' يومًا.' });
    await ev(4, flags.length ? 'warn' : 'tool', 'tool: anomaly.detect -> ' + (flags.length ? flags.length + ' flag(s): ' + flags.map(function (f) { return f.type; }).join(', ') : 'no anomalies flagged') + '.',
      'أداة: anomaly.detect -> ' + (flags.length ? flags.length + ' علامة: ' + flags.map(function (f) { return f.type; }).join('، ') : 'لا توجد علامات شذوذ') + '.');
    var conf = confidenceCheck({ total: scenes.length, valid: valid.length, gap: gap, purePixels: geo.purePixels, areaM2: geo.areaM2,
      sigma: an.sigma, threshold: opts.confidenceThreshold });
    await ev(4, 'check', 'check: guardrail.confidence_check -> score ' + conf.score + '/100 (coverage ' + conf.components.coverage + ', gaps ' + conf.components.gaps + ', purity ' + conf.components.purity + ', noise ' + conf.components.noise + '); threshold ' + conf.threshold + '.',
      'فحص: guardrail.confidence_check -> الدرجة ' + conf.score + '/100 (التغطية ' + conf.components.coverage + '، الفجوات ' + conf.components.gaps + '، النقاء ' + conf.components.purity + '، الضجيج ' + conf.components.noise + ')؛ الحد ' + conf.threshold + '.');
    var readiness, signals = null;
    if (conf.abstain) {
      readiness = 'ABSTAINED_MANUAL_CHECK';
      await ev(4, 'safety', 'SAFETY DECISION: LOW CONFIDENCE - MANUAL CHECK REQUIRED. The agent abstains from scoring and will not guess. Reasons: ' + conf.reasons.map(function (r) { return r.en; }).join(' | '),
        'قرار أمان: ثقة منخفضة - مطلوب فحص يدوي. يمتنع الوكيل عن التقييم ولن يخمّن. الأسباب: ' + conf.reasons.map(function (r) { return r.ar; }).join(' | '), null, 500);
    } else {
      var hard = flags.filter(function (f) { return f.type !== 'data_gap'; }).length;
      readiness = hard ? 'REVIEW_ANOMALIES_FIRST' : 'READY_FOR_SAMPLING_DESIGN';
      signals = { trend: trend, mean_ndvi: summary && summary.mean, peak_ndvi: summary && summary.peak, anomaly_count: hard };
      await ev(4, 'ok', 'Confidence is above the threshold. Monitoring signals produced: ' + readiness + '. These are NOT carbon credits.',
        'الثقة أعلى من الحد. تم إنتاج إشارات مراقبة: ' + READINESS[readiness].ar + '. هذه ليست أرصدة كربون.');
    }

    // ---- Explanation (optional LLM, deterministic fallback)
    var partial = { scenes: scenes, summary: summary, anomalies: flags, confidence: conf, readiness: readiness, data_mode: img.mode, longest_gap_days: gap,
      plot: { crop: plot.crop, irrigation: plot.irrigation, area_ha: round(haOf(geo.areaM2), 3), pure_pixels: geo.purePixels } };
    var facts = buildFacts(partial), expl = null, why = 'no LLM configured';
    if (hooks.explain) {
      try {
        var out = await hooks.explain(facts);
        if (out && saneNarrative(out)) expl = { source: 'llm', model: out.model || null, en: out.en, ar: out.ar };
        else if (out) why = 'LLM output failed validation';
      } catch (e) { why = 'LLM call failed: ' + String(e && e.message || e).slice(0, 80); }
    }
    if (!expl) { var d = deterministicExplain(facts); expl = { source: 'fallback', model: null, en: d.en, ar: d.ar, reason: why }; }
    await ev(4, 'tool', 'tool: explain.summarize -> source: ' + (expl.source === 'llm' ? 'LLM Reasoning (' + (expl.model || 'model') + ')' : 'Deterministic Fallback (' + expl.reason + ')') + '.',
      'أداة: explain.summarize -> المصدر: ' + (expl.source === 'llm' ? 'استدلال نموذج لغوي (' + (expl.model || 'نموذج') + ')' : 'بديل حتمي (' + expl.reason + ')') + '.', { explanation_source: expl.source });
    await ev(4, 'step', 'Step 4 complete.', 'اكتملت الخطوة 4.', { state: conf.abstain ? 'warn' : 'ok' }, 120);

    // ---- Step 5 (pause)
    await ev(5, 'step', 'Step 5 - Human-in-the-loop agronomist review gate', 'الخطوة 5 - بوابة مراجعة المهندس الزراعي', { state: 'start' }, 150);
    await ev(5, 'tool', 'tool: review.create_task(assignee="' + opts.reviewer + '") -> review card created.', 'أداة: review.create_task(المراجع="' + opts.reviewer + '") -> تم إنشاء بطاقة مراجعة.');
    await ev(5, 'pause', 'WORKFLOW PAUSED. Waiting for a human decision: Approve for Soil Sampling, Request Physical Check, or Flag Data Issue.',
      'تم إيقاف المسار. بانتظار قرار بشري: الموافقة على أخذ العينات، أو طلب فحص ميداني، أو الإبلاغ عن مشكلة في البيانات.', { state: 'paused' }, 0);

    var result = {
      version: VERSION, algorithm: ALGO, data_mode: img.mode,
      plot: { name: plot.name, crop: plot.crop, irrigation: plot.irrigation, preset: plot.presetId, vertices: geo.vertices,
        area_ha: round(haOf(geo.areaM2), 3), area_feddan: round(feddanOf(geo.areaM2), 2), perimeter_m: round(geo.perimeterM, 0),
        centroid: [round(geo.centroid[0], 5), round(geo.centroid[1], 5)], ring: geo.ring,
        pure_pixels: geo.purePixels, total_pixels: geo.totalPixels, mixed_fraction: round(geo.mixedFraction, 3),
        declared_area: input.plot.declaredArea },
      window: { from: opts.from, to: opts.to }, params: { cloud_threshold: opts.cloudThreshold, confidence_threshold: opts.confidenceThreshold, simulate_cloudy: opts.simulateCloudy },
      scenes: scenes, summary: summary, baseline: fitCurve, anomalies: flags, confidence: conf, signals: signals, readiness: readiness,
      reviewer_assigned: opts.reviewer, longest_gap_days: gap, explanation: expl
    };
    return { result: result };
  }

  function applyReview(run, payload) {
    var p = payload || {};
    var errs = [];
    if (!DECISIONS[p.decision]) errs.push(T('Unknown decision.', 'قرار غير معروف.'));
    var reviewer = String(p.reviewer || '').trim().slice(0, 80);
    var note = String(p.note || '').trim().slice(0, 1000);
    if (reviewer.length < 2) errs.push(T('Reviewer name is required.', 'اسم المراجع مطلوب.'));
    if (run.status !== 'awaiting_review') errs.push(T('This run is not awaiting review.', 'هذه العملية ليست بانتظار المراجعة.'));
    var abstained = run.result && run.result.confidence && run.result.confidence.abstain;
    var override = !!(abstained && p.decision === 'approve_sampling');
    if (override && note.length < 10) errs.push(T('Approving a run the agent abstained on requires a written justification (at least 10 characters).', 'الموافقة على عملية امتنع عنها الوكيل تتطلب مبررًا مكتوبًا (10 أحرف على الأقل).'));
    if (errs.length) return { ok: false, errors: errs };
    var review = { decision: p.decision, reviewer: reviewer, note: note, override_of_abstention: override, reviewed_at: new Date().toISOString() };
    var d = DECISIONS[p.decision];
    var events = [
      { step: 5, kind: override ? 'warn' : 'ok', en: 'HUMAN DECISION by ' + reviewer + ': ' + d.en + (override ? ' (OVERRIDE of the agent abstention - justification recorded)' : '') + '.',
        ar: 'قرار بشري من ' + reviewer + ': ' + d.ar + (override ? ' (تجاوز لامتناع الوكيل - تم تسجيل المبرر)' : '') + '.', data: { state: 'ok' } },
      { step: 6, kind: 'step', en: 'Step 6 - Export bilingual audit-ready MRV dossier', ar: 'الخطوة 6 - تصدير ملف MRV ثنائي اللغة جاهز للتدقيق', data: { state: 'start' } },
      { step: 6, kind: 'tool', en: 'tool: dossier.build(lang=en+ar) -> dossier assembled with the non-credit disclaimer and review record.', ar: 'أداة: dossier.build(اللغة=en+ar) -> تم تجميع الملف مع إخلاء المسؤولية (ليس رصيد كربون) وسجل المراجعة.', data: null },
      { step: 6, kind: 'step', en: 'Workflow complete. Dossier ready to export.', ar: 'اكتمل المسار. الملف جاهز للتصدير.', data: { state: 'ok' } }
    ];
    return { ok: true, review: review, events: events };
  }

  // ----------------------------------------------------------- chart SVG
  var MONTHS = { en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'] };
  var CHART_L = {
    en: { valid: 'Clear scene (used)', masked: 'Cloud-masked', temporal: 'Temporal filter', base: 'Seasonal baseline', anom: 'Anomaly', ns: 'NOT SCORED', title: 'NDVI time series', y: 'NDVI' },
    ar: { valid: 'مشهد صافٍ (مستخدم)', masked: 'محجوب بالغيوم', temporal: 'مرشح زمني', base: 'خط الأساس الموسمي', anom: 'شذوذ', ns: 'غير مُقيَّم', title: 'السلسلة الزمنية لـ NDVI', y: 'NDVI' }
  };
  function chartSVG(result, lang) {
    lang = lang === 'ar' ? 'ar' : 'en';
    var L = CHART_L[lang], W = 760, H = 340, m = { l: 46, r: 14, t: 16, b: 78 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    var t0 = parseDate(result.window.from), t1 = parseDate(result.window.to), span = t1 - t0;
    var X = function (date) { return m.l + iw * (parseDate(date) - t0) / span; };
    var Y = function (v) { return m.t + ih * (1 - (clamp(v, -0.05, 1) + 0.05) / 1.05); };
    var s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(L.title) + '" style="direction:ltr;width:100%;height:auto;font-family:system-ui,Segoe UI,Tahoma,sans-serif">';
    s += '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#fff"/>';
    for (var g = 0; g <= 1.0001; g += 0.2) {
      s += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + Y(g) + '" y2="' + Y(g) + '" stroke="#dbe6e0" stroke-width="1"/>';
      s += '<text x="' + (m.l - 6) + '" y="' + (Y(g) + 4) + '" text-anchor="end" font-size="11" fill="#4a5f56">' + round(g, 1) + '</text>';
    }
    var d0 = new Date(t0), cur = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + 1, 1);
    var every = span / DAY > 250 ? 2 : 1, idx = 0;
    while (cur < t1) {
      var cd = new Date(cur), x = X(fmtDate(cur));
      s += '<line x1="' + x + '" x2="' + x + '" y1="' + m.t + '" y2="' + (m.t + ih) + '" stroke="#eaf1ed" stroke-width="1"/>';
      if (idx % every === 0) s += '<text x="' + x + '" y="' + (m.t + ih + 15) + '" text-anchor="middle" font-size="10.5" fill="#4a5f56">' + MONTHS[lang][cd.getUTCMonth()] + (cd.getUTCMonth() === 0 ? ' ' + cd.getUTCFullYear() : '') + '</text>';
      cur = Date.UTC(cd.getUTCFullYear(), cd.getUTCMonth() + 1, 1); idx++;
    }
    s += '<rect x="' + m.l + '" y="' + m.t + '" width="' + iw + '" height="' + ih + '" fill="none" stroke="#c3d4ca"/>';
    (result.anomalies || []).forEach(function (f) {
      if (f.type === 'sustained_decline') s += '<rect x="' + X(f.from) + '" y="' + m.t + '" width="' + Math.max(4, X(f.to) - X(f.from)) + '" height="' + ih + '" fill="#f5b942" opacity="0.22"/>';
    });
    if (result.baseline && result.baseline.length) {
      s += '<polyline fill="none" stroke="#8a5a1c" stroke-width="1.6" stroke-dasharray="5 4" points="' + result.baseline.map(function (p) { return X(p.date) + ',' + Y(p.y); }).join(' ') + '"/>';
    }
    var valid = result.scenes.filter(function (q) { return q.status === 'valid'; });
    if (valid.length > 1) s += '<polyline fill="none" stroke="#107A57" stroke-width="2" points="' + valid.map(function (p) { return X(p.date) + ',' + Y(p.ndvi_raw); }).join(' ') + '"/>';
    result.scenes.forEach(function (q) {
      var x = X(q.date), y = Y(q.ndvi_raw);
      if (q.status === 'cloud_masked') s += '<path d="M' + (x - 3) + ' ' + (y - 3) + 'L' + (x + 3) + ' ' + (y + 3) + 'M' + (x + 3) + ' ' + (y - 3) + 'L' + (x - 3) + ' ' + (y + 3) + '" stroke="#9a94ad" stroke-width="1.3" opacity="0.8"/>';
      else if (q.status === 'temporal_filtered') s += '<path d="M' + x + ' ' + (y - 5) + 'L' + (x + 5) + ' ' + y + 'L' + x + ' ' + (y + 5) + 'L' + (x - 5) + ' ' + y + 'Z" fill="none" stroke="#c9741a" stroke-width="1.6"/>';
      else s += '<circle cx="' + x + '" cy="' + y + '" r="3.2" fill="#107A57"/>';
    });
    (result.anomalies || []).forEach(function (f) {
      if ((f.type === 'drop' || f.type === 'spike') && f.date) {
        var sc = result.scenes.filter(function (q) { return q.date === f.date; })[0];
        if (sc) s += '<circle cx="' + X(f.date) + '" cy="' + Y(sc.ndvi_raw) + '" r="8" fill="none" stroke="#b3261e" stroke-width="2"/>';
      }
    });
    if (result.confidence && result.confidence.abstain)
      s += '<text x="' + (m.l + iw / 2) + '" y="' + (m.t + ih / 2 + 14) + '" text-anchor="middle" font-size="44" font-weight="700" fill="#b3261e" opacity="0.16" transform="rotate(-12 ' + (m.l + iw / 2) + ' ' + (m.t + ih / 2) + ')">' + esc(L.ns) + '</text>';
    var ly = H - 38, items = [['circle', '#107A57', L.valid], ['x', '#9a94ad', L.masked], ['dia', '#c9741a', L.temporal], ['dash', '#8a5a1c', L.base], ['ring', '#b3261e', L.anom]];
    var lx = m.l;
    items.forEach(function (it) {
      if (it[0] === 'circle') s += '<circle cx="' + (lx + 5) + '" cy="' + ly + '" r="3.5" fill="' + it[1] + '"/>';
      else if (it[0] === 'x') s += '<path d="M' + (lx + 2) + ' ' + (ly - 3) + 'l6 6m0 -6l-6 6" stroke="' + it[1] + '" stroke-width="1.4"/>';
      else if (it[0] === 'dia') s += '<path d="M' + (lx + 5) + ' ' + (ly - 5) + 'l5 5l-5 5l-5 -5z" fill="none" stroke="' + it[1] + '" stroke-width="1.5"/>';
      else if (it[0] === 'dash') s += '<line x1="' + lx + '" x2="' + (lx + 12) + '" y1="' + ly + '" y2="' + ly + '" stroke="' + it[1] + '" stroke-width="1.6" stroke-dasharray="4 3"/>';
      else s += '<circle cx="' + (lx + 5) + '" cy="' + ly + '" r="5" fill="none" stroke="' + it[1] + '" stroke-width="2"/>';
      s += '<text x="' + (lx + 16) + '" y="' + (ly + 4) + '" font-size="11" fill="#12261f">' + esc(it[2]) + '</text>';
      lx += 22 + it[2].length * 6.2 + 14;
    });
    s += '</svg>';
    return s;
  }

  // ------------------------------------------------------------- dossier
  var D = {
    en: {
      dir: 'ltr', title: 'MRV Readiness Dossier', sub: 'Monitoring Signals / Verification Readiness - audit summary', org: 'Nilus ECA For Digital Technologies and Climate Assets LLC | Minya, Egypt | CR 3311',
      disc_h: 'Important notice', run: 'Run', created: 'Created (UTC)', mode: 'Data source', synth: 'SYNTHETIC DEMO DATA', live: 'Live Sentinel-2 L2A',
      plot: 'Plot metadata', name: 'Name', crop: 'Crop', irr: 'Irrigation', area: 'Polygon area', declared: 'Declared area', centroid: 'Centroid (lon, lat)', vertices: 'Vertices', pure: 'Estimated pure 10 m pixels',
      img: 'Imagery & cloud masking', window: 'Date window', thr: 'Cloud threshold', found: 'Acquisitions', kept: 'Used scenes', cmask: 'Cloud-masked', tmask: 'Temporal-filtered', meancloud: 'Mean cloud cover',
      ndvi: 'NDVI trend', summ: 'Seasonal summary', peak: 'Peak NDVI', mean: 'Mean NDVI', amp: 'Amplitude (p90-p10)', trend: 'Trend', none: 'Not available',
      anom: 'Anomaly flags', noanom: 'No anomaly flags.', guard: 'Confidence & safety guardrail', score: 'Confidence score', thr2: 'Threshold', decision: 'Agent decision', abst: 'ABSTAINED - Low Confidence, Manual Check Required', proceed: 'Scored (monitoring signals only)',
      reasons: 'Reasons', readiness: 'Verification readiness', review: 'Human review', reviewer: 'Reviewer', rdec: 'Decision', note: 'Note', rtime: 'Reviewed at (UTC)', override: 'Override of the agent abstention', pending: 'REVIEW PENDING - this dossier is preliminary.', yes: 'Yes', no: 'No',
      expl: 'Narrative summary', expl_llm: 'Source: LLM Reasoning (advisory, generated from computed statistics only)', expl_fb: 'Source: Deterministic Fallback (rule-based text)', labels: 'Status labels', l_sig: 'Monitoring Signal Only - Not an Issued Credit', l_cal: 'Planned Q1 2027 Calibration (SOC lab, ARC Minya) - not yet performed',
      lineage: 'Data lineage', algo: 'Algorithm version', params: 'Parameters', print: 'Print / Save as PDF',
      d1: 'This dossier contains Monitoring Signals / Verification Readiness indicators only. It is NOT a carbon credit, carbon certificate or verification statement. Nilus ECA does not issue or certify carbon credits.',
      d2: 'Physical soil organic carbon (SOC) laboratory calibration is pending (planned Q1 2027 with the ARC Minya Soil Fertility Lab). Satellite indices alone cannot quantify soil carbon.',
      d3s: 'The satellite data in this dossier is SYNTHETIC DEMO DATA generated for demonstration. It is not an observation of the plot.',
      d3l: 'Data source: Sentinel-2 L2A via Copernicus Data Space (Sentinel Hub Statistical API).',
      d4: 'Confidence scores and thresholds are heuristic, uncalibrated and configurable. They are not accuracy claims.',
      status_valid: 'valid', status_cloud_masked: 'cloud-masked', status_temporal_filtered: 'temporal filter', scenes: 'Scene table', date: 'Date', cloud: 'Cloud %', st: 'Status'
    },
    ar: {
      dir: 'rtl', title: 'ملف جاهزية MRV', sub: 'إشارات مراقبة / جاهزية للتحقق - ملخص للتدقيق', org: 'نيلوس إيكا للتقنيات الرقمية وأصول المناخ ذ.م.م | المنيا، مصر | س.ت 3311',
      disc_h: 'تنبيه هام', run: 'العملية', created: 'تاريخ الإنشاء (UTC)', mode: 'مصدر البيانات', synth: 'بيانات اصطناعية تجريبية', live: 'Sentinel-2 L2A حي',
      plot: 'بيانات القطعة', name: 'الاسم', crop: 'المحصول', irr: 'الري', area: 'مساحة المضلع', declared: 'المساحة المُدخلة', centroid: 'المركز (خط الطول، دائرة العرض)', vertices: 'الرؤوس', pure: 'تقدير البكسلات النقية (10 م)',
      img: 'الصور وحجب الغيوم', window: 'الفترة الزمنية', thr: 'حد الغيوم', found: 'المشاهد المتاحة', kept: 'المشاهد المستخدمة', cmask: 'محجوبة بالغيوم', tmask: 'مستبعدة بالمرشح الزمني', meancloud: 'متوسط الغيوم',
      ndvi: 'اتجاه NDVI', summ: 'الملخص الموسمي', peak: 'ذروة NDVI', mean: 'متوسط NDVI', amp: 'السعة (p90-p10)', trend: 'الاتجاه', none: 'غير متاح',
      anom: 'علامات الشذوذ', noanom: 'لا توجد علامات شذوذ.', guard: 'الثقة وحاجز الأمان', score: 'درجة الثقة', thr2: 'الحد', decision: 'قرار الوكيل', abst: 'امتناع - ثقة منخفضة، مطلوب فحص يدوي', proceed: 'تم التقييم (إشارات مراقبة فقط)',
      reasons: 'الأسباب', readiness: 'الجاهزية للتحقق', review: 'المراجعة البشرية', reviewer: 'المراجع', rdec: 'القرار', note: 'ملاحظة', rtime: 'وقت المراجعة (UTC)', override: 'تجاوز لامتناع الوكيل', pending: 'المراجعة معلّقة - هذا الملف أوّلي.', yes: 'نعم', no: 'لا',
      expl: 'الملخص السردي', expl_llm: 'المصدر: استدلال نموذج لغوي (استشاري، مولّد من إحصاءات محسوبة فقط)', expl_fb: 'المصدر: بديل حتمي (نص قائم على قواعد)', labels: 'وسوم الحالة', l_sig: 'إشارة مراقبة فقط - ليست رصيدًا صادرًا', l_cal: 'معايرة مخططة للربع الأول 2027 (معمل SOC، المنيا) - لم تُنفَّذ بعد',
      lineage: 'سلسلة البيانات', algo: 'إصدار الخوارزمية', params: 'المعاملات', print: 'طباعة / حفظ PDF',
      d1: 'يحتوي هذا الملف على إشارات مراقبة / مؤشرات جاهزية للتحقق فقط. وهو ليس رصيد كربون ولا شهادة كربون ولا بيان تحقق. شركة نيلوس إيكا لا تصدر ولا تعتمد أرصدة كربون.',
      d2: 'معايرة الكربون العضوي في التربة (SOC) معمليًا ما زالت معلّقة (مخطط لها في الربع الأول من 2027 مع معمل خصوبة التربة بالمنيا - مركز البحوث الزراعية). المؤشرات الفضائية وحدها لا تقيس كربون التربة.',
      d3s: 'بيانات الأقمار الصناعية في هذا الملف هي بيانات اصطناعية تجريبية مولّدة للعرض، وليست رصدًا فعليًا للقطعة.',
      d3l: 'مصدر البيانات: Sentinel-2 L2A عبر Copernicus Data Space (واجهة Sentinel Hub الإحصائية).',
      d4: 'درجات الثقة والحدود استرشادية وغير معايَرة وقابلة للتعديل، وليست ادعاءات دقة.',
      status_valid: 'صالح', status_cloud_masked: 'محجوب بالغيوم', status_temporal_filtered: 'مرشح زمني', scenes: 'جدول المشاهد', date: 'التاريخ', cloud: 'الغيوم %', st: 'الحالة'
    }
  };
  var CROP_L = {
    mango: T('Mango', 'مانجو'), olive: T('Olive', 'زيتون'), citrus: T('Citrus', 'حمضيات'), date_palm: T('Date palm', 'نخيل بلح'), banana: T('Banana', 'موز'),
    grapes: T('Grapes', 'عنب'), wheat: T('Wheat', 'قمح'), maize: T('Maize', 'ذرة'), sugarcane: T('Sugarcane', 'قصب سكر'), vegetables: T('Vegetables', 'خضروات'), other: T('Other', 'أخرى')
  };
  var IRR_L = { drip: T('Drip', 'تنقيط'), sprinkler: T('Sprinkler', 'رش'), flood: T('Flood', 'غمر'), pivot: T('Pivot', 'محوري'), rainfed: T('Rain-fed', 'مطري') };

  function dossierPage(run, lang) {
    var t = D[lang], r = run.result, rv = run.review, pl = r.plot, cf = r.confidence;
    var live = r.data_mode === 'live_sentinel2';
    var nValid = r.scenes.filter(function (s) { return s.status === 'valid'; }).length;
    var nC = r.scenes.filter(function (s) { return s.status === 'cloud_masked'; }).length;
    var nT = r.scenes.filter(function (s) { return s.status === 'temporal_filtered'; }).length;
    var meanC = mean(r.scenes.map(function (s) { return s.cloud_pct; }));
    var row = function (k, v) { return '<tr><th>' + esc(k) + '</th><td>' + v + '</td></tr>'; };
    var h = '<section class="page" dir="' + t.dir + '" lang="' + lang + '">';
    h += '<header><div class="brand">Nilus MRV Agent</div><h1>' + esc(t.title) + '</h1><p class="sub">' + esc(t.sub) + '</p><p class="org">' + esc(t.org) + '</p></header>';
    h += '<div class="chips"><span class="chip s">' + esc(live ? t.live : t.synth) + '</span><span class="chip">' + esc(t.l_cal) + '</span><span class="chip w">' + esc(t.l_sig) + '</span></div>';
    h += '<div class="notice"><h2>' + esc(t.disc_h) + '</h2><ul><li>' + esc(t.d1) + '</li><li>' + esc(t.d2) + '</li><li>' + esc(live ? t.d3l : t.d3s) + '</li><li>' + esc(t.d4) + '</li></ul></div>';
    if (!rv) h += '<div class="pending">' + esc(t.pending) + '</div>';
    h += '<h2>' + esc(t.run) + '</h2><table>' + row('ID', esc(run.id)) + row(t.created, esc(run.created_at)) +
      row(t.mode, '<strong class="' + (live ? 'live' : 'synth') + '">' + esc(live ? t.live : t.synth) + '</strong>') + '</table>';
    h += '<h2>' + esc(t.plot) + '</h2><table>' + row(t.name, esc(pl.name)) + row(t.crop, esc(CROP_L[pl.crop] ? CROP_L[pl.crop][lang] : pl.crop)) +
      row(t.irr, esc(IRR_L[pl.irrigation] ? IRR_L[pl.irrigation][lang] : pl.irrigation)) +
      row(t.area, pl.area_ha + ' ha / ' + pl.area_feddan + ' feddan') +
      (pl.declared_area ? row(t.declared, esc(pl.declared_area.value + ' ' + pl.declared_area.unit)) : '') +
      row(t.centroid, pl.centroid[0] + ', ' + pl.centroid[1]) + row(t.vertices, pl.vertices) + row(t.pure, pl.pure_pixels + ' / ' + pl.total_pixels) + '</table>';
    h += '<h2>' + esc(t.img) + '</h2><table>' + row(t.window, esc(r.window.from + ' -> ' + r.window.to)) + row(t.thr, '&le; ' + r.params.cloud_threshold + '%') +
      row(t.found, r.scenes.length) + row(t.kept, nValid) + row(t.cmask, nC) + row(t.tmask, nT) + row(t.meancloud, round(meanC, 1) + '%') + '</table>';
    h += '<h2>' + esc(t.ndvi) + '</h2><div class="chart">' + chartSVG(r, lang) + '</div>';
    h += '<h3>' + esc(t.summ) + '</h3>';
    if (r.summary) h += '<table>' + row(t.peak, r.summary.peak + ' (' + esc(r.summary.peak_date) + ')') + row(t.mean, r.summary.mean) + row(t.amp, r.summary.amplitude_p10_p90) + row(t.trend, esc(TRENDS[r.summary.trend][lang])) + '</table>';
    else h += '<p>' + esc(t.none) + '</p>';
    h += '<h2>' + esc(t.anom) + '</h2>';
    h += r.anomalies.length ? '<ul>' + r.anomalies.map(function (f) { return '<li>' + esc(f[lang]) + '</li>'; }).join('') + '</ul>' : '<p>' + esc(t.noanom) + '</p>';
    h += '<h2>' + esc(t.guard) + '</h2><table>' + row(t.score, cf.score + ' / 100') + row(t.thr2, cf.threshold) +
      row(t.decision, '<strong class="' + (cf.abstain ? 'abst' : 'ok') + '">' + esc(cf.abstain ? t.abst : t.proceed) + '</strong>') +
      (cf.reasons.length ? row(t.reasons, '<ul>' + cf.reasons.map(function (x) { return '<li>' + esc(x[lang]) + '</li>'; }).join('') + '</ul>') : '') +
      row(t.readiness, esc(READINESS[r.readiness][lang])) + '</table>';
    h += '<h2>' + esc(t.review) + '</h2>';
    if (rv) h += '<table>' + row(t.reviewer, esc(rv.reviewer)) + row(t.rdec, esc(DECISIONS[rv.decision][lang])) + row(t.note, esc(rv.note || '-')) +
      row(t.override, esc(rv.override_of_abstention ? t.yes : t.no)) + row(t.rtime, esc(rv.reviewed_at)) + '</table>';
    else h += '<p>' + esc(t.pending) + '</p>';
    if (r.explanation) h += '<h2>' + esc(t.expl) + '</h2><p><em>' + esc(r.explanation.source === 'llm' ? t.expl_llm : t.expl_fb) + '</em></p><p style="white-space:pre-line">' + esc(r.explanation[lang]) + '</p>';
    h += '<h2>' + esc(t.scenes) + '</h2><table class="scenes"><thead><tr><th>' + esc(t.date) + '</th><th>' + esc(t.cloud) + '</th><th>NDVI</th><th>' + esc(t.st) + '</th></tr></thead><tbody>' +
      r.scenes.map(function (s) { return '<tr><td>' + esc(s.date) + '</td><td>' + s.cloud_pct + '</td><td>' + s.ndvi_raw + '</td><td>' + esc(t['status_' + s.status]) + '</td></tr>'; }).join('') + '</tbody></table>';
    h += '<h2>' + esc(t.lineage) + '</h2><table>' + row(t.algo, esc(r.version + ' / ' + r.algorithm)) +
      row(t.params, esc('cloud<=' + r.params.cloud_threshold + '%, confidence>=' + r.params.confidence_threshold + ', simulate_cloudy=' + r.params.simulate_cloudy)) + '</table>';
    h += '<p class="foot">' + esc(t.org) + '</p></section>';
    return h;
  }
  function buildDossier(run, lang) {
    var body = lang === 'both' ? dossierPage(run, 'en') + dossierPage(run, 'ar') : dossierPage(run, lang === 'ar' ? 'ar' : 'en');
    var css = 'body{margin:0;background:#f3f7f5;color:#07402F;font:14px/1.6 system-ui,Segoe UI,Tahoma,sans-serif}' +
      '.bar{position:sticky;top:0;background:#07402F;color:#fff;padding:10px 16px;display:flex;gap:12px;align-items:center;justify-content:space-between}' +
      '.bar button{background:#107A57;color:#fff;border:0;border-radius:6px;padding:8px 14px;font-size:14px;cursor:pointer}' +
      '.page{max-width:820px;margin:16px auto;background:#fff;padding:28px 34px;border-radius:10px;box-shadow:0 2px 12px rgba(36,20,71,.12);page-break-after:always}' +
      '.brand{color:#0B6E4F;font-weight:700;letter-spacing:.04em}h1{margin:.2em 0;font-size:26px;color:#07402F}h2{font-size:17px;color:#0B6E4F;border-bottom:2px solid #dbe6e0;padding-bottom:4px;margin-top:22px}h3{font-size:15px}' +
      '.sub{margin:0;color:#3d5148}.org{margin:2px 0 0;color:#5b6f66;font-size:13px}' +
      '.notice{background:#fff4e0;border:1px solid #e0a43a;border-radius:8px;padding:6px 16px;margin-top:14px}.notice h2{border:0;margin:6px 0;color:#8a5200}' +
      '.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.chip{font-size:12px;font-weight:700;padding:3px 10px;border-radius:99px;background:#ece7f7;color:#07402F;border:1px solid #c3d4ca}.chip.s{background:#fff4e0;color:#8a5200;border-color:#e0a43a}.chip.w{background:#fde7e5;color:#7d1a14;border-color:#b3261e}' +
      '.pending{background:#fde7e5;border:1px solid #b3261e;color:#7d1a14;border-radius:8px;padding:8px 14px;margin-top:12px;font-weight:600}' +
      'table{width:100%;border-collapse:collapse;margin:6px 0}th,td{padding:6px 9px;border:1px solid #dbe6e0;vertical-align:top;text-align:start}th{background:#f3f7f5;width:34%;font-weight:600}' +
      '.scenes th{width:auto}.scenes{font-size:12px}.chart{border:1px solid #dbe6e0;border-radius:8px;padding:6px}' +
      '.synth{color:#8a5200}.live{color:#107A57}.abst{color:#b3261e}.ok{color:#107A57}.foot{margin-top:24px;color:#5b6f66;font-size:12px;text-align:center}' +
      '@media print{body{background:#fff}.bar{display:none}.page{box-shadow:none;margin:0;border-radius:0;max-width:none;padding:0}}';
    var script = 'function p(){window.print()}';
    return '<!DOCTYPE html><html lang="' + (lang === 'ar' ? 'ar' : 'en') + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>Nilus MRV Dossier ' + esc(run.id) + '</title><style>' + css + '</style></head><body>' +
      '<div class="bar"><span>Nilus MRV Agent - ' + esc(run.id) + '</span><button type="button" onclick="p()">' + esc(D.en.print + ' / ' + D.ar.print) + '</button></div>' +
      body + '<script>' + script + '<\/script></body></html>';
  }

  return {
    VERSION: VERSION, ALGO: ALGO, DEFAULT_REVIEWER: DEFAULT_REVIEWER, CROPS: CROPS, IRRIGATION: IRRIGATION, CROP_L: CROP_L, IRR_L: IRR_L,
    DECISIONS: DECISIONS, READINESS: READINESS, TRENDS: TRENDS,
    deterministicExplain: deterministicExplain, buildFacts: buildFacts,
    parsePlot: parsePlot, getPresets: getPresets, validateInput: validateInput, generateSyntheticScenes: generateSyntheticScenes,
    runAgent: runAgent, applyReview: applyReview, chartSVG: chartSVG, buildDossier: buildDossier,
    util: { esc: esc, round: round, parseDate: parseDate, fmtDate: fmtDate, mean: mean, median: median, haOf: haOf, feddanOf: feddanOf, T: T },
    _internal: { confidenceCheck: confidenceCheck, fitHarmonic: fitHarmonic, applyCloudMask: applyCloudMask, applyTemporalFilter: applyTemporalFilter, detectAnomalies: detectAnomalies }
  };
});
