/* 存档迁移 / 备份导入 —— 把另一个站点导出的备份写进当前站点的 localStorage。
   存档键 = "liuxiaoyan-action:pages:" + 当前路径 + ":" + 文件名，localStorage 按 origin 隔离，
   所以 gityuanbao.github.io 与 liujie1921.github.io 的进度天然不共享，需要搬一次。 */
(() => {
  'use strict';
  if (window.LxyaRestore) return;

  const BASE = new URL('.', location.href).pathname;
  const DEFAULT_PREFIX = 'liuxiaoyan-action:pages:' + BASE + ':';
  const NS_RE = /^liuxiaoyan-action:(pages|v\d+):/;

  const CSS = `
  #restore-btn,#restore-btn-pre{cursor:pointer;font:inherit}
  #restore-dialog{border:0;border-radius:14px;padding:0;max-width:min(560px,92vw);width:100%;
    box-shadow:0 18px 50px rgba(0,0,0,.45);background:#1b1f2a;color:#e8ecf6}
  #restore-dialog::backdrop{background:rgba(6,8,14,.6)}
  #restore-dialog .wrap{padding:18px 18px 14px}
  #restore-dialog h3{margin:0 0 6px;font-size:16px}
  #restore-dialog p.tip{margin:0 0 10px;font-size:12px;line-height:1.6;color:#9aa4b8}
  #restore-text{width:100%;height:150px;resize:vertical;box-sizing:border-box;border-radius:10px;
    border:1px solid #2d3547;background:#11151d;color:#d8e0f0;padding:9px;font:12px/1.5 ui-monospace,Consolas,monospace}
  #restore-msg{margin:8px 0 0;font-size:12px;min-height:16px;color:#7fd6a0;word-break:break-all}
  #restore-dialog .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
  #restore-dialog button{border:0;border-radius:9px;padding:8px 14px;font:inherit;font-size:13px;cursor:pointer;
    background:#2b3446;color:#e8ecf6}
  #restore-dialog button.primary{background:#3d7bfd;color:#fff}
  #restore-dialog button.ghost{background:transparent;color:#9aa4b8;margin-left:auto}
  #restore-dialog button:disabled{opacity:.5;cursor:default}
  `;

  function injectCSS() {
    if (document.getElementById('restore-css')) return;
    const s = document.createElement('style');
    s.id = 'restore-css';
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  // 找出当前页面真正在用的前缀：优先带存档的（本地 pages 前缀或登录后的 vNN 前缀）
  function detectPrefix() {
    const hits = Object.create(null);
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !NS_RE.test(k)) continue;
      const p = k.slice(0, k.lastIndexOf(':') + 1);
      hits[p] = (hits[p] || 0) + 1;
    }
    let best = DEFAULT_PREFIX, bestN = 0;
    for (const p in hits) if (hits[p] > bestN) { best = p; bestN = hits[p]; }
    return best;
  }

  function exportText() {
    try {
      const g = window.WordGame;
      if (g && typeof g.backup === 'function') {
        const raw = g.backup();
        if (typeof raw === 'string' && raw.trim().charAt(0) === '{') return raw;
        if (raw && typeof raw === 'object') return JSON.stringify(raw, null, 2);
      }
    } catch (_) { /* 落到下面的手工导出 */ }
    const prefix = detectPrefix();
    const files = Object.create(null);
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || k.indexOf(prefix) !== 0) continue;
      files[k.slice(prefix.length)] = localStorage.getItem(k);
    }
    return JSON.stringify({ game: 'liuxiaoyan-action', version: 41, owner: null, storage: 'browser-local', files }, null, 2);
  }

  function importJson(text) {
    if (!text || !String(text).trim()) throw new Error('先把备份内容粘进来');
    let obj;
    try { obj = JSON.parse(text); } catch (_) { throw new Error('这段内容不是有效 JSON，检查是否复制完整'); }
    const files = obj && obj.files ? obj.files : obj;
    if (!files || typeof files !== 'object') throw new Error('备份里找不到 files 字段');
    const names = Object.keys(files).filter(n => typeof files[n] === 'string' && files[n]);
    if (!names.length) throw new Error('备份里没有可写入的存档项');

    const prefix = detectPrefix();

    // 覆盖前留底：整份现有存档存到一个不参与游戏读取的键里
    const snap = Object.create(null);
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf('liuxiaoyan-action:') === 0 && k.indexOf('liuxiaoyan-action:pre-migration:') !== 0) {
        snap[k] = localStorage.getItem(k);
      }
    }
    const undoKey = 'liuxiaoyan-action:pre-migration:' + new Date().toISOString().replace(/[:.]/g, '-');
    let undoOk = true;
    try { localStorage.setItem(undoKey, JSON.stringify(snap)); } catch (_) { undoOk = false; }

    let written = 0, overwritten = 0;
    for (const n of names) {
      const key = prefix + n;
      if (localStorage.getItem(key) !== null) overwritten++;
      try {
        localStorage.setItem(key, files[n]);
      } catch (_) {
        throw new Error('浏览器存储空间不足，只写进了 ' + written + ' 项');
      }
      written++;
    }
    return { written, overwritten, prefix, undoKey: undoOk ? undoKey : null, total: names.length };
  }

  function build(preferred) {
    injectCSS();
    const host = document.querySelector(preferred) || document.querySelector('#syncbar .actions') ||
      document.querySelector('#loading .card') || document.body;
    const btn = document.createElement('button');
    btn.id = preferred === '#loading .card' ? 'restore-btn-pre' : 'restore-btn';
    btn.textContent = '存档迁移';
    btn.title = '把另一个站点导出的备份写进这里';
    btn.addEventListener('click', open);
    host.appendChild(btn);
  }

  let dlg = null;
  function ensure() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'restore-dialog';
    dlg.innerHTML = `<div class="wrap">
      <h3>存档迁移</h3>
      <p class="tip">存档按站点隔离：官网 gityuanbao.github.io 与本站在浏览器的 localStorage 里是两份，进度不会自动跟过来。<br>
      在旧站点点「备份」把文本复制出来，粘到下面，再点「写入存档」。写入前会自动留底。</p>
      <textarea id="restore-text" spellcheck="false" placeholder='{"game":"liuxiaoyan-action",...}'></textarea>
      <p id="restore-msg"></p>
      <div class="row">
        <button id="restore-do" class="primary">写入存档</button>
        <button id="restore-export">导出本机存档</button>
        <button id="restore-reload" disabled>刷新生效</button>
        <button id="restore-close" class="ghost">关闭</button>
      </div>
    </div>`;
    document.body.appendChild(dlg);
    const ta = dlg.querySelector('#restore-text');
    const msg = dlg.querySelector('#restore-msg');
    const reload = dlg.querySelector('#restore-reload');
    const say = (t, bad) => { msg.textContent = t; msg.style.color = bad ? '#ff9a9a' : '#7fd6a0'; };

    dlg.querySelector('#restore-do').addEventListener('click', () => {
      try {
        const r = importJson(ta.value);
        say('已写入 ' + r.written + ' 项（覆盖 ' + r.overwritten + ' 项）' + (r.undoKey ? '，旧存档已留底' : '') + '。点「刷新生效」。');
        reload.disabled = false;
      } catch (e) { say(e.message || String(e), true); }
    });
    dlg.querySelector('#restore-export').addEventListener('click', () => {
      try {
        ta.value = exportText();
        ta.select();
        say('本机存档已填入上面的框，Ctrl+C / 长按复制走。');
      } catch (e) { say(e.message || String(e), true); }
    });
    dlg.querySelector('#restore-reload').addEventListener('click', () => location.reload());
    dlg.querySelector('#restore-close').addEventListener('click', () => dlg.close());
    return dlg;
  }

  function open() {
    const d = ensure();
    if (typeof d.showModal === 'function' && !d.open) d.showModal(); else d.setAttribute('open', '');
  }

  window.LxyaRestore = { open, exportText, importJson, detectPrefix };

  function boot() {
    build('#syncbar .actions');
    if (document.querySelector('#loading .card')) build('#loading .card');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();