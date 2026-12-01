/* 每日总目标自定义面板（本地补丁，非官方）
   作用：让「每日总目标」不再被 5/10/20/30 四个预设限制，可填 1–2000 的任意整数。
   原理：调用游戏自带的 window.WordGame.command("study_settings",{goal:N})，
        走的是官方 study.configure 通路，存档键、存档版本、大资源 hash 全都不动。 */
(() => {
  'use strict';
  const KEY_HINT = 'liuxiaoyan-action:pages:';
  const MIN = 1, MAX = 2000;

  const el = (tag, attrs, html) => {
    const n = document.createElement(tag);
    if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (html != null) n.innerHTML = html;
    return n;
  };

  const style = el('style', null, `
#goal-btn{background:none;color:#bdf8cb;border:0;padding:2px 9px;font-size:11px;min-height:26px;cursor:pointer}
#goal-btn-pre{display:block;width:100%;margin:0 0 10px;padding:9px 12px;background:#14251b;color:#bdf8cb;border:1px solid #4b7057;font:inherit;font-size:13px;cursor:pointer}
#goal-dialog{width:min(420px,92vw);background:#0d1913;color:#d7e6db;border:1px solid #659876;padding:16px 18px}
#goal-dialog strong{display:block;font-size:15px;margin-bottom:4px}
#goal-dialog p{font-size:12px;line-height:1.6;color:#a9bcb0;margin:6px 0}
#goal-row{display:flex;align-items:center;gap:8px;margin:12px 0}
#goal-input{flex:1;min-width:0;background:#0a1410;color:#eafff1;border:1px solid #4b7057;padding:10px;font:inherit;font-size:16px}
#goal-dialog button{padding:9px 14px;background:#18291e;color:#d2f7dc;border:1px solid #4b7057;cursor:pointer;font:inherit}
#goal-dialog button#goal-save{background:#8effac;color:#0a2012;border-color:#abffbf;font-weight:700}
#goal-msg{font-size:12px;min-height:1.4em}
#goal-msg[data-ok=false]{color:#ffad8c}
#goal-msg[data-ok=true]{color:#9df7b8}
`);

  function currentGoal() {
    try {
      if (window.WordGame && WordGame.command) {
        const st = JSON.parse(WordGame.command(JSON.stringify({ action: 'state' })));
        if (st && st.ok !== false) {
          const g = st.study?.today?.goal ?? st.study?.settings?.goal ?? st.settings?.goal;
          if (Number.isInteger(g)) return g;
        }
      }
    } catch (_) {}
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(KEY_HINT) && k.endsWith(':save')) {
          const blob = JSON.parse(localStorage.getItem(k) || 'null');
          const g = blob?.data?.settings?.goal ?? blob?.settings?.goal;
          if (Number.isInteger(g)) return g;
        }
      }
    } catch (_) {}
    return null;
  }

  function saveGoal(n) {
    if (!window.WordGame || !WordGame.command) throw Error('游戏存档还没载入，进入行动后再试。');
    const r = JSON.parse(WordGame.command(JSON.stringify({ action: 'study_settings', payload: { goal: n } })));
    if (!r || r.ok === false) throw Error(r && r.error ? r.error : '保存失败。');
    return r;
  }

  function build() {
    document.head.appendChild(style);

    const dlg = el('dialog', { id: 'goal-dialog' }, `
      <strong>每日总目标</strong>
      <p>填任意整数（${MIN}–${MAX}），点保存立即生效，今天和之后每天的门槛都用这个数。</p>
      <div id="goal-row">
        <input id="goal-input" type="number" inputmode="numeric" min="${MIN}" max="${MAX}" step="1" />
        <button id="goal-use" type="button">读出当前</button>
      </div>
      <p id="goal-msg"></p>
      <div style="display:flex;gap:8px;margin-top:6px">
        <button id="goal-save" type="button">保存</button>
        <button id="goal-close" type="button">关闭</button>
      </div>`);
    document.body.appendChild(dlg);

    const input = dlg.querySelector('#goal-input');
    const msg = dlg.querySelector('#goal-msg');
    const say = (text, ok) => { msg.textContent = text; msg.dataset.ok = String(!!ok); };

    function open() {
      const g = currentGoal();
      input.value = g == null ? '' : String(g);
      say(g == null ? '读不到保存的值，可直接填一个数。' : '当前：每天 ' + g + ' 词');
      if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
      setTimeout(() => { try { input.focus(); input.select(); } catch (_) {} }, 30);
    }

    function commit() {
      const raw = String(input.value).trim();
      const n = Number(raw);
      if (!/^\d+$/.test(raw) || !Number.isInteger(n) || n < MIN || n > MAX) {
        say('只能是 ' + MIN + '–' + MAX + ' 的整数。', false);
        return;
      }
      try {
        saveGoal(n);
        const now = currentGoal();
        if (now != null && now !== n) {
          say('已写入，但读回是 ' + now + '，请在游戏内「学习计划」里确认一次。', false);
        } else {
          say('已生效：每天 ' + n + ' 词（今天也一样）。', true);
        }
      } catch (e) {
        say(String(e && e.message ? e.message : e), false);
      }
    }

    dlg.querySelector('#goal-save').onclick = commit;
    dlg.querySelector('#goal-close').onclick = () => { if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); };
    dlg.querySelector('#goal-use').onclick = () => { const g = currentGoal(); if (g == null) say('读不到，需要先进游戏。', false); else { input.value = String(g); say('当前：每天 ' + g + ' 词'); } };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });

    const bar = document.querySelector('#syncbar .actions');
    if (bar) {
      const b = el('button', { id: 'goal-btn', type: 'button' }, '每日目标');
      b.onclick = open;
      bar.insertBefore(b, bar.firstChild);
    }
    const card = document.querySelector('#loading .card #status');
    if (card && card.parentNode) {
      const link = el('button', { id: 'goal-btn-pre', type: 'button' }, '设置每日目标（可填任意整数）');
      link.onclick = open;
      card.parentNode.insertBefore(link, card.nextSibling);
    }
    window.LxyaGoal = { open, currentGoal, saveGoal };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();