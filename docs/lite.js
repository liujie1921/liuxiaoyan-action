/* 轻量背单词壳：只用 WordGame 桥接读取/推进原有学习会话，存档与旧版共用。 */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = sel => document.querySelector(sel);
  const PLAN_KEY = 'liuxiaoyan-action:lite:plan';
  const MODE_LABEL = { learn: '建立印象', recall: '遮住回忆', retest: '再测一次', reinforce: '穿插复述', choice: '四选一', fill: '填空' };
  const IELTS_ID = 'ielts';
  const IELTS_UNIT_COUNT = 22;
  const IELTS_DAILY_MAX = 200;

  const S = {
    st: null,
    view: 'boot',       // boot | home | study | summary
    plan: loadPlan(),
    timer: null,
    lastTick: 0,
    shown: '',          // 当前已渲染的 题目 key
    busy: false,
    msg: '',
    draftUnit: null,    // 单元网格里点选、尚未应用的雅思单元（从 0 开始）
  };

  function loadPlan() {
    try {
      const p = JSON.parse(localStorage.getItem(PLAN_KEY) || 'null');
      if (p && Number.isInteger(p.unitSize) && Number.isInteger(p.unitDays) && p.unitSize > 0 && p.unitDays > 0) {
        return { unitSize: p.unitSize, unitDays: p.unitDays, ieltsDays: (Number.isInteger(p.ieltsDays) && p.ieltsDays > 0) ? Math.min(60, p.ieltsDays) : 3 };
      }
    } catch (_) { /* ignore */ }
    return { unitSize: 150, unitDays: 3, ieltsDays: 3 };
  }
  function savePlan() {
    try { localStorage.setItem(PLAN_KEY, JSON.stringify(S.plan)); } catch (_) { /* ignore */ }
  }

  /** 调桥接命令；失败抛出中文错误。返回快照。 */
  function cmd(action, payload = {}) {
    const r = JSON.parse(window.WordGame.command(JSON.stringify({ action, payload })));
    if (!r || r.ok === false) throw new Error((r && r.error) || '操作失败，请稍后再试');
    return r;
  }
  function refresh() { S.st = cmd('state'); return S.st; }

  /* ============================== 启动 ============================== */
  async function boot() {
    app.innerHTML = '<div class="boot">正在载入单词本…</div>';
    try {
      await window.WordGame.connect();
      S.st = cmd('state');
      if (!S.st || S.st.ok === false) throw new Error((S.st && S.st.error) || '无法读取学习存档');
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
    const ieltsUnit = Number.isInteger(study.unit && study.unit.index) ? study.unit.index : Math.min(IELTS_UNIT_COUNT - 1, Math.max(0, Math.floor(Number(settings.chapter) || 0)));
    const draftUnit = (Number.isInteger(S.draftUnit) && S.draftUnit >= 0 && S.draftUnit < IELTS_UNIT_COUNT) ? S.draftUnit : ieltsUnit;
    const unitSize = isIelts ? ((ieltsUnits[ieltsUnit] && ieltsUnits[ieltsUnit].count) || 332) : S.plan.unitSize;
    const unitDays = isIelts ? (S.plan.ieltsDays || 3) : S.plan.unitDays;
    const draftUnitSize = isIelts ? ((ieltsUnits[draftUnit] && ieltsUnits[draftUnit].count) || (ieltsUnits[0] && ieltsUnits[0].count) || 332) : unitSize;
    const dailyTarget = Math.min(200, Math.max(1, Math.ceil(draftUnitSize / unitDays)));
    const totalUnits = isIelts ? IELTS_UNIT_COUNT : Math.max(1, Math.ceil(total / unitSize));
    const unitNo = isIelts ? ieltsUnit + 1 : (seen <= 0 ? 1 : Math.min(totalUnits, Math.floor((seen - 1) / unitSize) + 1));
    const inUnit = isIelts ? ((ieltsUnits[ieltsUnit] && ieltsUnits[ieltsUnit].seen) || 0) : (seen <= 0 ? 0 : (seen % unitSize === 0 ? unitSize : seen % unitSize));
    const resumable = !!(st.state && !st.result && !st.finalFeedback);
    const goal = Number(today.goal) || 0;
    const count = Number(today.count) || 0;
    const pct = goal > 0 ? Math.min(100, Math.round(count / goal * 100)) : 0;

    // 主按钮
    let mainLabel = '开始今日学习', mainAction = 'daily';
    if (resumable) { mainLabel = '继续未完成的学习'; mainAction = 'resume'; }
    else if (daily.action === 'checkin') { mainLabel = '完成今日打卡'; mainAction = 'checkin'; }
    else if (daily.action === 'learn') { mainLabel = '开始今日学习 · ' + (daily.count || '') + ' 词'; mainAction = 'daily'; }
    else if (daily.action === 'review') { mainLabel = '复习到期词 · ' + (daily.count || '') + ' 词'; mainAction = 'daily'; }
    else if (daily.action === 'done') { mainLabel = '今日已达标 · 加练一组'; mainAction = 'extra'; }
    else if (daily.action === 'empty') { mainLabel = '暂无新词 · 复习已学词'; mainAction = 'extra'; }
    if (daily.action === 'checkin' && count > 0) mainLabel = '今日已达标 · 完成打卡';

    let dailyTitle = daily.title || '今日学习';
    let dailyDetail = daily.detail || '';

    const booksHtml = books.map(b => {
      const p = b.count ? Math.min(100, Math.round((b.seen || 0) / b.count * 100)) : 0;
      return '<button class="book' + (b.id === sel ? ' active' : '') + '" data-book="' + esc(b.id) + '">' +
        '<span class="n">' + esc(b.name) + (b.id === 'ielts' ? '<em>真经</em>' : '') + '</span>' +
        '<span class="m">已见 ' + (b.seen || 0) + ' / ' + (b.count || 0) + ' · 掌握 ' + (b.mastered || 0) + '</span>' +
        '<span class="p"><i style="width:' + p + '%"></i></span>' +
        '</button>';
    }).join('');

    let planCardHtml;
    if (isIelts) {
      const cur = ieltsUnits[ieltsUnit] || { count: unitSize, seen: inUnit };
      const cells = ieltsUnits.length ? ieltsUnits : Array.from({ length: IELTS_UNIT_COUNT }, (_, i) => ({ index: i, count: 0, seen: 0 }));
      const unitsHtml = cells.map(u => {
        const done = u.count > 0 && u.seen >= u.count;
        const started = u.seen > 0;
        const cls = 'unit' + (u.index === ieltsUnit ? ' current' : '') + (u.index === draftUnit ? ' selected' : '') + (done ? ' done' : (started ? ' started' : ''));
        return '<button type="button" class="' + cls + '" data-unit="' + u.index + '" aria-pressed="' + (u.index === draftUnit ? 'true' : 'false') + '">' +
          '<span class="un">第 ' + (u.index + 1) + ' 单元</span>' +
          '<span class="um">' + (done ? '已完成' : (started ? '已学 ' + u.seen + '/' + u.count : (u.count || '—') + ' 词')) + '</span></button>';
      }).join('');
      planCardHtml =
        '<div class="section-label">单元计划 · ' + esc(selBook.name) + '</div>' +
        '<div class="card">' +
          '<div class="line" style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px">' +
            '<div><div class="title" style="font-weight:600">当前第 ' + (ieltsUnit + 1) + ' / ' + IELTS_UNIT_COUNT + ' 单元</div>' +
            '<div class="detail" style="color:var(--muted);font-size:14px">本单元已学 ' + inUnit + ' / ' + cur.count + ' 词 · 全书已见 ' + seen + ' · 掌握 ' + mastered + (due > 0 ? ' · 待复习 ' + due : '') + '</div></div>' +
          '</div>' +
          '<div class="unit-grid" id="unit-grid">' + unitsHtml + '</div>' +
          '<div class="note" style="margin:0 0 10px">点选要学的单元：已选第 ' + (draftUnit + 1) + ' 单元（' + draftUnitSize + ' 词）。' + (draftUnit !== ieltsUnit ? '点下方按钮保存后生效。' : '') + '</div>' +
          '<div class="plan-grid">' +
            '<div class="field"><label>几天学完一个单元</label><input id="unit-days" type="number" inputmode="numeric" min="1" max="60" step="1" value="' + unitDays + '"></div>' +
          '</div>' +
          '<div class="plan-sum" id="plan-sum">第 ' + (draftUnit + 1) + ' 单元 <b>' + draftUnitSize + '</b> 词，分 <b>' + unitDays + '</b> 天 → 每天 <b>' + dailyTarget + '</b> 词（每轮词数 = 每日词数 = ' + dailyTarget + '）</div>' +
          '<div class="row-actions"><button class="btn primary" id="apply-plan">保存并学习第 ' + (draftUnit + 1) + ' 单元</button>' +
          '<span class="note" style="margin:0">22 个单元均分 7298 词（前 16 个各 332 词，后 6 个各 331 词）。每天按单元词数 ÷ 天数向上取整；某天单元剩余不足时会自动并入下一单元的新词。</span></div>' +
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
          '<div class="plan-sum" id="plan-sum">每单元 <b>' + unitSize + '</b> 词，分 <b>' + unitDays + '</b> 天 → 每天 <b>' + dailyTarget + '</b> 词（每轮词数 = 每日词数 = ' + dailyTarget + '）</div>' +
          '<div class="row-actions"><button class="btn primary" id="apply-plan">应用计划并切换到这本词书</button>' +
          '<span class="note" style="margin:0">应用后每轮词数 = 每日目标，无需一天内多次切组。</span></div>' +
        '</div>';
    }

    let msgHtml = S.msg ? '<div class="msg">' + esc(S.msg) + '</div>' : '';
    S.msg = '';

    app.innerHTML =
      '<div class="top"><h1>背单词</h1><a href="full.html">旧版完整界面</a></div>' +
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

      '<details class="more"><summary>手动调整每轮词数与每日目标</summary><div class="inner">' +
        '<div class="plan-grid">' +
          '<div class="field"><label>每轮词数（1–200）</label><input id="set-batch" type="number" inputmode="numeric" min="1" max="200" step="1" value="' + (settings.batch || 10) + '"></div>' +
          '<div class="field"><label>每日目标（1–2000）</label><input id="set-goal" type="number" inputmode="numeric" min="1" max="2000" step="1" value="' + (settings.goal || 20) + '"></div>' +
        '</div>' +
        '<div class="row-actions"><button class="btn" id="save-settings">保存设置</button>' +
        '<select id="set-difficulty" class="btn" style="padding:9px 10px">' +
          '<option value="all"' + (settings.difficulty === 'all' || !settings.difficulty ? ' selected' : '') + '>全部词汇</option>' +
          '<option value="basic"' + (settings.difficulty === 'basic' ? ' selected' : '') + '>优先基础词</option>' +
          '<option value="skip_basic"' + (settings.difficulty === 'skip_basic' ? ' selected' : '') + '>跳过基础词</option>' +
        '</select></div>' +
        '<div class="note">当前：每轮 ' + (settings.batch || '?') + ' 词 · 每日 ' + (settings.goal || '?') + ' 词 · 答题方式 拼写。修改只影响之后的安排，不会改动已有的学习记录。</div>' +
      '</div></details>' +
      '<div class="note" style="margin-top:14px">雅思词汇真经与你自己的词书按同一个单词同步进度：在真经里学过的词，出现在自定义词书里时同样算已学；反过来也一样。</div>';

    bindHome(daily);
  }

  function bindHome(daily) {
    const main = $('#main-btn');
    if (main) main.addEventListener('click', () => startMain(main.dataset.main));

    app.querySelectorAll('[data-book]').forEach(btn => btn.addEventListener('click', () => {
      try { S.draftUnit = null; S.st = cmd('book_select', { id: btn.dataset.book }); renderHome(); }
      catch (e) { S.msg = '切换失败：' + e.message; renderHome(); }
    }));

    app.querySelectorAll('[data-unit]').forEach(btn => btn.addEventListener('click', () => {
      const n = Number(btn.dataset.unit);
      if (!Number.isInteger(n) || n < 0 || n >= IELTS_UNIT_COUNT) return;
      const y = window.scrollY;
      S.draftUnit = n;
      renderHome();
      try { window.scrollTo(0, y); } catch (_) { /* ignore */ }
    }));

    const st0 = S.st || {};
    const selNow = (st0.bookSettings && st0.bookSettings.selected) || (st0.study && st0.study.settings && st0.study.settings.selectedBook) || 'cet4';
    const ieltsNow = selNow === IELTS_ID;
    const curUnitNow = Number.isInteger(st0.study && st0.study.unit && st0.study.unit.index) ? st0.study.unit.index : 0;
    const draftUnitNow = (Number.isInteger(S.draftUnit) && S.draftUnit >= 0 && S.draftUnit < IELTS_UNIT_COUNT) ? S.draftUnit : curUnitNow;
    const ieltsBookNow = ((st0.books || []).find(b => b.id === IELTS_ID)) || {};
    const unitWordsNow = u => ((ieltsBookNow.units || [])[u] && ieltsBookNow.units[u].count) || 332;

    const us = $('#unit-size'), ud = $('#unit-days'), sum = $('#plan-sum');
    function updateSum() {
      const b = Math.max(1, Math.min(60, Math.floor(Number(ud.value) || 0)));
      const a = ieltsNow ? unitWordsNow(draftUnitNow) : Math.max(1, Math.floor(Number(us.value) || 0));
      const per = Math.ceil(a / b);
      const d = Math.min(IELTS_DAILY_MAX, per);
      const label = ieltsNow ? ('第 ' + (draftUnitNow + 1) + ' 单元 <b>' + a + '</b> 词') : ('每单元 <b>' + a + '</b> 词');
      if (sum) sum.innerHTML = label + '，分 <b>' + b + '</b> 天 → 每天 <b>' + d + '</b> 词（每轮词数 = 每日词数 = ' + d + '）' + (per > IELTS_DAILY_MAX ? ' <span style="color:var(--accent)">每天超过 200 词上限，将按 200 词安排</span>' : '');
    }
    if (us) us.addEventListener('input', updateSum);
    if (ud) ud.addEventListener('input', updateSum);

    const apply = $('#apply-plan');
    if (apply) apply.addEventListener('click', () => {
      const unitDays = Math.floor(Number(ud.value));
      if (!Number.isInteger(unitDays) || unitDays < 1 || unitDays > 60) { S.msg = '天数请填 1–60 的整数。'; renderHome(); return; }
      const unitSizeVal = ieltsNow ? unitWordsNow(draftUnitNow) : Math.floor(Number(us.value));
      if (!ieltsNow && (!Number.isInteger(unitSizeVal) || unitSizeVal < 1 || unitSizeVal > 5000)) { S.msg = '每单元词数请填 1–5000 的整数。'; renderHome(); return; }
      const perDay = Math.max(1, Math.min(IELTS_DAILY_MAX, Math.ceil(unitSizeVal / unitDays)));
      const settings = (st0.study && st0.study.settings) || {};
      try {
        if (ieltsNow) S.plan = { ...S.plan, ieltsDays: unitDays }; else S.plan = { ...S.plan, unitSize: unitSizeVal, unitDays };
        savePlan();
        const payload = { id: selNow, batch: perDay, goal: perDay, difficulty: settings.difficulty || 'all' };
        if (ieltsNow) payload.chapter = draftUnitNow;
        cmd('book_plan_save', payload);
        S.st = cmd('study_settings', { batch: perDay, goal: perDay, answerMode: 'spelling', planMode: 'daily' });
        S.draftUnit = null;
        S.msg = ieltsNow
          ? '已应用：第 ' + (draftUnitNow + 1) + ' 单元 ' + unitSizeVal + ' 词，' + unitDays + ' 天学完，每天 ' + perDay + ' 词（每轮 ' + perDay + ' 词）。原有学习记录全部保留。'
          : '已应用：每单元 ' + unitSizeVal + ' 词 / ' + unitDays + ' 天，每天 ' + Math.ceil(unitSizeVal / unitDays) + ' 词（每轮 ' + perDay + ' 词）。';
        renderHome();
      } catch (e) { S.msg = '应用失败：' + e.message; renderHome(); }
    });

    const sb = $('#save-settings');
    if (sb) sb.addEventListener('click', () => {
      const batch = Math.floor(Number($('#set-batch').value));
      const goal = Math.floor(Number($('#set-goal').value));
      if (!Number.isInteger(batch) || batch < 1 || batch > 200) { S.msg = '每轮词数请填 1–200 的整数。'; renderHome(); return; }
      if (!Number.isInteger(goal) || goal < 1 || goal > 2000) { S.msg = '每日目标请填 1–2000 的整数。'; renderHome(); return; }
      try {
        S.st = cmd('study_settings', { batch, goal, answerMode: 'spelling' });
        S.msg = '已保存：每轮 ' + batch + ' 词，每日目标 ' + goal + ' 词。';
        renderHome();
      } catch (e) { S.msg = '保存失败：' + e.message; renderHome(); }
    });

    const diff = $('#set-difficulty');
    if (diff) diff.addEventListener('change', () => {
      try { S.st = cmd('study_settings', { difficulty: diff.value }); S.msg = '已切换词汇范围。'; renderHome(); }
      catch (e) { S.msg = '切换失败：' + e.message; renderHome(); }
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
    try { S.st = cmd('pause', { value: false }); } catch (_) { /* ignore */ }
    renderStudy();
    startTimer();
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
    const label = MODE_LABEL[mode] || mode;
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
      promptHtml =
        '<div class="prompt-zh">' + esc(w.meaning || st.prompt || '') + '</div>' +
        '<div class="sub-tip">' + (mode === 'recall' ? '根据中文释义写出英文单词，按 Enter 提交。' : '把刚才看过的单词再拼写一遍，按 Enter 提交。') + '</div>' +
        (revealed ? '<div class="revealed">' + esc(st.prompt) + '</div><p class="hint-line">已公布答案，照抄一遍即可继续（本词记为有提示）。</p>' : '');
    }

    const locked = st.cooldown > 0 || !!st.answerFeedback || S.busy;
    const la = st.lastAnswer;
    let fb = '', fbc = '';
    if (la && !la.correct) { fb = la.message || '拼写不对，再试一次。'; fbc = 'bad'; }
    else if (st.answerFeedback || (st.cooldown > 0 && la && la.correct)) { fb = (la && la.message) || '正确 ✓'; fbc = 'ok'; }

    app.innerHTML =
      '<header class="bar">' +
        '<button class="ghost" id="quit-btn">退出</button>' +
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
        '<button type="button" class="ghost btn" style="border-color:transparent;background:none;color:var(--muted)" id="hint-btn"' + (locked || st.hinted ? ' disabled' : '') + '>提示</button>' +
        '<button type="button" class="ghost btn" style="border-color:transparent;background:none;color:var(--muted)" id="reveal-btn"' + (locked || st.hinted ? ' disabled' : '') + '>不认识，看答案</button>' +
      '</div>' +
      '<div class="tip">倒计时归零会遭到攻击；在归零前拼写出来。</div>';

    const form = $('#answer-form');
    form.addEventListener('submit', e => { e.preventDefault(); submitAnswer(); });
    const input = $('#answer');
    input.addEventListener('input', () => { input.classList.remove('wrong'); });
    const quit = $('#quit-btn');
    quit.addEventListener('click', () => leaveStudy());
    const hint = $('#hint-btn');
    if (hint) hint.addEventListener('click', () => doHint(false));
    const reveal = $('#reveal-btn');
    if (reveal) reveal.addEventListener('click', () => doHint(true));
    const speak = $('#speak-btn');
    if (speak) speak.addEventListener('click', () => speakWord(w.word));

    updateDynamic();
    if (!locked) { try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); } }
  }

  function updateDynamic() {
    const st = S.st;
    if (!st || !st.state || !st.learningMission) return;
    const s = st.state, m = st.learningMission;
    const interval = Number((st.intent && st.intent.interval) || 14000) / 1000;
    const remaining = Math.max(0, (Number(s.nextBotAt) - Number(s.elapsed)) / 1000);
    const sec = $('#timer-sec');
    const urgent = remaining <= 4 && s.outcome === undefined ? true : remaining <= 4;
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

    const locked = st.cooldown > 0 || !!st.answerFeedback || S.busy || !!st.result;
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
      if (r.result || r.finalFeedback) { renderSummary(); return; }
      const wrong = r.lastAnswer && !r.lastAnswer.correct;
      renderStudy();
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
    } catch (e) {
      const f = $('#feedback');
      if (f) { f.hidden = false; f.className = 'feedback bad'; f.textContent = e.message; }
    }
  }

  function speakWord(word) {
    try {
      if (!word || !window.speechSynthesis) return;
      const u = new SpeechSynthesisUtterance(word);
      u.lang = 'en-US'; u.rate = 0.9;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch (_) { /* ignore */ }
  }

  function leaveStudy() {
    stopTimer();
    document.body.classList.remove('urgent');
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
    if (dt < 50) return;
    let r;
    try { r = cmd('tick', { delta: dt }); } catch (_) { return; }
    S.st = r;
    if (r.result || r.finalFeedback) { stopTimer(); renderSummary(); return; }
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
      ? '<ul class="weak">' + list.map(x => '<li><b>' + esc(x.word || x.term || '') + '</b><span>' + esc(x.meaning || '') + '</span></li>').join('') + '</ul>'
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

  window.__lite = { S, cmd };
  boot();
})();
