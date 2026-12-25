/* UI strings. Arabic default; every label has EN + AR. */
(function () {
  'use strict';
  var S = {
    app_title: ['Nilus MRV Agent', 'وكيل نيلوس MRV'],
    app_sub: ['Satellite monitoring workflow with human review - monitoring signals only', 'مسار مراقبة بالأقمار الصناعية مع مراجعة بشرية - إشارات مراقبة فقط'],
    mode_server: ['Server mode (SQLite)', 'وضع الخادم (SQLite)'], mode_local: ['Browser-only demo mode', 'وضع العرض داخل المتصفح'],
    banner: ['Monitoring Signal Only - Not an Issued Credit. This agent does NOT issue, estimate or certify carbon credits. SOC laboratory calibration: Planned Q1 2027 (ARC Minya Soil Fertility Lab) - not yet performed. Imagery is SYNTHETIC demo data unless a run is explicitly labelled live.',
      'إشارة مراقبة فقط - ليست رصيدًا صادرًا. هذا الوكيل لا يصدر ولا يقدّر ولا يعتمد أرصدة كربون. معايرة SOC المعملية: مخططة للربع الأول 2027 (معمل خصوبة التربة بالمنيا) - لم تُنفَّذ بعد. الصور اصطناعية (SYNTHETIC) ما لم تُوسَم العملية صراحةً بأنها حية.'],
    chip_cal: ['Planned Q1 2027 Calibration', 'معايرة مخططة للربع الأول 2027'], chip_sig: ['Monitoring Signal Only — Not an Issued Credit', 'إشارة مراقبة فقط — ليست رصيدًا صادرًا'],
    expl_h: ['Narrative summary', 'الملخص السردي'], expl_llm: ['LLM Reasoning', 'استدلال نموذج لغوي'], expl_fb: ['Deterministic Fallback', 'بديل حتمي'],
    expl_note: ['Advisory text generated from the computed statistics only.', 'نص استشاري مولّد من الإحصاءات المحسوبة فقط.'],
    tab_agent: ['Agent', 'الوكيل'], tab_audit: ['Audit log', 'سجل التدقيق'], tab_about: ['About', 'عن النظام'],
    lang_toggle: ['العربية', 'English'],
    plot_h: ['1. Plot input', '1. بيانات القطعة'], preset: ['Minya preset plots', 'قطع المنيا الجاهزة'], preset_none: ['- choose a preset or enter your own -', '- اختر قطعة جاهزة أو أدخل قطعتك -'],
    name: ['Farm / plot name', 'اسم المزرعة / القطعة'], crop: ['Crop', 'المحصول'], irr: ['Irrigation', 'الري'],
    area: ['Declared area (optional)', 'المساحة المُدخلة (اختياري)'], unit_ha: ['hectare', 'هكتار'], unit_fed: ['feddan', 'فدان'],
    geo: ['Boundary: GeoJSON Polygon, or one "lat,lon" per line', 'الحدود: GeoJSON (Polygon) أو "خط العرض,خط الطول" في كل سطر'],
    from: ['From', 'من'], to: ['To', 'إلى'], cloud_thr: ['Cloud threshold %', 'حد الغيوم %'], conf_thr: ['Confidence threshold', 'حد الثقة'],
    reviewer: ['Assigned reviewer', 'المراجع المُكلّف'], fast: ['Fast mode (shorter pauses)', 'وضع سريع (توقفات أقصر)'],
    run: ['Run agent', 'تشغيل الوكيل'], edge: ['Simulate Cloudy / < 1 ha Edge Case', 'محاكاة حالة الغيوم / أقل من 1 هكتار'], running: ['Running...', 'جارٍ التشغيل...'],
    steps: [['Ingest plot', 'استقبال القطعة'], ['Fetch & cloud-mask', 'جلب الصور وحجب الغيوم'], ['NDVI time series', 'سلسلة NDVI'], ['Anomaly & guardrail', 'الشذوذ وحاجز الأمان'], ['Human review', 'مراجعة بشرية'], ['Export dossier', 'تصدير الملف']],
    trace: ['Agent Execution Trace', 'سجل تنفيذ الوكيل'], trace_empty: ['Run the agent to see tool calls, confidence checks and safety decisions.', 'شغّل الوكيل لعرض استدعاءات الأدوات وفحوص الثقة وقرارات الأمان.'],
    results: ['Results', 'النتائج'], conf: ['Confidence', 'الثقة'], threshold: ['threshold', 'الحد'], readiness: ['Verification readiness', 'الجاهزية للتحقق'],
    lowconf: ['Low Confidence - Manual Check Required', 'ثقة منخفضة - مطلوب فحص يدوي'], not_scored: ['The agent abstained and produced no monitoring signals.', 'امتنع الوكيل ولم ينتج إشارات مراقبة.'],
    data_synth: ['SYNTHETIC DEMO DATA', 'بيانات اصطناعية تجريبية'], data_live: ['LIVE Sentinel-2', 'Sentinel-2 حي'],
    cloud_mean: ['Mean cloud cover', 'متوسط الغيوم'], scenes_used: ['Usable scenes', 'المشاهد الصالحة'], pure_px: ['Pure 10 m pixels', 'بكسلات نقية 10 م'], area_lbl: ['Area', 'المساحة'],
    anomalies: ['Anomaly flags', 'علامات الشذوذ'], none: ['None', 'لا يوجد'],
    review_h: ['Agronomist review gate', 'بوابة مراجعة المهندس الزراعي'], review_wait: ['The workflow is paused until a human decides.', 'المسار متوقف حتى يقرر مراجع بشري.'],
    rv_name: ['Reviewer name', 'اسم المراجع'], rv_note: ['Note (required to approve an abstained run)', 'ملاحظة (مطلوبة للموافقة على عملية امتنع عنها الوكيل)'], rv_pin: ['Reviewer PIN', 'رمز المراجع'],
    d_approve_sampling: ['Approve for Soil Sampling', 'الموافقة على أخذ عينات التربة'], d_request_physical_check: ['Request Physical Check', 'طلب فحص ميداني'], d_flag_data_issue: ['Flag Data Issue', 'الإبلاغ عن مشكلة في البيانات'],
    reviewed_by: ['Reviewed by', 'تمت المراجعة بواسطة'], at: ['at', 'في'], override_flag: ['OVERRIDE of agent abstention', 'تجاوز لامتناع الوكيل'],
    export_h: ['Export', 'التصدير'], ex_en: ['Dossier EN', 'الملف EN'], ex_ar: ['Dossier AR', 'الملف AR'], ex_both: ['Dossier EN+AR', 'الملف EN+AR'], ex_json: ['JSON', 'JSON'], ex_print: ['Print', 'طباعة'],
    export_locked: ['Export is available after the human review.', 'التصدير متاح بعد المراجعة البشرية.'], preview_prelim: ['Preliminary dossier (review pending)', 'ملف أولي (المراجعة معلّقة)'],
    audit_h: ['Audit log of runs and reviews', 'سجل تدقيق العمليات والمراجعات'], f_status: ['Status', 'الحالة'], f_all: ['All', 'الكل'], f_search: ['Search plot name / reviewer', 'ابحث باسم القطعة / المراجع'],
    csv: ['Export CSV', 'تصدير CSV'], refresh: ['Refresh', 'تحديث'],
    th_time: ['Time (UTC)', 'الوقت (UTC)'], th_plot: ['Plot', 'القطعة'], th_data: ['Data', 'البيانات'], th_status: ['Status', 'الحالة'], th_conf: ['Conf.', 'الثقة'], th_decision: ['Decision', 'القرار'], th_reviewer: ['Reviewer', 'المراجع'], th_open: ['Open', 'فتح'],
    st_running: ['running', 'قيد التشغيل'], st_awaiting_review: ['awaiting review', 'بانتظار المراجعة'], st_reviewed: ['reviewed', 'تمت المراجعة'], st_failed: ['failed', 'فشلت'],
    open: ['Open', 'فتح'], empty_log: ['No runs yet.', 'لا توجد عمليات بعد.'],
    about_h: ['About this agent', 'عن هذا الوكيل'],
    about: [
      ['What it is: a deterministic, policy-driven agent workflow that turns a plot boundary into NDVI monitoring signals, and refuses to score when evidence is weak.',
       'Six steps: ingest -> cloud-masked imagery -> NDVI series -> anomaly detection + safety guardrail -> human agronomist review -> bilingual dossier.',
       'Guardrail: abstains below 1 ha, with fewer than 30 pure pixels, low clear-scene coverage, long gaps or a low heuristic confidence score.',
       'Human-in-the-loop: nothing is approved without a named reviewer, note and timestamp, stored in the audit log.',
       'Honesty: confidence scores are uncalibrated heuristics; demo imagery is synthetic unless live credentials are configured; no carbon credit is issued or estimated; SOC lab calibration is pending.',
       'Narrative step: an optional LLM writes the plain-language summary from computed statistics only; without an API key a deterministic fallback is used. The trace always states which one produced the text.',
       'Status: TRL 4 MVP prototype by Nilus ECA, Minya, Egypt.'],
      ['ما هو: وكيل بمسار حتمي قائم على سياسات يحوّل حدود القطعة إلى إشارات مراقبة NDVI، ويمتنع عن التقييم عندما تضعف الأدلة.',
       'ست خطوات: استقبال -> صور بعد حجب الغيوم -> سلسلة NDVI -> كشف الشذوذ وحاجز الأمان -> مراجعة مهندس زراعي -> ملف ثنائي اللغة.',
       'حاجز الأمان: يمتنع إذا كانت المساحة أقل من 1 هكتار أو البكسلات النقية أقل من 30 أو التغطية الصافية ضعيفة أو الفجوات طويلة أو درجة الثقة منخفضة.',
       'إنسان في الحلقة: لا موافقة بدون مراجع مسمّى وملاحظة وختم زمني، ويُحفظ كل ذلك في سجل التدقيق.',
       'الصدق: درجات الثقة استرشادية غير معايَرة؛ الصور التجريبية اصطناعية ما لم تُضبط بيانات اعتماد حية؛ لا يُصدر أو يُقدَّر أي رصيد كربون؛ معايرة SOC المعملية معلّقة.',
       'الخطوة السردية: نموذج لغوي اختياري يكتب الملخص من الإحصاءات المحسوبة فقط؛ وبدون مفتاح API يُستخدم بديل حتمي. ويذكر السجل دائمًا أيهما أنتج النص.',
       'الحالة: نموذج أولي MVP بمستوى TRL 4 من نيلوس إيكا، المنيا، مصر.']],
    err_net: ['Request failed. Please retry.', 'فشل الطلب. حاول مرة أخرى.'], poll_fail: ['Lost connection to the run.', 'انقطع الاتصال بالعملية.'],
    tl_eq: ['Pure pixels', 'بكسلات نقية'], footer: ['Nilus ECA - Minya, Egypt', 'نيلوس إيكا - المنيا، مصر']
  };
  var lang = 'ar';
  try { var s = localStorage.getItem('nilus_lang'); if (s === 'en' || s === 'ar') lang = s; } catch (e) { }
  window.NilusI18n = {
    get lang() { return lang; },
    set: function (l) { lang = l === 'en' ? 'en' : 'ar'; try { localStorage.setItem('nilus_lang', lang); } catch (e) { } document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; },
    t: function (k) { var v = S[k]; if (!v) return k; return v[lang === 'ar' ? 1 : 0]; },
    raw: function (k) { return S[k]; },
    pick: function (o) { return o ? o[lang] : ''; },
    num: function (n) { return lang === 'ar' ? String(n).replace(/\d/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[d]; }) : String(n); }
  };
})();
