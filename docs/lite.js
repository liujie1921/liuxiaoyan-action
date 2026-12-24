/* 轻量背单词壳：只用 WordGame 桥接读取/推进原有学习会话，存档与旧版共用。 */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);
  const PLAN_KEY = 'liuxiaoyan-action:lite:plan';
  const DAILY100_KEY = 'liuxiaoyan-action:lite:daily100:v1';
  const SOUND_KEY = 'liuxiaoyan-action:lite:sound';
  const MODE_LABEL = { learn: '建立印象', recall: '遮住回忆', repeat: '再认回忆', retest: '再测一次', reinforce: '穿插复述', choice: '四选一', fill: '填空' };
  const IELTS_ID = 'ielts';
  const IELTS_UNIT_COUNT = 22;
  const IELTS_DAILY_MAX = 200;
  const DAILY_WORDS_DEFAULT = 100;
  const GROUP_WORDS_DEFAULT = 20;
  const GROUP20_KEY = 'liuxiaoyan-action:lite:group20:v1';
  const THEME_KEY = 'liuxiaoyan-action:lite:theme';
  // 学新词的模式（对应引擎 settings.learnMode）；共同点：都要拼写。
  const LEARN_MODE_OPTIONS = [
    { key: 'bbdc', label: '不背单词式 · 三关', desc: '每个词连过三关，每关都要拼写：① 建立印象（看词义、听读音、照词拼写）→ ② 遮住回忆（看中文写英文）→ ③ 无提示拼写（只给中文释义）。三关过完就学完这个词、进入复习队列，不再额外加轮。' },
    { key: 'two', label: '两遍 · 建立印象+遮住回忆', desc: '每个词两遍：建立印象（看词义拼写）→ 遮住回忆（看中文写英文）。两遍过完就学完这个词，不再额外加轮。' },
    { key: 'intense', label: '强化 · 多轮间隔复测', desc: '整组三遍（建立印象 → 遮住回忆 → 再认回忆）：遮住回忆和再认回忆都要独立写对，答对后隔两个词再考一次，组内独立回忆通过 2 轮才算过关；看答案或改对的词还会追加复测（最多 3 次）。适合想反复磨的组。' }
  ];
  const learnModeKey = v => LEARN_MODE_OPTIONS.some(o => o.key === v) ? v : 'bbdc';

  const S = {
    st: null,
    view: 'boot',       // boot | home | memory | study | summary
    plan: loadPlan(),
    timer: null,
    lastTick: 0,
    shown: '',          // 当前已渲染的 题目 key
    busy: false,
    paused: false,      // 学习页暂停态（暂停时倒计时不走、输入锁定，显示「继续 / 保存并退出」）
    msg: '',
    draftUnit: null,    // 单元网格里点选、尚未应用的雅思单元（从 0 开始）
    sound: loadSoundCfg(), // 倒计时提示音配置：{ on, vol }，保存在本机
    lastBeepSec: -1,    // 上一次已响过的整秒（同一轮倒计时内不重复响）
    spokenKey: '',      // 已自动朗读过的词步（index|wordId），同一步重渲染不重复读
  };

  function loadPlan() {
    try {
      const p = JSON.parse(localStorage.getItem(PLAN_KEY) || 'null');
      if (p && Number.isInteger(p.unitSize) && Number.isInteger(p.unitDays) && p.unitSize > 0 && p.unitDays > 0) {
        return { unitSize: p.unitSize, unitDays: p.unitDays, ieltsDays: (Number.isInteger(p.ieltsDays) && p.ieltsDays > 0) ? Math.min(60, p.ieltsDays) : 3, dailyWords: (Number.isInteger(p.dailyWords) && p.dailyWords >= 1 && p.dailyWords <= IELTS_DAILY_MAX) ? p.dailyWords : DAILY_WORDS_DEFAULT, groupWords: (Number.isInteger(p.groupWords) && p.groupWords >= 1 && p.groupWords <= IELTS_DAILY_MAX) ? p.groupWords : GROUP_WORDS_DEFAULT, learnMode: learnModeKey(p.learnMode) };
      }
    } catch (_) { /* ignore */ }
    return { unitSize: 150, unitDays: 3, ieltsDays: 3, dailyWords: DAILY_WORDS_DEFAULT, groupWords: GROUP_WORDS_DEFAULT, learnMode: 'bbdc' };
  }
  function savePlan() {
    try { localStorage.setItem(PLAN_KEY, JSON.stringify(S.plan)); } catch (_) { /* ignore */ }
  }
  function loadSoundCfg() {
    try {
      const c = JSON.parse(localStorage.getItem(SOUND_KEY) || 'null');
      if (c && typeof c === 'object') {
        const vol = Number(c.vol);
        return { on: c.on !== false, vol: Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.35 };
      }
    } catch (_) { /* ignore */ }
    return { on: true, vol: 0.35 };
  }
  function saveSoundCfg() {
    try { localStorage.setItem(SOUND_KEY, JSON.stringify(S.sound)); } catch (_) { /* ignore */ }
  }

  /* ============================== 黑夜模式 ==============================
   * 首次访问跟随系统 prefers-color-scheme（由 index.html 的头部脚本落地到 data-theme），
   * 手动切换后写入 localStorage 长期记住；所有页面/弹层颜色都由 lite.css 的变量驱动。 */
  function currentTheme() { return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'; }
  function themeBtnHtml(compact) {
    const dark = currentTheme() === 'dark';
    const label = dark ? '切换到白天模式' : '切换到黑夜模式';
    return '<button type="button" class="theme-btn' + (compact ? ' compact' : '') + '" data-theme-toggle' +
      (compact ? ' data-compact="1"' : '') + ' aria-label="' + label + '" title="' + label + '">' +
      (dark ? '☀️' : '🌙') + (compact ? '' : '<span>' + (dark ? '白天' : '黑夜') + '</span>') + '</button>';
  }
  function syncThemeButtons() {
    const dark = currentTheme() === 'dark';
    const label = dark ? '切换到白天模式' : '切换到黑夜模式';
    document.querySelectorAll('[data-theme-toggle]').forEach(b => {
      b.innerHTML = (dark ? '☀️' : '🌙') + (b.dataset.compact ? '' : '<span>' + (dark ? '白天' : '黑夜') + '</span>');
      b.setAttribute('aria-label', label);
      b.setAttribute('title', label);
    });
  }
  function applyTheme(t) {
    const dark = t === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#141513' : '#f6f5f0');
    syncThemeButtons();
  }
  function toggleTheme() {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, next); } catch (_) { /* ignore */ }
    applyTheme(next);
  }
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('[data-theme-toggle]') : null;
    if (b) toggleTheme();
  });

  /** 调桥接命令；失败抛出中文错误。返回快照。 */
  function cmd(action, payload = {}) {
    const r = JSON.parse(window.WordGame.command(JSON.stringify({ action, payload })));
    if (!r || r.ok === false) throw new Error((r && r.error) || '操作失败，请稍后再试');
    return r;
  }
  function refresh() { S.st = cmd('state'); return S.st; }

  /* ============================== 倒计时提示音 ==============================
   * 浏览器现场合成（WebAudio），不下载任何音频文件，几乎不增加体积。
   * 最后 10 秒每秒轻滴一声，最后 4 秒音调变高；归零时响一声低音提示。 */
  let audioCtx = null;
  function ensureAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') { try { audioCtx.resume().catch(() => {}); } catch (_) { /* ignore */ } }
      return audioCtx;
    } catch (_) { return null; }
  }
  function beep(freq, dur, gainScale, type, force) {
    if (!S.sound.on && !force) return;
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type || 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      const peak = Math.max(0.0002, Math.max(0, S.sound.vol) * gainScale);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(t); osc.stop(t + dur + 0.02);
      S.lastBeep = { freq, dur, peak, at: Date.now() };
    } catch (_) { /* ignore */ }
  }
  function playCountdownTick(level, force) {
    if (level === 1) beep(1040, 0.09, 0.5, 'triangle', force);   // 最后 4 秒：更亮的短促提示
    else beep(760, 0.055, 0.26, 'triangle', force);               // 最后 10 秒：轻滴一声
  }
  function playTimeUp() {
    beep(196, 0.34, 0.55, 'sawtooth');
    setTimeout(() => beep(147, 0.4, 0.5, 'sawtooth'), 150);
  }

  /** 一次性把每日/每轮词数设为 100（用户要求：一天 100 词）；只生效一次，之后尊重用户在页面上的手动修改。 */
  function applyDaily100Once() {
    try {
      if (localStorage.getItem(DAILY100_KEY) === '1') return;
      const s = (S.st && S.st.study && S.st.study.settings) || {};
      if (!(s.batch === DAILY_WORDS_DEFAULT && s.goal === DAILY_WORDS_DEFAULT)) {
        S.st = cmd('study_settings', { batch: DAILY_WORDS_DEFAULT, goal: DAILY_WORDS_DEFAULT, answerMode: 'spelling', planMode: 'daily' });
        S.plan = { ...S.plan, dailyWords: DAILY_WORDS_DEFAULT };
        savePlan();
        S.msg = '已按你的要求设为每天 100 词（每轮 100 词），原有学习记录全部保留。';
      }
      localStorage.setItem(DAILY100_KEY, '1');
    } catch (_) { /* ignore：设置失败不阻塞页面载入 */ }
  }
  /** 一次性引入分组：每天的目标词数拆成若干组，每组默认 20 词（可调），学完一组回首页再开下一组。
   *  之前的版本把「每轮词数」和「每日词数」绑在一起（batch = goal = 每天词数），这里把 batch 重新定义为每组词数并设为 20，每日词数保持用户已有的值。只生效一次。 */
  function applyGroup20Once() {
    try {
      if (localStorage.getItem(GROUP20_KEY) === '1') return;
      const s = (S.st && S.st.study && S.st.study.settings) || {};
      const prevBatch = Number(s.batch) || 0, prevGoal = Number(s.goal) || 0;
      const daily = Math.max(1, Math.min(IELTS_DAILY_MAX, (Number.isInteger(S.plan.dailyWords) && S.plan.dailyWords > 0) ? S.plan.dailyWords : (prevGoal || DAILY_WORDS_DEFAULT)));
      S.plan = { ...S.plan, dailyWords: daily, groupWords: GROUP_WORDS_DEFAULT };
      savePlan();
      if (prevBatch !== GROUP_WORDS_DEFAULT || prevGoal !== daily) {
        S.st = cmd('study_settings', { batch: GROUP_WORDS_DEFAULT, goal: daily, answerMode: s.answerMode || 'spelling', planMode: 'daily' });
      }
      localStorage.setItem(GROUP20_KEY, '1');
      S.msg = '已开启分组学习：每组 ' + GROUP_WORDS_DEFAULT + ' 词（可调），每天 ' + daily + ' 词（约 ' + Math.ceil(daily / GROUP_WORDS_DEFAULT) + ' 组）。原有学习记录全部保留。';
    } catch (_) { /* ignore：设置失败不阻塞页面载入 */ }
  }

  /* ============================== 启动 ============================== */
  async function boot() {
    app.innerHTML = '<div class="boot">正在载入单词本…</div>';
    try {
      await window.WordGame.connect();
      S.st = cmd('state');
      if (!S.st || S.st.ok === false) throw new Error((S.st && S.st.error) || '无法读取学习存档');
      applyTheme(currentTheme());
      applyDaily100Once();
      applyGroup20Once();
      renderHome();
    } catch (e) {
      app.innerHTML = '<div class="boot error">载入失败：' + esc(e && e.message || e) + '</div>';
    }
  }

  /* ============================== 首页 ============================== */
  function renderHome() {
    stopTimer();
    document.body.classList.remove('urgent');
    S.view = 'home';
    const st = S.st;
    const study = st.study || {};
    const today = study.today || {};
    const daily = study.daily || {};
    const settings = study.settings || {};
    const books = st.books || [];
    const sel = (st.bookSettings && st.bookSettings.selected) || settings.selectedBook || 'cet4';
    const selBook = books.find(b => b.id === sel) || { id: sel, name: sel, count: 0, seen: 0, mastered: 0, due: 0 };

    const seen = selBook.seen || 0, mastered = selBook.mastered || 0, total = selBook.count || 0, due = selBook.due || 0;
    const isIelts = sel === IELTS_ID;
    const ieltsUnits = isIelts && Array.isArray(selBook.units) ? selBook.units : [];
    const ieltsUnitCount = ieltsUnits.length || IELTS_UNIT_COUNT;
    const ieltsUnit = Number.isInteger(study.unit && study.unit.index) ? study.unit.index : Math.min(ieltsUnitCount - 1, Math.max(0, Math.floor(Number(settings.chapter) || 0)));
    const draftUnit = (Number.isInteger(S.draftUnit) && S.draftUnit >= 0 && S.draftUnit < ieltsUnitCount) ? S.draftUnit : ieltsUnit;
    const unitSize = isIelts ? ((ieltsUnits[ieltsUnit] && ieltsUnits[ieltsUnit].count) || 1) : S.plan.unitSize;
    const unitDays = isIelts ? (S.plan.ieltsDays || 3) : S.plan.unitDays;
    const draftUnitSize = isIelts ? ((ieltsUnits[draftUnit] && ieltsUnits[draftUnit].count) || (ieltsUnits[0] && ieltsUnits[0].count) || 1) : unitSize;
    const dailyTarget = Math.min(200, Math.max(1, Math.ceil(draftUnitSize / unitDays)));
    const totalUnits = isIelts ? ieltsUnitCount : Math.max(1, Math.ceil(total / unitSize));
    const unitNo = isIelts ? ieltsUnit + 1 : (seen <= 0 ? 1 : Math.min(totalUnits, Math.floor((seen - 1) / unitSize) + 1));
    const inUnit = isIelts ? ((ieltsUnits[ieltsUnit] && ieltsUnits[ieltsUnit].seen) || 0) : (seen <= 0 ? 0 : (seen % unitSize === 0 ? unitSize : seen % unitSize));
    const resumable = !!(st.state && !st.result && !st.finalFeedback);
    const goal = Number(today.goal) || 0;
    const count = Number(today.count) || 0;
    const pct = goal > 0 ? Math.min(100, Math.round(count / goal * 100)) : 0;
    const curBatch = Number(settings.batch) || 0, curGoal = Number(settings.goal) || 0;
    const dailyWords = Math.max(1, Math.min(IELTS_DAILY_MAX, (Number.isInteger(S.plan.dailyWords) && S.plan.dailyWords > 0)
      ? S.plan.dailyWords
      : ((curGoal >= 1 && curGoal <= IELTS_DAILY_MAX) ? curGoal : DAILY_WORDS_DEFAULT)));
    const groupWords = Math.max(1, Math.min(IELTS_DAILY_MAX, (Number.isInteger(S.plan.groupWords) && S.plan.groupWords > 0)
      ? S.plan.groupWords
      : ((curBatch >= 1 && curBatch <= IELTS_DAILY_MAX) ? curBatch : GROUP_WORDS_DEFAULT)));
    const groupsPerDay = Math.max(1, Math.ceil(dailyWords / groupWords));
    const remainNew = Math.max(0, total - seen);
    const dailyDays = remainNew > 0 ? Math.ceil(remainNew / dailyWords) : 0;
    const learnMode = learnModeKey((settings && settings.learnMode) || (S.plan && S.plan.learnMode));
    const learnModeOpt = LEARN_MODE_OPTIONS.find(o => o.key === learnMode) || LEARN_MODE_OPTIONS[0];
    const learnModeHtml = '<div class="learn-mode">' +
      '<div class="lm-title">学习模式 <span class="lm-cur">' + esc(learnModeOpt.label) + '</span></div>' +
      '<div class="lm-opts" role="radiogroup" aria-label="学习模式">' +
        LEARN_MODE_OPTIONS.map(o => '<button type="button" class="lm-opt' + (o.key === learnMode ? ' active' : '') + '" role="radio" aria-checked="' + (o.key === learnMode ? 'true' : 'false') + '" data-learn-mode="' + o.key + '">' + esc(o.label) + '</button>').join('') +
      '</div><div class="note lm-desc">' + esc(learnModeOpt.desc) + '</div></div>';

    // 主按钮
    let mainLabel = '开始今日学习', mainAction = 'daily';
    if (resumable) { mainLabel = '继续未完成的学习'; mainAction = 'resume'; }
    else if (daily.action === 'checkin') { mainLabel = '完成今日打卡'; mainAction = 'checkin'; }
    else if (daily.action === 'learn') {
      const per = Number(daily.count) || 0;
      mainLabel = (count > 0 && count < goal ? '学下一组 · ' : '开始今日学习 · ') + per + ' 词' + (goal > per ? '（今日 ' + count + '/' + goal + '）' : '');
      mainAction = 'daily';
    }
    else if (daily.action === 'review') { mainLabel = '复习到期词 · ' + (daily.count || '') + ' 词'; mainAction = 'daily'; }
    else if (daily.action === 'done') { mainLabel = '今日已达标 · 加练一组'; mainAction = 'extra'; }
    else if (daily.action === 'empty') { mainLabel = '暂无新词 · 复习已学词'; mainAction = 'extra'; }
    if (daily.action === 'checkin' && count > 0) mainLabel = '今日已达标 · 完成打卡';

    let dailyTitle = daily.title || '今日学习';
    let dailyDetail = daily.detail || '';

    const booksHtml = books.map(b => {
      const p = b.count ? Math.min(100, Math.round((b.seen || 0) / b.count * 100)) : 0;
      return '<button class="book' + (b.id === sel ? ' active' : '') + '" data-book="' + esc(b.id) + '">' +
        '<span class="n">' + esc(b.name) + (b.id === 'ielts' ? '<em>真经</em>' : (b.id === 'ielts_ext' ? '<em>旧词表</em>' : '')) + '</span>' +
        '<span class="m">已见 ' + (b.seen || 0) + ' / ' + (b.count || 0) + ' · 掌握 ' + (b.mastered || 0) + '</span>' +
        '<span class="p"><i style="width:' + p + '%"></i></span>' +
        '</button>';
    }).join('');

    let planCardHtml;
    if (isIelts) {
      const cur = ieltsUnits[ieltsUnit] || { count: unitSize, seen: inUnit };
      const cells = ieltsUnits.length ? ieltsUnits : Array.from({ length: ieltsUnitCount }, (_, i) => ({ index: i, count: 0, seen: 0 }));
      const unitsHtml = cells.map(u => {
        const done = u.count > 0 && u.seen >= u.count;
        const started = u.seen > 0;
        const cls = 'unit' + (u.index === ieltsUnit ? ' current' : '') + (u.index === draftUnit ? ' selected' : '') + (done ? ' done' : (started ? ' started' : ''));
        return '<button type="button" class="' + cls + '" data-unit="' + u.index + '" aria-pressed="' + (u.index === draftUnit ? 'true' : 'false') + '">' +
          '<span class="un"><b>' + String(u.index + 1).padStart(2, '0') + '</b>' + esc(u.name || ('第 ' + (u.index + 1) + ' 单元')) + '</span>' +
          '<span class="um">' + (done ? '已完成' : (started ? '已学 ' + u.seen + '/' + u.count : (u.count || '—') + ' 词')) + '</span></button>';
      }).join('');
      const draftName = (cells[draftUnit] && cells[draftUnit].name) || ('第 ' + (draftUnit + 1) + ' 单元');
      planCardHtml =
        '<div class="section-label">单元计划 · ' + esc(selBook.name) + '（原书 22 章）</div>' +
        '<div class="card">' +
          '<div class="line" style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px">' +
            '<div><div class="title" style="font-weight:600">当前第 ' + (ieltsUnit + 1) + ' / ' + ieltsUnitCount + ' 单元 · ' + esc((ieltsUnits[ieltsUnit] && ieltsUnits[ieltsUnit].name) || '') + '</div>' +
            '<div class="detail" style="color:var(--muted);font-size:14px">本单元已学 ' + inUnit + ' / ' + cur.count + ' 词 · 全书已见 ' + seen + ' · 掌握 ' + mastered + (due > 0 ? ' · 待复习 ' + due : '') + '</div></div>' +
          '</div>' +
          '<div class="unit-grid" id="unit-grid">' + unitsHtml + '</div>' +
          '<div class="note" style="margin:0 0 10px">点选要学的单元：已选第 ' + (draftUnit + 1) + ' 单元「' + esc(draftName) + '」（' + draftUnitSize + ' 词）。' + (draftUnit !== ieltsUnit ? '点下方按钮保存后生效。' : '') + '</div>' +
          '<div class="plan-grid">' +
            '<div class="field"><label>几天学完一个单元</label><input id="unit-days" type="number" inputmode="numeric" min="1" max="60" step="1" value="' + unitDays + '"></div>' +
            '<div class="field"><label>或：每天固定词数（跨章连续，1–200）</label><input id="daily-words" type="number" inputmode="numeric" min="1" max="200" step="1" value="' + dailyWords + '"></div>' +
            '<div class="field"><label>每组词数（默认 20，1–200）</label><input id="group-words" type="number" inputmode="numeric" min="1" max="200" step="1" value="' + groupWords + '"></div>' +
          '</div>' +
          '<div class="plan-sum" id="plan-sum">第 ' + (draftUnit + 1) + ' 单元「' + esc(draftName) + '」<b>' + draftUnitSize + '</b> 词，分 <b>' + unitDays + '</b> 天 → 每天 <b>' + dailyTarget + '</b> 词（每组 <b>' + groupWords + '</b> 词，约 <b>' + Math.ceil(dailyTarget / groupWords) + '</b> 组）</div>' +
          '<div class="plan-sum" id="daily-sum" style="margin-top:8px">按天学：从第 <b>' + (draftUnit + 1) + '</b> 单元开始跨章连续学，本书共 <b>' + total + '</b> 词，已见 ' + seen + '，剩余 <b>' + remainNew + '</b> 词 → 每天 <b>' + dailyWords + '</b> 词（每组 <b>' + groupWords + '</b> 词，约 <b>' + groupsPerDay + '</b> 组）约 <b>' + dailyDays + '</b> 天学完（不含复习）。</div>' +
          learnModeHtml +
          '<div class="row-actions"><button class="btn primary" id="apply-plan">保存并学习第 ' + (draftUnit + 1) + ' 单元</button>' +
          '<button class="btn" id="apply-daily">按天学：每天 ' + dailyWords + ' 词 · 每组 ' + groupWords + ' 词</button>' +
          '<span class="note" style="margin:0">22 个单元对应《雅思词汇真经》原书的 22 个主题章节：章名、章内逻辑词群与先后顺序照原书，各章词数不同（49–419 词），不再按词数均分。上面两种排法二选一：按单元排 = 本章词数 ÷ 天数向上取整，某天本章剩余不足时自动并入下一章；按天排 = 每天固定词数，直接跨章连续往下学（推荐每天 100 词、每组 20 词）。每天的目标会拆成若干组，每组学完先回忆本组词，再回首页开下一组。</span></div>' +
        '</div>';
    } else {
      planCardHtml =
        '<div class="section-label">单元计划 · ' + esc(selBook.name) + '</div>' +
        '<div class="card">' +
          '<div class="line" style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px">' +
            '<div><div class="title" style="font-weight:600">第 ' + unitNo + ' / ' + totalUnits + ' 单元</div>' +
            '<div class="detail" style="color:var(--muted);font-size:14px">本单元已学 ' + inUnit + ' / ' + unitSize + ' 词 · 已见 ' + seen + ' · 掌握 ' + mastered + (due > 0 ? ' · 待复习 ' + due : '') + '</div></div>' +
          '</div>' +
          '<div class="plan-grid">' +
            '<div class="field"><label>每单元词数</label><input id="unit-size" type="number" inputmode="numeric" min="10" max="5000" step="10" value="' + unitSize + '"></div>' +
            '<div class="field"><label>几天学完一个单元</label><input id="unit-days" type="number" inputmode="numeric" min="1" max="60" step="1" value="' + unitDays + '"></div>' +
          '</div>' +
          '<div class="plan-sum" id="plan-sum">每单元 <b>' + unitSize + '</b> 词，分 <b>' + unitDays + '</b> 天 → 每天 <b>' + dailyTarget + '</b> 词（每组 <b>' + groupWords + '</b> 词，约 <b>' + Math.ceil(dailyTarget / groupWords) + '</b> 组）</div>' +
          '<div class="plan-grid" style="margin-top:10px">' +
            '<div class="field"><label>或：每天固定词数（跨单元连续，1–200）</label><input id="daily-words" type="number" inputmode="numeric" min="1" max="200" step="1" value="' + dailyWords + '"></div>' +
            '<div class="field"><label>每组词数（默认 20，1–200）</label><input id="group-words" type="number" inputmode="numeric" min="1" max="200" step="1" value="' + groupWords + '"></div>' +
          '</div>' +
          '<div class="plan-sum" id="daily-sum" style="margin-top:8px">按天学：本书共 <b>' + total + '</b> 词，已见 ' + seen + '，剩余 <b>' + remainNew + '</b> 词 → 每天 <b>' + dailyWords + '</b> 词（每组 <b>' + groupWords + '</b> 词，约 <b>' + groupsPerDay + '</b> 组）约 <b>' + dailyDays + '</b> 天学完（不含复习）。</div>' +
          learnModeHtml +
          '<div class="row-actions"><button class="btn primary" id="apply-plan">应用计划并切换到这本词书</button>' +
          '<button class="btn" id="apply-daily">按天学：每天 ' + dailyWords + ' 词 · 每组 ' + groupWords + ' 词</button>' +
          '<span class="note" style="margin:0">应用后每天的目标会拆成若干组（每组默认 20 词、可调），每组学完先回忆本组词，再回首页开下一组。按单元排与按天排二选一；按天排每天固定词数、跨单元连续往下学。</span></div>' +
        '</div>';
    }

    let msgHtml = S.msg ? '<div class="msg">' + esc(S.msg) + '</div>' : '';
    S.msg = '';

    app.innerHTML =
      topHtml('home') +
      msgHtml +
      '<div class="stats">' +
        '<div class="stat"><div class="k">今日</div><div class="v">' + count + '<small> / ' + goal + ' 词</small></div></div>' +
        '<div class="stat"><div class="k">连续打卡</div><div class="v">' + (today.streak || 0) + '<small> 天</small></div></div>' +
        '<div class="stat"><div class="k">累计已见</div><div class="v">' + ((st.stats && st.stats.seen) || 0) + '<small> 词</small></div></div>' +
      '</div>' +

      '<div class="section-label">今日</div>' +
      '<div class="card daily">' +
        '<div class="line"><div><div class="title">' + esc(dailyTitle) + '</div><div class="detail">' + esc(dailyDetail) + '</div></div>' +
          (today.checked ? '<span class="tag">已打卡 ✓</span>' : '') + '</div>' +
        '<div class="bar"><i style="width:' + pct + '%"></i></div>' +
        '<button class="btn primary big" id="main-btn" data-main="' + mainAction + '"' + (mainAction === 'daily' && (daily.action === 'done' || daily.action === 'empty' || !daily.action) && !resumable ? '' : '') + '>' + esc(mainLabel) + '</button>' +
      '</div>' +

      '<div class="section-label">词书</div>' +
      '<div class="books">' + booksHtml + '</div>' +

      planCardHtml +

      '<details class="more"><summary>手动调整：每组词数 / 每日目标 / 倒计时音效</summary><div class="inner">' +
        '<div class="plan-grid">' +
          '<div class="field"><label>每组词数（1–200，默认 20）</label><input id="set-batch" type="number" inputmode="numeric" min="1" max="200" step="1" value="' + (settings.batch || GROUP_WORDS_DEFAULT) + '"></div>' +
          '<div class="field"><label>每日目标（1–2000）</label><input id="set-goal" type="number" inputmode="numeric" min="1" max="2000" step="1" value="' + (settings.goal || 20) + '"></div>' +
        '</div>' +
        '<div class="row-actions"><button class="btn" id="save-settings">保存设置</button>' +
        '<select id="set-difficulty" class="btn" style="padding:9px 10px">' +
          '<option value="all"' + (settings.difficulty === 'all' || !settings.difficulty ? ' selected' : '') + '>全部词汇</option>' +
          '<option value="basic"' + (settings.difficulty === 'basic' ? ' selected' : '') + '>优先基础词</option>' +
          '<option value="skip_basic"' + (settings.difficulty === 'skip_basic' ? ' selected' : '') + '>跳过基础词</option>' +
        '</select></div>' +
        '<div class="note">当前：每组 ' + (settings.batch || '?') + ' 词 · 每日 ' + (settings.goal || '?') + ' 词 · 答题方式 拼写。修改只影响之后的安排，不会改动已有的学习记录。</div>' +
        '<div class="sound-row">' +
          '<label><input type="checkbox" id="sound-toggle"' + (S.sound.on ? ' checked' : '') + '> 倒计时提示音</label>' +
          '<label>音量 <input id="sound-vol" type="range" min="0" max="100" step="5" value="' + Math.round(S.sound.vol * 100) + '"><span id="sound-vol-val">' + Math.round(S.sound.vol * 100) + '%</span></label>' +
          '<button class="btn" id="sound-test" type="button">试听</button>' +
        '</div>' +
        '<div class="note" style="margin-bottom:0">倒计时提示音：最后 10 秒每秒轻滴一声，最后 4 秒音调变高，倒计时归零时低音提示。声音由浏览器现场合成，不下载音频文件；开关与音量只保存在本机。</div>' +
      '</div></details>' +
      '<div class="note" style="margin-top:14px">雅思词汇真经与你自己的词书按同一个单词同步进度：在真经里学过的词，出现在自定义词书里时同样算已学；反过来也一样。原来那本 7298 词的扩展词表保留为《雅思扩展词（旧词表）》，旧进度、收藏与复习记录都还在。</div>';

    bindHome(daily);
    bindNav();
  }

  function bindHome(daily) {
    const main = $('#main-btn');
    if (main) main.addEventListener('click', () => startMain(main.dataset.main));

    app.querySelectorAll('[data-book]').forEach(btn => btn.addEventListener('click', () => {
      try { S.draftUnit = null; S.st = cmd('book_select', { id: btn.dataset.book }); renderHome(); }
      catch (e) { S.msg = '切换失败：' + e.message; renderHome(); }
    }));

    const ieltsBookNow = ((S.st && S.st.books) || []).find(b => b.id === IELTS_ID) || {};
    const unitCountNow = ((ieltsBookNow.units || []).length) || IELTS_UNIT_COUNT;
    app.querySelectorAll('[data-unit]').forEach(btn => btn.addEventListener('click', () => {
      const n = Number(btn.dataset.unit);
      if (!Number.isInteger(n) || n < 0 || n >= unitCountNow) return;
      const y = window.scrollY;
      S.draftUnit = n;
      renderHome();
      try { window.scrollTo(0, y); } catch (_) { /* ignore */ }
    }));

    const st0 = S.st || {};
    const selNow = (st0.bookSettings && st0.bookSettings.selected) || (st0.study && st0.study.settings && st0.study.settings.selectedBook) || 'cet4';
    const ieltsNow = selNow === IELTS_ID;
    const curUnitNow = Number.isInteger(st0.study && st0.study.unit && st0.study.unit.index) ? st0.study.unit.index : 0;
    const draftUnitNow = (Number.isInteger(S.draftUnit) && S.draftUnit >= 0 && S.draftUnit < unitCountNow) ? S.draftUnit : curUnitNow;
    const unitWordsNow = u => ((ieltsBookNow.units || [])[u] && ieltsBookNow.units[u].count) || 1;
    const unitNameNow = u => ((ieltsBookNow.units || [])[u] && ieltsBookNow.units[u].name) || ('第 ' + (u + 1) + ' 单元');
    const selBookNow = ((S.st && S.st.books) || []).find(b => b.id === selNow) || {};
    const totalNow = Number(selBookNow.count) || 0;
    const seenNow = Number(selBookNow.seen) || 0;
    const remainNow = Math.max(0, totalNow - seenNow);

    const us = $('#unit-size'), ud = $('#unit-days'), sum = $('#plan-sum'), gw = $('#group-words');
    function readGroup() {
      const g = Math.floor(Number(gw && gw.value));
      return (Number.isInteger(g) && g >= 1 && g <= IELTS_DAILY_MAX) ? g : null;
    }
    function updateSum() {
      const b = Math.max(1, Math.min(60, Math.floor(Number(ud.value) || 0)));
      const a = ieltsNow ? unitWordsNow(draftUnitNow) : Math.max(1, Math.floor(Number(us.value) || 0));
      const per = Math.ceil(a / b);
      const d = Math.min(IELTS_DAILY_MAX, per);
      const g = readGroup();
      const label = ieltsNow ? ('第 ' + (draftUnitNow + 1) + ' 单元「' + esc(unitNameNow(draftUnitNow)) + '」<b>' + a + '</b> 词') : ('每单元 <b>' + a + '</b> 词');
      const groupText = g ? ('每组 <b>' + g + '</b> 词，约 <b>' + Math.ceil(d / g) + '</b> 组') : '<span style="color:var(--accent)">每组词数请填 1–200 的整数</span>';
      if (sum) sum.innerHTML = label + '，分 <b>' + b + '</b> 天 → 每天 <b>' + d + '</b> 词（' + groupText + '）' + (per > IELTS_DAILY_MAX ? ' <span style="color:var(--accent)">每天超过 200 词上限，将按 200 词安排</span>' : '');
    }
    if (us) us.addEventListener('input', updateSum);
    if (ud) ud.addEventListener('input', updateSum);

    const dw = $('#daily-words'), dsum = $('#daily-sum');
    function updateDailySum() {
      const d = Math.floor(Number(dw && dw.value));
      if (!dsum) return;
      if (!Number.isInteger(d) || d < 1 || d > IELTS_DAILY_MAX) { dsum.textContent = '每天词数请填 1–200 的整数。'; return; }
      const g = readGroup();
      if (!g) { dsum.innerHTML = '每组词数请填 1–200 的整数。'; return; }
      const days = remainNow > 0 ? Math.ceil(remainNow / d) : 0;
      const from = ieltsNow ? ('从第 <b>' + (draftUnitNow + 1) + '</b> 单元「' + esc(unitNameNow(draftUnitNow)) + '」开始跨章连续学，') : '跨单元连续学，';
      dsum.innerHTML = '按天学：' + from + '本书共 <b>' + totalNow + '</b> 词，已见 ' + seenNow + '，剩余 <b>' + remainNow + '</b> 词 → 每天 <b>' + d + '</b> 词（每组 <b>' + g + '</b> 词，约 <b>' + Math.ceil(d / g) + '</b> 组）约 <b>' + days + '</b> 天学完（不含复习）。';
    }
    if (dw) dw.addEventListener('input', updateDailySum);
    if (gw) gw.addEventListener('input', () => { updateSum(); updateDailySum(); });

    const applyDaily = $('#apply-daily');
    if (applyDaily) applyDaily.addEventListener('click', () => {
      const daily = Math.floor(Number(dw && dw.value));
      if (!Number.isInteger(daily) || daily < 1 || daily > IELTS_DAILY_MAX) { S.msg = '每天词数请填 1–200 的整数。'; renderHome(); return; }
      const group = readGroup();
      if (!group) { S.msg = '每组词数请填 1–200 的整数。'; renderHome(); return; }
      const settings = (st0.study && st0.study.settings) || {};
      try {
        S.plan = { ...S.plan, dailyWords: daily, groupWords: group };
        savePlan();
        const payload = { id: selNow, batch: group, goal: daily, difficulty: settings.difficulty || 'all' };
        if (ieltsNow) payload.chapter = draftUnitNow;
        cmd('book_plan_save', payload);
        S.st = cmd('study_settings', { batch: group, goal: daily, answerMode: 'spelling', planMode: 'daily' });
        S.draftUnit = null;
        S.msg = '已设为每天 ' + daily + ' 词、每组 ' + group + ' 词（约 ' + Math.ceil(daily / group) + ' 组）：' + (ieltsNow ? '从第 ' + (draftUnitNow + 1) + ' 单元「' + unitNameNow(draftUnitNow) + '」开始跨章连续学，' : '') + '本书剩余 ' + remainNow + ' 词，约 ' + (remainNow > 0 ? Math.ceil(remainNow / daily) : 0) + ' 天学完（不含复习）。原有学习记录全部保留。';
        renderHome();
      } catch (e) { S.msg = '应用失败：' + e.message; renderHome(); }
    });

    const apply = $('#apply-plan');
    if (apply) apply.addEventListener('click', () => {
      const unitDays = Math.floor(Number(ud.value));
      if (!Number.isInteger(unitDays) || unitDays < 1 || unitDays > 60) { S.msg = '天数请填 1–60 的整数。'; renderHome(); return; }
      const unitSizeVal = ieltsNow ? unitWordsNow(draftUnitNow) : Math.floor(Number(us.value));
      if (!ieltsNow && (!Number.isInteger(unitSizeVal) || unitSizeVal < 1 || unitSizeVal > 5000)) { S.msg = '每单元词数请填 1–5000 的整数。'; renderHome(); return; }
      const group = readGroup();
      if (!group) { S.msg = '每组词数请填 1–200 的整数。'; renderHome(); return; }
      const perDay = Math.max(1, Math.min(IELTS_DAILY_MAX, Math.ceil(unitSizeVal / unitDays)));
      const settings = (st0.study && st0.study.settings) || {};
      try {
        if (ieltsNow) S.plan = { ...S.plan, ieltsDays: unitDays, groupWords: group }; else S.plan = { ...S.plan, unitSize: unitSizeVal, unitDays, groupWords: group };
        savePlan();
        const payload = { id: selNow, batch: group, goal: perDay, difficulty: settings.difficulty || 'all' };
        if (ieltsNow) payload.chapter = draftUnitNow;
        cmd('book_plan_save', payload);
        S.st = cmd('study_settings', { batch: group, goal: perDay, answerMode: 'spelling', planMode: 'daily' });
        S.draftUnit = null;
        S.msg = ieltsNow
          ? '已应用：第 ' + (draftUnitNow + 1) + ' 单元「' + unitNameNow(draftUnitNow) + '」' + unitSizeVal + ' 词，' + unitDays + ' 天学完，每天 ' + perDay + ' 词、每组 ' + group + ' 词（约 ' + Math.ceil(perDay / group) + ' 组）。原有学习记录全部保留。'
          : '已应用：每单元 ' + unitSizeVal + ' 词 / ' + unitDays + ' 天，每天 ' + perDay + ' 词、每组 ' + group + ' 词（约 ' + Math.ceil(perDay / group) + ' 组）。';
        renderHome();
      } catch (e) { S.msg = '应用失败：' + e.message; renderHome(); }
    });

    const sb = $('#save-settings');
    if (sb) sb.addEventListener('click', () => {
      const batch = Math.floor(Number($('#set-batch').value));
      const goal = Math.floor(Number($('#set-goal').value));
      if (!Number.isInteger(batch) || batch < 1 || batch > 200) { S.msg = '每组词数请填 1–200 的整数。'; renderHome(); return; }
      if (!Number.isInteger(goal) || goal < 1 || goal > 2000) { S.msg = '每日目标请填 1–2000 的整数。'; renderHome(); return; }
      try {
        S.plan = { ...S.plan, groupWords: batch, ...(goal <= IELTS_DAILY_MAX ? { dailyWords: goal } : {}) };
        savePlan();
        S.st = cmd('study_settings', { batch, goal, answerMode: 'spelling' });
        S.msg = '已保存：每组 ' + batch + ' 词，每日目标 ' + goal + ' 词（约 ' + Math.ceil(goal / batch) + ' 组）。';
        renderHome();
      } catch (e) { S.msg = '保存失败：' + e.message; renderHome(); }
    });

    const diff = $('#set-difficulty');
    if (diff) diff.addEventListener('change', () => {
      try { S.st = cmd('study_settings', { difficulty: diff.value }); S.msg = '已切换词汇范围。'; renderHome(); }
      catch (e) { S.msg = '切换失败：' + e.message; renderHome(); }
    });

    app.querySelectorAll('[data-learn-mode]').forEach(btn => btn.addEventListener('click', () => {
      const key = btn.dataset.learnMode;
      const opt = LEARN_MODE_OPTIONS.find(o => o.key === key);
      if (!opt) return;
      try {
        S.st = cmd('study_settings', { learnMode: key });
        S.plan = { ...S.plan, learnMode: key };
        savePlan();
        S.msg = '学习模式已切换为「' + opt.label + '」，从下一组开始生效；当前未学完的这一组仍按原模式继续。';
        renderHome();
      } catch (e) { S.msg = '切换失败：' + e.message; renderHome(); }
    }));

    const sndToggle = $('#sound-toggle'), sndVol = $('#sound-vol'), sndVal = $('#sound-vol-val'), sndTest = $('#sound-test');
    if (sndToggle) sndToggle.addEventListener('change', () => {
      S.sound.on = !!sndToggle.checked;
      saveSoundCfg();
      if (S.sound.on) ensureAudio();
    });
    if (sndVol) sndVol.addEventListener('input', () => {
      S.sound.vol = Math.max(0, Math.min(1, Number(sndVol.value) / 100));
      if (sndVal) sndVal.textContent = sndVol.value + '%';
      saveSoundCfg();
    });
    if (sndTest) sndTest.addEventListener('click', () => {
      ensureAudio();
      playCountdownTick(0, true);
      setTimeout(() => playCountdownTick(1, true), 320);
    });
  }

  /* ============================== 顶部导航 ============================== */
  function topHtml(active) {
    const m = (S.st && S.st.memory) || {};
    const due = Number(m.due) || 0;
    return '<div class="top"><h1>背单词</h1><div class="top-links">' + themeBtnHtml(false) + '<a href="plan.html">雅思备考计划</a><a href="full.html">旧版完整界面</a></div></div>' +
      '<div class="tabs" role="tablist">' +
        '<button type="button" role="tab" class="tab' + (active === 'home' ? ' active' : '') + '" data-nav="home" aria-selected="' + (active === 'home' ? 'true' : 'false') + '">今日学习</button>' +
        '<button type="button" role="tab" class="tab' + (active === 'memory' ? ' active' : '') + '" data-nav="memory" aria-selected="' + (active === 'memory' ? 'true' : 'false') + '">记忆曲线' + (due > 0 ? '<em>' + due + ' 到期</em>' : '') + '</button>' +
      '</div>';
  }
  function bindNav() {
    app.querySelectorAll('[data-nav]').forEach(btn => btn.addEventListener('click', () => {
      stopSpeak();
      if (btn.dataset.nav === 'memory') {
        try { refresh(); } catch (_) { /* ignore */ }
        S.msg = '';
        renderMemory();
      } else {
        try { refresh(); } catch (_) { /* ignore */ }
        S.msg = '';
        renderHome();
      }
    }));
  }

  /* ============================== 记忆曲线 / 到期复习 ============================== */
  const RATING_LABEL = { 1: '重来', 2: '困难', 3: '良好', 4: '简单' };

  /** 服务端估算的遗忘曲线（不再复习时的保持率 % × 天数），只画点不做外推。 */
  function curveSvg(detail, target) {
    const W = 640, H = 236, L = 50, R = 16, T = 18, B = 36;
    const iw = W - L - R, ih = H - T - B;
    const horizon = Math.max(1, Number(detail.horizon) || 1);
    const xOf = d => L + Math.min(1, Math.max(0, Number(d) / horizon)) * iw;
    const yOf = r => T + (1 - Math.min(1, Math.max(0, Number(r)))) * ih;
    let g = '';
    for (const pct of [100, 50, 0]) {
      const yy = T + (1 - pct / 100) * ih;
      g += '<line x1="' + L + '" y1="' + yy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + yy.toFixed(1) + '" stroke="var(--line)" stroke-width="1"/>' +
        '<text x="' + (L - 8) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="end" font-size="12" fill="var(--muted)">' + pct + '%</text>';
    }
    const ty = yOf(target);
    g += '<line x1="' + L + '" y1="' + ty.toFixed(1) + '" x2="' + (W - R) + '" y2="' + ty.toFixed(1) + '" stroke="var(--accent)" stroke-opacity=".7" stroke-dasharray="6 5" stroke-width="1.3"/>' +
      '<text x="' + (W - R) + '" y="' + (ty - 7).toFixed(1) + '" text-anchor="end" font-size="11.5" fill="var(--accent)">' + Math.round(target * 100) + '% 复习目标</text>';
    const curve = (Array.isArray(detail.curve) ? detail.curve : []).filter(p => p && Number.isFinite(Number(p.day)) && Number.isFinite(Number(p.r)));
    const pts = curve.map(p => xOf(p.day).toFixed(1) + ',' + yOf(p.r).toFixed(1)).join(' ');
    const last = curve[curve.length - 1];
    if (last) {
      g += '<polygon points="' + L + ',' + (T + ih) + ' ' + pts + ' ' + xOf(last.day).toFixed(1) + ',' + (T + ih) + '" fill="var(--ok)" fill-opacity=".12"/>' +
        '<polyline fill="none" stroke="var(--ok)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" points="' + pts + '"/>';
    }
    for (let i = 0; i <= 4; i++) {
      const dd = horizon * i / 4, xx = L + iw * i / 4;
      const lab = dd >= 10 ? String(Math.round(dd)) : String(Math.round(dd * 10) / 10);
      g += '<text x="' + xx.toFixed(1) + '" y="' + (H - 10) + '" text-anchor="' + (i === 0 ? 'start' : i === 4 ? 'end' : 'middle') + '" font-size="11.5" fill="var(--muted)">' + (i === 4 ? lab + ' 天' : lab) + '</text>';
    }
    if (detail.retention != null) {
      const mx = xOf(detail.elapsed).toFixed(1), my = yOf(detail.retention).toFixed(1);
      // 点在右半边时把「现在 xx%」放到点的左上方，避免和右上角的「复习目标」标签叠在一起
      const nearRight = Number(mx) > W * 0.5;
      const lx = nearRight ? Number(mx) - 12 : Number(mx) + 10;
      const ly = Math.max(T + 12, Number(my) - 10);
      g += '<circle cx="' + mx + '" cy="' + my + '" r="9" fill="var(--ink)" fill-opacity=".18"/>' +
        '<circle cx="' + mx + '" cy="' + my + '" r="4.5" fill="var(--ink)"/>' +
        '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '"' + (nearRight ? ' text-anchor="end"' : '') + ' font-size="11.5" fill="var(--ink)">现在 ' + Math.round(Number(Number(detail.retention)) * 100) + '%</text>';
    }
    return '<svg class="curve" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="遗忘曲线估算图">' + g + '</svg>';
  }

  function renderMemory() {
    stopTimer();
    document.body.classList.remove('urgent');
    S.view = 'memory';
    const st = S.st || {};
    const m = st.memory || {};
    const rows = Array.isArray(m.rows) ? m.rows : [];
    const forecast = Array.isArray(m.forecast) ? m.forecast : [];
    const detail = m.detail || null;
    const seen = Number(m.seen) || 0, due = Number(m.due) || 0, stable = Number(m.stable) || 0;
    const needsRecall = Number(m.needsRecall) || 0;
    const page = Number(m.page) || 0, pages = Math.max(1, Number(m.pages) || 1);
    const target = Number(m.targetRetention) || 0.9;
    const resumable = !!(st.state && !st.result && !st.finalFeedback);
    const msgHtml = S.msg ? '<div class="msg">' + esc(S.msg) + '</div>' : '';
    S.msg = '';

    /* ---- 选中词详情 + 遗忘曲线 ---- */
    let detailHtml;
    if (detail) {
      const hasCurve = Array.isArray(detail.curve) && detail.curve.length > 1;
      const flatMeaning = String(detail.meaning || '').replace(/\n+/g, ' / ');
      const hist = Array.isArray(detail.history) ? detail.history.slice() : [];
      hist.reverse();
      const histHtml = hist.length
        ? '<div class="mem-history"><div class="mh-title">最近复习</div>' + hist.map(h => {
            const at = new Date(h.at);
            const when = isNaN(at.getTime()) ? '' : ((at.getMonth() + 1) + '/' + at.getDate() + ' ' + String(at.getHours()).padStart(2, '0') + ':' + String(at.getMinutes()).padStart(2, '0'));
            const rating = Number(h.rating) || 0;
            return '<div class="mh-row"><span>' + esc(when) + '</span><span>' + (h.independent ? '独立回忆' : '有提示') + '</span>' +
              '<span class="mh-rate r' + rating + '">' + esc(RATING_LABEL[rating] || '') + '</span>' +
              (h.before != null ? '<span class="mh-before">复习前约 ' + Math.round(Number(h.before) * 100) + '%</span>' : '') + '</div>';
          }).join('') + '</div>'
        : '';
      const hasDue = detail.dueAt && detail.dueAt !== '待安排';
      const nextText = hasDue ? (detail.overdue ? '已到期' : '下次 ' + detail.dueAt) : '待安排';
      const stCls = detail.overdue ? ' is-due' : (detail.stable ? ' is-stable' : '');
      detailHtml =
        '<div class="card mem-detail">' +
          '<div class="mem-head">' +
            '<div class="mem-title"><div class="mem-word">' + esc(detail.word) + '</div>' +
              '<div class="mem-phon">' + (detail.phonetic ? '/' + esc(detail.phonetic) + '/' : '') +
                '<button type="button" class="speak" id="mem-speak-btn">读一遍</button></div></div>' +
            '<div class="mem-when"><span class="mem-status' + stCls + '">' + esc(detail.status || '') + '</span>' +
              '<div class="mem-next">' + esc(nextText) + '</div>' +
              (detail.reviewIn ? '<div class="mem-in">' + esc(detail.reviewIn) + '</div>' : '') + '</div>' +
          '</div>' +
          '<div class="mem-meaning">' + esc(flatMeaning) + '</div>' +
          (hasCurve
            ? '<div class="mem-caption">不再复习时的模型估算 · 当前约 <b>' + (detail.retention != null ? Math.round(Number(detail.retention) * 100) : '—') + '%</b></div>' + curveSvg(detail, target)
            : '<div class="mem-empty-curve">' + (detail.independent > 0
                ? '这个词还缺独立的间隔回忆记录，暂时画不出个人遗忘曲线。到期后不看答案回忆出来，曲线就会出现。'
                : '完成一次独立回忆（遮住释义拼写正确、且没有用提示）后，会在这里生成这个词的个人遗忘曲线。') + '</div>') +
          '<div class="mem-stats">有效独立回忆 <b>' + (Number(detail.independent) || 0) + '</b> 次 · 跨 <b>' + (Number(detail.recallDays) || 0) + '</b> 天 · 间隔复习 <b>' + (Number(detail.spaced) || 0) + '</b> 次</div>' +
          histHtml +
        '</div>';
    } else {
      detailHtml = '<div class="card mem-detail"><div class="mem-none">还没有学习记录。先去学一组新词，这里会给出每个词的到期时间和遗忘曲线。</div></div>';
    }

    /* ---- 未来 7 天到期预测 ---- */
    const maxCount = Math.max(1, ...forecast.map(f => Number(f.count) || 0));
    const fcHtml = forecast.length
      ? '<div class="forecast">' + forecast.map((f, i) => {
          const c = Number(f.count) || 0;
          const h = c > 0 ? Math.max(8, Math.round(c / maxCount * 100)) : 0;
          const label = i === 0 ? '今天' : String(f.date || '').slice(5).replace('-', '/');
          return '<div class="fc' + (i === 0 ? ' today' : '') + '" title="' + esc(f.date || '') + '：' + c + ' 词到期">' +
            '<div class="fc-n">' + c + '</div><div class="fc-bar"><i style="height:' + h + '%"></i></div><div class="fc-d">' + esc(label) + '</div></div>';
        }).join('') + '</div>'
      : '<div class="mem-none">暂无排期。</div>';

    /* ---- 排期列表 ---- */
    const rowsHtml = rows.length
      ? rows.map(r => {
          const sel = detail && detail.id === r.id;
          const stCls = r.overdue ? ' is-due' : (r.stable ? ' is-stable' : '');
          const again = r.overdue ? ' · 可重学' : '';
          return '<button type="button" class="mem-row' + (sel ? ' selected' : '') + (r.overdue ? ' overdue' : '') + '" data-mem="' + esc(r.id) + '" aria-pressed="' + (sel ? 'true' : 'false') + '">' +
            '<span class="mw"><b>' + esc(r.word) + '</b><span class="mm">' + esc(String(r.meaning || '').replace(/\n+/g, ' / ')) + '</span></span>' +
            '<span class="mr"><span class="mem-status' + stCls + '">' + esc(r.status || '') + '</span><span class="mt">' + esc(r.reviewIn || '') + again + '</span></span>' +
            '</button>';
        }).join('')
      : '<div class="mem-none">当前词书还没有已学单词，先学一组再来。</div>';
    const pagerHtml = rows.length && pages > 1
      ? '<div class="pager">' +
          '<button type="button" class="btn small" id="mem-prev"' + (page <= 0 ? ' disabled' : '') + '>‹ 上一页</button>' +
          '<span class="pg">' + (page + 1) + ' / ' + pages + '</span>' +
          '<button type="button" class="btn small" id="mem-next"' + (page >= pages - 1 ? ' disabled' : '') + '>下一页 ›</button></div>'
      : '';

    const bookName = detail ? (m.book || '') : (m.book || '');
    app.innerHTML =
      topHtml('memory') + msgHtml +
      '<div class="section-label">记忆曲线 · ' + esc(bookName) + '</div>' +
      '<div class="stats mem-stats-grid">' +
        '<div class="stat"><div class="k">已学</div><div class="v">' + seen + '<small> 词</small></div></div>' +
        '<div class="stat"><div class="k">到期复习</div><div class="v"' + (due > 0 ? ' style="color:var(--accent)"' : '') + '>' + due + '<small> 词</small></div></div>' +
        '<div class="stat"><div class="k">较稳定</div><div class="v">' + stable + '<small> 词</small></div></div>' +
      '</div>' +
      detailHtml +
      '<div class="section-label">未来 7 天 · 到期预测</div>' +
      '<div class="card">' + fcHtml +
        '<div class="note" style="margin-top:14px">按 FSRS 记忆模型（目标保持率 ' + Math.round(target * 100) + '%）估算的复习排期，不是实测记忆率；每次独立回忆后会按你的反馈重新计算。曲线、历史与排期都存在原有学习存档里。</div></div>' +
      '<div class="section-label">复习排期 · 共 ' + seen + ' 词' + (pages > 1 ? '（第 ' + (page + 1) + ' / ' + pages + ' 页）' : '') + '</div>' +
      '<div class="card mem-list">' + rowsHtml + pagerHtml +
        '<div class="note">按到期时间从早到晚排列，红色为已到期；点任意一行查看它的遗忘曲线和最近复习记录。待独立回忆 ' + needsRecall + ' 词。</div></div>' +
      '<div class="mem-actions">' +
        '<button type="button" class="btn primary big" id="mem-review"' + (due > 0 || resumable ? '' : ' disabled') + '>' +
          (resumable ? '继续未完成的学习' : (due > 0 ? '复习到期词 · ' + due + ' 词' : '当前没有到期词')) + '</button>' +
        '<button type="button" class="btn big" id="mem-home">去今日学习 →</button>' +
      '</div>' +
      '<div class="tip">独立回忆成功才会把下次复习往后排；看答案、照抄或答错会按记忆模型更早安排重学。</div>';

    bindNav();
    if (detail) {
      const memSpeak = $('#mem-speak-btn');
      if (memSpeak) memSpeak.addEventListener('click', () => speakWord(detail.word, true));
    }
    bindMemory({ page, pages, resumable });
  }

  function bindMemory(ctx) {
    app.querySelectorAll('[data-mem]').forEach(btn => btn.addEventListener('click', () => {
      const y = window.scrollY;
      try {
        S.st = cmd('memory_select', { id: btn.dataset.mem });
        renderMemory();
        try { window.scrollTo(0, Math.min(y, Math.max(0, document.documentElement.scrollHeight - window.innerHeight))); } catch (_) { /* ignore */ }
      } catch (e) { S.msg = '读取失败：' + e.message; renderMemory(); }
    }));
    const prev = $('#mem-prev'), next = $('#mem-next');
    if (prev) prev.addEventListener('click', () => {
      try { S.st = cmd('memory_page', { page: Math.max(0, ctx.page - 1) }); renderMemory(); }
      catch (e) { S.msg = '翻页失败：' + e.message; renderMemory(); }
    });
    if (next) next.addEventListener('click', () => {
      try { S.st = cmd('memory_page', { page: Math.min(ctx.pages - 1, ctx.page + 1) }); renderMemory(); }
      catch (e) { S.msg = '翻页失败：' + e.message; renderMemory(); }
    });
    const rev = $('#mem-review');
    if (rev) rev.addEventListener('click', () => {
      try {
        if (ctx.resumable) { enterStudy(); return; }
        S.st = cmd('review_start');
        enterStudy();
      } catch (e) { S.msg = '无法开始复习：' + e.message; renderMemory(); }
    });
    const home = $('#mem-home');
    if (home) home.addEventListener('click', () => {
      S.msg = '';
      try { refresh(); } catch (_) { /* ignore */ }
      renderHome();
    });
  }

  /* ============================== 开始 / 继续 ============================== */
  function startMain(kind) {
    try {
      const st = S.st;
      if (kind === 'resume' || (st.state && !st.result && !st.finalFeedback)) { enterStudy(); return; }
      if (kind === 'checkin') {
        S.st = cmd('check_in');
        S.msg = '今日打卡完成。';
        renderHome();
        return;
      }
      if (kind === 'daily') {
        const action = st.study && st.study.daily && st.study.daily.action;
        if (action === 'learn' || action === 'review') {
          S.st = cmd('daily_start');
          enterStudy();
          return;
        }
        S.msg = '今日当前没有可按日计划开始的词，可用「加练」或选择其他词书。';
        renderHome();
        return;
      }
      if (kind === 'extra') {
        S.st = cmd('study_start', { includeStudied: true });
        enterStudy();
        return;
      }
    } catch (e) {
      S.msg = '无法开始：' + e.message;
      renderHome();
    }
  }

  function enterStudy() {
    S.view = 'study';
    S.shown = '';
    S.busy = false;
    S.paused = false;
    S.lastBeepSec = -1;
    S.spokenKey = '';
    stopSpeak();
    ensureAudio(); // 在用户点击开始时创建/恢复 AudioContext，避免被浏览器自动播放策略拦截
    document.body.classList.remove('paused-study', 'urgent');
    try { S.st = cmd('pause', { value: false }); } catch (_) { /* ignore */ }
    renderStudy();
    startTimer();
  }

  /** 暂停 / 继续：交给原有 session 的 pause 命令冻结倒计时，屏幕加遮罩，防止暂停时偷看题目。 */
  function setPaused(on) {
    S.paused = !!on;
    if (S.paused) stopSpeak();
    try { S.st = cmd('pause', { value: S.paused }); } catch (_) { /* ignore */ }
    S.lastTick = performance.now();
    const mask = $('#pause-mask');
    if (mask) mask.hidden = !S.paused;
    document.body.classList.toggle('paused-study', S.paused);
    if (S.paused) {
      const cur = $('#answer');
      if (cur) cur.blur();
    }
    updateDynamic();
    if (!S.paused) {
      ensureAudio();
      const input = $('#answer');
      if (input && !input.disabled) { try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); } }
    }
  }

  /* ============================== 学习页 ============================== */
  function currentKey(st) {
    const m = st.learningMission || {};
    return [st.index, m.mode, m.totalSteps, st.word && st.word.id, st.hinted ? 1 : 0].join('|');
  }

  function renderStudy() {
    const st = S.st;
    if (!st || !st.state || st.result || st.finalFeedback) { renderSummary(); return; }
    S.view = 'study';
    const m = st.learningMission || {};
    const w = st.word || {};
    const mode = m.mode || (st.stage && st.stage.recall ? 'recall' : 'learn');
    const flow = m.flow || '';
    // 不背单词式三关的最后一关：无提示拼写——不显示音标/读一遍/提示按钮，只留「不认识，看答案」作退路。
    const bbdcFinal = flow === 'bbdc' && mode === 'repeat' && !st.hinted;
    let label = MODE_LABEL[mode] || mode;
    if (flow === 'bbdc') label = mode === 'learn' ? '第 1/3 关 · 建立印象' : mode === 'recall' ? '第 2/3 关 · 遮住回忆' : mode === 'repeat' ? '第 3/3 关 · 无提示拼写' : label;
    else if (flow === 'two') label = mode === 'learn' ? '第 1/2 关 · 建立印象' : mode === 'recall' ? '第 2/2 关 · 遮住回忆' : label;
    const isLearn = mode === 'learn' && !st.hinted;
    const key = currentKey(st);
    S.shown = key;

    let promptHtml;
    if (isLearn) {
      promptHtml =
        '<div class="word">' + esc(w.word) + '</div>' +
        '<div class="phonetic">' + esc(w.phonetic || '') + '<button type="button" class="speak" id="speak-btn">读一遍</button></div>' +
        '<div class="meaning">' + esc(w.meaning || '') + '</div>' +
        (w.example ? '<div class="example"><p>' + esc(w.example) + '</p>' + (w.translation ? '<p class="zh">' + esc(w.translation) + '</p>' : '') + '</div>' : '') +
        '<p class="hint-line">先看一遍，再在下面把这个单词拼写出来；按 Enter 提交。</p>';
    } else {
      const revealed = st.hinted && st.prompt && /^[A-Za-z][A-Za-z' -]*$/.test(String(st.prompt));
      const subTip = bbdcFinal
        ? '最后一关 · 无提示拼写：只凭中文释义写出单词，答对即学完本词。'
        : (flow === 'bbdc' && mode === 'recall')
          ? '第 2 关：遮住英文，看中文释义写出单词，按 Enter 提交。'
          : mode === 'recall' ? '根据中文释义写出英文单词，按 Enter 提交。'
            : mode === 'repeat' ? (flow === 'bbdc' ? '第 3 关：无提示拼写，只凭中文释义写出单词，答对即学完本词。' : '再根据中文释义拼写一次，答对即通过本组。')
              : '把刚才看过的单词再拼写一遍，按 Enter 提交。';
      promptHtml =
        '<div class="prompt-zh">' + esc(w.meaning || st.prompt || '') + '</div>' +
        (bbdcFinal ? '' :
          '<div class="phonetic recall-phonetic">' + (w.phonetic ? '<span>' + esc(w.phonetic) + '</span>' : '') +
            '<button type="button" class="speak" id="speak-btn">读一遍</button></div>') +
        '<div class="sub-tip">' + subTip + '</div>' +
        (revealed ? '<div class="revealed">' + esc(st.prompt) + '</div><p class="hint-line">已公布答案，照抄一遍即可继续（本词记为有提示）。</p>' : '');
    }

    const locked = st.cooldown > 0 || !!st.answerFeedback || S.busy || !!S.paused;
    const la = st.lastAnswer;
    let fb = '', fbc = '';
    if (la && !la.correct) { fb = la.message || '拼写不对，再试一次。'; fbc = 'bad'; }
    else if (st.answerFeedback || (st.cooldown > 0 && la && la.correct)) { fb = (la && la.message) || '正确 ✓'; fbc = 'ok'; }

    app.innerHTML =
      '<header class="bar">' +
        '<div class="bar-actions">' +
          '<button class="ghost" id="pause-btn" type="button">暂停</button>' +
          '<button class="ghost" id="quit-btn" type="button">退出</button>' +
          themeBtnHtml(true) +
        '</div>' +
        '<div class="prog" id="prog-text"></div>' +
        '<div class="timer" id="timer"><span class="timer-label">敌袭倒计时</span><span id="timer-sec">--</span><span class="timer-unit">s</span></div>' +
      '</header>' +
      '<div class="tbar" id="timer-bar"><i></i></div>' +
      '<div class="mode-row"><span class="tag" id="mode-tag">' + esc(label) + '</span><span id="word-count"></span></div>' +
      '<section class="study-card">' + promptHtml + '</section>' +
      '<div id="feedback" class="feedback ' + fbc + '"' + (fb ? '' : ' hidden') + '>' + esc(fb) + '</div>' +
      '<form id="answer-form" autocomplete="off">' +
        '<input id="answer" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" ' +
          'placeholder="' + (isLearn ? '把这个单词拼写一遍' : '输入英文单词') + '" ' + (locked ? 'disabled' : '') + '>' +
        '<button type="submit" id="submit-btn"' + (locked ? ' disabled' : '') + '>提交</button>' +
      '</form>' +
      '<div class="study-actions">' +
        (bbdcFinal ? '' : '<button type="button" class="ghost btn" style="border-color:transparent;background:none;color:var(--muted)" id="hint-btn"' + (locked || st.hinted ? ' disabled' : '') + '>提示</button>') +
        '<button type="button" class="ghost btn" style="border-color:transparent;background:none;color:var(--muted)' + (bbdcFinal ? ';margin-left:auto' : '') + '" id="reveal-btn"' + (locked || st.hinted ? ' disabled' : '') + '>不认识，看答案</button>' +
      '</div>' +
      '<div class="tip">倒计时归零会遭到攻击；在归零前拼写出来。</div>' +
      '<div id="pause-mask" class="pause-mask"' + (S.paused ? '' : ' hidden') + '>' +
        '<div class="pause-box" role="dialog" aria-modal="true" aria-label="已暂停">' +
          '<div class="pause-title">已暂停</div>' +
          '<p class="pause-sub">倒计时已停下，已经完成的步骤都已保存。可以放心离开，回来点「继续学习」接着做。</p>' +
          '<div class="pause-actions">' +
            '<button class="btn primary" id="resume-btn" type="button">继续学习</button>' +
            '<button class="btn" id="pause-quit-btn" type="button">保存并退出</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    const form = $('#answer-form');
    form.addEventListener('submit', e => { e.preventDefault(); submitAnswer(); });
    const input = $('#answer');
    input.addEventListener('input', () => { input.classList.remove('wrong'); });
    const quit = $('#quit-btn');
    quit.addEventListener('click', () => leaveStudy());
    const pauseBtn = $('#pause-btn');
    if (pauseBtn) pauseBtn.addEventListener('click', () => setPaused(true));
    const resumeBtn = $('#resume-btn');
    if (resumeBtn) resumeBtn.addEventListener('click', () => setPaused(false));
    const pauseQuit = $('#pause-quit-btn');
    if (pauseQuit) pauseQuit.addEventListener('click', () => leaveStudy());
    const hint = $('#hint-btn');
    if (hint) hint.addEventListener('click', () => doHint(false));
    const reveal = $('#reveal-btn');
    if (reveal) reveal.addEventListener('click', () => doHint(true));
    const speak = $('#speak-btn');
    if (speak) speak.addEventListener('click', () => speakWord(w.word, true));

    updateDynamic();
    // 自动朗读只发生在「单词和中文释义同时明示」的建立印象步；
    // 遮住回忆、再认回忆、复测等拼写步不提前读音（读音会泄露答案），拼对提交后由 submitAnswer 朗读。
    const spoken = (st.index || 0) + '|' + (w.id || w.word || '');
    if (!S.paused && isLearn && S.spokenKey !== spoken) {
      S.spokenKey = spoken;
      speakWord(w.word, false);
    }
    if (!locked) { try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); } }
  }

  function updateDynamic() {
    const st = S.st;
    if (!st || !st.state || !st.learningMission) return;
    const s = st.state, m = st.learningMission;
    const interval = Number((st.intent && st.intent.interval) || 14000) / 1000;
    const remaining = Math.max(0, (Number(s.nextBotAt) - Number(s.elapsed)) / 1000);
    const sec = $('#timer-sec');
    const paused = !!S.paused;
    const urgent = !paused && remaining <= 4;
    // 倒计时提示音：最后 10 秒内每跨过一个整秒响一次（同一轮不重复）；倒计时重新变长或暂停时复位。
    const whole = Math.ceil(remaining);
    if (paused || remaining > 10) { S.lastBeepSec = -1; }
    else if (remaining > 0 && whole >= 1 && whole <= 10 && whole !== S.lastBeepSec) {
      S.lastBeepSec = whole;
      playCountdownTick(whole <= 4 ? 1 : 0);
    }
    if (sec) { sec.textContent = remaining.toFixed(1); }
    const bar = $('#timer-bar');
    if (bar) {
      bar.classList.toggle('urgent', urgent);
      const i = bar.firstElementChild;
      if (i) i.style.width = Math.max(0, Math.min(100, remaining / interval * 100)) + '%';
    }
    const timer = $('#timer');
    if (timer) timer.classList.toggle('urgent', urgent);
    document.body.classList.toggle('urgent', urgent && S.view === 'study');

    const prog = $('#prog-text');
    if (prog) prog.textContent = '已完成 ' + (m.completedSteps || 0) + ' / ' + (m.totalSteps || 0) + ' 步';
    const wc = $('#word-count');
    if (wc) wc.textContent = '本轮 ' + (m.selectedTotal || 0) + ' 词 · 共 ' + (m.totalSteps || 0) + ' 步';

    const locked = st.cooldown > 0 || !!st.answerFeedback || S.busy || !!st.result || paused;
    const input = $('#answer');
    if (input) {
      if (input.disabled !== locked) input.disabled = locked;
      if (!locked) {
        const ae = document.activeElement;
        if (ae !== input && S.view === 'study' && !document.hidden) { try { input.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }
      }
    }
    const sb = $('#submit-btn');
    if (sb) sb.disabled = locked;
    const hb = $('#hint-btn'), rb = $('#reveal-btn');
    const hintedLock = st.hinted || locked;
    if (hb) hb.disabled = hintedLock;
    if (rb) rb.disabled = hintedLock;

    const f = $('#feedback');
    if (f) {
      const la = st.lastAnswer;
      if (la && !la.correct) { f.hidden = false; f.className = 'feedback bad'; f.textContent = la.message || '拼写不对，再试一次。'; }
      else if (st.answerFeedback || (st.cooldown > 0 && la && la.correct)) { f.hidden = false; f.className = 'feedback ok'; f.textContent = (la && la.message) || '正确 ✓'; }
      else if (!la) { f.hidden = true; }
    }
  }

  function submitAnswer() {
    if (S.busy) return;
    const input = $('#answer');
    if (!input || input.disabled) return;
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    S.busy = true;
    try {
      const r = cmd('submit', { text });
      S.st = r;
      S.busy = false;
      // 「拼完再读」：拼写/辨认步答对后才自动读音；答错不读（不泄露答案），可继续重拼。
      const answeredWord = r.word && r.word.word;
      const answeredMode = (r.learningMission || {}).mode;
      const readAfter = !!(r.lastAnswer && r.lastAnswer.correct && answeredMode !== 'learn' && answeredWord);
      if (readAfter) S.spokenKey = (r.index || 0) + '|' + ((r.word && (r.word.id || r.word.word)) || '');
      if (r.result || r.finalFeedback) {
        renderSummary();
        if (readAfter) speakWord(answeredWord, false);
        return;
      }
      const wrong = r.lastAnswer && !r.lastAnswer.correct;
      renderStudy();
      if (readAfter) speakWord(answeredWord, false);
      if (wrong) {
        const i = $('#answer');
        if (i) { i.classList.add('shake'); setTimeout(() => i.classList.remove('shake'), 240); }
      }
    } catch (e) {
      S.busy = false;
      const f = $('#feedback');
      if (f) { f.hidden = false; f.className = 'feedback bad'; f.textContent = e.message; }
      updateDynamic();
      if (input) input.focus();
    }
  }

  function doHint(reveal) {
    try {
      S.st = cmd('hint');
      // 这里不论哪种方式，都不自动提交；公布答案是 session 的既有行为。
      renderStudy();
      // 主动看提示/答案后，答案已经公布，这时才自动读音。
      if (S.st && S.st.hinted && S.st.word && !S.paused) {
        S.spokenKey = (S.st.index || 0) + '|' + (S.st.word.id || S.st.word.word || '');
        speakWord(S.st.word.word, false);
      }
    } catch (e) {
      const f = $('#feedback');
      if (f) { f.hidden = false; f.className = 'feedback bad'; f.textContent = e.message; }
    }
  }

  /* ---------- 单词读音 ----------
   * 旧版 Godot 界面自带 speech/*.ogg 单词录音（window.WordSpeech，learning.js 提供），
   * 轻量页之前只用浏览器 speechSynthesis，在缺少英文语音的手机/浏览器上点“读一遍”没有声音，
   * 而且只有建立印象一步有按钮。现在：录音优先（离线）→ 在线真人音（本地没有录音的词）
   * → 浏览器朗读兜底；建立印象步出词即读，拼写步「拼完再读」（答对提交/主动看答案后），也可随时手动点“读一遍”。 */
  let speakAudio = null;      // 在线发音的 Audio 实例（同一时刻只保留一个）
  let speakSeq = 0;           // 每次调用 +1，异步回调据此判断是否已过期
  let speakTimers = [];
  let speakToastTimer = null;
  function clearSpeakTimers() { speakTimers.forEach(clearTimeout); speakTimers = []; }
  function speakState(msg, bad) {
    let el = document.getElementById('speak-toast');
    if (!el) {
      if (!msg) return;
      el = document.createElement('div');
      el.id = 'speak-toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = msg || '';
    el.className = 'speak-toast' + (bad ? ' bad' : '');
    el.hidden = !msg;
    clearTimeout(speakToastTimer);
    if (msg) speakToastTimer = setTimeout(() => { const t = document.getElementById('speak-toast'); if (t) t.hidden = true; }, 2600);
  }
  function stopSpeak() {
    speakSeq++;
    clearSpeakTimers();
    try { if (window.WordSpeech && typeof window.WordSpeech.stop === 'function') window.WordSpeech.stop(); } catch (_) { /* ignore */ }
    try { if (speakAudio) { speakAudio.pause(); speakAudio = null; } } catch (_) { /* ignore */ }
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (_) { /* ignore */ }
    speakState('', false);
  }
  function browserSpeak(word, onFail) {
    if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') return false;
    try {
      const u = new SpeechSynthesisUtterance(word);
      u.lang = 'en-US'; u.rate = 0.9;
      const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
      const v = voices.find(x => /^en[-_](US|GB|AU|CA)/i.test(x.lang)) || voices.find(x => /^en/i.test(x.lang));
      if (v) u.voice = v;
      u.onerror = () => { onFail && onFail(); };
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
      return true;
    } catch (_) { return false; }
  }
  function speakWord(word, manual) {
    if (!word) return;
    const seq = ++speakSeq;
    clearSpeakTimers();
    try { if (window.WordSpeech && typeof window.WordSpeech.stop === 'function') window.WordSpeech.stop(); } catch (_) { /* ignore */ }
    try { if (speakAudio) { speakAudio.pause(); speakAudio = null; } } catch (_) { /* ignore */ }
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (_) { /* ignore */ }
    speakState('', false);
    const fail = msg => { if (seq !== speakSeq) return; speakState(manual ? msg : '', !!manual); };
    const fallToTts = () => {
      if (seq !== speakSeq) return;
      if (speakAudio) { try { speakAudio.pause(); } catch (_) { /* ignore */ } speakAudio = null; }
      if (!browserSpeak(word, () => fail('这个浏览器缺少英文语音，无法朗读。'))) fail('这个浏览器不支持朗读，请换 Chrome 或 Edge。');
    };
    // ① 本地录音：雅思真经约 81% 的词、四级/六级/考研 100% 的词有录音，断网也能读。
    if (window.WordSpeech && typeof window.WordSpeech.speak === 'function') {
      try {
        window.WordSpeech.speak(word, 'lite');
        const st = JSON.parse(window.WordSpeech.state() || '{}');
        if (st.active) {
          if (manual) speakState('正在播放…', false);
          return;
        }
      } catch (_) { /* 继续尝试后面的方式 */ }
    }
    // ② 本地没有录音的词（雅思新词约 19%）：用在线真人发音；内网不通外网时自动转 ③。
    if (navigator.onLine !== false) {
      try {
        const a = new Audio('https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(word) + '&type=2');
        speakAudio = a;
        a.volume = 0.9;
        let fell = false;
        const fallOnce = () => { if (fell || seq !== speakSeq) return; fell = true; fallToTts(); };
        a.onerror = fallOnce;
        const p = a.play();
        if (p && typeof p.catch === 'function') p.catch(fallOnce);
        speakTimers.push(setTimeout(() => {
          if (seq !== speakSeq || fell) return;
          if (!a.paused || a.readyState >= 3) return; // 已经在响或已缓冲好，不再打断
          fallOnce();
        }, 1800));
        return;
      } catch (_) { /* 回退浏览器朗读 */ }
    }
    fallToTts();
  }

  function leaveStudy() {
    stopTimer();
    stopSpeak();
    S.spokenKey = '';
    S.paused = false;
    document.body.classList.remove('urgent', 'paused-study');
    try { S.st = cmd('pause', { value: true }); } catch (_) { /* ignore */ }
    renderHome();
  }

  /* ============================== 计时推进 ============================== */
  function startTimer() {
    stopTimer();
    S.lastTick = performance.now();
    S.timer = setInterval(onTick, 100);
  }
  function stopTimer() {
    if (S.timer) { clearInterval(S.timer); S.timer = null; }
  }
  function onTick() {
    if (S.view !== 'study' || !S.st) return;
    const st = S.st;
    if (!st.state || st.result || st.finalFeedback) return;
    if (document.hidden) { S.lastTick = performance.now(); return; }
    const now = performance.now();
    const dt = Math.max(0, Math.min(now - S.lastTick, 500));
    S.lastTick = now;
    if (S.paused) return;
    if (dt < 50) return;
    let r;
    try { r = cmd('tick', { delta: dt }); } catch (_) { return; }
    S.st = r;
    if (r.result || r.finalFeedback) {
      stopTimer();
      const fin = r.result || r.finalFeedback;
      if (fin && fin.outcome === 'defeat') playTimeUp();
      renderSummary();
      return;
    }
    // 敌袭倒计时归零：敌方出手了一次（botAttacks 增加）→ 低音提示，下一轮倒计时重新开始。
    if (r.state && Number(r.state.botAttacks || 0) > Number(st.state.botAttacks || 0)) playTimeUp();
    const key = currentKey(r);
    if (key !== S.shown) {
      renderStudy();
    } else {
      updateDynamic();
    }
  }
  document.addEventListener('visibilitychange', () => { S.lastTick = performance.now(); });

  /* ============================== 总结页 ============================== */
  function renderSummary() {
    stopTimer();
    stopSpeak();
    document.body.classList.remove('urgent');
    S.view = 'summary';
    const st = S.st;
    const r = st.result || st.finalFeedback;
    if (!r) { renderHome(); return; }
    const today = (st.study && st.study.today) || {};
    // 薄弱词以学习任务的最终判定为准（复测通过的不再列出，否则 retry_study 会找不到可练的词）
    const list = (st.learningMission && st.learningMission.weakWords) || [];
    const correct = r.correct || 0, total = r.total || 0;
    const acc = total ? Math.round(correct / total * 100) : 0;
    // result.duration 由存档层按秒记录（Math.round(elapsed/1000)）
    const secs = Math.max(0, Math.round(Number(r.duration) || 0));
    const dur = secs >= 60 ? Math.floor(secs / 60) + ' 分 ' + (secs % 60) + ' 秒' : secs + ' 秒';
    const defeat = r.outcome === 'defeat';
    const weakHtml = list.length
      ? '<ul class="weak">' + list.map(x => {
          const ww = x.word || x.term || '';
          return '<li><span class="wk-l"><b>' + esc(ww) + '</b>' +
            '<button type="button" class="speak mini" data-speak="' + esc(ww) + '">读一遍</button></span>' +
            '<span>' + esc(x.meaning || '') + '</span></li>';
        }).join('') + '</ul>'
      : '<div class="detail" style="color:var(--muted);font-size:14.5px">这一轮没有薄弱词，很稳。</div>';

    const canCheckin = today.ready && !today.checked;
    app.innerHTML =
      '<div class="sum-title">本轮结束</div>' +
      '<h2 class="sum-head">' + (defeat ? '这轮被击退了。' : '这一轮完成了。') + '</h2>' +
      '<p class="sum-sub">' + esc(r.title || r.detail || '') + (defeat ? ' 倒计时归零会遭到攻击，下次可以在归零前写出来，或先点「提示」。' : '') + '</p>' +
      '<div class="sum-grid">' +
        '<div class="stat"><div class="k">答对</div><div class="v">' + correct + '<small> / ' + total + '</small></div></div>' +
        '<div class="stat"><div class="k">准确率</div><div class="v">' + acc + '<small>%</small></div></div>' +
        '<div class="stat"><div class="k">用时</div><div class="v" style="font-size:16px;padding-top:4px">' + dur + '</div></div>' +
        '<div class="stat"><div class="k">今日</div><div class="v">' + (today.count || 0) + '<small> / ' + (today.goal || 0) + '</small></div></div>' +
      '</div>' +
      '<div class="card"><div class="section-label" style="margin:0 0 6px">需要再看的词 · ' + list.length + '</div>' + weakHtml + '</div>' +
      '<div class="sum-actions">' +
        (list.length ? '<button class="btn primary" id="retry-btn">再练薄弱词</button>' : '') +
        (canCheckin ? '<button class="btn primary" id="checkin-btn">完成今日打卡</button>' : '') +
        '<button class="btn" id="home-btn">返回首页</button>' +
      '</div>' +
      '<div class="tip">进度已自动保存。</div>';

    const home = $('#home-btn');
    if (home) home.addEventListener('click', () => { S.msg = ''; try { refresh(); } catch (_) { /* ignore */ } renderHome(); });
    app.querySelectorAll('[data-speak]').forEach(b => b.addEventListener('click', () => speakWord(b.dataset.speak, true)));
    const checkin = $('#checkin-btn');
    if (checkin) checkin.addEventListener('click', () => {
      try { S.st = cmd('check_in'); S.msg = '今日打卡完成。'; renderHome(); }
      catch (e) { S.msg = '打卡失败：' + e.message; renderHome(); }
    });
    const retry = $('#retry-btn');
    if (retry) retry.addEventListener('click', () => {
      try { S.st = cmd('retry_study'); enterStudy(); }
      catch (e) { S.msg = '无法开始薄弱词练习：' + e.message; renderHome(); }
    });
  }

  window.__lite = { S, cmd, speakWord };
  boot();
})();
