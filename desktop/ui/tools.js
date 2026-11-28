/* 工具中心：86 张标准卡片，61 个本机工具在前端本地执行，25 个联网工具经后端白名单内嵌。 */
(function () {
  'use strict';

  var CATALOG = null;
  var LOADING = null;
  var ACTIVE = null;
  var ACTIVE_TOOL = null;
  var PANEL_CLEANUP = null;
  var FILTER = 'all';
  var QUERY = '';
  var EXPANDED = {};
  var FAV_KEY = 'gd.tools.favorites.v1';
  var RECENT_KEY = 'gd.tools.recent.v1';
  var DEFAULT_FAV = ['json-tool', 'unit-convert', 'timestamp', 'text-stats', 'image-compress', 'pdf-tools'];
  var IMPL = {};

  function $(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(msg) {
    var t = $('toast'); if (!t) return;
    t.textContent = msg; t.className = 'toast show';
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.className = 'toast'; }, 3600);
  }
  function api(path, method, body) {
    var h = { 'Content-Type': 'application/json' };
    if (window.__GD_TOKEN__ && window.__GD_TOKEN__ !== '__GD_TOKEN__') h['X-GoldDesk-Token'] = window.__GD_TOKEN__;
    return fetch(path, { method: method || 'GET', headers: h, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); });
  }
  function readStore(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v === null || v === undefined ? fallback : v; }
    catch (e) { return fallback; }
  }
  function writeStore(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }
  function favorites() { var v = readStore(FAV_KEY, null); return Array.isArray(v) ? v : DEFAULT_FAV.slice(); }
  function recents() { var v = readStore(RECENT_KEY, []); return Array.isArray(v) ? v.filter(function (id) { return byId(id); }).slice(0, 8) : []; }
  function isFav(id) { return favorites().indexOf(id) >= 0; }
  function toggleFav(id) {
    var f = favorites(), i = f.indexOf(id);
    if (i >= 0) f.splice(i, 1); else f.unshift(id);
    writeStore(FAV_KEY, f.slice(0, 60)); render();
  }
  function remember(id) {
    var r = recents().filter(function (x) { return x !== id; });
    r.unshift(id); writeStore(RECENT_KEY, r.slice(0, 8));
    if (CATALOG) render();
  }
  function byId(id) {
    if (!CATALOG) return null;
    for (var i = 0; i < CATALOG.tools.length; i++) if (CATALOG.tools[i].id === id) return CATALOG.tools[i];
    return null;
  }
  function catOf(key) {
    if (!CATALOG) return null;
    for (var i = 0; i < CATALOG.categories.length; i++) if (CATALOG.categories[i].key === key) return CATALOG.categories[i];
    return null;
  }
  function loadCatalog() {
    if (CATALOG) return Promise.resolve(CATALOG);
    if (LOADING) return LOADING;
    LOADING = fetch('/ui/tools-catalog.json', { cache: 'no-store' }).then(function (r) { return r.json(); })
      .then(function (j) { CATALOG = j; return j; })
      .catch(function (e) { LOADING = null; throw e; });
    return LOADING;
  }

  /* ---------- 卡片与主页面 ---------- */
  function modeBadge(t) {
    if (t.offline) return '<span class="tc-mode local">本机</span>';
    return '<span class="tc-mode ' + (navigator.onLine ? 'web' : 'needs') + '">' + (navigator.onLine ? '联网' : '需联网') + '</span>';
  }
  function toolCard(t, quick, showStar) {
    var off = (!t.offline && !navigator.onLine) ? ' offline-web' : '';
    return '<div class="tc-tool' + off + '" data-tc-open="' + esc(t.id) + '" title="' + esc(t.name + ' · ' + t.desc) + '">' +
      '<div class="tc-ico ' + esc(t.tone || 'blue') + '">' + esc(t.icon || '·') + '</div>' +
      '<div class="tc-text"><b>' + esc(t.name) + '</b><small>' + esc(t.desc) + '</small></div>' +
      modeBadge(t) +
      (showStar === false ? '' : '<button class="tc-star' + (isFav(t.id) ? ' on' : '') + '" data-tc-fav="' + esc(t.id) + '" title="' + (isFav(t.id) ? '取消收藏' : '收藏') + '">' + (isFav(t.id) ? '★' : '☆') + '</button>') +
      '</div>';
  }
  function matches(t) {
    if (FILTER === 'local' && !t.offline) return false;
    if (FILTER === 'web' && t.offline) return false;
    if (FILTER === 'fav' && !isFav(t.id)) return false;
    if (!QUERY) return true;
    var hay = (t.name + ' ' + t.desc + ' ' + (t.aliases || []).join(' ') + ' ' + (catOf(t.cat) ? catOf(t.cat).name : '')).toLowerCase();
    return hay.indexOf(QUERY.toLowerCase()) >= 0;
  }
  function render() {
    if (!CATALOG) return;
    var page = $('page-tools'); if (!page) return;
    var meta = $('tcMeta');
    if (meta) meta.innerHTML = '<span class="tag blue">' + CATALOG.total + ' 个标准工具</span><span class="tag line">' + CATALOG.categories.length + ' 类</span><span class="tag line">' + CATALOG.local + ' 个本机工具</span>';

    var rr = recents(), recentBox = $('tcRecent');
    if (recentBox) {
      var names = rr.map(function (id) { return '<span data-tc-open="' + esc(id) + '">' + esc(byId(id).name) + '</span>'; }).join('<i class="sep"> · </i>');
      recentBox.innerHTML = '<b>最近使用</b>' + (names || '<i class="empty">暂无记录，打开过的本机工具会出现在这里</i>');
    }

    var quick = $('tcQuick');
    if (quick) {
      var ids = favorites().filter(byId);
      recents().forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); });
      ids = ids.slice(0, 12);
      quick.innerHTML = ids.length ? ids.map(function (id) { return toolCard(byId(id), true); }).join('') :
        '<div class="tc-empty" style="grid-column:1/-1"><b>还没有常用工具</b>点工具卡右上角的 ☆ 收藏，或直接打开任意本机工具。</div>';
    }

    var book = {};
    CATALOG.tools.forEach(function (t) { if (matches(t)) (book[t.cat] = book[t.cat] || []).push(t); });
    var shown = CATALOG.tools.filter(matches);
    var cats = CATALOG.categories.slice().sort(function (a, b) { return a.order - b.order; });
    var html = '';
    var more = '';
    if (!shown.length) {
      html = '<div class="tc-empty"><b>没有匹配的工具</b>换个关键词，或切换到「全部」再试。</b></div>';
    }
    cats.forEach(function (c) {
      var list = book[c.key] || [];
      var total = CATALOG.tools.filter(function (t) { return t.cat === c.key; }).length;
      if (!list.length) {
        if (total && FILTER === 'all' && !QUERY) more += '<div class="tc-chip" data-tc-cat="' + esc(c.key) + '">' + esc(c.name) + ' <em>' + total + '</em></div>';
        return;
      }
      var expanded = !!EXPANDED[c.key] || !!QUERY || FILTER !== 'all';
      var visible = expanded ? list : list.slice(0, 4);
      var label = expanded ? '收起' : '全部 ' + list.length + ' 个 →';
      html += '<div class="tc-cat" data-tc-catbox="' + esc(c.key) + '"><div class="tc-cat-head"><div class="tc-cat-title"><span class="tc-rank">' + String(c.order).padStart(2, '0') + '</span><h3>' + esc(c.name) + '</h3><span class="why">' + esc(c.why) + '</span></div>' +
        (list.length > 4 ? '<button class="tc-cat-link" data-tc-cat="' + esc(c.key) + '">' + label + '</button>' : '<span class="tc-cat-link">' + list.length + ' 个</span>') + '</div>' +
        '<div class="tc-grid">' + visible.map(function (t) { return toolCard(t); }).join('') + '</div></div>';
    });
    var catBox = $('tcCats'); if (catBox) catBox.innerHTML = html;
    var moreBox = $('tcMore');
    if (moreBox) {
      if (QUERY || FILTER !== 'all') moreBox.style.display = 'none';
      else {
        moreBox.style.display = '';
        var zero = cats.filter(function (c) { return !CATALOG.tools.some(function (t) { return t.cat === c.key; }); });
        moreBox.innerHTML = '<b>更多分类</b>' + more +
          (zero.length ? zero.map(function (c) { return '<div class="tc-chip zero">' + esc(c.name) + ' <em>0</em></div>'; }).join('') : '') +
          '<div class="grow"></div><div class="note">低频分类默认折叠，搜索仍可直达</div>';
      }
    }
    var search = $('tcSearch');
    if (search && document.activeElement !== search) search.value = QUERY;
    Array.prototype.forEach.call(document.querySelectorAll('[data-tc-filter]'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-tc-filter') === FILTER);
    });
  }

  function setFilter(f) { FILTER = f || 'all'; render(); }
  function search(v) { QUERY = String(v || '').trim(); render(); }
  function enter() { loadCatalog().then(render).catch(function () { toast('工具目录读取失败'); }); }
  function leave() { closeLocal(); }

  /* ---------- 本机工具弹层 ---------- */
  function openLocal(id) {
    var t = byId(id);
    if (!t || !t.offline) return;
    loadCatalog().then(function () {
      if (!IMPL[id]) { toast('该工具尚未接入'); return; }
      closeLocal();
      ACTIVE_TOOL = t; ACTIVE = IMPL[id];
      $('toolIcon').textContent = t.icon || '·';
      $('toolIcon').className = 'tc-modal-ico ' + (t.tone || 'blue');
      $('toolTitle').textContent = t.name;
      $('toolDesc').textContent = t.desc + ' · 本机处理，不上传内容';
      $('toolMode').textContent = '本机';
      $('toolMode').className = 'tag down';
      var spec = ACTIVE.render(t) || {};
      $('toolBody').innerHTML = spec.body || '';
      $('toolFoot').innerHTML = spec.foot || '';
      $('toolPanel').style.display = 'flex';
      document.body.classList.add('tc-modal-open');
      try { if (ACTIVE.mount) PANEL_CLEANUP = ACTIVE.mount($('toolBody'), $('toolFoot'), t) || null; }
      catch (e) { $('toolBody').innerHTML = '<div class="tc-result">工具初始化失败：' + esc(e.message) + '</div>'; }
      remember(id);
    }).catch(function () { toast('工具目录读取失败'); });
  }
  function closeLocal() {
    if (PANEL_CLEANUP) { try { PANEL_CLEANUP(); } catch (e) {} }
    PANEL_CLEANUP = null; ACTIVE = null; ACTIVE_TOOL = null;
    var p = $('toolPanel'); if (p) p.style.display = 'none';
    var b = $('toolBody'); if (b) b.innerHTML = '';
    var f = $('toolFoot'); if (f) f.innerHTML = '';
    document.body.classList.remove('tc-modal-open');
  }
  function openWeb(t) {
    if (!navigator.onLine) { toast('当前网络不可用，联网工具无法打开'); return; }
    toast('正在打开 ' + t.name + '…');
    api('/api/tools/open', 'POST', { id: t.id }).then(function (r) {
      var d = (r && r.data) || {};
      if (d.ok === false) { toast(d.message || ('打开' + t.name + '失败')); return; }
      if (window.gdSetToolPanelOpen) window.gdSetToolPanelOpen(true);
      remember(t.id);
      toast('已在程序内打开 ' + t.name + '，可在顶栏全屏或关闭');
    }).catch(function () { toast('打开联网工具失败，请确认程序窗口已启动'); });
  }
  function openAny(id) {
    var t = byId(id); if (!t) return;
    if (t.offline) openLocal(id); else openWeb(t);
  }

  /* ---------- 通用小工具 ---------- */
  function field(label, key, type, value, options, extra) {
    type = type || 'text';
    var attrs = ' data-field="' + esc(key) + '"' + (extra ? ' ' + extra : '');
    var control;
    if (type === 'select') {
      control = '<select' + attrs + '>' + (options || []).map(function (o) {
        var v = Array.isArray(o) ? o[0] : o, n = Array.isArray(o) ? o[1] : o;
        return '<option value="' + esc(v) + '"' + (String(v) === String(value === undefined ? '' : value) ? ' selected' : '') + '>' + esc(n) + '</option>';
      }).join('') + '</select>';
    } else if (type === 'textarea') {
      control = '<textarea class="tc-codearea"' + attrs + '>' + esc(value === undefined ? '' : value) + '</textarea>';
    } else {
      control = '<input type="' + type + '"' + attrs + ' value="' + esc(value === undefined ? '' : value) + '"' + (type === 'number' ? ' step="any"' : '') + '>';
    }
    return '<div class="tc-field"><label>' + esc(label) + '</label>' + control + '</div>';
  }
  function formFields(fields, cls) {
    return '<div class="tc-formgrid ' + (cls || '') + '">' + fields.join('') + '</div>';
  }
  function vals(root) {
    var o = {};
    Array.prototype.forEach.call(root.querySelectorAll('[data-field]'), function (el) { o[el.getAttribute('data-field')] = el.value; });
    return o;
  }
  function setResult(html, isError) {
    var r = $('tcResult'); if (!r) return;
    r.innerHTML = html;
    r.className = 'tc-result' + (isError ? ' err' : '');
  }
  function copy(text) {
    var s = String(text === undefined || text === null ? '' : text);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(s).then(function () { toast('已复制'); }, function () { fallbackCopy(s); });
    } else fallbackCopy(s);
  }
  function fallbackCopy(s) {
    var ta = document.createElement('textarea'); ta.value = s; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('已复制'); } catch (e) { toast('复制失败'); }
    document.body.removeChild(ta);
  }
  function downloadBlob(blob, name) {
    var a = document.createElement('a'), u = URL.createObjectURL(blob);
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
  }
  function downloadText(text, name, mime) {
    downloadBlob(new Blob([text], { type: mime || 'text/plain;charset=utf-8' }), name);
  }
  function readFile(file, mode) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error || new Error('读取失败')); };
      if (mode === 'dataurl') r.readAsDataURL(file); else if (mode === 'array') r.readAsArrayBuffer(file); else r.readAsText(file);
    });
  }
  function loadImg(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image(), u = URL.createObjectURL(file);
      img.onload = function () { resolve({ img: img, url: u }); };
      img.onerror = function () { URL.revokeObjectURL(u); reject(new Error('图片无法读取')); };
      img.src = u;
    });
  }
  function revoke(obj) { try { if (obj && obj.url) URL.revokeObjectURL(obj.url); } catch (e) {} }
  function fmtBytes(n) {
    n = Number(n) || 0;
    var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i === 0 ? n : n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2)) + ' ' + u[i];
  }
  function money(n) {
    n = Number(n) || 0;
    return '¥' + n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function num(v, d) { var n = parseFloat(v); return isNaN(n) ? (d === undefined ? 0 : d) : n; }
  function pad(n) { return ('0' + n).slice(-2); }
  function dateStr(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function nowStr() { var d = new Date(); return dateStr(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function safeName(s) { return String(s || 'file').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80); }
  function table(rows) {
    return '<table>' + rows.map(function (r) {
      if (r.length === 1) return '<tr><th colspan="2">' + esc(r[0]) + '</th></tr>';
      return '<tr><th>' + esc(r[0]) + '</th><td>' + (r[2] ? r[1] : esc(r[1])) + '</td></tr>';
    }).join('') + '</table>';
  }

  /* ---------- 懒加载第三方库 ---------- */
  var LIB = {
    jszip: '/ui/vendor/jszip.min.js',
    qrcode: '/ui/vendor/qrcode.min.js',
    barcode: '/ui/vendor/jsbarcode.min.js',
    jsqr: '/ui/vendor/jsqr.js',
    marked: '/ui/vendor/marked.min.js',
    pinyin: '/ui/vendor/pinyin-pro.js',
    lunar: '/ui/vendor/lunar.js',
    beautify: '/ui/vendor/beautify.js',
    md5: '/ui/vendor/spark-md5.min.js',
    yaml: '/ui/vendor/js-yaml.min.js',
    pdf: '/ui/vendor/pdf-lib.min.js',
    pdfjs: '/ui/vendor/pdf.min.js',
    opencc: '/ui/vendor/opencc-cn2t.js'
  };
  var LIB_P = {};
  function loadLib(name) {
    if (LIB_P[name]) return LIB_P[name];
    LIB_P[name] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = LIB[name]; s.async = true;
      s.onload = function () {
        if (name === 'pdfjs' && window.pdfjsLib) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/ui/vendor/pdf.worker.min.js';
        }
        resolve();
      };
      s.onerror = function () { reject(new Error('本地组件加载失败：' + name)); };
      document.head.appendChild(s);
    });
    return LIB_P[name];
  }

  /* ---------- 文本工作台工厂 ---------- */
  function textTool(cfg) {
    return {
      render: function (t) {
        var controls = cfg.controls ? '<div class="tc-controls">' + cfg.controls + '</div>' : '';
        return {
          body: controls +
            '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>' + esc(cfg.inputLabel || '输入') + '</span><span class="ops"><button data-act="paste">粘贴</button><button data-act="sample">示例</button><button data-act="clear">清空</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="' + esc(cfg.placeholder || '') + '"></textarea></div></div>' +
            '<div class="tc-pane"><div class="tc-pane-head"><span>' + esc(cfg.outputLabel || '输出') + '</span><span class="ops"><span id="tcOutMeta" class="ok"></span><button data-act="copyout">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput" placeholder="结果会显示在这里"></pre></div></div></div>' +
            '<div class="tc-note">本机处理 · 不上传内容' + (cfg.note ? ' · ' + esc(cfg.note) : '') + '</div>',
          foot: '<div class="left"><button class="btn" data-act="example">载入示例</button><button class="btn" data-act="clear2">清空</button><button class="btn" data-act="copy2">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">' + esc(cfg.action || '执行') + '</button></div>'
        };
      },
      mount: function (root, foot) {
        var inp = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput'), meta = root.querySelector('#tcOutMeta');
        function run() {
          try {
            var r = cfg.run ? cfg.run(inp.value, root) : inp.value;
            if (r && typeof r === 'object') { out.innerHTML = r.html !== undefined ? r.html : esc(r.text || ''); if (r.html !== undefined) out.classList.add('pretty'); }
            else { out.innerHTML = esc(r === undefined ? '' : r); out.classList.remove('pretty'); }
            out.classList.remove('err');
            if (meta) meta.textContent = out.innerText ? (out.innerText.length + ' 字符') : '';
          } catch (e) {
            out.textContent = '错误：' + e.message; out.classList.add('err'); if (meta) meta.textContent = '';
          }
        }
        function clear() { inp.value = ''; out.textContent = ''; if (meta) meta.textContent = ''; inp.focus(); }
        Array.prototype.forEach.call(foot.querySelectorAll('[data-act]'), function (b) {
          b.onclick = function () {
            var a = b.getAttribute('data-act');
            if (a === 'run') run();
            else if (a === 'example' || a === 'sample') { inp.value = cfg.example || ''; run(); }
            else if (a === 'clear' || a === 'clear2') clear();
            else if (a === 'copy2' || a === 'copyout') copy(out.innerText || out.textContent || '');
          };
        });
        Array.prototype.forEach.call(root.querySelectorAll('[data-act]'), function (b) {
          b.onclick = function () {
            var a = b.getAttribute('data-act');
            if (a === 'paste') navigator.clipboard.readText().then(function (x) { inp.value = x; run(); }, function () { toast('无法读取剪贴板'); });
            else if (a === 'sample') { inp.value = cfg.example || ''; run(); }
            else if (a === 'clear') clear();
            else if (a === 'copyout') copy(out.innerText || '');
          };
        });
        inp.addEventListener('keydown', function (e) {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); }
        });
        inp.addEventListener('input', function () { if (cfg.live) run(); });
        if (cfg.afterMount) cfg.afterMount(root, foot, run);
        if (cfg.autorun) run();
        return null;
      }
    };
  }

  /* ---------- 表单工作台工厂 ---------- */
  function formTool(cfg) {
    return {
      render: function (t) {
        return {
          body: (cfg.intro ? '<div class="tc-hint">' + cfg.intro + '</div>' : '') + formFields(cfg.fields, cfg.grid) + '<div class="tc-result" id="tcResult"><span class="tc-mini">填写后点计算</span></div>' + (cfg.note ? '<div class="tc-note">' + cfg.note + '</div>' : ''),
          foot: '<div class="left"><button class="btn" data-act="example">示例</button><button class="btn" data-act="clear">清空</button><button class="btn" data-act="copy">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">' + esc(cfg.action || '计算') + '</button></div>'
        };
      },
      mount: function (root, foot) {
        function run() {
          try { setResult(cfg.run(vals(root), root), false); }
          catch (e) { setResult('错误：' + esc(e.message), true); }
        }
        Array.prototype.forEach.call(foot.querySelectorAll('[data-act]'), function (b) {
          b.onclick = function () {
            var a = b.getAttribute('data-act');
            if (a === 'run') run();
            else if (a === 'example') { if (cfg.example) { Object.keys(cfg.example).forEach(function (k) { var el = root.querySelector('[data-field="' + k + '"]'); if (el) el.value = cfg.example[k]; }); } run(); }
            else if (a === 'clear') { Array.prototype.forEach.call(root.querySelectorAll('[data-field]'), function (el) { el.value = ''; }); setResult('<span class="tc-mini">填写后点计算</span>', false); }
            else if (a === 'copy') copy($('tcResult').innerText || '');
          };
        });
        if (cfg.afterMount) cfg.afterMount(root, foot, run);
        if (cfg.autorun) run();
        return null;
      }
    };
  }

  /* 占位：下面按分类注册具体实现 */
  var REG = {};
  function reg(id, obj) { IMPL[id] = obj; }
  function param(root, name, d) {
    var el = root.querySelector('[data-param="' + name + '"]');
    return el ? el.value : d;
  }
  function checked(root, name) {
    var el = root.querySelector('[data-param="' + name + '"]');
    return !!(el && el.checked);
  }

  /* ================= 文本处理 ================= */
  reg('text-stats', textTool({
    placeholder: '粘贴需要统计的文本…', action: '统计',
    example: '日常小助手\n工具中心 V1.5\n本机 61 个工具，联网 25 个。',
    run: function (s) {
      var chars = Array.from(s).length;
      var noSpace = s.replace(/\s/g, '').length;
      var chinese = (s.match(/[\u3400-\u9FFF]/g) || []).length;
      var digits = (s.match(/[0-9]/g) || []).length;
      var punct = (s.match(/[\u3000-\u303F\uFF00-\uFFEF!-/:-@\[-`{-~]/g) || []).length;
      var lines = s ? s.split(/\r?\n/) : [];
      var nonEmpty = lines.filter(function (l) { return l.trim(); }).length;
      var paragraphs = s.split(/\n\s*\n/).filter(function (x) { return x.trim(); }).length;
      var sentences = (s.match(/[^。！？.!?]+[。！？.!?]?/g) || []).filter(function (x) { return x.trim(); }).length;
      var bytes = new TextEncoder().encode(s).length;
      var words = [];
      try {
        if (window.Intl && Intl.Segmenter) {
          var seg = new Intl.Segmenter('zh-CN', { granularity: 'word' });
          for (var part of seg.segment(s)) if (part.isWordLike) words.push(part.segment);
        }
      } catch (e) { words = []; }
      if (!words.length) words = (s.match(/[A-Za-z0-9_]+|[\u3400-\u9FFF]{2,}/g) || []);
      var freq = {};
      words.forEach(function (w) { w = w.trim(); if (w) freq[w] = (freq[w] || 0) + 1; });
      var top = Object.keys(freq).sort(function (a, b) { return freq[b] - freq[a] || b.length - a.length; }).slice(0, 12);
      var topText = top.map(function (w, i) { return (i + 1) + '. ' + w + '  ' + freq[w] + ' 次'; }).join('\n') || '（无可统计词）';
      var englishWords = words.filter(function (w) { return /[A-Za-z0-9]/.test(w); }).length;
      return '字符数（含空白）  ' + chars + '\n字符数（不含空白）' + noSpace + '\n汉字数          ' + chinese + '\n英文/数字词     ' + englishWords + '\n数字字符        ' + digits + '\n标点符号        ' + punct + '\n行数            ' + lines.length + '\n非空行          ' + nonEmpty + '\n段落            ' + paragraphs + '\n句子            ' + sentences + '\nUTF-8 字节      ' + bytes + ' B\n\n词频 Top ' + top.length + '\n' + topText;
    }
  }));

  reg('text-organize', textTool({
    placeholder: '每行一条内容…', action: '整理',
    example: '苹果\n香蕉\n苹果\n  \n橙子\n香蕉',
    controls: '<label>操作 <select data-param="op"><option value="dedupe">去重（保留首条）</option><option value="sort">排序</option><option value="rsort">倒序</option><option value="random">随机打乱</option><option value="number">加序号</option><option value="blank">去空行</option><option value="trim">去首尾空白</option></select></label><label><input type="checkbox" data-param="ignore"> 忽略大小写 / 首尾空白</label>',
    run: function (s, root) {
      var op = param(root, 'op', 'dedupe'), ignore = checked(root, 'ignore');
      var arr = s.split(/\r?\n/);
      if (op !== 'trim') arr = arr.filter(function (l) { return l.trim() !== ''; });
      if (op === 'trim') arr = arr.map(function (l) { return l.trim(); }).filter(function (l) { return l !== ''; });
      if (op === 'dedupe') {
        var seen = {}, out = [];
        arr.forEach(function (l) {
          var k = ignore ? l.trim().toLowerCase() : l;
          if (!seen[k]) { seen[k] = 1; out.push(l); }
        });
        arr = out;
      }
      if (op === 'sort' || op === 'rsort') {
        arr.sort(function (a, b) { return ignore ? a.toLowerCase().localeCompare(b.toLowerCase(), 'zh-CN') : a.localeCompare(b, 'zh-CN'); });
        if (op === 'rsort') arr.reverse();
      }
      if (op === 'random') {
        for (var i = arr.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var x = arr[i]; arr[i] = arr[j]; arr[j] = x; }
      }
      if (op === 'number') arr = arr.map(function (l, i) { return (i + 1) + '. ' + l; });
      return arr.join('\n');
    }
  }));

  function lcsDiff(a, b) {
    var n = a.length, m = b.length;
    if (n * m > 4e6) throw new Error('文本过长，请先分段对比');
    var dp = [], i, j;
    for (i = 0; i <= n; i++) { dp[i] = []; for (j = 0; j <= m; j++) dp[i][j] = 0; }
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    var out = []; i = 0; j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { out.push(['=', a[i]]); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push(['-', a[i]]); i++; }
      else { out.push(['+', b[j]]); j++; }
    }
    while (i < n) out.push(['-', a[i++]]);
    while (j < m) out.push(['+', b[j++]]);
    return out;
  }

  IMPL['text-diff'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label><input type="checkbox" data-param="ignore" checked> 忽略空白与大小写</label><label>模式 <select data-param="mode"><option value="line">行级 Diff</option><option value="char">字符级 Diff</option></select></label></div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>原文本 A</span><span class="ops"><button data-act="sample">示例</button><button data-act="clear">清空</button></span></div><div class="tc-pane-body"><textarea id="tcA" placeholder="粘贴原文本…"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>新文本 B</span><span class="ops"><button data-act="clear2">清空</button></span></div><div class="tc-pane-body"><textarea id="tcB" placeholder="粘贴新文本…"></textarea></div></div></div>' +
          '<div class="tc-pane" style="margin-top:12px"><div class="tc-pane-head"><span>对比结果</span><span class="ops"><span id="tcOutMeta" class="ok"></span></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput" style="height:220px"></pre></div></div>' +
          '<div class="tc-note">本机处理 · 不上传内容 · 绿色为新增，红色为删除</div>',
        foot: '<div class="left"><button class="btn" data-act="example">载入示例</button><button class="btn" data-act="copy">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">对比</button></div>'
      };
    },
    mount: function (root, foot) {
      var A = root.querySelector('#tcA'), B = root.querySelector('#tcB'), out = root.querySelector('#tcOutput');
      function run() {
        var a = A.value, b = B.value, mode = param(root, 'mode', 'line'), ignore = checked(root, 'ignore');
        if (ignore) {
          if (mode === 'line') {
            a = a.split(/\r?\n/).map(function (x) { return x.replace(/^[ \t]+|[ \t]+$/g, '').toLowerCase(); }).join('\n');
            b = b.split(/\r?\n/).map(function (x) { return x.replace(/^[ \t]+|[ \t]+$/g, '').toLowerCase(); }).join('\n');
          } else { a = a.replace(/[ \t]+/g, '').toLowerCase(); b = b.replace(/[ \t]+/g, '').toLowerCase(); }
        }
        var aa = mode === 'char' ? Array.from(a) : a.split(/\r?\n/);
        var bb = mode === 'char' ? Array.from(b) : b.split(/\r?\n/);
        var diffs = lcsDiff(aa, bb);
        out.innerHTML = diffs.map(function (d) {
          var c = d[0], v = esc(d[1]);
          if (c === '=') return '<span style="color:#657287">  ' + v + '</span>';
          if (c === '-') return '<span style="background:#FFF1F1;color:#B4232A">- ' + v + '</span>';
          return '<span style="background:#EAF7F1;color:#0F8A64">+ ' + v + '</span>';
        }).join(mode === 'char' ? '' : '\n');
        var add = diffs.filter(function (d) { return d[0] === '+'; }).length;
        var del = diffs.filter(function (d) { return d[0] === '-'; }).length;
        root.querySelector('#tcOutMeta').textContent = '+' + add + ' / -' + del;
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="example"]').onclick = function () {
        A.value = '日常小助手\n工具中心 V1.4\n本机 50 个工具'; B.value = '日常小助手\n工具中心 V1.5\n本机 61 个工具\n联网 25 个'; run();
      };
      foot.querySelector('[data-act="copy"]').onclick = function () { copy(out.innerText || ''); };
      root.querySelector('[data-act="sample"]').onclick = foot.querySelector('[data-act="example"]').onclick;
      root.querySelector('[data-act="clear"]').onclick = function () { A.value = ''; out.textContent = ''; };
      root.querySelector('[data-act="clear2"]').onclick = function () { B.value = ''; out.textContent = ''; };
    }
  };

  function wordsOf(s) {
    var m = s.match(/[A-Za-z0-9]+|[\u3400-\u9FFF]/g) || [];
    return m;
  }
  function caseConvert(s, mode) {
    var parts = s.trim().split(/[\s_\-\/]+|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean);
    if (!parts.length) return '';
    var lower = parts.map(function (x) { return x.toLowerCase(); });
    if (mode === 'upper') return s.toUpperCase();
    if (mode === 'lower') return s.toLowerCase();
    if (mode === 'title') return s.replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    if (mode === 'sentence') return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
    if (mode === 'camel') return lower.map(function (x, i) { return i ? x.charAt(0).toUpperCase() + x.slice(1) : x; }).join('');
    if (mode === 'pascal') return lower.map(function (x) { return x.charAt(0).toUpperCase() + x.slice(1); }).join('');
    if (mode === 'snake') return lower.join('_');
    if (mode === 'kebab') return lower.join('-');
    if (mode === 'constant') return lower.join('_').toUpperCase();
    if (mode === 'dot') return lower.join('.');
    return s;
  }
  reg('text-case', textTool({
    placeholder: '输入英文单词或变量名…', action: '转换',
    example: 'user profile id',
    controls: '<label>目标格式 <select data-param="mode"><option value="upper">全部大写</option><option value="lower">全部小写</option><option value="title">首字母大写</option><option value="sentence">句首大写</option><option value="camel">小驼峰 camelCase</option><option value="pascal">大驼峰 PascalCase</option><option value="snake">下划线 snake_case</option><option value="kebab">短横线 kebab-case</option><option value="constant">常量 CONSTANT_CASE</option><option value="dot">点分隔 dot.case</option></select></label>',
    run: function (s, root) { return caseConvert(s, param(root, 'mode', 'upper')); }
  }));

  IMPL['markdown'] = {
    render: function () {
      return {
        body: '<div class="tc-tabs"><button class="tc-tab on" data-tab="preview">预览</button><button class="tc-tab" data-tab="html">HTML 源码</button></div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>Markdown</span><span class="ops"><button data-act="sample">示例</button><button data-act="clear">清空</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="# 标题\n\n在这里写 Markdown…"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span id="tcOutLabel">预览</span><span class="ops"><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><div class="tc-out pretty" id="tcPreview" style="height:268px"></div><pre class="tc-out" id="tcHtml" style="display:none;height:268px"></pre></div></div></div>' +
          '<div class="tc-note">本机渲染 · 不加载远程脚本 · 导出 HTML 时可带基础样式</div>',
        foot: '<div class="left"><button class="btn" data-act="load">载入示例</button><button class="btn" data-act="clear2">清空</button><button class="btn" data-act="dlhtml">导出 HTML</button></div><div class="right"><button class="btn pri big" data-act="run">渲染预览</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), prev = root.querySelector('#tcPreview'), html = root.querySelector('#tcHtml');
      var tab = 'preview', lastHtml = '';
      function sanitize(s) {
        var doc = new DOMParser().parseFromString('<div>' + s + '</div>', 'text/html');
        var box = doc.body.firstChild;
        Array.prototype.forEach.call(box.querySelectorAll('script,style,iframe,object,embed,link,meta,form,input'), function (n) { n.remove(); });
        Array.prototype.forEach.call(box.querySelectorAll('*'), function (n) {
          Array.prototype.forEach.call(n.attributes, function (a) {
            if (/^on/i.test(a.name) || (/^(href|src)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) n.removeAttribute(a.name);
          });
        });
        return box.innerHTML;
      }
      function renderIt() {
        loadLib('marked').then(function () {
          var raw = window.marked ? window.marked.parse(input.value) : esc(input.value);
          lastHtml = sanitize(raw); prev.innerHTML = lastHtml; html.textContent = lastHtml;
        }).catch(function (e) { toast(e.message); });
      }
      function showTab(t) { tab = t; root.querySelector('#tcOutLabel').textContent = t === 'preview' ? '预览' : 'HTML 源码'; prev.style.display = t === 'preview' ? '' : 'none'; html.style.display = t === 'html' ? '' : 'none'; }
      Array.prototype.forEach.call(root.querySelectorAll('[data-tab]'), function (b) { b.onclick = function () { Array.prototype.forEach.call(root.querySelectorAll('[data-tab]'), function (x) { x.classList.remove('on'); }); b.classList.add('on'); showTab(b.getAttribute('data-tab')); }; });
      foot.querySelector('[data-act="run"]').onclick = renderIt;
      foot.querySelector('[data-act="load"]').onclick = function () { input.value = '# 日常小助手\n\n## 工具中心\n\n- 本机 61 个\n- 联网 25 个\n\n> 本机工具不上传内容。\n\n```js\nconsole.log("hello");\n```'; renderIt(); };
      foot.querySelector('[data-act="clear2"]').onclick = function () { input.value = ''; prev.innerHTML = ''; html.textContent = ''; };
      foot.querySelector('[data-act="dlhtml"]').onclick = function () {
        var body = '<!doctype html><meta charset="utf-8"><title>Markdown</title><style>body{font:15px/1.8 -apple-system,"Microsoft YaHei";max-width:820px;margin:40px auto;padding:0 20px;color:#243044}pre{background:#f6f8fb;padding:12px;border-radius:8px;overflow:auto}code{background:#f6f8fb;padding:2px 4px;border-radius:4px}blockquote{border-left:3px solid #2456c4;margin:0;padding-left:12px;color:#5b6472}img{max-width:100%}</style>' + lastHtml;
        downloadText(body, 'markdown.html', 'text/html;charset=utf-8');
      };
      root.querySelector('[data-act="sample"]').onclick = foot.querySelector('[data-act="load"]').onclick;
      root.querySelector('[data-act="clear"]').onclick = foot.querySelector('[data-act="clear2"]').onclick;
      root.querySelector('[data-act="copy"]').onclick = function () { copy(tab === 'preview' ? prev.innerText : html.textContent); };
      input.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); renderIt(); } });
      if (input.value) renderIt();
    }
  };

  reg('text-replace', textTool({
    placeholder: '粘贴原文…', action: '执行',
    example: '张三 13800138000\n李四 13912345678\n王五 13700001111',
    controls: '<label>模式 <select data-param="mode"><option value="replace">普通替换</option><option value="regex">正则替换</option><option value="extract">提取匹配</option></select></label><label>查找 <input data-param="find" value="13800138000" style="width:160px"></label><label>替换为 <input data-param="rep" value="" style="width:140px"></label><label><input type="checkbox" data-param="g" checked> 全部匹配</label><label><input type="checkbox" data-param="i"> 忽略大小写</label>',
    run: function (s, root) {
      var find = param(root, 'find', ''), rep = param(root, 'rep', ''), mode = param(root, 'mode', 'replace');
      if (!find) throw new Error('请填写查找内容');
      var flags = (checked(root, 'g') ? 'g' : '') + (checked(root, 'i') ? 'i' : '');
      if (mode === 'replace') {
        if (flags.indexOf('g') >= 0) return s.split(find).join(rep);
        return s.replace(find, rep);
      }
      var re;
      try { re = new RegExp(find, flags); } catch (e) { throw new Error('正则表达式无效：' + e.message); }
      if (mode === 'extract') {
        var m, out = [];
        if (re.global) { while ((m = re.exec(s)) !== null) { out.push(m[1] !== undefined ? m[1] : m[0]); if (m[0] === '') re.lastIndex++; } }
        else { m = re.exec(s); if (m) out.push(m[1] !== undefined ? m[1] : m[0]); }
        return out.length ? out.join('\n') : '（没有匹配）';
      }
      return s.replace(re, rep);
    }
  }));

  reg('text-typography', textTool({
    placeholder: '粘贴需要整理的段落…', action: '纠正',
    example: '这是 一段中文 ,混着English单词, 标点 也不规范 。\n\n\n第二段   有太多空格。',
    controls: '<label><input type="checkbox" data-param="cjk" checked> 中英文之间加空格</label><label><input type="checkbox" data-param="punct" checked> 标点前后空格</label><label><input type="checkbox" data-param="blank" checked> 合并多余空行</label><label><input type="checkbox" data-param="full"> 全角转半角</label><label><input type="checkbox" data-param="trim" checked> 去行首尾空白</label>',
    run: function (s, root) {
      var x = s;
      if (checked(root, 'full')) x = x.replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).replace(/\u3000/g, ' ');
      if (checked(root, 'cjk')) x = x.replace(/([\u3400-\u9FFF])([A-Za-z0-9])/g, '$1 $2').replace(/([A-Za-z0-9])([\u3400-\u9FFF])/g, '$1 $2');
      if (checked(root, 'punct')) x = x.replace(/\s+([，。；：！？、,.!?;:])/g, '$1').replace(/([，。；：！？、])\s*/g, '$1').replace(/([（【《])\s+/g, '$1').replace(/\s+([）】》])/g, '$1');
      if (checked(root, 'trim')) x = x.split(/\r?\n/).map(function (l) { return l.trim(); }).join('\n');
      if (checked(root, 'blank')) x = x.replace(/\n{3,}/g, '\n\n');
      return x;
    }
  }));

  /* ================= 计算与换算 ================= */
  var UNITS = {
    length: { name: '长度', base: 'm', units: { 'm': ['米', 1], 'km': ['千米', 1000], 'cm': ['厘米', 0.01], 'mm': ['毫米', 0.001], 'mile': ['英里', 1609.344], 'ft': ['英尺', 0.3048], 'in': ['英寸', 0.0254], '里': ['市里', 500], '尺': ['市尺', 1 / 3] } },
    mass: { name: '重量', base: 'kg', units: { 'kg': ['千克', 1], 'g': ['克', 0.001], 'mg': ['毫克', 1e-6], 't': ['吨', 1000], 'lb': ['磅', 0.45359237], 'oz': ['盎司', 0.028349523], '斤': ['市斤', 0.5] } },
    temp: { name: '温度', base: 'C', units: { 'C': ['摄氏度 °C', 1], 'F': ['华氏度 °F', 1], 'K': ['开尔文 K', 1] } },
    area: { name: '面积', base: 'm2', units: { 'm2': ['平方米', 1], 'km2': ['平方千米', 1e6], 'cm2': ['平方厘米', 1e-4], '亩': ['亩', 666.6666667], 'ha': ['公顷', 10000], 'ft2': ['平方英尺', 0.09290304] } },
    volume: { name: '体积', base: 'L', units: { 'L': ['升', 1], 'mL': ['毫升', 0.001], 'm3': ['立方米', 1000], 'gal': ['美制加仑', 3.785411784], 'cup': ['杯（240ml）', 0.24] } },
    speed: { name: '速度', base: 'm/s', units: { 'm/s': ['米/秒', 1], 'km/h': ['千米/小时', 1 / 3.6], 'mph': ['英里/小时', 0.44704], 'knot': ['节', 0.514444] } },
    data: { name: '数据存储', base: 'B', units: { 'B': ['字节 B', 1], 'KB': ['KB', 1024], 'MB': ['MB', 1048576], 'GB': ['GB', 1073741824], 'TB': ['TB', 1099511627776] } }
  };
  function unitConvert(v, cat, from, to) {
    var g = UNITS[cat];
    if (cat === 'temp') {
      var c = from === 'C' ? v : from === 'F' ? (v - 32) * 5 / 9 : v - 273.15;
      return to === 'C' ? c : to === 'F' ? c * 9 / 5 + 32 : c + 273.15;
    }
    return v * g.units[from][1] / g.units[to][1];
  }
  IMPL['unit-convert'] = {
    render: function () {
      var cats = Object.keys(UNITS).map(function (k) { return '<option value="' + k + '">' + UNITS[k].name + '</option>'; }).join('');
      return {
        body: '<div class="tc-formgrid three">' + field('类别', 'cat', 'select', 'length', Object.keys(UNITS).map(function (k) { return [k, UNITS[k].name]; })) +
          field('数值', 'value', 'number', '1') + '<div class="tc-field"><label>换算</label><div style="display:flex;gap:6px;align-items:center"><select id="tcFrom" style="flex:1"></select><span class="tc-mini">→</span><select id="tcTo" style="flex:1"></select></div></div></div>' +
          '<div class="tc-result" id="tcResult"></div><div class="tc-note">本机换算 · 不上传内容</div>',
        foot: '<div class="left"><button class="btn" data-act="swap">交换单位</button><button class="btn" data-act="copy">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">换算</button></div>'
      };
    },
    mount: function (root, foot) {
      var cat = root.querySelector('[data-field="cat"]'), from = root.querySelector('#tcFrom'), to = root.querySelector('#tcTo');
      function fill(keep) {
        var u = UNITS[cat.value], keys = Object.keys(u.units);
        from.innerHTML = keys.map(function (k) { return '<option value="' + k + '">' + u.units[k][0] + '</option>'; }).join('');
        to.innerHTML = from.innerHTML;
        if (keep && keys.indexOf(keep) >= 0) from.value = keep;
        to.value = keys[keys.length > 1 ? 1 : 0];
      }
      function run() {
        var v = num(root.querySelector('[data-field="value"]').value, NaN);
        if (isNaN(v)) return setResult('请输入有效数值', true);
        var r = unitConvert(v, cat.value, from.value, to.value), u = UNITS[cat.value].units;
        var rows = [[v + ' ' + u[from.value][0], '= ' + (Math.abs(r) < 1e-7 ? r.toExponential(4) : r.toLocaleString('zh-CN', { maximumFractionDigits: 8 })) + ' ' + u[to.value][0], true]];
        var all = Object.keys(u).filter(function (k) { return k !== from.value; });
        all.forEach(function (k) { rows.push([u[k][0], (unitConvert(v, cat.value, from.value, k)).toLocaleString('zh-CN', { maximumFractionDigits: 8 })]); });
        setResult('<div class="big">' + esc(rows[0][1]) + '</div><div class="grid">' + all.map(function (k) { return '<div class="kv"><small>' + esc(u[k][0]) + '</small><b>' + esc(unitConvert(v, cat.value, from.value, k).toLocaleString('zh-CN', { maximumFractionDigits: 8 })) + '</b></div>'; }).join('') + '</div>');
      }
      cat.onchange = function () { fill(); run(); };
      from.onchange = run; to.onchange = run;
      root.querySelector('[data-field="value"]').oninput = run;
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="swap"]').onclick = function () { var x = from.value; from.value = to.value; to.value = x; run(); };
      foot.querySelector('[data-act="copy"]').onclick = function () { copy($('tcResult').innerText || ''); };
      fill(); run();
    }
  };

  function parseBase(s, base) {
    s = String(s || '').trim().replace(/^0[xX]/, '');
    if (!s) throw new Error('请输入数值');
    var neg = s.charAt(0) === '-'; if (neg) s = s.slice(1);
    var digits = '0123456789abcdef'.slice(0, base), v = 0;
    for (var i = 0; i < s.length; i++) {
      var d = digits.indexOf(s.charAt(i).toLowerCase());
      if (d < 0) throw new Error('包含不属于 ' + base + ' 进制的字符：' + s.charAt(i));
      v = v * base + d;
    }
    if (!Number.isSafeInteger(v)) throw new Error('数值超出安全整数范围');
    return neg ? -v : v;
  }
  reg('base-convert', formTool({
    fields: [field('数值', 'value', 'text', '255'), field('原进制', 'from', 'select', '10', [['2', '二进制'], ['8', '八进制'], ['10', '十进制'], ['16', '十六进制']])],
    grid: 'two', action: '转换', example: { value: '255', from: '10' },
    run: function (v) {
      var n = parseBase(v.value, parseInt(v.from, 10));
      return '<div class="big">' + n + '</div><div class="grid">' + [['二进制', n.toString(2)], ['八进制', n.toString(8)], ['十进制', n.toString(10)], ['十六进制', n.toString(16).toUpperCase()]].map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b style="font-family:Consolas,monospace;font-size:12px;word-break:break-all">' + esc(x[1]) + '</b></div>'; }).join('') + '</div>';
    }
  }));

  function hexToRgb(hex) {
    var h = hex.replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error('HEX 颜色格式应为 #RGB 或 #RRGGBB');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), h = 0, s = 0, l = (max + min) / 2, d = max - min;
    if (d) {
      s = l > .5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
  }
  function parseColor(s) {
    s = String(s || '').trim();
    var m;
    if ((m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s))) return { rgb: hexToRgb(m[1]), hex: '#' + (m[1].length === 3 ? m[1].split('').map(function (c) { return c + c; }).join('') : m[1]).toUpperCase() };
    if ((m = /^rgba?\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s))) {
      var r = Math.min(255, +m[1]), g = Math.min(255, +m[2]), b = Math.min(255, +m[3]);
      return { rgb: [r, g, b], hex: '#' + [r, g, b].map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join('').toUpperCase() };
    }
    if ((m = /^hsla?\s*\(\s*(\d+)\s*,\s*(\d+)%\s*,\s*(\d+)%/i.exec(s))) {
      var h = +m[1] / 360, sat = +m[2] / 100, li = +m[3] / 100;
      var hue2rgb = function (p, q, t) { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
      var q = li < .5 ? li * (1 + sat) : li + sat - li * sat, p = 2 * li - q;
      var rr = Math.round(hue2rgb(p, q, h + 1 / 3) * 255), gg = Math.round(hue2rgb(p, q, h) * 255), bb = Math.round(hue2rgb(p, q, h - 1 / 3) * 255);
      return { rgb: [rr, gg, bb], hex: '#' + [rr, gg, bb].map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join('').toUpperCase() };
    }
    throw new Error('支持 #HEX、rgb(r,g,b)、hsl(h,s%,l%)');
  }
  reg('color-convert', formTool({
    fields: [field('颜色值', 'color', 'text', '#2456C4')], grid: 'two', action: '转换', example: { color: '#2456C4' },
    run: function (v) {
      var c = parseColor(v.color), hsl = rgbToHsl(c.rgb[0], c.rgb[1], c.rgb[2]);
      var rgb = 'rgb(' + c.rgb.join(', ') + ')', hslS = 'hsl(' + hsl[0] + ', ' + hsl[1] + '%, ' + hsl[2] + '%)';
      return '<div style="display:flex;gap:14px;align-items:center"><div style="width:76px;height:52px;border-radius:8px;border:1px solid #E3EAF4;background:' + esc(c.hex) + '"></div><div><div class="big" style="font-family:Consolas,monospace">' + esc(c.hex) + '</div><span class="tc-mini">' + esc(rgb) + '</span></div></div><div class="grid">' + [['HEX', c.hex], ['RGB', rgb], ['HSL', hslS], ['R / G / B', c.rgb.join(' / ')]].map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b style="font-family:Consolas,monospace;font-size:12px">' + esc(x[1]) + '</b></div>'; }).join('') + '</div>';
    }
  }));

  reg('body-metrics', formTool({
    fields: [field('性别', 'sex', 'select', 'male', [['male', '男'], ['female', '女']]), field('年龄', 'age', 'number', '30'), field('身高 cm', 'height', 'number', '175'), field('体重 kg', 'weight', 'number', '70'), field('活动量', 'activity', 'select', '1.55', [['1.2', '久坐'], ['1.375', '轻度活动'], ['1.55', '中度活动'], ['1.725', '高强度'], ['1.9', '极高强度']])],
    grid: 'three', action: '计算', example: { sex: 'male', age: '30', height: '175', weight: '70', activity: '1.55' },
    run: function (v) {
      var h = num(v.height, 0) / 100, w = num(v.weight, 0), age = num(v.age, 0);
      if (h <= 0 || w <= 0) throw new Error('请填写身高和体重');
      var bmi = w / (h * h);
      var cat = bmi < 18.5 ? '偏瘦' : bmi < 24 ? '正常' : bmi < 28 ? '超重' : '肥胖';
      var bmr = v.sex === 'male' ? 10 * w + 6.25 * (h * 100) - 5 * age + 5 : 10 * w + 6.25 * (h * 100) - 5 * age - 161;
      var tdee = bmr * num(v.activity, 1.55);
      var bf = 1.2 * bmi + 0.23 * age - 10.8 * (v.sex === 'male' ? 1 : 0) - 5.4;
      bf = Math.max(3, Math.min(60, bf));
      return '<div class="big">BMI ' + bmi.toFixed(2) + ' · ' + cat + '</div><div class="grid">' + [['基础代谢 BMR', Math.round(bmr) + ' kcal/天'], ['每日消耗 TDEE', Math.round(tdee) + ' kcal/天'], ['体脂估算', bf.toFixed(1) + '%'], ['减脂参考', Math.round(tdee - 400) + ' kcal/天'], ['维持参考', Math.round(tdee) + ' kcal/天'], ['增肌参考', Math.round(tdee + 300) + ' kcal/天']].map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b>' + x[1] + '</b></div>'; }).join('') + '</div><div class="tc-note">BMI 与体脂为通用公式估算，不替代医学诊断。</div>';
    }
  }));

  reg('loan-calc', formTool({
    fields: [field('贷款金额（元）', 'amount', 'number', '1000000'), field('年利率 %', 'rate', 'number', '3.6'), field('期限（年）', 'years', 'number', '30'), field('还款方式', 'type', 'select', 'equal', [['equal', '等额本息'], ['principal', '等额本金']]), field('提前还款（元，可选）', 'prepay', 'number', ''), field('第几期提前还款', 'prepayAt', 'number', '12')],
    grid: 'three', action: '计算', example: { amount: '1000000', rate: '3.6', years: '30', type: 'equal', prepay: '', prepayAt: '12' },
    run: function (v) {
      var P = num(v.amount, 0), annual = num(v.rate, 0) / 100, years = num(v.years, 0), n = Math.round(years * 12);
      if (P <= 0 || n <= 0) throw new Error('请填写贷款金额和期限');
      var m = annual / 12;
      var monthly = m === 0 ? P / n : P * m * Math.pow(1 + m, n) / (Math.pow(1 + m, n) - 1);
      var total = monthly * n, interest = total - P;
      var first = m === 0 ? P / n : P / n + P * m;
      var last = m === 0 ? P / n : P / n + (P / n) * m;
      var avg = (first + last) / 2, totalPrin = avg * n, interestPrin = totalPrin - P;
      var html = '<div class="big">' + (v.type === 'equal' ? '月供 ' + money(monthly) : '首月 ' + money(first)) + '</div><div class="grid">' +
        [['贷款本金', money(P)], ['月供', v.type === 'equal' ? money(monthly) : money(first) + ' → ' + money(last)], ['总利息', money(v.type === 'equal' ? interest : interestPrin)], ['还款总额', money(v.type === 'equal' ? total : totalPrin)]].map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b>' + x[1] + '</b></div>'; }).join('') + '</div>';
      var prepay = num(v.prepay, 0), at = Math.max(1, Math.round(num(v.prepayAt, 12)));
      if (prepay > 0) {
        if (prepay >= P) throw new Error('提前还款金额不能大于等于贷款本金');
        var bal;
        if (v.type === 'equal') bal = P * (Math.pow(1 + m, n) - Math.pow(1 + m, at - 1)) / (Math.pow(1 + m, n) - 1);
        else bal = P * (1 - (at - 1) / n);
        var newBal = Math.max(0, bal - prepay);
        var saved = 0, newMonthly = 0;
        if (v.type === 'equal') {
          var left = n - (at - 1);
          newMonthly = m === 0 ? newBal / left : newBal * m * Math.pow(1 + m, left) / (Math.pow(1 + m, left) - 1);
          saved = (monthly - newMonthly) * left;
        } else {
          saved = prepay * m * (n - at) / 2;
        }
        html += '<div class="tc-note">第 ' + at + ' 期提前还款 ' + money(prepay) + '：剩余本金约 ' + money(bal) + '，还后约 ' + money(newBal) + (v.type === 'equal' ? '，新月供约 ' + money(newMonthly) : '') + '，预计少付利息约 ' + money(saved) + '。</div>';
      }
      html += '<div class="tc-note">按固定利率测算，不含手续费、保险与提前还款违约金；实际以银行合同为准。</div>';
      return html;
    }
  }));

  reg('return-calc', formTool({
    fields: [field('本金（元）', 'principal', 'number', '10000'), field('年化利率 %', 'rate', 'number', '3'), field('年限', 'years', 'number', '5'), field('复利次数/年', 'freq', 'select', '1', [['1', '每年'], ['2', '每半年'], ['4', '每季'], ['12', '每月'], ['365', '每日']]), field('期末追加（元/年）', 'add', 'number', '')],
    grid: 'three', action: '计算', example: { principal: '10000', rate: '3', years: '5', freq: '1', add: '' },
    run: function (v) {
      var p = num(v.principal, 0), r = num(v.rate, 0) / 100, y = num(v.years, 0), f = Math.max(1, Math.round(num(v.freq, 1))), add = num(v.add, 0);
      if (p <= 0 || y <= 0) throw new Error('请填写本金和年限');
      var n = f * y, rate = r / f;
      var fv = p * Math.pow(1 + rate, n);
      if (add) fv += add * ((Math.pow(1 + rate, n) - 1) / rate);
      var interest = fv - p - add * y, roi = (fv - p) / p * 100;
      return '<div class="big">期末 ' + money(fv) + '</div><div class="grid">' + [['本金', money(p)], ['总追加', money(add * y)], ['总收益', money(interest)], ['ROI', roi.toFixed(2) + '%'], ['单利参考', money(p * r * y)], ['复利增益', money(interest - p * r * y)]].map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b>' + x[1] + '</b></div>'; }).join('') + '</div>';
    }
  }));

  reg('storage-calc', formTool({
    fields: [field('数值', 'value', 'number', '1'), field('单位', 'unit', 'select', 'GB', [['B', 'B'], ['KB', 'KB'], ['MB', 'MB'], ['GB', 'GB'], ['TB', 'TB']])],
    grid: 'two', action: '换算', example: { value: '1', unit: 'GB' },
    run: function (v) {
      var n = num(v.value, 0), u = ['B', 'KB', 'MB', 'GB', 'TB'], idx = u.indexOf(v.unit);
      var bytes = n * Math.pow(1024, idx);
      var dec = n * Math.pow(1000, idx);
      return '<div class="big">' + fmtBytes(bytes) + '</div><div class="grid">' + u.map(function (x, i) { return '<div class="kv"><small>' + x + '（1024）</small><b>' + (bytes / Math.pow(1024, i)).toLocaleString('zh-CN', { maximumFractionDigits: 6 }) + '</b></div>'; }).join('') + '</div><div class="tc-note">厂商标称常用十进制：' + (dec / Math.pow(1000, idx)).toFixed(0) + ' ' + v.unit + ' = ' + fmtBytes(bytes) + '（1024 进制），所以 1TB 硬盘在系统里约 931GB。</div>';
    }
  }));

  function safeEval(expr) {
    expr = String(expr).trim();
    if (!expr) throw new Error('空表达式');
    if (!/^[0-9+\-*/%^().,\sA-Za-z_]+$/.test(expr)) throw new Error('表达式只支持数字、括号和基础运算');
    var allowed = /^(sqrt|abs|round|floor|ceil|min|max|pow|sin|cos|tan|log|ln|exp|pi|e)$/i;
    var ids = expr.match(/[A-Za-z_]+/g) || [];
    ids.forEach(function (id) { if (!allowed.test(id)) throw new Error('不支持的函数或变量：' + id); });
    expr = expr.replace(/\^/g, '**').replace(/\bpi\b/gi, 'Math.PI').replace(/\be\b/g, 'Math.E')
      .replace(/\b(sqrt|abs|round|floor|ceil|min|max|pow|sin|cos|tan|log|ln|exp)\b/gi, function (m) { return m.toLowerCase() === 'ln' ? 'Math.log' : 'Math.' + m.toLowerCase(); });
    var val = Function('"use strict";return (' + expr + ')')();
    if (typeof val !== 'number' || !isFinite(val)) throw new Error('计算结果无效');
    return val;
  }
  reg('expression-calc', textTool({
    placeholder: '每行一个数字或表达式，例如：\n(120+80)*0.85\nsqrt(144)\n35\n42', action: '计算',
    example: '(120+80)*0.85\nsqrt(144)\n35\n42',
    run: function (s) {
      var lines = s.split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
      if (!lines.length) throw new Error('请输入数字或表达式');
      var nums = lines.map(function (l) {
        var v = /^[0-9.+-]+$/.test(l) ? Number(l) : safeEval(l);
        if (!isFinite(v)) throw new Error('无法计算：' + l);
        return v;
      });
      var sorted = nums.slice().sort(function (a, b) { return a - b; });
      var sum = nums.reduce(function (a, b) { return a + b; }, 0), mean = sum / nums.length;
      var med = nums.length % 2 ? sorted[(nums.length - 1) / 2] : (sorted[nums.length / 2 - 1] + sorted[nums.length / 2]) / 2;
      var sd = Math.sqrt(nums.reduce(function (a, b) { return a + Math.pow(b - mean, 2); }, 0) / nums.length);
      var detail = lines.map(function (l, i) { return l + ' = ' + nums[i].toLocaleString('zh-CN', { maximumFractionDigits: 8 }); }).join('\n');
      return detail + '\n\n数量  ' + nums.length + '\n合计  ' + sum.toLocaleString('zh-CN', { maximumFractionDigits: 8 }) + '\n均值  ' + mean.toLocaleString('zh-CN', { maximumFractionDigits: 8 }) + '\n中位数 ' + med.toLocaleString('zh-CN', { maximumFractionDigits: 8 }) + '\n最小  ' + sorted[0] + '\n最大  ' + sorted[sorted.length - 1] + '\n标准差 ' + sd.toLocaleString('zh-CN', { maximumFractionDigits: 8 });
    }
  }));

  reg('percent-calc', formTool({
    fields: [field('数值 A', 'a', 'number', '200'), field('数值 B', 'b', 'number', '160'), field('百分比 P %', 'p', 'number', '15')],
    grid: 'three', action: '计算', example: { a: '200', b: '160', p: '15' },
    run: function (v) {
      var a = num(v.a, 0), b = num(v.b, 0), p = num(v.p, 0);
      var pa = a * p / 100, ratio = b === 0 ? null : a / b * 100, diff = a === 0 ? null : (b - a) / a * 100;
      return '<div class="big">' + a.toLocaleString('zh-CN') + ' × ' + p + '% = ' + pa.toLocaleString('zh-CN', { maximumFractionDigits: 6 }) + '</div><div class="grid">' +
        '<div class="kv"><small>A 加上 P%</small><b>' + (a + pa).toLocaleString('zh-CN', { maximumFractionDigits: 6 }) + '</b></div>' +
        '<div class="kv"><small>A 减去 P%</small><b>' + (a - pa).toLocaleString('zh-CN', { maximumFractionDigits: 6 }) + '</b></div>' +
        '<div class="kv"><small>A 是 B 的</small><b>' + (ratio === null ? '—' : ratio.toFixed(2) + '%') + '</b></div>' +
        '<div class="kv"><small>B 比 A 增减</small><b>' + (diff === null ? '—' : (diff >= 0 ? '+' : '') + diff.toFixed(2) + '%') + '</b></div></div>';
    }
  }));

  /* ================= 日期与时间 ================= */
  function parseTimestamp(v, mode) {
    var t = String(v || '').trim();
    if (!t) throw new Error('请输入时间戳或日期时间');
    if (/^-?\d+(\.\d+)?$/.test(t)) {
      var n = Number(t);
      var ms = mode === 'ms' ? n : mode === 's' ? n * 1000 : (Math.abs(n) < 1e12 ? n * 1000 : n);
      var d = new Date(ms);
      if (isNaN(d.getTime())) throw new Error('时间戳无效');
      return d;
    }
    var d2 = new Date(t.replace(/-/g, '/').replace('T', ' '));
    if (isNaN(d2.getTime())) d2 = new Date(t);
    if (isNaN(d2.getTime())) throw new Error('日期时间无法识别：' + t);
    return d2;
  }
  function tsDetail(d) {
    var utc = d.toISOString();
    var rel = Math.round((Date.now() - d.getTime()) / 1000);
    var abs = Math.abs(rel), txt;
    if (abs < 60) txt = abs + ' 秒'; else if (abs < 3600) txt = Math.round(abs / 60) + ' 分钟'; else if (abs < 86400) txt = Math.round(abs / 3600) + ' 小时'; else txt = Math.round(abs / 86400) + ' 天';
    txt = rel >= 0 ? txt + '前' : txt + '后';
    return '本地时间  ' + dateStr(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '\nUTC 时间  ' + utc.replace('T', ' ').slice(0, 19) + ' UTC\nISO 8601  ' + utc + '\n秒级时间戳 ' + Math.floor(d.getTime() / 1000) + '\n毫秒时间戳 ' + d.getTime() + '\n星期      ' + ['日', '一', '二', '三', '四', '五', '六'][d.getDay()] + '\n相对现在  ' + txt;
  }
  reg('timestamp', textTool({
    placeholder: '输入秒/毫秒时间戳，或 2026-11-28 23:59:59；支持每行一条批量转换…', action: '转换',
    example: '1764345600\n2026-11-28 23:59:59',
    controls: '<label>时间戳单位 <select data-param="unit"><option value="auto">自动</option><option value="s">秒</option><option value="ms">毫秒</option></select></label><label><input type="checkbox" data-param="batch" checked> 批量（每行一条）</label>',
    afterMount: function (root, foot) {
      var btn = document.createElement('button'); btn.className = 'btn'; btn.textContent = '当前时间';
      btn.onclick = function () { var i = root.querySelector('#tcInput'); i.value = Math.floor(Date.now() / 1000); foot.querySelector('[data-act="run"]').click(); };
      foot.querySelector('.left').appendChild(btn);
    },
    run: function (s, root) {
      var unit = param(root, 'unit', 'auto'), batch = checked(root, 'batch');
      var lines = batch ? s.split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean) : [s.trim()];
      if (!lines.length) throw new Error('请输入内容');
      return lines.map(function (l, i) { var d = parseTimestamp(l, unit); return (lines.length > 1 ? '[' + (i + 1) + '] ' + l + '\n' : '') + tsDetail(d); }).join('\n\n');
    }
  }));

  function parseDateLocal(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
    if (!m) throw new Error('日期格式应为 YYYY-MM-DD');
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    if (d.getFullYear() !== +m[1] || d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3]) throw new Error('日期无效');
    return d;
  }
  function addWorkdays(d, n) {
    var x = new Date(d.getTime()), step = n >= 0 ? 1 : -1, left = Math.abs(n);
    while (left > 0) { x.setDate(x.getDate() + step); if (x.getDay() !== 0 && x.getDay() !== 6) left--; }
    return x;
  }
  reg('date-calc', formTool({
    fields: [field('开始日期', 'start', 'date', dateStr(new Date())), field('结束日期', 'end', 'date', dateStr(new Date())), field('操作', 'op', 'select', 'diff', [['diff', '日期差'], ['add', '日期加减'], ['work', '加工作日']]), field('天数 / 周数', 'amount', 'number', '30'), field('单位', 'unit', 'select', 'day', [['day', '天'], ['week', '周'], ['month', '月'], ['year', '年']])],
    grid: 'three', action: '计算', example: { start: dateStr(new Date()), end: dateStr(new Date(Date.now() + 86400000 * 45)), op: 'diff' },
    run: function (v) {
      var s = parseDateLocal(v.start), e = parseDateLocal(v.end), op = v.op;
      if (op === 'diff') {
        var days = Math.round((e - s) / 86400000), work = 0, d = new Date(s.getTime());
        for (; d <= e; d.setDate(d.getDate() + 1)) if (d.getDay() !== 0 && d.getDay() !== 6) work++;
        return '<div class="big">' + days + ' 天</div><div class="grid">' + [['相差天数', days + ' 天'], ['约合周数', (days / 7).toFixed(2) + ' 周'], ['工作日（含首尾）', work + ' 天'], ['结束日期', dateStr(e)]].map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b>' + x[1] + '</b></div>'; }).join('') + '</div>';
      }
      var n = Math.round(num(v.amount, 0)), unit = v.unit, result = new Date(s.getTime());
      if (op === 'work') result = addWorkdays(result, n);
      else if (unit === 'day') result.setDate(result.getDate() + n);
      else if (unit === 'week') result.setDate(result.getDate() + n * 7);
      else if (unit === 'month') result.setMonth(result.getMonth() + n);
      else result.setFullYear(result.getFullYear() + n);
      return '<div class="big">' + dateStr(result) + '</div><div class="grid">' + [['开始', dateStr(s)], ['加减', (n >= 0 ? '+' : '') + n + (op === 'work' ? ' 个工作日' : ' ' + v.unit)], ['结果', dateStr(result)], ['星期', '星期' + ['日', '一', '二', '三', '四', '五', '六'][result.getDay()]]].map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b>' + x[1] + '</b></div>'; }).join('') + '</div><div class="tc-note">工作日计算只排除周六、周日，不含法定节假日与调休。</div>';
    }
  }));

  var TZ_LIST = [
    ['Asia/Shanghai', '北京 / 上海'], ['UTC', 'UTC'], ['Asia/Tokyo', '东京'], ['Asia/Seoul', '首尔'],
    ['Asia/Singapore', '新加坡'], ['Europe/London', '伦敦'], ['Europe/Paris', '巴黎 / 柏林'], ['America/New_York', '纽约'],
    ['America/Chicago', '芝加哥'], ['America/Los_Angeles', '洛杉矶'], ['Australia/Sydney', '悉尼'], ['Asia/Dubai', '迪拜']
  ];
  function tzOffset(date, tz) {
    try {
      var parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(date);
      var o = {}; parts.forEach(function (p) { o[p.type] = p.value; });
      var asUtc = Date.UTC(+o.year, +o.month - 1, +o.day, +(o.hour === '24' ? '00' : o.hour), +o.minute, +o.second);
      return asUtc - date.getTime();
    } catch (e) { return 0; }
  }
  function fromZoned(str, tz) {
    var base = Date.parse(String(str).replace(' ', 'T') + ':00Z');
    if (isNaN(base)) throw new Error('日期时间格式应为 YYYY-MM-DD HH:mm');
    var guess = new Date(base);
    for (var i = 0; i < 3; i++) guess = new Date(base - tzOffset(guess, tz));
    return guess;
  }
  function inZone(d, tz) {
    try {
      return new Intl.DateTimeFormat('zh-CN', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d).replace(/\//g, '-');
    } catch (e) { return d.toLocaleString(); }
  }
  IMPL['timezone'] = {
    render: function () {
      return {
        body: '<div class="tc-result" id="tcClocks" style="margin-top:0"></div>' +
          '<div class="tc-formgrid three" style="margin-top:10px">' + field('日期时间', 'dt', 'text', nowStr()) +
          field('从时区', 'from', 'select', 'Asia/Shanghai', TZ_LIST) + field('到时区', 'to', 'select', 'America/New_York', TZ_LIST) + '</div>' +
          '<div class="tc-result" id="tcResult" style="margin-top:10px"></div><div class="tc-note">时区换算使用系统内置 IANA 时区库；夏令时自动处理。</div>',
        foot: '<div class="left"><button class="btn" data-act="now">现在</button><button class="btn" data-act="copy">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">换算</button></div>'
      };
    },
    mount: function (root, foot) {
      var timer = null;
      function clocks() {
        var now = new Date(), html = '<div class="grid" style="margin-top:0">';
        ['Asia/Shanghai', 'UTC', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo'].forEach(function (tz) {
          html += '<div class="kv"><small>' + (TZ_LIST.filter(function (x) { return x[0] === tz; })[0] || [tz, tz])[1] + '</small><b style="font-size:12px">' + esc(inZone(now, tz)) + '</b></div>';
        });
        root.querySelector('#tcClocks').innerHTML = html + '</div>';
      }
      function run() {
        var dt = root.querySelector('[data-field="dt"]').value, from = root.querySelector('[data-field="from"]').value, to = root.querySelector('[data-field="to"]').value;
        var d = fromZoned(dt, from);
        setResult('<div class="big">' + esc(inZone(d, to)) + '</div><div class="grid">' + [['源时间', dt + ' · ' + from], ['目标时区', to], ['UTC', inZone(d, 'UTC')], ['时间差', ((tzOffset(d, to) - tzOffset(d, from)) / 3600000).toFixed(1) + ' 小时']].map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b>' + esc(x[1]) + '</b></div>'; }).join('') + '</div>');
      }
      clocks(); timer = setInterval(clocks, 1000);
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="now"]').onclick = function () { root.querySelector('[data-field="dt"]').value = nowStr(); run(); };
      foot.querySelector('[data-act="copy"]').onclick = function () { copy($('tcResult').innerText || ''); };
      run();
      return function () { clearInterval(timer); };
    }
  };

  reg('lunar', formTool({
    fields: [field('公历日期', 'date', 'date', dateStr(new Date()))],
    grid: 'two', action: '查询', example: { date: '2026-11-28' },
    afterMount: function (root, foot, run) { loadLib('lunar').then(function () { run(); }, function (e) { setResult('错误：' + esc(e.message), true); }); },
    run: function (v) {
      if (!window.Solar || !window.Solar.fromDate) throw new Error('农历组件正在加载，请稍后再试');
      var d = parseDateLocal(v.date), lunar = window.Solar.fromDate(d).getLunar();
      var yi = '', ji = '';
      try { yi = (lunar.getDayYi() || []).slice(0, 8).join(' · '); ji = (lunar.getDayJi() || []).slice(0, 8).join(' · '); } catch (e) {}
      var jq = '';
      try { jq = lunar.getJieQi() || ''; } catch (e) {}
      return '<div class="big">农历' + esc(lunar.getMonthInChinese()) + '月' + esc(lunar.getDayInChinese()) + '</div><div class="grid">' +
        [['公历', v.date], ['干支', lunar.getYearInGanZhi() + '年'], ['生肖', lunar.getYearShengXiao()], ['节气', jq || '—'], ['宜', yi || '—'], ['忌', ji || '—']].map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b>' + esc(x[1]) + '</b></div>'; }).join('') + '</div><div class="tc-note">农历算法由本地 lunar-javascript 计算，宜忌为传统黄历参考。</div>';
    }
  }));

  function diffYmd(from, to) {
    var y = to.getFullYear() - from.getFullYear(), m = to.getMonth() - from.getMonth(), d = to.getDate() - from.getDate();
    if (d < 0) { m--; d += new Date(to.getFullYear(), to.getMonth(), 0).getDate(); }
    if (m < 0) { y--; m += 12; }
    return { y: y, m: m, d: d };
  }
  reg('age-reminder', formTool({
    fields: [field('出生日期', 'birth', 'date', '1996-03-12'), field('目标日期', 'target', 'date', dateStr(new Date())), field('纪念日 MM-DD（可选）', 'anniv', 'text', '')],
    grid: 'three', action: '计算', example: { birth: '1996-03-12', target: dateStr(new Date()), anniv: '10-01' },
    run: function (v) {
      var b = parseDateLocal(v.birth), t = parseDateLocal(v.target);
      if (b > t) throw new Error('出生日期不能晚于目标日期');
      var age = diffYmd(b, t), totalDays = Math.floor((t - b) / 86400000);
      var next = new Date(t.getFullYear(), b.getMonth(), b.getDate());
      if (next < t) next.setFullYear(next.getFullYear() + 1);
      var toBirthday = Math.ceil((next - t) / 86400000);
      var ann = '';
      if (/^\d{2}-\d{2}$/.test(String(v.anniv || '').trim())) {
        var mm = +v.anniv.slice(0, 2), dd = +v.anniv.slice(3), ad = new Date(t.getFullYear(), mm - 1, dd);
        if (isNaN(ad.getTime())) throw new Error('纪念日格式应为 MM-DD');
        if (ad < t) ad.setFullYear(ad.getFullYear() + 1);
        ann = '<div class="kv"><small>纪念日 ' + esc(v.anniv) + '</small><b>' + Math.ceil((ad - t) / 86400000) + ' 天后</b></div>';
      }
      return '<div class="big">' + age.y + ' 岁 ' + age.m + ' 个月 ' + age.d + ' 天</div><div class="grid">' +
        [['出生日期', v.birth], ['总天数', totalDays.toLocaleString() + ' 天'], ['下次生日', dateStr(next)], ['生日倒数', toBirthday + ' 天']].map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b>' + x[1] + '</b></div>'; }).join('') + ann + '</div>';
    }
  }));

  /* ================= 图片与 PDF ================= */
  function dropZone(id, accept, multiple, label, sub) {
    return '<label class="tc-drop" id="' + id + '" for="' + id + 'File"><b>' + esc(label) + '</b>' + esc(sub || '点击选择，或把文件拖到这里') + '<input id="' + id + 'File" type="file" accept="' + esc(accept || '') + '"' + (multiple ? ' multiple' : '') + '></label><div class="tc-files" id="' + id + 'List"></div>';
  }
  function bindDrop(zoneId, cb) {
    var zone = $(zoneId), input = $(zoneId + 'File'), list = $(zoneId + 'List');
    if (!zone || !input) return;
    function take(files) {
      files = Array.prototype.slice.call(files || []);
      if (!files.length) return;
      list.innerHTML = files.map(function (f) { return '<div class="tc-file"><b>' + esc(f.name) + '</b><span>' + fmtBytes(f.size) + '</span></div>'; }).join('');
      cb(files);
    }
    zone.addEventListener('dragover', function (e) { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', function () { zone.classList.remove('over'); });
    zone.addEventListener('drop', function (e) { e.preventDefault(); zone.classList.remove('over'); take(e.dataTransfer.files); });
    input.addEventListener('change', function () { take(input.files); });
  }
  function canvasBlob(c, type, q) {
    return new Promise(function (resolve, reject) {
      c.toBlob(function (b) { b ? resolve(b) : reject(new Error('导出图片失败')); }, type, q);
    });
  }
  function fitCanvas(img, maxW, maxH) {
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    var scale = Math.min(1, maxW / w, maxH / h);
    var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
    var x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  IMPL['image-compress'] = {
    render: function () {
      return {
        body: '<div class="tc-imgside"><div>' + dropZone('icDrop', 'image/*', false, '选择图片', '支持 JPG / PNG / WebP / GIF 首帧') +
          '<div class="tc-preview" id="icPrev" style="margin-top:10px"><span class="tc-mini">图片预览</span></div></div>' +
          '<div class="tc-imgops"><div class="row2">' + field('最大宽 px', 'maxW', 'number', '1600') + field('最大高 px', 'maxH', 'number', '1600') + '</div>' +
          field('输出格式', 'format', 'select', 'image/jpeg', [['image/jpeg', 'JPEG'], ['image/png', 'PNG'], ['image/webp', 'WebP']]) +
          field('画质 0.1–0.95', 'quality', 'number', '0.82') + field('目标大小 KB（可选）', 'target', 'number', '') +
          '<div class="tc-result" id="tcResult"><span class="tc-mini">选择图片后自动压缩</span></div><div class="tc-note">全程 Canvas 本机处理；GIF 只处理首帧。</div></div></div>',
        foot: '<div class="left"><button class="btn" data-act="download">下载结果</button></div><div class="right"><button class="btn pri big" data-act="run">压缩并转换</button></div>'
      };
    },
    mount: function (root, foot) {
      var file = null, result = null, name = 'image';
      function renderOut(b, c, extra) {
        result = b; name = (file ? file.name.replace(/\.[^.]+$/, '') : 'image');
        root.querySelector('#icPrev').innerHTML = '<img alt="预览" src="' + URL.createObjectURL(b) + '">';
        setResult('<div class="big">' + fmtBytes(b.size) + '</div><div class="grid"><div class="kv"><small>尺寸</small><b>' + c.width + ' × ' + c.height + '</b></div><div class="kv"><small>格式</small><b>' + esc(b.type || 'image') + '</b></div><div class="kv"><small>原始大小</small><b>' + fmtBytes(file.size) + '</b></div></div>' + (extra || ''));
      }
      async function run() {
        if (!file) { setResult('请先选择图片', true); return; }
        var v = vals(root), fmt = v.format, q = Math.max(.1, Math.min(.95, num(v.quality, .82))), target = num(v.target, 0);
        var o = await loadImg(file);
        var c = fitCanvas(o.img, Math.max(1, num(v.maxW, 1600)), Math.max(1, num(v.maxH, 1600)));
        revoke(o);
        var b = await canvasBlob(c, fmt, fmt === 'image/png' ? undefined : q);
        if (target > 0 && fmt !== 'image/png') {
          var lo = .15, hi = q, best = b;
          for (var i = 0; i < 6 && best.size > target * 1024; i++) {
            var mid = (lo + hi) / 2;
            var tb = await canvasBlob(c, fmt, mid);
            if (tb.size <= target * 1024) { best = tb; lo = mid; } else hi = mid;
          }
          b = best;
        }
        renderOut(b, c, target > 0 ? '<div class="tc-note ' + (b.size > target * 1024 ? '' : 'green') + '">目标 ' + target + ' KB，实际 ' + fmtBytes(b.size) + '</div>' : '');
      }
      bindDrop('icDrop', function (files) { file = files[0]; run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); });
      foot.querySelector('[data-act="run"]').onclick = function () { run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); };
      foot.querySelector('[data-act="download"]').onclick = function () {
        if (!result) return toast('还没有结果');
        var ext = result.type === 'image/png' ? '.png' : result.type === 'image/webp' ? '.webp' : '.jpg';
        downloadBlob(result, safeName(name) + '-compressed' + ext);
      };
      Array.prototype.forEach.call(root.querySelectorAll('[data-field]'), function (el) { el.onchange = function () { if (file) run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); }; });
    }
  };

  IMPL['image-edit'] = {
    render: function () {
      return {
        body: '<div class="tc-imgside"><div>' + dropZone('ieDrop', 'image/*', true, '选择一张或多张图片', '拼接模式可一次选多张') + '<div class="tc-preview" id="iePrev" style="margin-top:10px"><span class="tc-mini">图片预览</span></div></div>' +
          '<div class="tc-imgops">' + field('处理模式', 'mode', 'select', 'crop', [['crop', '裁剪'], ['rotate', '旋转 / 翻转'], ['splice', '多图拼接'], ['round', '圆角'], ['mosaic', '马赛克']]) +
          '<div class="row2">' + field('裁剪 X %', 'cx', 'number', '0') + field('裁剪 Y %', 'cy', 'number', '0') + '</div><div class="row2">' + field('裁剪宽 %', 'cw', 'number', '100') + field('裁剪高 %', 'ch', 'number', '100') + '</div>' +
          '<div class="row2">' + field('旋转角度', 'angle', 'number', '90') + field('圆角 px', 'radius', 'number', '24') + '</div>' +
          field('翻转', 'flip', 'select', 'none', [['none', '不翻转'], ['h', '水平'], ['v', '垂直'], ['both', '水平+垂直']]) +
          '<div class="row2">' + field('拼接方向', 'dir', 'select', 'h', [['h', '横向'], ['v', '纵向']]) + field('拼接间距 px', 'gap', 'number', '0') + '</div>' +
          '<div class="row2">' + field('马赛克块 px', 'block', 'number', '12') + field('马赛克区域宽 %', 'mw', 'number', '100') + '</div>' +
          '<div class="tc-result" id="tcResult"><span class="tc-mini">选择图片后处理</span></div></div></div>',
        foot: '<div class="left"><button class="btn" data-act="download">下载结果</button></div><div class="right"><button class="btn pri big" data-act="run">处理图片</button></div>'
      };
    },
    mount: function (root, foot) {
      var files = [], result = null, baseName = 'image';
      function drawRounded(c, r) {
        var x = c.getContext('2d'), rr = Math.min(r, c.width / 2, c.height / 2);
        x.globalCompositeOperation = 'destination-in';
        x.beginPath(); x.moveTo(rr, 0); x.arcTo(c.width, 0, c.width, c.height, rr); x.arcTo(c.width, c.height, 0, c.height, rr); x.arcTo(0, c.height, 0, 0, rr); x.arcTo(0, 0, c.width, 0, rr); x.fill();
      }
      async function run() {
        if (!files.length) throw new Error('请先选择图片');
        var v = vals(root), mode = v.mode, out;
        if (mode === 'splice') {
          var imgs = await Promise.all(files.map(loadImg)), gap = num(v.gap, 0), dir = v.dir;
          var sumW = imgs.reduce(function (a, o) { return a + o.img.naturalWidth; }, 0) + gap * (imgs.length - 1);
          var sumH = imgs.reduce(function (a, o) { return a + o.img.naturalHeight; }, 0) + gap * (imgs.length - 1);
          var rawW = dir === 'h' ? sumW : Math.max.apply(null, imgs.map(function (o) { return o.img.naturalWidth; }));
          var rawH = dir === 'v' ? sumH : Math.max.apply(null, imgs.map(function (o) { return o.img.naturalHeight; }));
          var scale = Math.min(1, 2400 / Math.max(rawW, rawH));
          var c = document.createElement('canvas'); c.width = Math.round(rawW * scale); c.height = Math.round(rawH * scale);
          var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          var pos = 0;
          imgs.forEach(function (o) {
            var w = o.img.naturalWidth * scale, h = o.img.naturalHeight * scale;
            ctx.drawImage(o.img, dir === 'h' ? pos : 0, dir === 'v' ? pos : 0, w, h);
            pos += (dir === 'h' ? w : h) + gap * scale;
          });
          imgs.forEach(revoke);
          out = c; baseName = 'spliced';
        } else {
          var o = await loadImg(files[0]); baseName = files[0].name.replace(/\.[^.]+$/, '');
          var src = o.img, w0 = src.naturalWidth, h0 = src.naturalHeight;
          if (mode === 'crop') {
            var cw = Math.max(1, Math.round(w0 * Math.min(100, num(v.cw, 100)) / 100)), chh = Math.max(1, Math.round(h0 * Math.min(100, num(v.ch, 100)) / 100));
            var cx = Math.round(w0 * Math.min(100, Math.max(0, num(v.cx, 0))) / 100), cy = Math.round(h0 * Math.min(100, Math.max(0, num(v.cy, 0))) / 100);
            cw = Math.min(cw, w0 - cx); chh = Math.min(chh, h0 - cy);
            var c1 = document.createElement('canvas'); c1.width = cw; c1.height = chh; c1.getContext('2d').drawImage(src, cx, cy, cw, chh, 0, 0, cw, chh); out = c1;
          } else if (mode === 'rotate') {
            var ang = ((num(v.angle, 90) % 360) + 360) % 360, flip = v.flip;
            var rad = ang * Math.PI / 180, cw2 = Math.abs(Math.cos(rad)) * w0 + Math.abs(Math.sin(rad)) * h0, ch2 = Math.abs(Math.sin(rad)) * w0 + Math.abs(Math.cos(rad)) * h0;
            var c2 = document.createElement('canvas'); c2.width = Math.round(cw2); c2.height = Math.round(ch2);
            var x2 = c2.getContext('2d'); x2.translate(c2.width / 2, c2.height / 2); x2.rotate(rad);
            x2.scale(flip === 'h' || flip === 'both' ? -1 : 1, flip === 'v' || flip === 'both' ? -1 : 1);
            x2.drawImage(src, -w0 / 2, -h0 / 2); out = c2;
          } else if (mode === 'round') {
            var c3 = document.createElement('canvas'); c3.width = w0; c3.height = h0; var x3 = c3.getContext('2d'); x3.drawImage(src, 0, 0); drawRounded(c3, num(v.radius, 24)); out = c3;
          } else {
            var c4 = document.createElement('canvas'); c4.width = w0; c4.height = h0; var x4 = c4.getContext('2d'); x4.drawImage(src, 0, 0);
            var mx = Math.round(w0 * num(v.cx, 0) / 100), my = Math.round(h0 * num(v.cy, 0) / 100), mw = Math.round(w0 * num(v.mw, 100) / 100), mh = h0 - my;
            var block = Math.max(2, Math.round(num(v.block, 12))), small = document.createElement('canvas'); small.width = Math.max(1, Math.round(mw / block)); small.height = Math.max(1, Math.round(mh / block));
            small.getContext('2d').drawImage(c4, mx, my, mw, mh, 0, 0, small.width, small.height);
            x4.imageSmoothingEnabled = false; x4.drawImage(small, 0, 0, small.width, small.height, mx, my, mw, mh); out = c4;
          }
          revoke(o);
        }
        var blob = await canvasBlob(out, 'image/png'); result = blob;
        root.querySelector('#iePrev').innerHTML = '<img alt="预览" src="' + URL.createObjectURL(blob) + '">';
        setResult('<div class="big">' + out.width + ' × ' + out.height + '</div><div class="grid"><div class="kv"><small>输出大小</small><b>' + fmtBytes(blob.size) + '</b></div><div class="kv"><small>处理模式</small><b>' + esc(mode) + '</b></div><div class="kv"><small>来源</small><b>' + files.length + ' 个文件</b></div></div>');
      }
      bindDrop('ieDrop', function (f) { files = f; run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); });
      foot.querySelector('[data-act="run"]').onclick = function () { run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); };
      foot.querySelector('[data-act="download"]').onclick = function () { if (result) downloadBlob(result, safeName(baseName) + '-edited.png'); else toast('还没有结果'); };
      Array.prototype.forEach.call(root.querySelectorAll('[data-field]'), function (el) { el.onchange = function () { if (files.length) run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); }; });
    }
  };

  IMPL['image-watermark'] = {
    render: function () {
      return {
        body: '<div class="tc-imgside"><div>' + dropZone('iwDrop', 'image/*', false, '选择图片', 'JPG / PNG / WebP') + '<div class="tc-preview" id="iwPrev" style="margin-top:10px"><span class="tc-mini">图片预览</span></div></div>' +
          '<div class="tc-imgops">' + field('水印文字', 'text', 'text', '日常小助手') + field('字号 px', 'size', 'number', '36') +
          field('颜色', 'color', 'text', '#2456C4') + field('透明度 0–1', 'opacity', 'number', '0.35') + field('旋转角度', 'angle', 'number', '-20') +
          field('位置', 'pos', 'select', 'tile', [['tile', '平铺'], ['br', '右下角'], ['center', '居中'], ['tl', '左上角']]) +
          '<div class="tc-field"><label>图片水印（可选）</label><input id="iwWm" type="file" accept="image/*" style="font-size:10.5px"></div>' +
          '<div class="tc-result" id="tcResult"><span class="tc-mini">加水印后显示结果</span></div></div></div>',
        foot: '<div class="left"><button class="btn" data-act="download">下载结果</button></div><div class="right"><button class="btn pri big" data-act="run">加水印</button></div>'
      };
    },
    mount: function (root, foot) {
      var file = null, result = null, wmImg = null, name = 'image';
      function drawTextWatermark(ctx, w, h) {
        var v = vals(root), text = v.text || '水印', size = Math.max(8, num(v.size, 36)), alpha = Math.max(0, Math.min(1, num(v.opacity, .35))), ang = num(v.angle, -20) * Math.PI / 180;
        ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = v.color || '#2456C4'; ctx.font = '600 ' + size + 'px "Microsoft YaHei",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        if (v.pos === 'tile') {
          ctx.rotate(ang);
          var gapX = size * (text.length * 1.2 + 2), gapY = size * 3.4;
          for (var y = -h; y < h * 2; y += gapY) for (var x = -w; x < w * 2; x += gapX) ctx.fillText(text, x, y);
        } else {
          ctx.translate(v.pos === 'br' ? w - size * 2 : v.pos === 'tl' ? size * 2 : w / 2, v.pos === 'br' ? h - size * 1.4 : v.pos === 'tl' ? size * 1.5 : h / 2);
          ctx.rotate(ang); ctx.fillText(text, 0, 0);
        }
        ctx.restore();
      }
      async function run() {
        if (!file) throw new Error('请先选择图片');
        var o = await loadImg(file), c = document.createElement('canvas'); c.width = o.img.naturalWidth; c.height = o.img.naturalHeight;
        var x = c.getContext('2d'); x.drawImage(o.img, 0, 0);
        if (wmImg) {
          var wi = await loadImg(wmImg), vv = vals(root), tw = Math.max(32, Math.min(c.width * .28, (wi.img.naturalWidth || c.width * .2))), th = tw * wi.img.naturalHeight / wi.img.naturalWidth;
          x.globalAlpha = Math.max(0, Math.min(1, num(vv.opacity, .35))); x.drawImage(wi.img, c.width - tw - 16, c.height - th - 16, tw, th); x.globalAlpha = 1; revoke(wi);
        }
        drawTextWatermark(x, c.width, c.height);
        var b = await canvasBlob(c, /\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg', .9);
        result = b; name = file.name.replace(/\.[^.]+$/, '');
        root.querySelector('#iwPrev').innerHTML = '<img alt="预览" src="' + URL.createObjectURL(b) + '">';
        setResult('<div class="big">' + c.width + ' × ' + c.height + '</div><div class="grid"><div class="kv"><small>输出大小</small><b>' + fmtBytes(b.size) + '</b></div><div class="kv"><small>水印位置</small><b>' + esc(vals(root).pos) + '</b></div><div class="kv"><small>来源</small><b>' + esc(file.name) + '</b></div></div>');
        revoke(o);
      }
      bindDrop('iwDrop', function (f) { file = f[0]; run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); });
      root.querySelector('#iwWm').onchange = function (e) { wmImg = e.target.files[0] || null; };
      foot.querySelector('[data-act="run"]').onclick = function () { run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); };
      foot.querySelector('[data-act="download"]').onclick = function () { if (result) downloadBlob(result, safeName(name) + '-watermark' + (/\.png$/i.test(file.name) ? '.png' : '.jpg')); else toast('还没有结果'); };
    }
  };

  var EXIF_TAGS = { 0x010F: 'Make', 0x0110: 'Model', 0x0112: 'Orientation', 0x0131: 'Software', 0x0132: 'DateTime', 0x9003: 'DateTimeOriginal', 0xA002: 'PixelXDimension', 0xA003: 'PixelYDimension' };
  function parseExif(buf) {
    var out = {}, u8 = new Uint8Array(buf);
    if (!u8.length || u8[0] !== 0xFF || u8[1] !== 0xD8) return out;
    var off = 2;
    while (off < u8.length - 4) {
      if (u8[off] !== 0xFF) { off++; continue; }
      var marker = u8[off + 1], len = (u8[off + 2] << 8) + u8[off + 3];
      if (marker === 0xE1 && len > 8) {
        var start = off + 4, tiff = start + 6, little = u8[tiff] === 0x49;
        function u16(p) { return little ? (u8[p] | u8[p + 1] << 8) : (u8[p] << 8 | u8[p + 1]); }
        function u32(p) { return little ? (u8[p] | u8[p + 1] << 8 | u8[p + 2] << 16 | u8[p + 3] << 24) >>> 0 : (u8[p] << 24 | u8[p + 1] << 16 | u8[p + 2] << 8 | u8[p + 3]) >>> 0; }
        var ifd0 = tiff + u32(tiff + 4), count = u16(ifd0);
        for (var i = 0; i < count; i++) {
          var e = ifd0 + 2 + i * 12, tag = u16(e), type = u16(e + 2), n = u32(e + 4), val = e + 8;
          if (EXIF_TAGS[tag]) {
            if (type === 2) {
              var vo = n > 4 ? tiff + u32(val) : val, s = '';
              for (var k = 0; k < n; k++) s += String.fromCharCode(u8[vo + k]);
              out[EXIF_TAGS[tag]] = s.replace(/\0/g, '');
            } else if (type === 3) out[EXIF_TAGS[tag]] = u16(val);
          }
          if (tag === 0x8825 && u32(val)) {
            var gpsIfd = tiff + u32(val), gc = u16(gpsIfd);
            for (var j = 0; j < gc; j++) {
              var ge = gpsIfd + 2 + j * 12, gt = u16(ge), gtype = u16(ge + 2), gn = u32(ge + 4), gv = ge + 8;
              if (gtype === 2) { var gvo = gn > 4 ? tiff + u32(gv) : gv, gs = ''; for (var q = 0; q < gn; q++) gs += String.fromCharCode(u8[gvo + q]); out['GPS' + gt] = gs; }
            }
          }
        }
        break;
      }
      if (marker === 0xDA) break;
      off += 2 + len;
    }
    return out;
  }
  IMPL['image-privacy'] = {
    render: function () {
      return {
        body: '<div class="tc-imgside"><div>' + dropZone('ipDrop', 'image/*', false, '选择图片', '读取 EXIF 并清除元数据') + '<div class="tc-preview" id="ipPrev" style="margin-top:10px"><span class="tc-mini">图片预览</span></div></div>' +
          '<div class="tc-imgops"><div class="tc-result" id="tcResult" style="margin-top:0"><span class="tc-mini">选择图片后读取信息</span></div><div class="tc-note">清除方式：重新编码为图片像素，不保留 EXIF、GPS、设备与拍摄时间。</div><div class="tc-result" id="ipOut" style="display:none"></div></div></div>',
        foot: '<div class="left"><button class="btn" data-act="clear">清除并导出</button><button class="btn" data-act="download" style="display:none">下载已清理图片</button></div><div class="right"><button class="btn pri big" data-act="run">读取信息</button></div>'
      };
    },
    mount: function (root, foot) {
      var file = null, cleared = null, name = 'image';
      async function inspect() {
        if (!file) throw new Error('请先选择图片');
        var exif = parseExif(await readFile(file, 'array'));
        var rows = [['文件名', file.name], ['大小', fmtBytes(file.size)], ['类型', file.type || '未知']];
        Object.keys(exif).forEach(function (k) { rows.push([k, String(exif[k])]); });
        setResult(table(rows) + '<div class="tc-note ' + (Object.keys(exif).length ? '' : 'green') + '">' + (Object.keys(exif).length ? '检测到 ' + Object.keys(exif).length + ' 项元数据。' : '未检测到可读 EXIF 元数据。') + '</div>');
        var o = await loadImg(file); root.querySelector('#ipPrev').innerHTML = '<img alt="预览" src="' + o.url + '">'; revoke(o);
      }
      async function clearIt() {
        if (!file) throw new Error('请先选择图片');
        var o = await loadImg(file), c = document.createElement('canvas'); c.width = o.img.naturalWidth; c.height = o.img.naturalHeight; c.getContext('2d').drawImage(o.img, 0, 0);
        var b = await canvasBlob(c, /\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg', .92); cleared = b; name = file.name.replace(/\.[^.]+$/, '');
        root.querySelector('#ipOut').style.display = '';
        root.querySelector('#ipOut').innerHTML = '<div class="big">已清除元数据</div><div class="grid"><div class="kv"><small>新文件</small><b>' + fmtBytes(b.size) + '</b></div><div class="kv"><small>尺寸</small><b>' + c.width + ' × ' + c.height + '</b></div><div class="kv"><small>EXIF / GPS</small><b>已移除</b></div></div>';
        foot.querySelector('[data-act="download"]').style.display = '';
        revoke(o);
      }
      bindDrop('ipDrop', function (f) { file = f[0]; inspect().catch(function (e) { setResult('错误：' + esc(e.message), true); }); });
      foot.querySelector('[data-act="run"]').onclick = function () { inspect().catch(function (e) { setResult('错误：' + esc(e.message), true); }); };
      foot.querySelector('[data-act="clear"]').onclick = function () { clearIt().catch(function (e) { setResult('错误：' + esc(e.message), true); }); };
      foot.querySelector('[data-act="download"]').onclick = function () { if (cleared) downloadBlob(cleared, safeName(name) + '-clean' + (/\.png$/i.test(file.name) ? '.png' : '.jpg')); };
    }
  };

  IMPL['qr-barcode'] = {
    render: function () {
      return {
        body: '<div class="tc-tabs"><button class="tc-tab on" data-qtab="gen">生成</button><button class="tc-tab" data-qtab="decode">解码</button></div>' +
          '<div id="qbGen"><div class="tc-formgrid three">' + field('类型', 'type', 'select', 'qr', [['qr', '二维码'], ['code128', 'Code 128'], ['ean13', 'EAN-13']]) +
          field('尺寸 px', 'size', 'number', '320') + field('内容', 'content', 'textarea', 'https://example.com') + '</div>' +
          '<div class="tc-controls"><label><input type="checkbox" data-param="batch"> 批量（内容每行一个，打包 ZIP）</label></div>' +
          '<div class="tc-preview" id="qbPrev" style="margin-top:10px;min-height:280px"><span class="tc-mini">生成结果</span></div></div>' +
          '<div id="qbDecode" style="display:none"><div class="tc-imgside"><div>' + dropZone('qdDrop', 'image/*', false, '选择二维码图片', 'PNG / JPG / 截图') + '</div><div><div class="tc-result" id="tcResult"><span class="tc-mini">解码结果</span></div></div></div></div>',
        foot: '<div class="left"><button class="btn" data-act="download">下载</button><button class="btn" data-act="batchzip" style="display:none">下载 ZIP</button></div><div class="right"><button class="btn pri big" data-act="run">生成</button></div>'
      };
    },
    mount: function (root, foot) {
      var tab = 'gen', resultBlob = null, zipBlob = null, fileName = 'qrcode.png', decodeImg = null;
      function showTab(t) {
        tab = t; Array.prototype.forEach.call(root.querySelectorAll('[data-qtab]'), function (b) { b.classList.toggle('on', b.getAttribute('data-qtab') === t); });
        root.querySelector('#qbGen').style.display = t === 'gen' ? '' : 'none'; root.querySelector('#qbDecode').style.display = t === 'decode' ? '' : 'none';
        foot.querySelector('[data-act="run"]').textContent = t === 'gen' ? '生成' : '解码';
        foot.querySelector('[data-act="download"]').style.display = t === 'gen' ? '' : 'none';
      }
      function drawOne(container, text, type, size) {
        var box = document.createElement('div'); box.style.cssText = 'display:inline-flex;flex-direction:column;align-items:center;gap:5px;margin:8px;padding:8px;background:#fff;border:1px solid #E8EEF7;border-radius:8px';
        container.appendChild(box);
        if (type === 'qr') {
          return loadLib('qrcode').then(function () {
            new QRCode(box, { text: text, width: size, height: size, correctLevel: QRCode.CorrectLevel.M });
            var cv = box.querySelector('canvas') || box.querySelector('img');
            if (!cv) throw new Error('二维码生成失败');
            var label = document.createElement('small'); label.textContent = text.length > 28 ? text.slice(0, 28) + '…' : text; box.appendChild(label);
            return cv;
          });
        }
        return loadLib('barcode').then(function () {
          var cv = document.createElement('canvas'); box.appendChild(cv);
          if (type === 'ean13' && !/^\d{12,13}$/.test(text)) throw new Error('EAN-13 需要 12 或 13 位数字');
          JsBarcode(cv, text, { format: type === 'ean13' ? 'EAN13' : 'CODE128', width: 2, height: 80, displayValue: true, margin: 8 });
          return cv;
        });
      }
      async function generate() {
        var v = vals(root), content = String(v.content || '').trim(), type = v.type, size = Math.max(80, Math.min(1000, num(v.size, 320))), batch = checked(root, 'batch');
        if (!content) throw new Error('请输入内容');
        root.querySelector('#qbPrev').innerHTML = '';
        resultBlob = null; zipBlob = null; foot.querySelector('[data-act="batchzip"]').style.display = 'none';
        if (batch) {
          var lines = content.split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
          if (lines.length > 30) throw new Error('一次最多生成 30 个，避免卡顿');
          if (type === 'qr') await loadLib('qrcode'); else await loadLib('barcode');
          await loadLib('jszip');
          var zip = new JSZip();
          for (var i = 0; i < lines.length; i++) {
            var cv = await drawOne(root.querySelector('#qbPrev'), lines[i], type, Math.min(size, 260));
            var blob = await canvasBlob(cv, 'image/png');
            zip.file((type === 'qr' ? 'qrcode-' : 'barcode-') + (i + 1) + '.png', blob);
          }
          zipBlob = await zip.generateAsync({ type: 'blob' });
          foot.querySelector('[data-act="batchzip"]').style.display = '';
          setResult('<div class="big">' + lines.length + ' 个已生成</div><div class="tc-note">点「下载 ZIP」保存全部图片。</div>');
        } else {
          if (type === 'qr') await loadLib('qrcode'); else await loadLib('barcode');
          var c = await drawOne(root.querySelector('#qbPrev'), content, type, size);
          resultBlob = await canvasBlob(c, 'image/png');
          fileName = (type === 'qr' ? 'qrcode' : 'barcode') + '.png';
          setResult('<div class="big">已生成</div><div class="tc-note">尺寸 ' + c.width + ' × ' + c.height + '，点「下载」保存 PNG。</div>');
        }
      }
      async function decode() {
        if (!decodeImg) throw new Error('请先选择二维码图片');
        await loadLib('jsqr');
        var o = await loadImg(decodeImg), c = document.createElement('canvas'); c.width = o.img.naturalWidth; c.height = o.img.naturalHeight;
        var x = c.getContext('2d'); x.drawImage(o.img, 0, 0);
        var data = x.getImageData(0, 0, c.width, c.height);
        var code = window.jsQR(data.data, c.width, c.height);
        revoke(o);
        if (!code) throw new Error('没有识别到二维码；请保证图片清晰、二维码完整');
        setResult('<div class="big" style="word-break:break-all">' + esc(code.data) + '</div><div class="tc-note green">识别成功 · ' + c.width + ' × ' + c.height + '</div>');
      }
      Array.prototype.forEach.call(root.querySelectorAll('[data-qtab]'), function (b) { b.onclick = function () { showTab(b.getAttribute('data-qtab')); }; });
      bindDrop('qdDrop', function (f) { decodeImg = f[0]; foot.querySelector('[data-act="run"]').click(); });
      foot.querySelector('[data-act="run"]').onclick = function () {
        (tab === 'gen' ? generate() : decode()).catch(function (e) { toast(e.message); setResult('错误：' + esc(e.message), true); });
      };
      foot.querySelector('[data-act="download"]').onclick = function () { if (resultBlob) downloadBlob(resultBlob, fileName); else toast('还没有结果'); };
      foot.querySelector('[data-act="batchzip"]').onclick = function () { if (zipBlob) downloadBlob(zipBlob, 'barcodes.zip'); };
    }
  };

  function parseRanges(s, max) {
    if (!String(s || '').trim()) return Array.from({ length: max }, function (_, i) { return i; });
    var out = [];
    String(s).split(',').forEach(function (part) {
      part = part.trim(); if (!part) return;
      var m = /^(\d+)\s*-\s*(\d+)$/.exec(part);
      if (m) { for (var i = parseInt(m[1], 10); i <= parseInt(m[2], 10); i++) if (i >= 1 && i <= max) out.push(i - 1); }
      else { var n = parseInt(part, 10); if (n >= 1 && n <= max) out.push(n - 1); }
    });
    return out.filter(function (v, i, a) { return a.indexOf(v) === i; });
  }
  IMPL['pdf-tools'] = {
    render: function () {
      return {
        body: dropZone('ptDrop', 'application/pdf,.pdf', true, '选择一个或多个 PDF', '合并模式可一次选多个') +
          '<div class="tc-formgrid three" style="margin-top:10px">' + field('操作', 'mode', 'select', 'merge', [['merge', '合并'], ['split', '拆分每页'], ['extract', '提取页码'], ['rotate', '旋转'], ['reorder', '重排'], ['watermark', '加文字水印'], ['png', '转 PNG']]) +
          field('页码范围', 'range', 'text', '1-3,5') + field('旋转角度', 'angle', 'select', '90', [['90', '90°'], ['180', '180°'], ['270', '270°']]) + '</div>' +
          '<div class="tc-formgrid three">' + field('重排顺序', 'order', 'text', '3,1,2') + field('水印文字', 'text', 'text', '内部资料') + field('水印透明度', 'opacity', 'number', '0.25') + '</div>' +
          '<div class="tc-result" id="tcResult"><span class="tc-mini">选择 PDF 后处理</span></div><div class="tc-note">PDF 合并 / 拆分 / 旋转 / 水印由本地 pdf-lib 处理；转 PNG 使用本地 pdf.js。不上传文件。</div>',
        foot: '<div class="left"><button class="btn" data-act="download">下载结果</button></div><div class="right"><button class="btn pri big" data-act="run">处理 PDF</button></div>'
      };
    },
    mount: function (root, foot) {
      var files = [], result = null, resultName = 'output.pdf';
      async function run() {
        if (!files.length) throw new Error('请先选择 PDF');
        await loadLib('pdf');
        var mode = vals(root).mode, range = vals(root).range, angle = parseInt(vals(root).angle, 10);
        if (mode === 'merge') {
          var out = await PDFLib.PDFDocument.create(), total = 0;
          for (var i = 0; i < files.length; i++) {
            var src = await PDFLib.PDFDocument.load(await readFile(files[i], 'array'), { updateMetadata: false });
            var pages = await out.copyPages(src, src.getPageIndices()); pages.forEach(function (p) { out.addPage(p); }); total += pages.length;
          }
          out.setTitle('合并 PDF'); out.setProducer('日常小助手 · 工具中心');
          result = new Blob([await out.save({ useObjectStreams: true })], { type: 'application/pdf' }); resultName = 'merged.pdf';
          setResult('<div class="big">已合并 ' + total + ' 页</div><div class="tc-note">输出 ' + fmtBytes(result.size) + ' · 点「下载结果」保存。</div>');
          return;
        }
        if (mode === 'png') {
          await loadLib('pdfjs'); await loadLib('jszip'); var zip = new JSZip();
          for (var f = 0; f < files.length; f++) {
            var pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await readFile(files[f], 'array')) }).promise;
            var pgs = parseRanges(range, pdf.numPages);
            for (var p = 0; p < pgs.length; p++) {
              var page = await pdf.getPage(pgs[p] + 1), vp = page.getViewport({ scale: 2 });
              var cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
              await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
              zip.file(safeName(files[f].name.replace(/\.pdf$/i, '')) + '-p' + (pgs[p] + 1) + '.png', await canvasBlob(cv, 'image/png'));
            }
          }
          result = await zip.generateAsync({ type: 'blob' }); resultName = 'pdf-png.zip';
          setResult('<div class="big">已转换为 PNG</div><div class="tc-note">打包 ' + fmtBytes(result.size) + '，点「下载结果」保存 ZIP。</div>');
          return;
        }
        var src2 = await PDFLib.PDFDocument.load(await readFile(files[0], 'array'), { updateMetadata: false });
        var max = src2.getPageCount(), selected = parseRanges(range, max);
        if (mode === 'split') {
          await loadLib('jszip'); var z = new JSZip();
          for (var s = 0; s < selected.length; s++) {
            var d = await PDFLib.PDFDocument.create(); var ps = await d.copyPages(src2, [selected[s]]); d.addPage(ps[0]);
            z.file('page-' + (selected[s] + 1) + '.pdf', await d.save({ useObjectStreams: true }));
          }
          result = await z.generateAsync({ type: 'blob' }); resultName = 'pdf-pages.zip';
          setResult('<div class="big">已拆分 ' + selected.length + ' 页</div><div class="tc-note">点「下载结果」保存 ZIP。</div>');
          return;
        }
        if (mode === 'extract') {
          var ex = await PDFLib.PDFDocument.create(); var eps = await ex.copyPages(src2, selected); eps.forEach(function (p) { ex.addPage(p); });
          result = new Blob([await ex.save({ useObjectStreams: true })], { type: 'application/pdf' }); resultName = 'extracted.pdf';
          setResult('<div class="big">已提取 ' + selected.length + ' 页</div><div class="tc-note">输出 ' + fmtBytes(result.size) + '。</div>');
          return;
        }
        if (mode === 'rotate') {
          src2.getPages().forEach(function (p, i) { if (selected.indexOf(i) >= 0) p.setRotation(PDFLib.degrees(((p.getRotation().angle + angle) % 360 + 360) % 360)); });
          result = new Blob([await src2.save({ useObjectStreams: true })], { type: 'application/pdf' }); resultName = 'rotated.pdf';
          setResult('<div class="big">已旋转 ' + selected.length + ' 页</div><div class="tc-note">输出 ' + fmtBytes(result.size) + '。</div>');
          return;
        }
        if (mode === 'reorder') {
          var order = String(vals(root).order || '').split(',').map(function (x) { return parseInt(x, 10) - 1; }).filter(function (x) { return x >= 0 && x < max; });
          if (!order.length) throw new Error('重排顺序应为页码，如 3,1,2');
          var ro = await PDFLib.PDFDocument.create(); var rps = await ro.copyPages(src2, order); rps.forEach(function (p) { ro.addPage(p); });
          result = new Blob([await ro.save({ useObjectStreams: true })], { type: 'application/pdf' }); resultName = 'reordered.pdf';
          setResult('<div class="big">已重排 ' + order.length + ' 页</div><div class="tc-note">输出 ' + fmtBytes(result.size) + '。</div>');
          return;
        }
        if (mode === 'watermark') {
          var text = vals(root).text || '内部资料', op = Math.max(.05, Math.min(1, num(vals(root).opacity, .25)));
          var wc = document.createElement('canvas'), wx = wc.getContext('2d'), fs = 64;
          wx.font = '600 ' + fs + 'px "Microsoft YaHei","PingFang SC",sans-serif';
          var tw = Math.ceil(wx.measureText(text).width) + 32;
          if (tw > 2400) { fs = Math.floor(fs * 2400 / tw); wx.font = '600 ' + fs + 'px "Microsoft YaHei","PingFang SC",sans-serif'; tw = Math.ceil(wx.measureText(text).width) + 32; }
          wc.width = Math.max(32, tw); wc.height = fs + 28; wx.font = '600 ' + fs + 'px "Microsoft YaHei","PingFang SC",sans-serif'; wx.fillStyle = '#2456C4'; wx.textBaseline = 'middle'; wx.fillText(text, 16, wc.height / 2);
          var wimg = await src2.embedPng(await (await canvasBlob(wc, 'image/png')).arrayBuffer());
          src2.getPages().forEach(function (p, i) {
            if (selected.indexOf(i) < 0) return;
            var w = p.getWidth(), h = p.getHeight(), dw = Math.min(w * .62, wimg.width), dh = dw * wimg.height / wimg.width;
            p.drawImage(wimg, { x: w * .08, y: h * .42, width: dw, height: dh, opacity: op, rotate: PDFLib.degrees(22) });
          });
          result = new Blob([await src2.save({ useObjectStreams: true })], { type: 'application/pdf' }); resultName = 'watermarked.pdf';
          setResult('<div class="big">已加水印</div><div class="tc-note">水印以本地透明图片绘制，支持中文，不嵌入额外字体；输出 ' + fmtBytes(result.size) + '。</div>');
          return;
        }
      }
      bindDrop('ptDrop', function (f) { files = f; });
      foot.querySelector('[data-act="run"]').onclick = function () { run().catch(function (e) { setResult('错误：' + esc(e.message), true); toast(e.message); }); };
      foot.querySelector('[data-act="download"]').onclick = function () { if (result) downloadBlob(result, resultName); else toast('还没有结果'); };
    }
  };

  IMPL['image-rename'] = {
    render: function () {
      return {
        body: dropZone('irDrop', 'image/*', true, '选择多张图片', '按前缀 + 序号重命名，打包 ZIP 下载') +
          '<div class="tc-formgrid three" style="margin-top:10px">' + field('命名模板', 'pattern', 'text', '图片_{n}') + field('起始序号', 'start', 'number', '1') + field('序号位数', 'digits', 'number', '3') + '</div>' +
          '<div class="tc-result" id="tcResult"><span class="tc-mini">选择图片后预览新文件名</span></div><div class="tc-note">浏览器不能直接改本地文件名，因此以 ZIP 打包输出；模板里的 {n} 会替换为序号。</div>',
        foot: '<div class="left"><button class="btn" data-act="download">下载 ZIP</button></div><div class="right"><button class="btn pri big" data-act="run">生成重命名包</button></div>'
      };
    },
    mount: function (root, foot) {
      var files = [], result = null;
      function names() {
        var v = vals(root), start = Math.round(num(v.start, 1)), digits = Math.max(1, Math.round(num(v.digits, 3))), pat = v.pattern || '图片_{n}';
        return files.map(function (f, i) {
          var n = String(start + i).padStart(digits, '0'), ext = (f.name.match(/\.[^.]+$/) || [''])[0];
          return (pat.replace(/\{n\}/g, n).replace(/[\\/:*?"<>|]+/g, '_') || 'image-' + n) + (pat.indexOf('.') >= 0 ? '' : ext);
        });
      }
      async function run() {
        if (!files.length) throw new Error('请先选择图片');
        await loadLib('jszip');
        var zip = new JSZip(), ns = names();
        files.forEach(function (f, i) { zip.file(ns[i], f); });
        result = await zip.generateAsync({ type: 'blob' });
        setResult('<div class="big">' + files.length + ' 个文件</div><div class="grid">' + ns.map(function (n, i) { return '<div class="kv"><small>' + esc(files[i].name) + '</small><b style="font-size:11px;word-break:break-all">' + esc(n) + '</b></div>'; }).join('') + '</div><div class="tc-note">ZIP 大小 ' + fmtBytes(result.size) + '</div>');
      }
      bindDrop('irDrop', function (f) { files = f; run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); });
      foot.querySelector('[data-act="run"]').onclick = function () { run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); };
      foot.querySelector('[data-act="download"]').onclick = function () { if (result) downloadBlob(result, 'renamed-images.zip'); else toast('还没有结果'); };
      Array.prototype.forEach.call(root.querySelectorAll('[data-field]'), function (el) { el.onchange = function () { if (files.length) run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); }; });
    }
  };

  /* ================= 编码与安全 ================= */
  function bytesToB64(bytes) {
    var s = '', chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(s);
  }
  function b64ToBytes(s) {
    s = String(s || '').replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function b64Text(s) { return bytesToB64(new TextEncoder().encode(String(s || ''))); }
  function b64DecodeText(s) { return new TextDecoder('utf-8', { fatal: false }).decode(b64ToBytes(s)); }
  IMPL['base64'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>方向 <select data-param="dir"><option value="enc">编码</option><option value="dec">解码</option></select></label><label><input type="checkbox" data-param="safe"> URL-safe（-_ 代替 +/）</label><label><input type="checkbox" data-param="prefix" checked> 文本按 UTF-8</label></div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>输入</span><span class="ops"><button data-act="clear">清空</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="输入文本或 Base64…"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>输出</span><span class="ops"><span id="tcOutMeta" class="ok"></span><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput"></pre></div></div></div>' +
          '<div class="tc-note">本机处理 · 不上传内容 · 文件编码支持任意格式</div>',
        foot: '<div class="left"><button class="btn" data-act="file">选择文件编码</button><button class="btn" data-act="dl">下载解码文件</button></div><div class="right"><button class="btn pri big" data-act="run">执行</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput'), lastBinary = null;
      function run() {
        try {
          var dir = param(root, 'dir', 'enc'), safe = checked(root, 'safe'), text = input.value;
          var res = dir === 'enc' ? b64Text(text) : b64DecodeText(text);
          if (safe) res = res.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
          out.textContent = res; out.classList.remove('err');
          root.querySelector('#tcOutMeta').textContent = res.length + ' 字符';
          if (dir === 'dec') lastBinary = b64ToBytes(text); else lastBinary = null;
        } catch (e) { out.textContent = '错误：' + e.message; out.classList.add('err'); }
      }
      root.querySelector('[data-field="dir"]');
      foot.querySelector('[data-act="run"]').onclick = run;
      root.querySelector('[data-act="copy"]').onclick = function () { copy(out.textContent); };
      root.querySelector('[data-act="clear"]').onclick = function () { input.value = ''; out.textContent = ''; };
      foot.querySelector('[data-act="file"]').onclick = function () {
        var f = document.createElement('input'); f.type = 'file'; f.onchange = async function () {
          var file = f.files[0]; if (!file) return;
          var buf = new Uint8Array(await readFile(file, 'array')); input.value = bytesToB64(buf); out.textContent = input.value; lastBinary = buf;
          toast('已编码 ' + file.name + '（' + fmtBytes(file.size) + '）');
          root.querySelector('#tcOutMeta').textContent = out.textContent.length + ' 字符';
        }; f.click();
      };
      foot.querySelector('[data-act="dl"]').onclick = function () {
        if (!lastBinary) return toast('请先解码一段 Base64');
        downloadBlob(new Blob([lastBinary]), 'base64-decoded.bin');
      };
      input.addEventListener('input', function () { if (param(root, 'dir', 'enc') === 'enc') run(); });
    }
  };

  reg('url-tool', textTool({
    placeholder: 'https://example.com/search?q=工具&page=1', action: '解析', example: 'https://example.com/search?q=%E5%B7%A5%E5%85%B7&page=1&sort=asc',
    controls: '<label>模式 <select data-param="mode"><option value="parse">解析 URL / Query</option><option value="encode">编码</option><option value="decode">解码</option></select></label><label>编码对象 <select data-param="scope"><option value="component">参数值</option><option value="url">完整 URL</option></select></label>',
    run: function (s, root) {
      var mode = param(root, 'mode', 'parse'), scope = param(root, 'scope', 'component'), t = s.trim();
      if (!t) throw new Error('请输入 URL 或文本');
      if (mode === 'encode') return scope === 'url' ? encodeURI(t) : encodeURIComponent(t);
      if (mode === 'decode') return scope === 'url' ? decodeURI(t) : decodeURIComponent(t);
      var u;
      try { u = new URL(t); } catch (e) { u = new URL('https://example.com/' + t.replace(/^[?/]+/, '')); }
      var rows = [['协议', u.protocol.replace(':', '')], ['主机', u.host], ['路径', u.pathname], ['Hash', u.hash || '—']];
      var qs = [];
      u.searchParams.forEach(function (v, k) { qs.push([k, v]); });
      var qhtml = qs.length ? '<table><tr><th>参数</th><th>值（已解码）</th></tr>' + qs.map(function (x) { return '<tr><th>' + esc(x[0]) + '</th><td>' + esc(x[1]) + '</td></tr>'; }).join('') + '</table>' : '<span class="tc-mini">没有 Query 参数</span>';
      return { html: table(rows) + '<div style="margin-top:8px">' + qhtml + '</div>' };
    }
  }));

  IMPL['hash-tool'] = {
    render: function () {
      return {
        body: '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>输入文本</span><span class="ops"><button data-act="file">选择文件</button><button data-act="clear">清空</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="输入文本，或选择文件计算…"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>摘要结果</span><span class="ops"><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput"></pre></div></div></div>' +
          '<div class="tc-note">MD5 / SHA-1 / SHA-256 / SHA-512 · 本机计算 · 文件不读取文件名以外信息</div>',
        foot: '<div class="left"><button class="btn" data-act="file2">选择文件</button><button class="btn" data-act="copy2">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">计算 Hash</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput'), mode = 'text';
      async function run() {
        out.textContent = '计算中…';
        try {
          if (mode === 'text') {
            var data = new TextEncoder().encode(input.value);
            await loadLib('md5');
            var md5 = SparkMD5.hash(input.value);
            var sha1 = await crypto.subtle.digest('SHA-1', data), sha256 = await crypto.subtle.digest('SHA-256', data), sha512 = await crypto.subtle.digest('SHA-512', data);
            out.textContent = 'MD5      ' + md5 + '\nSHA-1    ' + hex(sha1) + '\nSHA-256  ' + hex(sha256) + '\nSHA-512  ' + hex(sha512);
          } else {
            var buf = await readFile(mode, 'array');
            await loadLib('md5');
            var md5f = SparkMD5.ArrayBuffer.hash(buf);
            var s1 = await crypto.subtle.digest('SHA-1', buf), s256 = await crypto.subtle.digest('SHA-256', buf), s512 = await crypto.subtle.digest('SHA-512', buf);
            out.textContent = '文件     ' + mode.name + ' · ' + fmtBytes(mode.size) + '\nMD5      ' + md5f + '\nSHA-1    ' + hex(s1) + '\nSHA-256  ' + hex(s256) + '\nSHA-512  ' + hex(s512);
          }
          out.classList.remove('err');
        } catch (e) { out.textContent = '错误：' + e.message; out.classList.add('err'); }
      }
      function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
      function choose() {
        var f = document.createElement('input'); f.type = 'file'; f.onchange = function () { if (f.files[0]) { mode = f.files[0]; input.value = ''; input.placeholder = '已选择：' + mode.name; run(); } }; f.click();
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      root.querySelector('[data-act="file"]').onclick = choose; foot.querySelector('[data-act="file2"]').onclick = choose;
      root.querySelector('[data-act="clear"]').onclick = function () { mode = 'text'; input.value = ''; input.placeholder = '输入文本，或选择文件计算…'; out.textContent = ''; };
      root.querySelector('[data-act="copy"]').onclick = foot.querySelector('[data-act="copy2"]').onclick = function () { copy(out.textContent); };
      input.addEventListener('input', function () { mode = 'text'; });
    }
  };

  function b64urlDecode(s) { return b64DecodeText(String(s || '').replace(/-/g, '+').replace(/_/g, '/')); }
  IMPL['jwt-tool'] = {
    render: function () {
      return {
        body: '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>JWT</span><span class="ops"><button data-act="sample">示例</button><button data-act="clear">清空</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="粘贴 JWT…"></textarea><div style="padding:8px 10px;border-top:1px solid #EDF1F7"><input id="jwtSecret" placeholder="HS256 密钥（可选，用于验签）" style="width:100%;height:30px;border:1px solid #DDE6F2;border-radius:6px;padding:0 8px;font-size:11px"></div></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>解码结果</span><span class="ops"><span id="jwtStatus" class="ok"></span></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput"></pre></div></div></div>' +
          '<div class="tc-note">只做解码与 HS256 验签；不向任何服务器发送 Token。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">解码</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput'), st = root.querySelector('#jwtStatus');
      async function run() {
        try {
          var token = input.value.trim();
          if (!token) throw new Error('请输入 JWT');
          var parts = token.split('.');
          if (parts.length !== 3) throw new Error('JWT 应为 Header.Payload.Signature 三段');
          var header = JSON.parse(b64urlDecode(parts[0])), payload = JSON.parse(b64urlDecode(parts[1]));
          var rows = [['Header', JSON.stringify(header, null, 2)], ['Payload', JSON.stringify(payload, null, 2)]];
          var exp = payload.exp ? new Date(payload.exp * 1000) : null;
          if (exp) rows.push(['过期时间', exp.toLocaleString() + (exp < new Date() ? '（已过期）' : '（有效）')]);
          var secret = root.querySelector('#jwtSecret').value.trim();
          if (secret) {
            var key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
            var sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(parts[0] + '.' + parts[1]));
            var b = bytesToB64(new Uint8Array(sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
            rows.push(['HS256 验签', b === parts[2] ? '通过' : '不通过']);
            st.textContent = b === parts[2] ? '✓ 签名有效' : '✗ 签名不匹配';
          } else st.textContent = '仅解码';
          out.textContent = rows.map(function (r) { return '【' + r[0] + '】\n' + r[1]; }).join('\n\n');
          out.classList.remove('err');
        } catch (e) { out.textContent = '错误：' + e.message; out.classList.add('err'); st.textContent = ''; }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="copy"]').onclick = function () { copy(out.textContent); };
      root.querySelector('[data-act="sample"]').onclick = function () { input.value = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IuW3peWFt-S4reW_gyIsImlhdCI6MTc2NDM0NTYwMH0.demo'; run(); };
      root.querySelector('[data-act="clear"]').onclick = function () { input.value = ''; out.textContent = ''; st.textContent = ''; };
      input.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') run(); });
    }
  };

  IMPL['aes-tool'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>操作 <select data-param="dir"><option value="enc">加密</option><option value="dec">解密</option></select></label><label>口令 <input id="aesPass" type="password" placeholder="至少 6 位" style="width:180px"></label></div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>输入</span><span class="ops"><button data-act="clear">清空</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="输入明文，或粘贴本工具生成的加密串…"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>输出</span><span class="ops"><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput"></pre></div></div></div>' +
          '<div class="tc-note">AES-256-GCM · PBKDF2-SHA256 100000 次 · 每次随机盐与 IV；口令不离开本机。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy2">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">执行</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput'), pass = root.querySelector('#aesPass');
      async function derive(p, salt) {
        var base = await crypto.subtle.importKey('raw', new TextEncoder().encode(p), 'PBKDF2', false, ['deriveKey']);
        return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: 100000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      }
      async function run() {
        try {
          var dir = param(root, 'dir', 'enc'), p = pass.value, text = input.value;
          if (p.length < 6) throw new Error('口令至少 6 位');
          if (dir === 'enc') {
            var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
            var key = await derive(p, salt), ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(text));
            out.textContent = 'GD1:' + bytesToB64(salt) + ':' + bytesToB64(iv) + ':' + bytesToB64(new Uint8Array(ct));
          } else {
            var parts = text.trim().split(':');
            if (parts.length !== 4 || parts[0] !== 'GD1') throw new Error('加密串格式不正确，应以 GD1: 开头');
            var salt2 = b64ToBytes(parts[1]), iv2 = b64ToBytes(parts[2]), data = b64ToBytes(parts[3]);
            var key2 = await derive(p, salt2), pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv2 }, key2, data);
            out.textContent = new TextDecoder().decode(pt);
          }
          out.classList.remove('err');
        } catch (e) { out.textContent = '错误：' + e.message; out.classList.add('err'); }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="copy2"]').onclick = root.querySelector('[data-act="copy"]').onclick = function () { copy(out.textContent); };
      root.querySelector('[data-act="clear"]').onclick = function () { input.value = ''; out.textContent = ''; };
    }
  };

  IMPL['charset-tool'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>方向 <select data-param="dir"><option value="text2code">文本 → 编码</option><option value="code2text">编码 → 文本</option></select></label><label>文本编码 <select data-param="enc"><option value="utf-8">UTF-8</option><option value="gbk">GBK</option><option value="gb18030">GB18030</option><option value="big5">Big5</option><option value="utf-16le">UTF-16LE</option></select></label><label>编码格式 <select data-param="fmt"><option value="hex">十六进制</option><option value="base64">Base64</option><option value="unicode">Unicode 转义</option></label></label></div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>输入</span><span class="ops"><button data-act="clear">清空</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="输入文本、十六进制或 Base64…"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>输出</span><span class="ops"><span id="tcOutMeta" class="ok"></span><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput"></pre></div></div></div>' +
          '<div class="tc-note">GBK / Big5 解码使用浏览器内置 TextDecoder；不访问网络。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy2">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">转换</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput');
      function run() {
        try {
          var dir = param(root, 'dir', 'text2code'), enc = param(root, 'enc', 'utf-8'), fmt = param(root, 'fmt', 'hex'), text = input.value;
          if (dir === 'text2code') {
            var bytes = new TextEncoder().encode(text), hexS = Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(' ');
            out.textContent = fmt === 'base64' ? bytesToB64(bytes) : fmt === 'unicode' ? Array.from(text).map(function (ch) { var c = ch.codePointAt(0); return c > 0xFFFF ? '\\u{' + c.toString(16) + '}' : '\\u' + ('0000' + c.toString(16)).slice(-4); }).join('') : hexS;
          } else {
            var data = fmt === 'base64' ? b64ToBytes(text) : fmt === 'hex' ? new Uint8Array(text.replace(/0x|\\x/g, '').replace(/[^0-9a-fA-F]/g, '').match(/../g).map(function (h) { return parseInt(h, 16); })) : null;
            if (fmt === 'unicode') { out.textContent = text.replace(/\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})/gi, function (m, a, b) { return String.fromCodePoint(parseInt(a || b, 16)); }); return; }
            out.textContent = new TextDecoder(enc, { fatal: false }).decode(data);
          }
          out.classList.remove('err'); root.querySelector('#tcOutMeta').textContent = out.textContent.length + ' 字符';
        } catch (e) { out.textContent = '错误：' + e.message; out.classList.add('err'); }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="copy2"]').onclick = root.querySelector('[data-act="copy"]').onclick = function () { copy(out.textContent); };
      root.querySelector('[data-act="clear"]').onclick = function () { input.value = ''; out.textContent = ''; };
    }
  };

  function randomPassword(len, opts) {
    var sets = [];
    if (opts.lower) sets.push('abcdefghijkmnpqrstuvwxyz'); if (opts.upper) sets.push('ABCDEFGHJKLMNPQRSTUVWXYZ');
    if (opts.digit) sets.push('23456789'); if (opts.symbol) sets.push('!@#$%^&*()-_=+[]{};:,.?');
    var pool = sets.join(''); if (!pool) throw new Error('至少选择一类字符');
    var arr = new Uint32Array(len); crypto.getRandomValues(arr);
    var out = ''; for (var i = 0; i < len; i++) out += pool.charAt(arr[i] % pool.length);
    return out;
  }
  IMPL['password-tool'] = {
    render: function () {
      return {
        body: '<div class="tc-formgrid three">' + field('长度', 'length', 'number', '18') + field('生成数量', 'count', 'number', '5') + field('排除易混淆', 'easy', 'select', '1', [['1', '排除 0 O 1 l I'], ['0', '不排除']]) + '</div>' +
          '<div class="tc-controls"><label><input type="checkbox" data-param="lower" checked> 小写</label><label><input type="checkbox" data-param="upper" checked> 大写</label><label><input type="checkbox" data-param="digit" checked> 数字</label><label><input type="checkbox" data-param="symbol" checked> 符号</label><label>强度 <select data-param="strength"><option value="normal">标准</option><option value="strong">强</option></select></label></div>' +
          '<div class="tc-result" id="tcResult"><span class="tc-mini">点生成创建随机密码</span></div><div class="tc-note">使用 crypto.getRandomValues 生成；只在本机内存中出现，不保存。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy">复制全部</button></div><div class="right"><button class="btn pri big" data-act="run">生成</button></div>'
      };
    },
    mount: function (root, foot) {
      function run() {
        try {
          var v = vals(root), len = Math.max(6, Math.min(128, Math.round(num(v.length, 18)))), count = Math.max(1, Math.min(50, Math.round(num(v.count, 5))));
          var opts = { lower: checked(root, 'lower'), upper: checked(root, 'upper'), digit: checked(root, 'digit'), symbol: checked(root, 'symbol') };
          var list = []; for (var i = 0; i < count; i++) list.push(randomPassword(len, opts));
          setResult('<div class="big" style="font-family:Consolas,monospace;font-size:15px;word-break:break-all">' + list.map(esc).join('<br>') + '</div><div class="tc-note">长度 ' + len + ' · 约 ' + Math.round(len * Math.log2((opts.lower ? 24 : 0) + (opts.upper ? 24 : 0) + (opts.digit ? 8 : 0) + (opts.symbol ? 24 : 0))) + ' bit 熵</div>');
        } catch (e) { setResult('错误：' + esc(e.message), true); }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="copy"]').onclick = function () { copy($('tcResult').innerText || ''); };
      Array.prototype.forEach.call(root.querySelectorAll('[data-field]'), function (el) { el.onchange = run; });
      run();
    }
  };

  function base32Decode(s) {
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', clean = String(s || '').toUpperCase().replace(/=+$/, '').replace(/[^A-Z2-7]/g, '');
    var bits = 0, value = 0, out = [];
    for (var i = 0; i < clean.length; i++) {
      value = (value << 5) | alphabet.indexOf(clean.charAt(i)); bits += 5;
      if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xFF); bits -= 8; }
    }
    return new Uint8Array(out);
  }
  IMPL['totp'] = {
    render: function () {
      return {
        body: '<div class="tc-formgrid three">' + field('Base32 密钥', 'secret', 'text', 'JBSWY3DPEHPK3PXP') + field('位数', 'digits', 'select', '6', [['6', '6 位'], ['8', '8 位']]) + field('周期', 'period', 'number', '30') + '</div>' +
          '<div class="tc-result" id="tcResult"><span class="tc-mini">输入密钥后自动刷新</span></div><div class="tc-controls"><label>校验码 <input id="totpCheck" style="width:120px" placeholder="输入当前验证码"></label><button class="btn sm" data-act="verify">校验</button></div>' +
          '<div class="tc-note">TOTP 基于 HMAC-SHA1，本地生成，不发送密钥。密钥只存在当前页面。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy">复制验证码</button></div><div class="right"><button class="btn pri big" data-act="run">刷新</button></div>'
      };
    },
    mount: function (root, foot) {
      var timer = null, current = '';
      async function code() {
        try {
          var v = vals(root), secret = v.secret.trim();
          if (!secret) throw new Error('请输入 Base32 密钥');
          var keyBytes = base32Decode(secret);
          if (!keyBytes.length) throw new Error('密钥不是有效 Base32');
          var period = Math.max(10, num(v.period, 30)), digits = parseInt(v.digits, 10);
          var counter = Math.floor(Date.now() / 1000 / period), buf = new ArrayBuffer(8), dv = new DataView(buf); dv.setUint32(4, counter, false);
          var key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
          var sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf)), off = sig[sig.length - 1] & 0x0f;
          var numv = ((sig[off] & 0x7f) << 24) | (sig[off + 1] << 16) | (sig[off + 2] << 8) | sig[off + 3];
          current = String(numv % Math.pow(10, digits)).padStart(digits, '0');
          var left = period - (Math.floor(Date.now() / 1000) % period);
          setResult('<div class="big" style="font-family:Consolas,monospace;font-size:36px;letter-spacing:.16em">' + current.slice(0, digits / 2) + ' ' + current.slice(digits / 2) + '</div><div class="tc-note">剩余 ' + left + ' 秒刷新 · 周期 ' + period + ' 秒</div>');
        } catch (e) { clearInterval(timer); setResult('错误：' + esc(e.message), true); }
      }
      function start() { clearInterval(timer); code(); timer = setInterval(code, 1000); }
      foot.querySelector('[data-act="run"]').onclick = start;
      foot.querySelector('[data-act="copy"]').onclick = function () { copy(current); };
      root.querySelector('[data-act="verify"]').onclick = function () { var ok = root.querySelector('#totpCheck').value.trim() === current; toast(ok ? '验证码正确' : '验证码不匹配'); };
      Array.prototype.forEach.call(root.querySelectorAll('[data-field]'), function (el) { el.onchange = start; });
      start();
      return function () { clearInterval(timer); };
    }
  };

  IMPL['pdf-optimize'] = {
    render: function () {
      return {
        body: dropZone('poDrop', 'application/pdf,.pdf', false, '选择 PDF', '清理元数据，或图片化重压缩') +
          '<div class="tc-formgrid three" style="margin-top:10px">' + field('压缩方式', 'mode', 'select', 'clean', [['clean', '无损清理（保留文字）'], ['raster', '图片化压缩（丢失文字层）']]) +
          field('图片化分辨率', 'scale', 'select', '1.5', [['1', '1× 约 72dpi'], ['1.5', '1.5× 约 108dpi'], ['2', '2× 约 144dpi']]) +
          field('JPEG 质量', 'quality', 'number', '0.68') + '</div>' +
          '<div class="tc-result" id="tcResult"><span class="tc-mini">选择 PDF 后压缩</span></div><div class="tc-note">无损清理只移除冗余对象与元数据，体积下降有限；图片化压缩会明显变小，但文字不可搜索。</div>',
        foot: '<div class="left"><button class="btn" data-act="download">下载结果</button></div><div class="right"><button class="btn pri big" data-act="run">开始压缩</button></div>'
      };
    },
    mount: function (root, foot) {
      var file = null, result = null, before = 0;
      async function run() {
        if (!file) throw new Error('请先选择 PDF');
        before = file.size;
        var v = vals(root), mode = v.mode, q = Math.max(.3, Math.min(.95, num(v.quality, .68)));
        if (mode === 'clean') {
          await loadLib('pdf');
          var doc = await PDFLib.PDFDocument.load(await readFile(file, 'array'), { updateMetadata: false });
          doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]); doc.setCreator('日常小助手'); doc.setProducer('日常小助手 · 工具中心');
          result = new Blob([await doc.save({ useObjectStreams: true })], { type: 'application/pdf' });
        } else {
          await loadLib('pdf'); await loadLib('pdfjs');
          var pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await readFile(file, 'array')) }).promise, scale = num(v.scale, 1.5);
          var out = await PDFLib.PDFDocument.create();
          for (var i = 1; i <= pdf.numPages; i++) {
            var page = await pdf.getPage(i), vp = page.getViewport({ scale: scale });
            var cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
            await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
            var jpg = await canvasBlob(cv, 'image/jpeg', q), bytes = new Uint8Array(await jpg.arrayBuffer());
            var img = await out.embedJpg(bytes), p = out.addPage([vp.width, vp.height]); p.drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height });
          }
          result = new Blob([await out.save({ useObjectStreams: true })], { type: 'application/pdf' });
        }
        var saved = before - result.size, ratio = before ? (saved / before * 100) : 0;
        setResult('<div class="big">' + fmtBytes(result.size) + '</div><div class="grid"><div class="kv"><small>原始大小</small><b>' + fmtBytes(before) + '</b></div><div class="kv"><small>变化</small><b>' + (saved >= 0 ? '↓ ' : '↑ ') + fmtBytes(Math.abs(saved)) + '</b></div><div class="kv"><small>压缩率</small><b>' + ratio.toFixed(1) + '%</b></div></div>' + (ratio < 0 ? '<div class="tc-note">该 PDF 已经很紧凑，重新保存后反而变大；建议保留原文件。</div>' : ''));
      }
      bindDrop('poDrop', function (f) { file = f[0]; run().catch(function (e) { setResult('错误：' + esc(e.message), true); }); });
      foot.querySelector('[data-act="run"]').onclick = function () { run().catch(function (e) { setResult('错误：' + esc(e.message), true); toast(e.message); }); };
      foot.querySelector('[data-act="download"]').onclick = function () { if (result) downloadBlob(result, safeName(file.name.replace(/\.pdf$/i, '')) + '-optimized.pdf'); else toast('还没有结果'); };
    }
  };

  /* ================= 数据与开发 ================= */
  IMPL['json-tool'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>操作 <select data-param="mode"><option value="pretty">格式化</option><option value="compact">压缩</option><option value="validate">校验</option><option value="stringify">转义字符串</option><option value="unescape">还原转义</option><option value="sortkeys">键排序</option></select></label><label>缩进 <select data-param="indent"><option value="2">2 空格</option><option value="4">4 空格</option><option value="8">8 空格</option></select></label></div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>JSON 输入</span><span class="ops"><button data-act="sample">示例</button><button data-act="clear">清空</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="粘贴 JSON…"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>结果</span><span class="ops"><span id="tcOutMeta" class="ok"></span><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput"></pre></div></div></div>' +
          '<div class="tc-note">JSON.parse / JSON.stringify 本机处理；不会上传内容。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy2">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">执行</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput');
      function sortObj(v) { if (Array.isArray(v)) return v.map(sortObj); if (v && typeof v === 'object') { var o = {}; Object.keys(v).sort().forEach(function (k) { o[k] = sortObj(v[k]); }); return o; } return v; }
      function run() {
        try {
          var mode = param(root, 'mode', 'pretty'), indent = parseInt(param(root, 'indent', '2'), 10), text = input.value.trim();
          if (!text) throw new Error('请输入 JSON');
          if (mode === 'unescape') { out.textContent = JSON.parse('"' + text.replace(/^"|"$/g, '').replace(/"/g, '\\"') + '"'); }
          else {
            var obj = JSON.parse(text);
            if (mode === 'pretty') out.textContent = JSON.stringify(obj, null, indent);
            else if (mode === 'compact') out.textContent = JSON.stringify(obj);
            else if (mode === 'sortkeys') out.textContent = JSON.stringify(sortObj(obj), null, indent);
            else if (mode === 'stringify') out.textContent = JSON.stringify(text);
            else {
              var count = 0, depth = 0; (function walk(v, d) { count++; depth = Math.max(depth, d); if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { walk(v[k], d + 1); }); })(obj, 1);
              out.textContent = '✓ JSON 有效\n节点数：' + count + '\n最大深度：' + depth;
            }
          }
          out.classList.remove('err'); root.querySelector('#tcOutMeta').textContent = out.textContent.length + ' 字符';
        } catch (e) { out.textContent = '错误：' + e.message; out.classList.add('err'); }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      root.querySelector('[data-act="sample"]').onclick = function () { input.value = '{"name":"日常小助手","version":"2.0","tools":[{"id":"json-tool","offline":true},{"id":"pdf-tools","offline":true}]}'; run(); };
      root.querySelector('[data-act="clear"]').onclick = function () { input.value = ''; out.textContent = ''; };
      root.querySelector('[data-act="copy"]').onclick = foot.querySelector('[data-act="copy2"]').onclick = function () { copy(out.textContent); };
    }
  };

  IMPL['regex-tool'] = {
    render: function () {
      return {
        body: '<div class="tc-formgrid three">' + field('正则表达式', 'pattern', 'text', '(\\d{4})-(\\d{2})-(\\d{2})') + field('标志', 'flags', 'text', 'g') + field('替换为', 'replace', 'text', '$1年$2月$3日') + '</div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>测试文本</span><span class="ops"><button data-act="sample">示例</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="输入待匹配文本…">日期 2026-11-28，另一个 2025-01-01。</textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>结果</span><span class="ops"><span id="tcOutMeta" class="ok"></span><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput"></pre></div></div></div>' +
          '<div class="tc-note">支持 g / i / m / s / u 标志；替换结果按 JavaScript 语义。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy2">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">匹配 / 替换</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput');
      function run() {
        try {
          var v = vals(root), pat = v.pattern, flags = String(v.flags || '').replace(/[^gimsuy]/g, ''), rep = v.replace, text = input.value;
          if (!pat) throw new Error('请输入正则');
          var re = new RegExp(pat, flags), matches = [], m, guard = 0;
          if (flags.indexOf('g') >= 0) { while ((m = re.exec(text)) && guard++ < 5000) { matches.push(m); if (m[0] === '') re.lastIndex++; } }
          else { m = re.exec(text); if (m) matches.push(m); }
          var replaced = text.replace(new RegExp(pat, flags), rep);
          var rows = matches.map(function (x, i) { return [String(i + 1), x[0], x.index, x.slice(1).join(' | ') || '—']; });
          out.textContent = (rows.length ? table([['#', '匹配', '位置', '分组']].concat(rows)) : '<span class="tc-mini">没有匹配</span>') +
            '<div style="margin-top:10px"><b>替换结果</b></div><pre style="white-space:pre-wrap;margin:6px 0 0">' + esc(replaced) + '</pre>';
          out.classList.remove('err'); root.querySelector('#tcOutMeta').textContent = matches.length + ' 处匹配';
        } catch (e) { out.textContent = '错误：' + e.message; out.classList.add('err'); }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      root.querySelector('[data-act="sample"]').onclick = function () { input.value = '订单 A-1001 于 2026-11-28 创建，金额 ¥1,280.00。'; root.querySelector('[data-field="pattern"]').value = '(\\d{4})-(\\d{2})-(\\d{2})'; run(); };
      root.querySelector('[data-act="copy"]').onclick = foot.querySelector('[data-act="copy2"]').onclick = function () { copy(out.innerText); };
    }
  };

  IMPL['id-gen'] = {
    render: function () {
      return {
        body: '<div class="tc-formgrid three">' + field('类型', 'type', 'select', 'uuid', [['uuid', 'UUID v4'], ['nano', 'NanoID 21 位'], ['hex', '随机十六进制'], ['serial', '时间序号'], ['short', '短 ID 8 位']]) +
          field('数量', 'count', 'number', '5') + field('长度（hex/short）', 'length', 'number', '16') + '</div>' +
          '<div class="tc-controls"><label><input type="checkbox" data-param="upper"> 大写</label><label><input type="checkbox" data-param="nodash" checked> UUID 去横线</label></div>' +
          '<div class="tc-result" id="tcResult" style="min-height:240px"><span class="tc-mini">点生成产生 ID</span></div><div class="tc-note">UUID v4 使用 crypto.randomUUID；其余使用 crypto.getRandomValues。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy">复制全部</button></div><div class="right"><button class="btn pri big" data-act="run">生成</button></div>'
      };
    },
    mount: function (root, foot) {
      function randChars(len, alphabet) { var a = new Uint32Array(len); crypto.getRandomValues(a); var s = ''; for (var i = 0; i < len; i++) s += alphabet.charAt(a[i] % alphabet.length); return s; }
      function run() {
        var v = vals(root), type = v.type, count = Math.max(1, Math.min(100, Math.round(num(v.count, 5)))), len = Math.max(4, Math.min(128, Math.round(num(v.length, 16)))), upper = checked(root, 'upper');
        var list = [], stamp = Date.now();
        for (var i = 0; i < count; i++) {
          var id;
          if (type === 'uuid') id = (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = crypto.getRandomValues(new Uint8Array(1))[0] % 16; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
          else if (type === 'nano') id = randChars(21, '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-');
          else if (type === 'hex') id = randChars(len, '0123456789abcdef');
          else if (type === 'short') id = randChars(8, '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ');
          else id = stamp.toString(36).toUpperCase() + '-' + String(i + 1).padStart(4, '0');
          if (type === 'uuid' && checked(root, 'nodash')) id = id.replace(/-/g, '');
          if (upper) id = id.toUpperCase();
          list.push(id);
        }
        setResult('<div class="big" style="font-family:Consolas,monospace;font-size:13px;line-height:1.8;word-break:break-all">' + list.map(esc).join('<br>') + '</div>');
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="copy"]').onclick = function () { copy($('tcResult').innerText || ''); };
      run();
    }
  };

  function parseCSV(text, delim) {
    delim = delim || ','; var rows = [], row = [], cell = '', quote = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (quote) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quote = false; else cell += ch; }
      else if (ch === '"') quote = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (ch !== '\r') cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function toCSV(rows) {
    return rows.map(function (r) { return r.map(function (c) { c = c == null ? '' : String(c); return /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(','); }).join('\n');
  }
  IMPL['data-convert'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>源格式 <select data-param="from"><option value="json">JSON</option><option value="csv">CSV</option><option value="tsv">TSV</option></select></label><label>目标格式 <select data-param="to"><option value="csv">CSV</option><option value="json">JSON</option><option value="markdown">Markdown 表格</option><option value="sql">SQL INSERT</option><option value="html">HTML 表格</option></select></label><label>表名 <input id="dcTable" value="data" style="width:100px"></label></div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>输入</span><span class="ops"><button data-act="sample">示例</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="粘贴 JSON 数组或 CSV…"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>输出</span><span class="ops"><span id="tcOutMeta" class="ok"></span><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput"></pre></div></div></div>' +
          '<div class="tc-note">CSV 解析支持双引号转义与逗号、换行；JSON 输入应为对象数组。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy2">复制结果</button><button class="btn" data-act="dl">下载 CSV</button></div><div class="right"><button class="btn pri big" data-act="run">转换</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput'), lastCSV = '';
      function run() {
        try {
          var from = param(root, 'from', 'json'), to = param(root, 'to', 'csv'), text = input.value.trim(), rows = [], headers = [];
          if (!text) throw new Error('请输入数据');
          if (from === 'json') {
            var arr = JSON.parse(text); if (!Array.isArray(arr)) arr = [arr];
            var keys = []; arr.forEach(function (o) { Object.keys(o).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); }); }); headers = keys;
            rows = arr.map(function (o) { return keys.map(function (k) { var v = o[k]; return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : v; }); });
          } else {
            rows = parseCSV(text, from === 'tsv' ? '\t' : ','); headers = rows.shift() || [];
          }
          if (to === 'csv' || to === 'tsv') out.textContent = to === 'tsv' ? toCSV([headers].concat(rows)).replace(/,/g, '\t') : toCSV([headers].concat(rows));
          else if (to === 'json') out.textContent = JSON.stringify(rows.map(function (r) { var o = {}; headers.forEach(function (h, i) { o[h] = r[i] == null ? '' : r[i]; }); return o; }), null, 2);
          else if (to === 'markdown') out.textContent = '| ' + headers.join(' | ') + ' |\n| ' + headers.map(function () { return '---'; }).join(' | ') + ' |\n' + rows.map(function (r) { return '| ' + r.join(' | ') + ' |'; }).join('\n');
          else if (to === 'html') out.textContent = '<table>\n<thead><tr>' + headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead>\n<tbody>\n' + rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('\n') + '\n</tbody>\n</table>';
          else {
            var name = ($('dcTable') && $('dcTable').value) || 'data', q = function (v) { return "'" + String(v == null ? '' : v).replace(/'/g, "''") + "'"; };
            out.textContent = rows.map(function (r) { return 'INSERT INTO ' + name + ' (' + headers.join(', ') + ') VALUES (' + r.map(q).join(', ') + ');'; }).join('\n');
          }
          lastCSV = toCSV([headers].concat(rows));
          out.classList.remove('err'); root.querySelector('#tcOutMeta').textContent = rows.length + ' 行 × ' + headers.length + ' 列';
        } catch (e) { out.textContent = '错误：' + e.message; out.classList.add('err'); }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      root.querySelector('[data-act="sample"]').onclick = function () { input.value = '[{"名称":"苹果","数量":3,"单价":5.5},{"名称":"香蕉","数量":2,"单价":3.2}]'; run(); };
      foot.querySelector('[data-act="copy2"]').onclick = root.querySelector('[data-act="copy"]').onclick = function () { copy(out.textContent); };
      foot.querySelector('[data-act="dl"]').onclick = function () { if (lastCSV) downloadBlob(new Blob([lastCSV], { type: 'text/csv;charset=utf-8' }), 'data.csv'); else toast('请先转换'); };
    }
  };

  function simpleFormat(text, type) {
    if (type === 'json') return JSON.stringify(JSON.parse(text), null, 2);
    if (type === 'css') {
      var out = '', depth = 0;
      text.replace(/\s+/g, ' ').replace(/\{/g, ' {\n').replace(/\}/g, '\n}\n').replace(/;/g, ';\n').split('\n').forEach(function (line) {
        line = line.trim(); if (!line) return;
        if (line === '}') depth = Math.max(0, depth - 1);
        out += '  '.repeat(depth) + line + '\n';
        if (line.slice(-1) === '{') depth++;
      }); return out.trim();
    }
    if (type === 'html' || type === 'xml') {
      var pad = 0, out2 = '';
      text.replace(/>\s*</g, '><').replace(/</g, '\n<').split('\n').forEach(function (line) {
        line = line.trim(); if (!line) return;
        if (/^<\//.test(line)) pad = Math.max(0, pad - 1);
        out2 += '  '.repeat(pad) + line + '\n';
        if (/^<[^!?/][^>]*[^/]>$/.test(line) && !/<[^>]+\/>/.test(line)) pad++;
      }); return out2.trim();
    }
    if (type === 'sql') {
      return text.replace(/\s+/g, ' ').replace(/\b(FROM|WHERE|GROUP BY|ORDER BY|LIMIT|HAVING|UNION|JOIN|LEFT JOIN|RIGHT JOIN|INNER JOIN)\b/gi, '\n$1').replace(/\b(SELECT|INSERT INTO|UPDATE|DELETE FROM|VALUES|SET)\b/gi, function (m, i) { return i === 0 ? m : '\n' + m; }).trim();
    }
    return text;
  }
  IMPL['code-format'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>语言 <select data-param="lang"><option value="json">JSON</option><option value="js">JavaScript</option><option value="css">CSS</option><option value="html">HTML</option><option value="xml">XML</option><option value="sql">SQL</option></select></label><label>缩进 <select data-param="indent"><option value="2">2 空格</option><option value="4">4 空格</option></select></label><label><input type="checkbox" data-param="minify"> 压缩</label></div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>源代码</span><span class="ops"><button data-act="sample">示例</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="粘贴代码…"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>格式化结果</span><span class="ops"><span id="tcOutMeta" class="ok"></span><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput"></pre></div></div></div>' +
          '<div class="tc-note">JavaScript 使用本地 js-beautify；CSS / HTML / XML / SQL 使用内置轻量格式化。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy2">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">格式化</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput');
      async function run() {
        try {
          var lang = param(root, 'lang', 'json'), indent = parseInt(param(root, 'indent', '2'), 10), minify = checked(root, 'minify'), text = input.value;
          if (!text.trim()) throw new Error('请输入代码');
          if (lang === 'js') {
            await loadLib('beautify');
            out.textContent = minify ? text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ') : js_beautify(text, { indent_size: indent, preserve_newlines: true });
          } else if (lang === 'json') out.textContent = minify ? JSON.stringify(JSON.parse(text)) : simpleFormat(text, 'json');
          else if (lang === 'sql' && minify) out.textContent = text.replace(/\s+/g, ' ').trim();
          else out.textContent = simpleFormat(text, lang);
          out.classList.remove('err'); root.querySelector('#tcOutMeta').textContent = out.textContent.split('\n').length + ' 行';
        } catch (e) { out.textContent = '错误：' + e.message; out.classList.add('err'); }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      root.querySelector('[data-act="sample"]').onclick = function () { input.value = 'const a={x:1,y:[2,3]};function f(n){if(n<0)return 0;return n+f(n-1)}'; var langSel = root.querySelector('[data-param="lang"]'); if (langSel) langSel.value = 'js'; run(); };
      root.querySelector('[data-act="copy"]').onclick = foot.querySelector('[data-act="copy2"]').onclick = function () { copy(out.textContent); };
    }
  };

  var CRON_NAMES = { '0': '星期日', '1': '星期一', '2': '星期二', '3': '星期三', '4': '星期四', '5': '星期五', '6': '星期六' };
  function parseCronField(s, min, max, names) {
    var all = []; for (var i = min; i <= max; i++) all.push(i);
    if (!s || s === '*') return all;
    var vals = [];
    s.split(',').forEach(function (part) {
      var step = 1, range = part;
      if (part.indexOf('/') >= 0) { var sp = part.split('/'); range = sp[0]; step = parseInt(sp[1], 10) || 1; }
      var lo = min, hi = max;
      if (range !== '*') { if (range.indexOf('-') >= 0) { var rg = range.split('-'); lo = parseInt(rg[0], 10); hi = parseInt(rg[1], 10); } else { lo = hi = parseInt(range, 10); } }
      if (names && range === '*') { /* ignore */ }
      for (var v = lo; v <= hi; v += step) vals.push(v);
    });
    return vals.filter(function (v) { return v >= min && v <= max; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
  }
  function cronNext(expr, count) {
    var parts = expr.trim().split(/\s+/);
    if (parts.length !== 5) throw new Error('Cron 需要 5 段：分 时 日 月 周');
    var mins = parseCronField(parts[0], 0, 59), hours = parseCronField(parts[1], 0, 23), days = parseCronField(parts[2], 1, 31), months = parseCronField(parts[3], 1, 12), dows = parseCronField(parts[4], 0, 6);
    if (!mins.length || !hours.length || !days.length || !months.length || !dows.length) throw new Error('Cron 存在无匹配值的段');
    var out = [], d = new Date(); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1);
    for (var i = 0; i < 100000 && out.length < count; i++) {
      if (months.indexOf(d.getMonth() + 1) >= 0 && days.indexOf(d.getDate()) >= 0 && dows.indexOf(d.getDay()) >= 0 && hours.indexOf(d.getHours()) >= 0 && mins.indexOf(d.getMinutes()) >= 0) out.push(new Date(d));
      d.setMinutes(d.getMinutes() + 1);
    }
    return out;
  }
  IMPL['cron-tool'] = {
    render: function () {
      return {
        body: '<div class="tc-formgrid three">' + field('Cron 表达式', 'expr', 'text', '0 9 * * 1-5') + field('下次次数', 'count', 'number', '10') + '</div>' +
          '<div class="tc-controls"><span class="tc-mini">常用：</span><button class="btn sm" data-cron="0 9 * * 1-5">工作日 9 点</button><button class="btn sm" data-cron="0 0 1 * *">每月 1 号</button><button class="btn sm" data-cron="*/5 * * * *">每 5 分钟</button><button class="btn sm" data-cron="0 8 * * *">每天 8 点</button></div>' +
          '<div class="tc-result" id="tcResult" style="min-height:240px"><span class="tc-mini">输入表达式后预览下次执行时间</span></div><div class="tc-note">按本机时区计算；Cron 为 5 段标准格式，周字段 0=周日，6=周六。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy">复制时间列表</button></div><div class="right"><button class="btn pri big" data-act="run">计算下次执行</button></div>'
      };
    },
    mount: function (root, foot) {
      var times = [];
      function run() {
        try {
          var v = vals(root), expr = v.expr.trim(), count = Math.max(1, Math.min(100, Math.round(num(v.count, 10))));
          var list = cronNext(expr, count); if (!list.length) throw new Error('未来 100000 分钟内没有匹配时间，请检查表达式');
          times = list.map(function (d) { return d.toLocaleString('zh-CN', { hour12: false }); });
          setResult('<div class="big">' + esc(expr) + '</div><div class="grid">' + times.map(function (t, i) { return '<div class="kv"><small>第 ' + (i + 1) + ' 次</small><b>' + esc(t) + '</b></div>'; }).join('') + '</div>');
        } catch (e) { setResult('错误：' + esc(e.message), true); }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="copy"]').onclick = function () { copy(times.join('\n')); };
      Array.prototype.forEach.call(root.querySelectorAll('[data-cron]'), function (b) { b.onclick = function () { root.querySelector('[data-field="expr"]').value = b.getAttribute('data-cron'); run(); }; });
      run();
    }
  };

  IMPL['dir-tree'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>连接符 <select data-param="branch"><option value="unicode">├─ / └─</option><option value="ascii">|-- / `--</option></select></label><label><input type="checkbox" data-param="files" checked> 显示文件</label><label><input type="checkbox" data-param="root" checked> 显示根目录</label></div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>路径列表（每行一个）</span><span class="ops"><button data-act="sample">示例</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="src/app.js&#10;src/ui/index.html&#10;README.md"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>目录树</span><span class="ops"><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput"></pre></div></div></div>' +
          '<div class="tc-note">适合粘贴 git 文件列表或资源路径生成目录树；同一路径自动去重。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy2">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">生成目录树</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput');
      function run() {
        var paths = input.value.split(/\r?\n/).map(function (s) { return s.trim().replace(/\\/g, '/').replace(/^\.?\//, ''); }).filter(Boolean);
        if (!paths.length) { out.textContent = '请先输入路径'; return; }
        var tree = { dirs: {}, files: [] };
        paths.forEach(function (p) { var parts = p.split('/').filter(Boolean), node = tree; parts.forEach(function (part, i) { if (i === parts.length - 1) { if (node.files.indexOf(part) < 0) node.files.push(part); } else { node.dirs[part] = node.dirs[part] || { dirs: {}, files: [] }; node = node.dirs[part]; } }); });
        var branch = param(root, 'branch', 'unicode') === 'ascii' ? ['|-- ', '`-- ', '|   ', '    '] : ['├─ ', '└─ ', '│  ', '   '];
        var lines = [];
        if (checked(root, 'root')) lines.push('📁 项目');
        var showFiles = checked(root, 'files');
        function walk(node, prefix, depth) {
          var dirs = Object.keys(node.dirs).sort(), files = showFiles ? node.files.slice().sort() : [];
          var all = dirs.map(function (d) { return { type: 'd', name: d, node: node.dirs[d] }; }).concat(files.map(function (f) { return { type: 'f', name: f }; }));
          all.forEach(function (x, i) {
            var last = i === all.length - 1, b = last ? branch[1] : branch[0];
            lines.push(prefix + (depth === 0 && checked(root, 'root') ? '' : '') + b + (x.type === 'd' ? '📁 ' : '📄 ') + x.name);
            if (x.type === 'd') walk(x.node, prefix + (last ? branch[3] : branch[2]), depth + 1);
          });
        }
        walk(tree, '', 0);
        out.textContent = lines.join('\n');
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      root.querySelector('[data-act="sample"]').onclick = function () { input.value = 'desktop/ui/index.html\ndesktop/ui/app.js\ndesktop/ui/tools.js\ndesktop/ui/tools.css\nengine/tools.py\nserver.py\nREADME.md'; run(); };
      root.querySelector('[data-act="copy"]').onclick = foot.querySelector('[data-act="copy2"]').onclick = function () { copy(out.textContent); };
    }
  };

  /* ================= 中文与语言 ================= */
  IMPL['zh-convert'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>方向 <select data-param="dir"><option value="s2t">简体 → 繁体</option><option value="t2s">繁体 → 简体</option></select></label><label>地区词 <select data-param="variant"><option value="tw">台湾正体</option><option value="hk">香港繁体</option></select></label></div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>原文</span><span class="ops"><button data-act="sample">示例</button></span></div><div class="tc-pane-body"><textarea id="tcInput" placeholder="输入中文…"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>转换结果</span><span class="ops"><span id="tcOutMeta" class="ok"></span><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="tcOutput"></pre></div></div></div>' +
          '<div class="tc-note">使用本地 OpenCC 词库；简→繁支持台湾/香港地区词，繁→简通过 OpenCC 字符反查。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy2">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">转换</button></div>'
      };
    },
    mount: function (root, foot) {
      var input = root.querySelector('#tcInput'), out = root.querySelector('#tcOutput');
      async function run() {
        try {
          var text = input.value, dir = param(root, 'dir', 's2t');
          if (dir === 's2t') {
            await loadLib('opencc');
            var cfg = param(root, 'variant', 'tw') === 'hk' ? 'hk' : 'tw', cv = new window.OpenCC.Converter({ from: 'cn', to: cfg });
            out.textContent = cv(text);
          } else {
            await loadLib('opencc');
            var map = window.__T2S_MAP;
            if (!map) {
              map = {}; var cvr = new window.OpenCC.Converter({ from: 'cn', to: 'tw' });
              for (var cp = 0x3400; cp <= 0x9FFF; cp++) {
                var sc = String.fromCodePoint(cp), tc = cvr(sc);
                if (tc.length === 1 && tc !== sc) map[tc] = sc;
              }
              window.__T2S_MAP = map;
            }
            out.textContent = Array.from(text).map(function (ch) { return map[ch] || ch; }).join('');
          }
          out.classList.remove('err'); root.querySelector('#tcOutMeta').textContent = out.textContent.length + ' 字符';
        } catch (e) { out.textContent = '错误：' + e.message; out.classList.add('err'); }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      root.querySelector('[data-act="sample"]').onclick = function () { input.value = '软件开发的目的是解决问题，让工具更好用。'; run(); };
      root.querySelector('[data-act="copy"]').onclick = foot.querySelector('[data-act="copy2"]').onclick = function () { copy(out.textContent); };
    }
  };

  reg('pinyin-tool', textTool({
    placeholder: '输入中文，生成带声调拼音…', action: '生成拼音', example: '中国人',
    controls: '<label>声调 <select data-param="tone"><option value="symbol">带声调符号</option><option value="num">数字声调</option><option value="none">无调</option></select></label><label>分隔 <select data-param="sep"><option value="space">空格</option><option value="none">不分隔</option><option value="dash">-</option></select></label><label><input type="checkbox" data-param="first" checked> 首字母</label>',
    run: function (s, root) {
      if (!window.pinyinPro) throw new Error('拼音组件加载中，请稍后重试');
      var lib = window.pinyinPro, p = lib.pinyin(s, { toneType: param(root, 'tone', 'symbol'), type: 'array', nonZh: 'consecutive' }), sep = param(root, 'sep', 'space') === 'none' ? '' : param(root, 'sep', 'space') === 'dash' ? '-' : ' ';
      var line = p.join(sep);
      if (checked(root, 'first')) line += '\n\n首字母：' + lib.pinyin(s, { pattern: 'first', type: 'array', nonZh: 'consecutive' }).join('');
      return line;
    },
    afterMount: function (root, foot, run) {
      loadLib('pinyin').then(function () { if (root.querySelector('#tcInput').value.trim()) run(); }, function (e) { toast(e.message); });
    }
  }));

  IMPL['number-en'] = {
    render: function () {
      return {
        body: '<div class="tc-formgrid three">' + field('数字', 'num', 'text', '1234567.89') + field('格式', 'fmt', 'select', 'en', [['en', '英文单词'], ['cn', '中文大写'], ['money-en', '英文金额'], ['money-cn', '人民币大写'], ['group', '千分位']]) + '</div>' +
          '<div class="tc-result" id="tcResult" style="min-height:180px"><span class="tc-mini">输入数字后转换</span></div><div class="tc-note">支持最多 15 位整数；小数按两位处理（金额模式）。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">转换</button></div>'
      };
    },
    mount: function (root, foot) {
      var ZERO = '零', DIG = '零壹贰叁肆伍陆柒捌玖', UNIT = ['', '拾', '佰', '仟'], BIG = ['', '万', '亿', '兆'];
      function cnInt(n) {
        if (n === 0) return ZERO;
        var groups = [], g = 0;
        while (n > 0) { groups.push(n % 10000); n = Math.floor(n / 10000); g++; }
        var out = '';
        for (var i = groups.length - 1; i >= 0; i--) {
          var part = groups[i], str = '', zero = false;
          if (!part) { if (out && out.charAt(out.length - 1) !== ZERO) out += ZERO; continue; }
          for (var p = 3; p >= 0; p--) {
            var d = Math.floor(part / Math.pow(10, p)) % 10;
            if (d === 0) { if (str) zero = true; }
            else { if (zero) { str += ZERO; zero = false; } str += DIG[d] + UNIT[p]; }
          }
          if (out && part < 1000 && out.charAt(out.length - 1) !== ZERO) out += ZERO;
          out += str + BIG[i];
        }
        return out.replace(/零+$/, '');
      }
      function enInt(n) {
        var ones = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
        var tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
        function under1000(x) { var s = ''; if (x >= 100) { s = ones[Math.floor(x / 100)] + ' hundred'; x %= 100; if (x) s += ' and '; } if (x >= 20) { s += tens[Math.floor(x / 10)] + (x % 10 ? '-' + ones[x % 10] : ''); } else if (x) s += ones[x]; return s; }
        if (n === 0) return 'zero'; var parts = [], scales = ['', 'thousand', 'million', 'billion', 'trillion'];
        var g = 0; while (n > 0) { var part = n % 1000; if (part) parts.unshift(under1000(part) + (scales[g] ? ' ' + scales[g] : '')); n = Math.floor(n / 1000); g++; }
        return parts.join(' ');
      }
      function run() {
        try {
          var raw = String(vals(root).num || '').replace(/,/g, '').trim(), fmt = vals(root).fmt;
          if (!/^-?\d+(\.\d+)?$/.test(raw)) throw new Error('请输入有效数字');
          var neg = raw[0] === '-'; if (neg) raw = raw.slice(1);
          var ip = raw.split('.')[0].replace(/^0+(?=\d)/, ''), fp = (raw.split('.')[1] || '').slice(0, 2).padEnd(2, '0');
          if (ip.length > 15) throw new Error('整数最多 15 位');
          var n = parseInt(ip || '0', 10), cents = parseInt(fp || '0', 10), res;
          if (fmt === 'en') res = enInt(n) + (fp !== '00' ? ' point ' + fp.split('').map(function (d) { return ['zero','one','two','three','four','five','six','seven','eight','nine'][+d]; }).join(' ') : '');
          else if (fmt === 'cn') res = cnInt(n) + (fp !== '00' ? '点' + fp.split('').map(function (d) { return DIG[+d]; }).join('') : '');
          else if (fmt === 'money-en') res = enInt(n) + ' dollars' + (cents ? ' and ' + enInt(cents) + ' cents' : '');
          else if (fmt === 'money-cn') res = '人民币' + (n ? cnInt(n) + '元' : '') + (cents ? (n && cents < 10 ? ZERO : '') + cnInt(cents) + '角' : '') + (!cents ? '整' : '');
          else res = Number(raw).toLocaleString('en-US', { maximumFractionDigits: 2 });
          if (neg) res = '负 ' + res;
          setResult('<div class="big" style="line-height:1.6;word-break:break-word">' + esc(res) + '</div><div class="tc-note">输入 ' + esc(raw) + ' · 格式 ' + esc(fmt) + '</div>');
        } catch (e) { setResult('错误：' + esc(e.message), true); }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="copy"]').onclick = function () { copy($('tcResult').innerText || ''); };
      run();
    }
  };

  /* ================= 网络与站长 ================= */
  var HTTP_STATUS = { 100:'Continue',101:'Switching Protocols',103:'Early Hints',200:'OK',201:'Created',202:'Accepted',203:'Non-Authoritative Information',204:'No Content',205:'Reset Content',206:'Partial Content',300:'Multiple Choices',301:'Moved Permanently',302:'Found',303:'See Other',304:'Not Modified',307:'Temporary Redirect',308:'Permanent Redirect',400:'Bad Request',401:'Unauthorized',402:'Payment Required',403:'Forbidden',404:'Not Found',405:'Method Not Allowed',406:'Not Acceptable',407:'Proxy Authentication Required',408:'Request Timeout',409:'Conflict',410:'Gone',411:'Length Required',412:'Precondition Failed',413:'Payload Too Large',414:'URI Too Long',415:'Unsupported Media Type',416:'Range Not Satisfiable',417:'Expectation Failed',418:"I'm a teapot",422:'Unprocessable Entity',425:'Too Early',426:'Upgrade Required',428:'Precondition Required',429:'Too Many Requests',431:'Request Header Fields Too Large',451:'Unavailable For Legal Reasons',500:'Internal Server Error',501:'Not Implemented',502:'Bad Gateway',503:'Service Unavailable',504:'Gateway Timeout',505:'HTTP Version Not Supported',507:'Insufficient Storage',508:'Loop Detected',510:'Not Extended',511:'Network Authentication Required' };
  IMPL['http-status'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>查询 <input id="hsQ" placeholder="状态码 / 关键词 / 分类" style="width:200px"></label><label>分类 <select id="hsCat"><option value="all">全部</option><option value="2">2xx 成功</option><option value="3">3xx 重定向</option><option value="4">4xx 客户端</option><option value="5">5xx 服务端</option></select></label></div>' +
          '<div class="tc-result" id="tcResult" style="min-height:340px"></div><div class="tc-note">HTTP 状态码参考表 · 本机离线数据 · 共 ' + Object.keys(HTTP_STATUS).length + ' 条</div>',
        foot: '<div class="left"><button class="btn" data-act="copy">复制筛选结果</button></div><div class="right"><button class="btn pri big" data-act="run">筛选</button></div>'
      };
    },
    mount: function (root, foot) {
      function run() {
        var q = ($('hsQ').value || '').trim().toLowerCase(), cat = $('hsCat').value, rows = [];
        Object.keys(HTTP_STATUS).forEach(function (code) { var name = HTTP_STATUS[code]; if (cat !== 'all' && code[0] !== cat) return; if (q && (code.indexOf(q) < 0 && name.toLowerCase().indexOf(q) < 0)) return; rows.push([code, name, { 1:'信息',2:'成功',3:'重定向',4:'客户端错误',5:'服务端错误' }[code[0]]]); });
        setResult(rows.length ? '<table><tr><th>状态码</th><th>含义</th><th>类别</th></tr>' + rows.map(function (r) { return '<tr><th>' + r[0] + '</th><td>' + esc(r[1]) + '</td><td>' + r[2] + '</td></tr>'; }).join('') + '</table>' : '<span class="tc-mini">没有匹配的状态码</span>');
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      $('hsQ').addEventListener('input', run); $('hsCat').onchange = run;
      foot.querySelector('[data-act="copy"]').onclick = function () { copy($('tcResult').innerText || ''); };
      run();
    }
  };

  function ipToInt(ip) { var p = ip.split('.'); if (p.length !== 4) throw new Error('IPv4 格式错误：' + ip); var n = 0; p.forEach(function (x) { var v = parseInt(x, 10); if (!/^\d+$/.test(x) || v < 0 || v > 255) throw new Error('IPv4 段应在 0–255：' + ip); n = (n << 8) + v; }); return n >>> 0; }
  function intToIp(n) { return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); }
  IMPL['subnet-calc'] = {
    render: function () {
      return {
        body: '<div class="tc-formgrid three">' + field('IPv4 地址', 'ip', 'text', '192.168.1.10') + field('CIDR 前缀', 'cidr', 'number', '24') + '</div>' +
          '<div class="tc-result" id="tcResult" style="min-height:240px"><span class="tc-mini">输入后计算网段</span></div><div class="tc-note">IPv4 子网计算 · 本机位运算 · 不做任何网络探测。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">计算</button></div>'
      };
    },
    mount: function (root, foot) {
      var last = '';
      function run() {
        try {
          var v = vals(root), cidr = Math.round(num(v.cidr, 24));
          if (cidr < 0 || cidr > 32) throw new Error('CIDR 前缀应在 0–32');
          var ip = ipToInt(v.ip), mask = cidr === 0 ? 0 : (0xFFFFFFFF << (32 - cidr)) >>> 0, network = (ip & mask) >>> 0, broadcast = (network | (~mask >>> 0)) >>> 0;
          var usable = cidr >= 31 ? Math.pow(2, 32 - cidr) : Math.pow(2, 32 - cidr) - 2;
          var first = cidr >= 31 ? network : network + 1, lastIp = cidr >= 31 ? broadcast : broadcast - 1;
          var rows = [['网络地址', intToIp(network) + '/' + cidr], ['子网掩码', intToIp(mask)], ['通配符掩码', intToIp(~mask >>> 0)], ['广播地址', intToIp(broadcast)], ['可用主机范围', intToIp(first) + ' – ' + intToIp(lastIp)], ['可用主机数', usable.toLocaleString()], ['地址总数', Math.pow(2, 32 - cidr).toLocaleString()], ['IP 类别', ip >= 0xE0000000 ? '组播/保留' : ip >= 0xC0000000 ? 'C 类' : ip >= 0x80000000 ? 'B 类' : ip >= 0x0A000000 && ip <= 0x0AFFFFFF ? 'A 类 · 私有' : 'A 类']];
          last = rows.map(function (r) { return r[0] + '：' + r[1]; }).join('\n');
          setResult('<div class="big">' + intToIp(network) + '/' + cidr + '</div><div class="grid">' + rows.map(function (r) { return '<div class="kv"><small>' + r[0] + '</small><b>' + esc(r[1]) + '</b></div>'; }).join('') + '</div>');
        } catch (e) { setResult('错误：' + esc(e.message), true); }
      }
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="copy"]').onclick = function () { copy(last); };
      Array.prototype.forEach.call(root.querySelectorAll('[data-field]'), function (el) { el.oninput = run; });
      run();
    }
  };

  /* ================= 娱乐与趣味 ================= */
  IMPL['wheel'] = {
    render: function () {
      return {
        body: '<div class="tc-imgside"><div style="display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:360px"><canvas id="wheelCanvas" width="420" height="420" style="max-width:100%;height:auto"></canvas><button class="btn pri big" data-act="spin" style="margin-top:12px;min-width:180px">开始转盘</button></div>' +
          '<div class="tc-imgops">' + field('选项（每行一个）', 'items', 'textarea', '火锅\n烧烤\n日料\n家常菜\n面条\n轻食') + '<div class="tc-controls"><label><input type="checkbox" data-param="remove" checked> 抽中后移除</label><label><input type="checkbox" data-param="sound" checked> 声音</label></div><div class="tc-result" id="tcResult"><span class="tc-mini">点击开始转盘</span></div></div></div>',
        foot: '<div class="left"><button class="btn" data-act="reset">重置</button></div><div class="right"><button class="btn pri big" data-act="spin2">开始转盘</button></div>'
      };
    },
    mount: function (root, foot) {
      var canvas = root.querySelector('#wheelCanvas'), ctx = canvas.getContext('2d'), angle = 0, spinning = false, pool = [], current = null;
      function getItems() { return String(vals(root).items || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean); }
      function draw() {
        var items = pool.length ? pool : getItems(), n = items.length, cx = 210, cy = 210, r = 190;
        ctx.clearRect(0, 0, 420, 420); ctx.save(); ctx.translate(cx, cy); ctx.rotate(angle);
        if (!n) { ctx.fillStyle = '#F3F6FB'; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#8FA0BA'; ctx.font = '14px "Microsoft YaHei"'; ctx.fillText('请填写选项', -42, 0); }
        for (var i = 0; i < n; i++) {
          var a0 = i * Math.PI * 2 / n, a1 = (i + 1) * Math.PI * 2 / n;
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, r, a0, a1); ctx.closePath();
          ctx.fillStyle = ['#2456C4', '#4C82E8', '#7DA7F2', '#E8B44C', '#5BB59A', '#D97C8A', '#8E7BE8', '#59A9C9'][i % 8]; ctx.fill();
          ctx.save(); ctx.rotate(a0 + Math.PI / n); ctx.fillStyle = '#fff'; ctx.font = '600 13px "Microsoft YaHei"'; ctx.textAlign = 'center'; ctx.fillText(items[i].length > 8 ? items[i].slice(0, 8) + '…' : items[i], r * .62, 4); ctx.restore();
        }
        ctx.beginPath(); ctx.arc(0, 0, 34, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#E4EBF5'; ctx.stroke();
        ctx.restore();
        ctx.save();
        ctx.beginPath(); ctx.moveTo(cx, cy - r - 2); ctx.lineTo(cx - 12, cy - r - 24); ctx.lineTo(cx + 12, cy - r - 24); ctx.closePath(); ctx.fillStyle = '#2456C4'; ctx.fill(); ctx.restore();
      }
      function spin() {
        if (spinning) return;
        var items = getItems(); if (items.length < 2) return toast('至少填写 2 个选项');
        pool = items.slice(); spinning = true; current = null;
        var target = Math.random() * Math.PI * 2 + Math.PI * 5, start = angle, t0 = performance.now(), dur = 4200;
        function frame(t) {
          var p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
          angle = start + target * e; draw();
          if (p < 1) requestAnimationFrame(frame);
          else {
            spinning = false; var n = pool.length, norm = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
            var idx = Math.floor(((Math.PI * 2 - norm) % (Math.PI * 2)) / (Math.PI * 2 / n)) % n;
            current = pool[idx];
            setResult('<div class="big">🎉 ' + esc(current) + '</div><div class="tc-note">指针指向 · 第 ' + (idx + 1) + ' 个选项</div>');
            if (checked(root, 'remove') && pool.length > 1) pool.splice(idx, 1);
          }
        }
        requestAnimationFrame(frame);
      }
      foot.querySelector('[data-act="spin2"]').onclick = spin;
      root.querySelector('[data-act="spin"]').onclick = spin;
      foot.querySelector('[data-act="reset"]').onclick = function () { pool = getItems(); angle = 0; current = null; draw(); setResult('<span class="tc-mini">已重置全部选项</span>'); };
      root.querySelector('[data-field="items"]').onchange = function () { pool = getItems(); draw(); };
      draw();
    }
  };

  /* ================= 86 版补齐：11 个本机工具 ================= */

  /* ---------- 字符素材库 ---------- */
  var CHAR_GROUPS = [
    { name: '常用标点', chars: '， 。 、 ； ： ？ ！ “ ” ‘ ’ （ ） 【 】 《 》 〈 〉 … — · ～' },
    { name: '数学符号', chars: '＋ － × ÷ ＝ ≠ ≈ ∞ ∑ ∏ √ ∓ ± ≤ ≥ ＜ ＞ ∪ ∩ ∈ ∉ ⊂ ⊃ ∠ ⊥ ∥' },
    { name: '箭头', chars: '← → ↑ ↓ ↔ ↕ ⇦ ⇨ ⇧ ⇩ ➔ ➜ ➤ ▶ ◀ ▲ ▼' },
    { name: '图形标记', chars: '● ○ ■ □ ▲ △ ▼ ▽ ◆ ◇ ★ ☆ ✓ ✔ ✗ ✘ ✚ ✖' },
    { name: '货币', chars: '¥ € $ £ ₩ ₽ ₹ ₫ ₴ ₪' },
    { name: '带圈序号', chars: '① ② ③ ④ ⑤ ⑥ ⑦ ⑧ ⑨ ⑩ ⑪ ⑫ ⑴ ⑵ ⑶ ⑷ ⑸ ⑹' },
    { name: '常用 Emoji', chars: '😀 😁 😂 🤣 😊 😍 🤔 😴 😭 😡 👍 👏 🙏 🎉 🔥 💡 ✅ ❌ ❤️' },
    { name: '颜文字', chars: '(￣▽￣)ノ (・ω・) (｡･ω･｡) (╯°□°）╯︵ ┻━┻ ヽ(￣ω￣(￣ω￣〃)ゞ (๑•̀ㅂ•́)و✧' }
  ];
  IMPL['char-library'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>搜索 <input id="clSearch" placeholder="输入符号或分组名" style="width:220px"></label><label>分组 <select id="clGroup"><option value="all">全部分组</option>' +
          CHAR_GROUPS.map(function (g, i) { return '<option value="' + i + '">' + esc(g.name) + '</option>'; }).join('') + '</select></label></div>' +
          '<div class="tc-result" id="tcResult" style="min-height:300px"></div>' +
          '<div class="tc-note">点击任意字符即可复制 · 全部离线，不上传内容</div>',
        foot: '<div class="left"><button class="btn" data-act="copyall">复制当前列表</button></div><div class="right"><button class="btn pri big" data-act="refresh">刷新</button></div>'
      };
    },
    mount: function (root, foot) {
      var last = '';
      function render() {
        var q = String($('clSearch').value || '').trim(), gi = $('clGroup').value, out = [];
        CHAR_GROUPS.forEach(function (g, i) {
          if (gi !== 'all' && String(i) !== gi) return;
          if (q && g.name.indexOf(q) < 0 && g.chars.indexOf(q) < 0) return;
          out.push('<div style="margin:10px 0 6px"><b style="color:#51627a;font-size:12px">' + esc(g.name) + '</b></div>');
          out.push('<div style="display:flex;flex-wrap:wrap;gap:8px">' + g.chars.split(' ').map(function (ch) {
            return '<button class="btn" data-char="' + esc(ch) + '" title="点击复制" style="font-size:18px;min-width:48px;padding:8px 10px">' + esc(ch) + '</button>';
          }).join('') + '</div>');
        });
        last = out.join('');
        setResult(last || '<span class="tc-mini">没有匹配的字符</span>');
      }
      $('clSearch').addEventListener('input', render);
      $('clGroup').addEventListener('change', render);
      $('tcResult').addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('[data-char]') : null;
        if (b) copy(b.getAttribute('data-char'));
      });
      foot.querySelector('[data-act="copyall"]').onclick = function () { copy($('tcResult').innerText || ''); };
      foot.querySelector('[data-act="refresh"]').onclick = render;
      render();
    }
  };

  /* ---------- 税费计算 ---------- */
  IMPL['tax-calc'] = formTool({
    action: '计算税费',
    intro: '个税按月度综合所得估算；发票按单一税率计算，结果仅供日常参考。',
    fields: [
      field('计算类型', 'kind', 'select', 'salary', [['salary', '个人所得税（月薪）'], ['invoice', '发票税点']]),
      field('月收入 / 金额', 'gross', 'number', '10000'),
      field('五险一金', 'social', 'number', '2000'),
      field('专项附加扣除', 'special', 'number', '0'),
      field('发票税率 %', 'rate', 'number', '6'),
      field('金额是否含税', 'inclusive', 'select', 'yes', [['yes', '含税金额'], ['no', '不含税金额']])
    ],
    grid: 'two',
    run: function (v) {
      var kind = v.kind, gross = Math.max(0, num(v.gross));
      if (kind === 'invoice') {
        var rate = Math.max(0, num(v.rate)) / 100, net, tax, total;
        if (v.inclusive === 'yes') { total = gross; net = rate ? total / (1 + rate) : total; tax = total - net; }
        else { net = gross; tax = net * rate; total = net + tax; }
        return '<div class="big">税额 ' + money(tax) + '</div><div class="grid">' +
          [['不含税金额', money(net)], ['税率', (rate * 100).toFixed(2) + '%'], ['价税合计', money(total)]].map(function (x) {
            return '<div class="kv"><small>' + x[0] + '</small><b>' + x[1] + '</b></div>';
          }).join('') + '</div><div class="tc-note">按单一税率估算，未考虑附加税与优惠政策。</div>';
      }
      var social = Math.max(0, num(v.social)), special = Math.max(0, num(v.special));
      var base = Math.max(0, gross - social - special - 5000);
      var brackets = [[3000, .03, 0], [12000, .1, 210], [25000, .2, 1410], [35000, .25, 2660], [55000, .3, 4410], [80000, .35, 7160], [Infinity, .45, 15160]];
      var row = brackets.filter(function (b) { return base <= b[0]; })[0] || brackets[brackets.length - 1];
      var tax = Math.max(0, base * row[1] - row[2]), net = gross - social - tax;
      return '<div class="big">应缴个税 ' + money(tax) + '</div><div class="grid">' +
        [['税前月收入', money(gross)], ['五险一金', money(social)], ['专项附加扣除', money(special)], ['应纳税所得额', money(base)], ['到手估算', money(net)], ['实际税负', gross ? (tax / gross * 100).toFixed(1) + '%' : '0%']].map(function (x) {
          return '<div class="kv"><small>' + x[0] + '</small><b>' + x[1] + '</b></div>';
        }).join('') + '</div><div class="tc-note">起征点按 5000 元/月，适用月度税率表；不含年终奖、劳务报酬等特殊口径。</div>';
    }
  });

  /* ---------- 房租/费用分摊 ---------- */
  IMPL['rent-split'] = formTool({
    action: '计算分摊',
    intro: '把房租、水电和其他公共费用按人数平均，或按每人居住天数分摊。',
    fields: [
      field('房租总额', 'rent', 'number', '3000'),
      field('水电燃气', 'utility', 'number', '300'),
      field('其他费用', 'other', 'number', '0'),
      field('人数', 'people', 'number', '3'),
      field('分摊方式', 'mode', 'select', 'equal', [['equal', '按人数平均'], ['days', '按居住天数']]),
      field('每人天数（逗号分隔）', 'days', 'text', '30,30,15')
    ],
    grid: 'two',
    run: function (v) {
      var pool = Math.max(0, num(v.rent)) + Math.max(0, num(v.utility)) + Math.max(0, num(v.other));
      var people = Math.max(1, Math.round(num(v.people, 1))), rows = [], total = 0;
      if (v.mode === 'days') {
        var days = String(v.days || '').split(/[,，\s]+/).map(function (x) { return Math.max(0, num(x)); }).filter(function (x) { return x > 0; });
        if (!days.length) throw new Error('请填写每人居住天数');
        var sumDays = days.reduce(function (a, b) { return a + b; }, 0);
        days.forEach(function (d, i) { var share = pool * d / sumDays; total += share; rows.push([String(i + 1), d + ' 天', money(share)]); });
      } else {
        var per = pool / people;
        for (var i = 0; i < people; i++) { total += per; rows.push([String(i + 1), '平均', money(per)]); }
      }
      return '<div class="big">合计 ' + money(pool) + '</div><div class="grid">' +
        [['分摊人数', people + ' 人'], ['每人平均', money(pool / people)], ['分摊合计', money(total)]].map(function (x) {
          return '<div class="kv"><small>' + x[0] + '</small><b>' + x[1] + '</b></div>';
        }).join('') + '</div><table><tr><th>成员</th><th>依据</th><th>应分摊</th></tr>' +
        rows.map(function (r) { return '<tr><th>' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td></tr>'; }).join('') +
        '</table><div class="tc-note">金额按两位小数四舍五入，最后一人可自行补齐尾差。</div>';
    }
  });

  /* ---------- 计时工具 ---------- */
  IMPL['timer-tool'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>模式 <select id="tmMode"><option value="countdown">倒计时</option><option value="stopwatch">秒表</option><option value="pomodoro">番茄钟 25 分钟</option></select></label><label>分 <input id="tmMin" type="number" min="0" max="999" value="5" style="width:90px"></label><label>秒 <input id="tmSec" type="number" min="0" max="59" value="0" style="width:90px"></label></div>' +
          '<div class="tc-result" id="tcResult" style="text-align:center;padding:30px 16px"><div id="tmDisplay" style="font-size:60px;font-weight:700;letter-spacing:2px;color:#1f3558;font-variant-numeric:tabular-nums">05:00.0</div><div id="tmState" class="tc-note" style="margin-top:8px">准备开始</div></div>' +
          '<div class="tc-note">计时在工具面板内运行，关闭面板即停止；不写入系统闹钟。</div>',
        foot: '<div class="left"><button class="btn" data-act="reset">重置</button></div><div class="right"><button class="btn pri big" data-act="toggle">开始</button></div>'
      };
    },
    mount: function (root, foot) {
      var modeEl = root.querySelector('#tmMode'), minEl = root.querySelector('#tmMin'), secEl = root.querySelector('#tmSec');
      var display = root.querySelector('#tmDisplay'), stateEl = root.querySelector('#tmState'), btn = foot.querySelector('[data-act="toggle"]');
      var running = false, remain = 0, elapsed = 0, startAt = 0, timer = null;
      function fmt(ms) {
        ms = Math.max(0, ms); var total = Math.floor(ms / 1000), m = Math.floor(total / 60), s = total % 60, d = Math.floor((ms % 1000) / 100);
        return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s + '.' + d;
      }
      function duration() {
        if (modeEl.value === 'pomodoro') return 25 * 60 * 1000;
        return Math.max(0, num(minEl.value)) * 60000 + Math.min(59, Math.max(0, num(secEl.value))) * 1000;
      }
      function setDisplay() {
        if (modeEl.value === 'stopwatch') display.textContent = fmt(elapsed);
        else display.textContent = fmt(remain);
      }
      function stop() { running = false; clearInterval(timer); timer = null; btn.textContent = '继续'; }
      function reset() {
        running = false; clearInterval(timer); timer = null; elapsed = 0; remain = duration(); startAt = 0;
        btn.textContent = '开始'; stateEl.textContent = '准备开始'; setDisplay();
      }
      function tick() {
        var now = performance.now();
        if (modeEl.value === 'stopwatch') { elapsed += now - startAt; startAt = now; setDisplay(); }
        else {
          remain = Math.max(0, remain - (now - startAt)); startAt = now; setDisplay();
          if (remain <= 0) { running = false; clearInterval(timer); timer = null; btn.textContent = '开始'; stateEl.textContent = '时间到'; toast('计时结束'); }
        }
      }
      function start() {
        if (running) { stop(); stateEl.textContent = '已暂停'; return; }
        if (modeEl.value !== 'stopwatch' && remain <= 0) remain = duration();
        if (modeEl.value !== 'stopwatch' && remain <= 0) { toast('请先设置倒计时时长'); return; }
        running = true; startAt = performance.now(); stateEl.textContent = '计时中…'; btn.textContent = '暂停';
        clearInterval(timer); timer = setInterval(tick, 100);
      }
      modeEl.addEventListener('change', function () {
        if (modeEl.value === 'pomodoro') { minEl.value = 25; secEl.value = 0; minEl.disabled = true; secEl.disabled = true; }
        else { minEl.disabled = false; secEl.disabled = false; if (modeEl.value === 'countdown' && num(minEl.value) === 25 && num(secEl.value) === 0) { minEl.value = 5; } }
        reset();
      });
      minEl.addEventListener('input', function () { if (!running) { remain = duration(); setDisplay(); } });
      secEl.addEventListener('input', function () { if (!running) { remain = duration(); setDisplay(); } });
      btn.onclick = start;
      foot.querySelector('[data-act="reset"]').onclick = reset;
      reset();
      return function () { clearInterval(timer); };
    }
  };

  /* ---------- 图片取色 / 配色 ---------- */
  IMPL['image-color'] = {
    render: function () {
      return {
        body: '<div class="tc-imgside"><div>' + dropZone('icxDrop', 'image/*', false, '选择图片', '点击图片任意位置取色') +
          '<div class="tc-preview" id="icxPrev" style="margin-top:10px;min-height:260px"><span class="tc-mini">图片预览</span></div></div>' +
          '<div class="tc-imgops"><div class="tc-result" id="tcResult"><span class="tc-mini">选择图片后点击取色</span></div>' +
          '<div id="icxPalette" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px"></div>' +
          '<div class="tc-note">Canvas 本机取色，图片不上传；主色按 RGB 分桶统计。</div></div></div>',
        foot: '<div class="left"><button class="btn" data-act="copy">复制取色值</button></div><div class="right"><button class="btn pri big" data-act="reset">重新选图</button></div>'
      };
    },
    mount: function (root, foot) {
      var file = null, canvas = null, ctx = null, selected = '';
      function hex(r, g, b) { return '#' + [r, g, b].map(function (v) { return ('0' + v.toString(16)).slice(-2); }).join('').toUpperCase(); }
      function hsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        var mx = Math.max(r, g, b), mn = Math.min(r, g, b), h = 0, s = 0, l = (mx + mn) / 2, d = mx - mn;
        if (d) { s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); if (mx === r) h = (g - b) / d + (g < b ? 6 : 0); else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h /= 6; }
        return 'H ' + Math.round(h * 360) + '° · S ' + Math.round(s * 100) + '% · L ' + Math.round(l * 100) + '%';
      }
      function pick(x, y) {
        var d = ctx.getImageData(x, y, 1, 1).data, h = hex(d[0], d[1], d[2]);
        selected = h;
        setResult('<div style="display:flex;align-items:center;gap:14px"><div style="width:64px;height:64px;border-radius:12px;border:1px solid #dbe4f1;background:' + h + '"></div><div><div class="big" style="margin:0">' + h + '</div><div class="tc-mini">RGB ' + d[0] + ', ' + d[1] + ', ' + d[2] + ' · ' + hsl(d[0], d[1], d[2]) + '</div></div></div>');
      }
      function palette() {
        var t = document.createElement('canvas'); t.width = 64; t.height = 64;
        var x = t.getContext('2d'); x.drawImage(canvas, 0, 0, 64, 64);
        var data = x.getImageData(0, 0, 64, 64).data, map = {};
        for (var i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 16) continue;
          var key = (data[i] >> 4) + ',' + (data[i + 1] >> 4) + ',' + (data[i + 2] >> 4);
          if (!map[key]) map[key] = { n: 0, r: 0, g: 0, b: 0 };
          map[key].n++; map[key].r += data[i]; map[key].g += data[i + 1]; map[key].b += data[i + 2];
        }
        var list = Object.keys(map).map(function (k) { var m = map[k]; return { n: m.n, r: Math.round(m.r / m.n), g: Math.round(m.g / m.n), b: Math.round(m.b / m.n) }; })
          .sort(function (a, b) { return b.n - a.n; }).slice(0, 10);
        var box = root.querySelector('#icxPalette');
        box.innerHTML = list.map(function (c) { var h = hex(c.r, c.g, c.b); return '<button class="btn" data-char="' + h + '" title="点击复制" style="background:' + h + ';color:' + (c.r + c.g + c.b > 380 ? '#1f3558' : '#fff') + ';border:1px solid #dbe4f1;font-family:monospace">' + h + '</button>'; }).join('');
        box.onclick = function (e) { var b = e.target.closest('[data-char]'); if (b) copy(b.getAttribute('data-char')); };
      }
      function run() {
        if (!file) { setResult('请先选择图片', true); return; }
        loadImg(file).then(function (o) {
          var prev = root.querySelector('#icxPrev');
          canvas = fitCanvas(o.img, 560, 420); ctx = canvas.getContext('2d', { willReadFrequently: true });
          canvas.style.maxWidth = '100%'; canvas.style.height = 'auto'; canvas.style.borderRadius = '10px';
          prev.innerHTML = ''; prev.appendChild(canvas);
          canvas.addEventListener('click', function (e) {
            var r = canvas.getBoundingClientRect();
            var x = Math.max(0, Math.min(canvas.width - 1, Math.round((e.clientX - r.left) * canvas.width / r.width)));
            var y = Math.max(0, Math.min(canvas.height - 1, Math.round((e.clientY - r.top) * canvas.height / r.height)));
            pick(x, y);
          });
          revoke(o); palette();
          setResult('<span class="tc-mini">图片已载入，点击左侧图片取色；下方是主色板。</span>');
        }).catch(function (e) { setResult('错误：' + esc(e.message), true); });
      }
      bindDrop('icxDrop', function (files) { file = files[0]; run(); });
      foot.querySelector('[data-act="copy"]').onclick = function () { if (selected) copy(selected); else toast('还没有取色'); };
      foot.querySelector('[data-act="reset"]').onclick = function () { file = null; canvas = null; ctx = null; selected = ''; root.querySelector('#icxPrev').innerHTML = '<span class="tc-mini">图片预览</span>'; root.querySelector('#icxPalette').innerHTML = ''; setResult('<span class="tc-mini">选择图片后点击取色</span>'); };
    }
  };

  /* ---------- 文本脱敏 ---------- */
  IMPL['text-mask'] = textTool({
    placeholder: '粘贴包含手机号、身份证、邮箱、银行卡或 IP 的文本…',
    action: '脱敏',
    controls: '<label><input type="checkbox" data-param="phone" checked> 手机号</label><label><input type="checkbox" data-param="idcard" checked> 身份证</label><label><input type="checkbox" data-param="email" checked> 邮箱</label><label><input type="checkbox" data-param="bank" checked> 银行卡</label><label><input type="checkbox" data-param="ip" checked> IP</label><label>自定义词 <input type="text" data-param="words" placeholder="多个用逗号分隔" style="width:150px"></label>',
    example: '联系人 13800138000，身份证 110101199001011234，邮箱 test@example.com，银行卡 6222021234567890123，IP 192.168.1.20。',
    run: function (s, root) {
      var out = String(s || '');
      if (checked(root, 'idcard')) {
        out = out.replace(/\b\d{17}[\dXx]\b/g, function (m) { return m.slice(0, 6) + '********' + m.slice(14); });
        out = out.replace(/\b\d{15}\b/g, function (m) { return m.slice(0, 6) + '******' + m.slice(12); });
      }
      if (checked(root, 'bank')) out = out.replace(/\b\d{16,19}\b/g, function (m) { return m.slice(0, 4) + ' **** **** ' + m.slice(-4); });
      if (checked(root, 'phone')) out = out.replace(/\b1[3-9]\d{9}\b/g, function (m) { return m.slice(0, 3) + '****' + m.slice(7); });
      if (checked(root, 'email')) out = out.replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+)/g, '$1***@$2');
      if (checked(root, 'ip')) out = out.replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g, '$1.$2.*.*');
      var words = String(param(root, 'words', '') || '').split(/[,，\s]+/).map(function (w) { return w.trim(); }).filter(function (w) { return w.length > 1; });
      words.forEach(function (w) { out = out.split(w).join(w[0] + '***'); });
      return out;
    }
  });

  /* ---------- SVG 压缩 ---------- */
  IMPL['svg-compress'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label><input type="checkbox" data-param="comments" checked> 去注释</label><label><input type="checkbox" data-param="metadata" checked> 去 metadata/desc/title</label><label><input type="checkbox" data-param="space" checked> 压缩空白</label><label>小数位 <input type="number" data-param="precision" min="0" max="4" value="2" style="width:80px"></label></div>' +
          '<div class="tc-split"><div class="tc-pane"><div class="tc-pane-head"><span>原始 SVG</span><span class="ops"><button data-act="paste">粘贴</button><button data-act="sample">示例</button></span></div><div class="tc-pane-body"><textarea id="svgIn" placeholder="粘贴 SVG 代码…"></textarea></div></div>' +
          '<div class="tc-pane"><div class="tc-pane-head"><span>压缩结果</span><span class="ops"><button data-act="copy">复制</button></span></div><div class="tc-pane-body"><pre class="tc-out" id="svgOut" placeholder="压缩结果"></pre></div></div></div>' +
          '<div class="tc-result" id="tcResult"><span class="tc-mini">等待压缩</span></div><div class="tc-note">只做文本级优化，不改变图形语义；建议保留原文件备份。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy2">复制结果</button></div><div class="right"><button class="btn pri big" data-act="run">压缩 SVG</button></div>'
      };
    },
    mount: function (root, foot) {
      var inp = root.querySelector('#svgIn'), out = root.querySelector('#svgOut');
      function run() {
        try {
          var raw = String(inp.value || '').trim();
          if (!raw || !/<svg[\s>]/i.test(raw)) throw new Error('请输入完整的 SVG 代码');
          var s = raw;
          if (checked(root, 'comments')) s = s.replace(/<!--[\s\S]*?-->/g, '');
          if (checked(root, 'metadata')) s = s.replace(/<(metadata|desc|title)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
          s = s.replace(/<\?xml[\s\S]*?\?>/gi, '');
          if (checked(root, 'space')) s = s.replace(/>\s+</g, '><').replace(/\s{2,}/g, ' ').replace(/\s+\/>/g, '/>').trim();
          var p = Math.max(0, Math.min(4, Math.round(num(param(root, 'precision', 2)))));
          s = s.replace(/-?\d+\.\d+/g, function (m) { var n = (+m).toFixed(p); return n.replace(/\.?0+$/, ''); });
          out.textContent = s;
          var before = new Blob([raw]).size, after = new Blob([s]).size;
          var ratio = before ? ((1 - after / before) * 100).toFixed(1) : '0.0';
          setResult('<div class="grid"><div class="kv"><small>原始</small><b>' + fmtBytes(before) + '</b></div><div class="kv"><small>压缩后</small><b>' + fmtBytes(after) + '</b></div><div class="kv"><small>减少</small><b>' + ratio + '%</b></div></div>');
        } catch (e) { out.textContent = ''; setResult('错误：' + esc(e.message), true); }
      }
      function sample() { inp.value = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80">\n  <!-- demo -->\n  <metadata>demo</metadata>\n  <rect x="10.000" y="10.500" width="100" height="60" rx="8" fill="#2456C4"/>\n  <text x="60" y="46" text-anchor="middle" fill="#fff">SVG</text>\n</svg>'; run(); }
      Array.prototype.forEach.call(root.querySelectorAll('[data-act]'), function (b) {
        b.onclick = function () { var a = b.getAttribute('data-act'); if (a === 'paste') navigator.clipboard.readText().then(function (x) { inp.value = x; run(); }); else if (a === 'sample') sample(); else if (a === 'copy') copy(out.textContent); };
      });
      foot.querySelector('[data-act="run"]').onclick = run;
      foot.querySelector('[data-act="copy2"]').onclick = function () { copy(out.textContent); };
      sample();
    }
  };

  /* ---------- MIME / UA 查询 ---------- */
  var MIME_MAP = { txt: 'text/plain', html: 'text/html', css: 'text/css', js: 'application/javascript', mjs: 'application/javascript', json: 'application/json', xml: 'application/xml', csv: 'text/csv', pdf: 'application/pdf', zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime', avi: 'video/x-msvideo', mkv: 'video/x-matroska', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', apk: 'application/vnd.android.package-archive', exe: 'application/vnd.microsoft.portable-executable', wasm: 'application/wasm', md: 'text/markdown', yaml: 'application/yaml', yml: 'application/yaml' };
  IMPL['mime-ua'] = formTool({
    action: '查询',
    intro: '输入扩展名查 MIME，或输入浏览器 UA 解析系统、浏览器与内核；当前 UA 已预填。',
    fields: [
      field('查询类型', 'mode', 'select', 'ua', [['ua', '解析 UA'], ['mime', 'MIME 类型']]),
      field('查询内容', 'q', 'text', navigator.userAgent)
    ],
    run: function (v) {
      var q = String(v.q || '').trim();
      if (!q) throw new Error('请输入扩展名或 UA');
      if (v.mode === 'mime' || (/^[.\w-]+$/.test(q) && q.indexOf('Mozilla') < 0 && q.indexOf('/') < 0)) {
        var key = q.toLowerCase().replace(/^\./, '');
        if (MIME_MAP[key]) return '<div class="big" style="font-family:monospace;font-size:18px">' + MIME_MAP[key] + '</div><div class="grid"><div class="kv"><small>扩展名</small><b>.' + esc(key) + '</b></div><div class="kv"><small>类型</small><b>' + esc(MIME_MAP[key].split('/')[0]) + '</b></div></div>';
        var hit = Object.keys(MIME_MAP).filter(function (k) { return MIME_MAP[k].indexOf(q.toLowerCase()) >= 0; });
        if (hit.length) return '<table><tr><th>扩展名</th><th>MIME</th></tr>' + hit.map(function (k) { return '<tr><th>.' + k + '</th><td>' + esc(MIME_MAP[k]) + '</td></tr>'; }).join('') + '</table>';
        throw new Error('未收录：' + key);
      }
      var os = '未知', browser = '未知', engine = '未知', mobile = /Android|iPhone|iPad|Mobile/i.test(q);
      if (/Windows NT 10/.test(q)) os = 'Windows 10 / 11';
      else if (/Windows NT 6\.3/.test(q)) os = 'Windows 8.1';
      else if (/Windows NT 6\.1/.test(q)) os = 'Windows 7';
      else if (/Mac OS X/.test(q)) os = 'macOS';
      else if (/Android/.test(q)) os = 'Android';
      else if (/iPhone|iPad/.test(q)) os = 'iOS';
      else if (/Linux/.test(q)) os = 'Linux';
      if (/Edg\//.test(q)) { browser = 'Microsoft Edge'; engine = 'Chromium'; }
      else if (/OPR\//.test(q)) { browser = 'Opera'; engine = 'Chromium'; }
      else if (/Chrome\//.test(q)) { browser = 'Chrome'; engine = 'Chromium'; }
      else if (/Firefox\//.test(q)) { browser = 'Firefox'; engine = 'Gecko'; }
      else if (/Safari\//.test(q)) { browser = 'Safari'; engine = 'WebKit'; }
      else if (/MSIE|Trident/.test(q)) { browser = 'IE'; engine = 'Trident'; }
      var ver = (q.match(/(?:Edg|OPR|Chrome|Firefox|Version)\/([\d.]+)/) || [])[1] || '';
      return '<div class="big">' + esc(browser + (ver ? ' ' + ver : '')) + '</div><div class="grid">' + [['操作系统', os], ['浏览器', browser + (ver ? ' ' + ver : '')], ['内核', engine], ['设备', mobile ? '移动端' : '桌面端']].map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b>' + esc(x[1]) + '</b></div>'; }).join('') + '</div><div class="tc-note" style="word-break:break-all">' + esc(q) + '</div>';
    },
    example: { mode: 'mime', q: '.pdf' }
  });

  /* ---------- 外设测试 ---------- */
  IMPL['device-test'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>测试项 <select id="dtMode"><option value="keyboard">键盘</option><option value="mouse">鼠标 / 指针</option><option value="gamepad">游戏手柄</option></select></label></div>' +
          '<div id="dtKeyboard"><div class="tc-result" id="tcResult" style="min-height:90px"><span class="tc-mini">按下任意键开始检测</span></div><div id="dtKeyList" class="tc-result" style="min-height:70px;display:flex;flex-wrap:wrap;gap:6px"></div><div class="tc-note">只在本机读取键盘事件，不记录输入内容到磁盘。</div></div>' +
          '<div id="dtMouse" style="display:none"><div class="tc-result" id="dtMouseResult" style="min-height:80px"><span class="tc-mini">在下方区域移动、点击或滚动</span></div><div id="dtPad" style="height:220px;border:1px dashed #b8c6de;border-radius:12px;background:#f7faff;display:flex;align-items:center;justify-content:center;color:#8fa0ba;font-size:13px">鼠标 / 触控板测试区</div><div class="tc-note">显示指针坐标、按键和滚轮计数，用于判断外设是否正常。</div></div>' +
          '<div id="dtGamepad" style="display:none"><div class="tc-result" id="dtGameResult" style="min-height:160px"><span class="tc-mini">连接手柄后按任意键，浏览器会识别设备</span></div><div class="tc-note">使用浏览器 Gamepad API；部分手柄需要先按一次按键才会被识别。</div></div>',
        foot: '<div class="left"><button class="btn" data-act="reset">清空状态</button></div><div class="right"><button class="btn pri big" data-act="check">刷新设备</button></div>'
      };
    },
    mount: function (root, foot) {
      var modeEl = root.querySelector('#dtMode'), pressed = {}, lastKey = '—', mx = 0, my = 0, clicks = 0, wheels = 0;
      var keyboard = root.querySelector('#dtKeyboard'), mouse = root.querySelector('#dtMouse'), gamepad = root.querySelector('#dtGamepad');
      function setMode() {
        keyboard.style.display = modeEl.value === 'keyboard' ? '' : 'none';
        mouse.style.display = modeEl.value === 'mouse' ? '' : 'none';
        gamepad.style.display = modeEl.value === 'gamepad' ? '' : 'none';
        if (modeEl.value === 'gamepad') poll();
      }
      function drawKeys() {
        var keys = Object.keys(pressed);
        root.querySelector('#dtKeyList').innerHTML = keys.length ? keys.map(function (k) { return '<span class="tag line" style="padding:4px 8px;font-family:monospace">' + esc(k) + '</span>'; }).join('') : '<span class="tc-mini">当前没有按下的键</span>';
      }
      function kd(e) {
        if (modeEl.value !== 'keyboard') return;
        pressed[e.code || e.key] = true; lastKey = e.key + ' · code ' + (e.code || '—') + ' · keyCode ' + e.keyCode;
        setResult('<div class="big" style="font-family:monospace;font-size:18px">' + esc(lastKey) + '</div><div class="tc-note">按键已响应；可同时按住多个键观察无冲。</div>');
        drawKeys();
      }
      function ku(e) { if (modeEl.value === 'keyboard') { delete pressed[e.code || e.key]; drawKeys(); } }
      function padMove(e) { var r = root.querySelector('#dtPad').getBoundingClientRect(); mx = Math.round(e.clientX - r.left); my = Math.round(e.clientY - r.top); showMouse(); }
      function showMouse() {
        root.querySelector('#dtMouseResult').innerHTML = '<div class="grid"><div class="kv"><small>坐标</small><b>' + mx + ' , ' + my + '</b></div><div class="kv"><small>点击次数</small><b>' + clicks + '</b></div><div class="kv"><small>滚轮次数</small><b>' + wheels + '</b></div></div>' + (lastKey !== '—' ? '<div class="tc-note">最近按键：' + esc(lastKey) + '</div>' : '');
      }
      var pad = root.querySelector('#dtPad');
      pad.addEventListener('pointermove', padMove);
      pad.addEventListener('pointerdown', function (e) { clicks++; showMouse(); });
      pad.addEventListener('wheel', function (e) { e.preventDefault(); wheels++; showMouse(); }, { passive: false });
      function poll() {
        var list = navigator.getGamepads ? navigator.getGamepads() : [], rows = [];
        for (var i = 0; i < list.length; i++) {
          var g = list[i]; if (!g) continue;
          var buttons = g.buttons.map(function (b, j) { return b.pressed ? j : null; }).filter(function (x) { return x !== null; });
          var axes = g.axes.map(function (a) { return a.toFixed(2); }).join(' / ');
          rows.push('<div class="kv"><small>' + esc(g.id) + '</small><b>' + (buttons.length ? '按键 ' + buttons.join(',') : '未按按键') + ' · 轴 ' + esc(axes) + '</b></div>');
        }
        root.querySelector('#dtGameResult').innerHTML = rows.length ? '<div class="big">已识别 ' + list.length + ' 个手柄</div><div class="grid">' + rows.join('') + '</div>' : '<span class="tc-mini">未检测到手柄；请连接后按一次按键，再点“刷新设备”。</span>';
      }
      var gpTimer = setInterval(function () { if (modeEl.value === 'gamepad') poll(); }, 600);
      document.addEventListener('keydown', kd);
      document.addEventListener('keyup', ku);
      modeEl.addEventListener('change', setMode);
      foot.querySelector('[data-act="reset"]').onclick = function () { pressed = {}; lastKey = '—'; clicks = 0; wheels = 0; setResult('<span class="tc-mini">按下任意键开始检测</span>'); drawKeys(); showMouse(); poll(); };
      foot.querySelector('[data-act="check"]').onclick = function () { poll(); toast('已刷新设备状态'); };
      setMode(); drawKeys(); showMouse();
      return function () { clearInterval(gpTimer); document.removeEventListener('keydown', kd); document.removeEventListener('keyup', ku); };
    }
  };

  /* ---------- 显示与屏幕测试 ---------- */
  IMPL['screen-test'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><label>测试模式 <select id="stMode"><option value="info">屏幕参数</option><option value="colors">纯色 / 坏点</option><option value="gradient">灰阶 / 渐变</option><option value="pixels">像素网格</option></select></label></div>' +
          '<div class="tc-result" id="tcResult" style="min-height:130px"></div>' +
          '<div id="stViewer" style="height:300px;border-radius:12px;border:1px solid #dbe4f1;margin-top:12px;overflow:hidden;background:#fff"></div>' +
          '<div class="tc-note">用肉眼观察纯色、灰阶与像素网格；不修改系统显示设置。</div>',
        foot: '<div class="left"><button class="btn" data-act="copy">复制参数</button></div><div class="right"><button class="btn pri big" data-act="refresh">刷新</button></div>'
      };
    },
    mount: function (root, foot) {
      var modeEl = root.querySelector('#stMode'), viewer = root.querySelector('#stViewer'), last = '';
      function infoRows() {
        return [['屏幕分辨率', screen.width + ' × ' + screen.height], ['可用区域', screen.availWidth + ' × ' + screen.availHeight], ['窗口尺寸', window.innerWidth + ' × ' + window.innerHeight], ['设备像素比', String(devicePixelRatio || 1)], ['颜色深度', screen.colorDepth + ' bit'], ['像素深度', screen.pixelDepth + ' bit'], ['触控点数', String(navigator.maxTouchPoints || 0)], ['屏幕方向', screen.orientation ? screen.orientation.type : '未知']];
      }
      function render() {
        last = infoRows().map(function (x) { return x[0] + '：' + x[1]; }).join('\n');
        if (modeEl.value === 'info') {
          setResult('<div class="grid">' + infoRows().map(function (x) { return '<div class="kv"><small>' + x[0] + '</small><b>' + esc(x[1]) + '</b></div>'; }).join('') + '</div>');
          viewer.style.background = '#fff'; viewer.innerHTML = '<div style="height:100%;display:flex;align-items:center;justify-content:center;color:#8fa0ba;font-size:13px">屏幕参数已读取</div>';
        } else if (modeEl.value === 'colors') {
          setResult('<span class="tc-mini">点击下方色块预览纯色；重点观察坏点、亮点和色偏。</span>');
          var colors = ['#ffffff', '#000000', '#ff0000', '#00ff00', '#0000ff', '#00ffff', '#ff00ff', '#ffff00', '#808080'];
          viewer.style.background = '#fff'; viewer.innerHTML = '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:2px;height:100%">' + colors.map(function (c) { return '<button data-color="' + c + '" style="border:0;background:' + c + ';min-height:88px;cursor:pointer" title="' + c + '"></button>'; }).join('') + '</div>';
          viewer.querySelectorAll('[data-color]').forEach(function (b) { b.onclick = function () { viewer.style.background = b.getAttribute('data-color'); viewer.innerHTML = '<div style="height:100%;display:flex;align-items:flex-end;justify-content:center;padding:12px;color:' + (b.getAttribute('data-color') === '#ffffff' || b.getAttribute('data-color') === '#ffff00' || b.getAttribute('data-color') === '#00ffff' ? '#1f3558' : '#fff') + ';font-family:monospace">' + b.getAttribute('data-color') + '</div>'; }; });
        } else if (modeEl.value === 'gradient') {
          setResult('<span class="tc-mini">观察灰阶过渡是否平滑、有无色带。</span>');
          viewer.style.background = 'linear-gradient(to right,#000,#fff)'; viewer.innerHTML = '<div style="height:100%;display:flex;align-items:flex-end;justify-content:space-between;padding:10px;color:#fff;font-size:12px"><span>0%</span><span>50%</span><span>100%</span></div>';
        } else {
          setResult('<span class="tc-mini">像素网格用于观察坏点、子像素与缩放清晰度。</span>');
          viewer.style.background = 'repeating-linear-gradient(0deg,#000 0,#000 1px,#fff 1px,#fff 2px),repeating-linear-gradient(90deg,#000 0,#000 1px,#fff 1px,#fff 2px)';
          viewer.style.backgroundBlendMode = 'difference'; viewer.innerHTML = '';
        }
      }
      modeEl.addEventListener('change', render);
      foot.querySelector('[data-act="refresh"]').onclick = render;
      foot.querySelector('[data-act="copy"]').onclick = function () { copy(last); };
      render();
    }
  };

  /* ---------- MBTI ---------- */
  var MBTI_Q = [
    { d: 'EI', q: '参加聚会时，你更接近哪种状态？', a: ['主动认识新朋友', 'E'], b: ['和熟人待在一起', 'I'] },
    { d: 'EI', q: '忙碌一周后，哪种方式更能让你恢复？', a: ['独处、安静待着', 'I'], b: ['约人聊天、出门活动', 'E'] },
    { d: 'EI', q: '讨论问题时，你通常？', a: ['边说边想，边聊边成形', 'E'], b: ['先想清楚，再表达结论', 'I'] },
    { d: 'EI', q: '进入陌生场合，你更可能？', a: ['先开口，快速融入', 'E'], b: ['先观察，再慢慢加入', 'I'] },
    { d: 'SN', q: '你更容易被哪种信息吸引？', a: ['事实、细节和具体例子', 'S'], b: ['可能性、趋势和整体图景', 'N'] },
    { d: 'SN', q: '做判断时，你更信任？', a: ['经验和已验证的方法', 'S'], b: ['直觉和突然的灵感', 'N'] },
    { d: 'SN', q: '别人向你解释一件事，你更希望？', a: ['一步一步说清楚', 'S'], b: ['先讲核心概念和比喻', 'N'] },
    { d: 'SN', q: '面对新任务，你偏向？', a: ['按成熟步骤稳妥推进', 'S'], b: ['尝试新方法，边做边调', 'N'] },
    { d: 'TF', q: '做重要决定时，你优先考虑？', a: ['逻辑、成本和客观标准', 'T'], b: ['感受、关系和人的影响', 'F'] },
    { d: 'TF', q: '朋友向你倾诉烦恼，你先？', a: ['帮 TA 分析问题、给方案', 'T'], b: ['先安慰、共情和陪伴', 'F'] },
    { d: 'TF', q: '你对别人的评价通常？', a: ['直接指出问题', 'T'], b: ['尽量委婉、照顾感受', 'F'] },
    { d: 'TF', q: '发生冲突时，你更倾向？', a: ['把道理和事实讲清楚', 'T'], b: ['先维护关系、再谈问题', 'F'] },
    { d: 'JP', q: '安排旅行时，你更喜欢？', a: ['提前定好计划和时间表', 'J'], b: ['保留弹性，走到哪算哪', 'P'] },
    { d: 'JP', q: '面对多个选项，你通常？', a: ['尽快定下来，减少不确定', 'J'], b: ['尽量保留选择，再观察', 'P'] },
    { d: 'JP', q: '完成任务时，你更像？', a: ['提前拆解、按节点完成', 'J'], b: ['临近截止时集中冲刺', 'P'] },
    { d: 'JP', q: '哪种状态让你更舒服？', a: ['规则清晰、边界明确', 'J'], b: ['灵活变通、随时调整', 'P'] }
  ];
  var MBTI_INFO = {
    INTJ: ['建筑师', '独立、理性、目标感强，喜欢用系统化方式解决问题。'],
    INTP: ['逻辑学家', '好奇、爱分析，享受拆解复杂概念和寻找底层规律。'],
    ENTJ: ['指挥官', '果断、有组织力，擅长定目标、整合资源并推动落地。'],
    ENTP: ['辩论家', '机敏、爱探索新想法，擅长从多个角度挑战既有结论。'],
    INFJ: ['提倡者', '温和而坚定，重视意义、价值观和深层次的人际连接。'],
    INFP: ['调停者', '敏感、理想主义，重视真实感受和内心认同的方向。'],
    ENFJ: ['主人公', '热情、善于鼓舞他人，重视群体氛围和共同成长。'],
    ENFP: ['竞选者', '外向、富有想象力，喜欢新体验和真诚的情感连接。'],
    ISTJ: ['物流师', '务实、可靠，重视秩序、事实和可复用的流程。'],
    ISFJ: ['守卫者', '细致、体贴，擅长照顾具体需求和维护稳定关系。'],
    ESTJ: ['总经理', '执行力强、重视效率，善于把规则和资源组织起来。'],
    ESFJ: ['执政官', '热心、重视和谐，擅长协调人际和营造归属感。'],
    ISTP: ['鉴赏家', '冷静、动手能力强，喜欢在现实中拆解和解决具体问题。'],
    ISFP: ['探险家', '温和、审美敏锐，重视当下体验和自由表达。'],
    ESTP: ['企业家', '行动派、反应快，擅长抓住机会并在实践中试错。'],
    ESFP: ['表演者', '热情、活在当下，擅长带动气氛和享受真实体验。']
  };
  IMPL['mbti'] = {
    render: function () {
      return {
        body: '<div class="tc-controls"><span id="mbProg" class="tc-mini">第 1 / 16 题</span></div>' +
          '<div class="tc-result" id="tcResult" style="min-height:210px"></div>' +
          '<div id="mbChoices" style="display:flex;flex-direction:column;gap:10px"></div>' +
          '<div class="tc-note">简版 16 题，仅用于自我了解与娱乐，不作为心理诊断。</div>',
        foot: '<div class="left"><button class="btn" data-act="prev">上一题</button></div><div class="right"><button class="btn" data-act="restart">重新开始</button></div>'
      };
    },
    mount: function (root, foot) {
      var idx = 0, answers = new Array(MBTI_Q.length);
      function show() {
        root.querySelector('#mbProg').textContent = '第 ' + (idx + 1) + ' / ' + MBTI_Q.length + ' 题';
        var q = MBTI_Q[idx];
        setResult('<div class="big" style="font-size:16px;line-height:1.7">' + esc(q.q) + '</div>');
        root.querySelector('#mbChoices').innerHTML = [['a', 0], ['b', 1]].map(function (x) {
          var label = q[x[0]][0], active = answers[idx] === q[x[0]][1];
          return '<button class="btn' + (active ? ' pri' : '') + '" data-mb="' + x[0] + '" style="justify-content:flex-start;text-align:left;min-height:48px">' + String.fromCharCode(65 + x[1]) + '. ' + esc(label) + '</button>';
        }).join('');
      }
      function finish() {
        var n = { E: 0, I: 0, S: 0, N: 0, T: 0, F: 0, J: 0, P: 0 };
        answers.forEach(function (k) { if (k && n[k] !== undefined) n[k]++; });
        var type = (n.E >= n.I ? 'E' : 'I') + (n.S >= n.N ? 'S' : 'N') + (n.T >= n.F ? 'T' : 'F') + (n.J >= n.P ? 'J' : 'P');
        var info = MBTI_INFO[type] || ['—', ''];
        var dims = [['E', 'I'], ['S', 'N'], ['T', 'F'], ['J', 'P']];
        root.querySelector('#mbProg').textContent = '已完成';
        root.querySelector('#mbChoices').innerHTML = '';
        setResult('<div class="big">' + type + ' · ' + esc(info[0]) + '</div><div style="line-height:1.8;margin:8px 0 14px">' + esc(info[1]) + '</div><div class="grid">' +
          dims.map(function (d) { var a = n[d[0]], b = n[d[1]], sum = a + b || 1; return '<div class="kv"><small>' + d[0] + ' ' + a + ' · ' + d[1] + ' ' + b + '</small><b>' + d[0] + ' ' + Math.round(a / sum * 100) + '% / ' + d[1] + ' ' + Math.round(b / sum * 100) + '%</b></div>'; }).join('') +
          '</div><div class="tc-note">结果由 4 个维度各 4 题统计，倾向接近时仅供参考。</div>');
      }
      function choose(k) {
        answers[idx] = k;
        if (idx < MBTI_Q.length - 1) { idx++; show(); } else finish();
      }
      root.querySelector('#mbChoices').addEventListener('click', function (e) { var b = e.target.closest('[data-mb]'); if (b) choose(MBTI_Q[idx][b.getAttribute('data-mb')][1]); });
      foot.querySelector('[data-act="prev"]').onclick = function () { if (idx > 0) { idx--; show(); } };
      foot.querySelector('[data-act="restart"]').onclick = function () { idx = 0; answers = new Array(MBTI_Q.length); show(); };
      show();
    }
  };

  /* ---------- 初始化与对外接口 ---------- */
  function init() {
    var searchBox = $('tcSearch');
    if (searchBox) {
      searchBox.addEventListener('input', function () { search(searchBox.value); });
      searchBox.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { searchBox.value = ''; search(''); searchBox.blur(); }
      });
    }
    document.addEventListener('click', function (e) {
      var star = e.target.closest ? e.target.closest('[data-tc-fav]') : null;
      if (star) { e.preventDefault(); e.stopPropagation(); toggleFav(star.getAttribute('data-tc-fav')); return; }
      var filter = e.target.closest ? e.target.closest('[data-tc-filter]') : null;
      if (filter) { setFilter(filter.getAttribute('data-tc-filter')); return; }
      var cat = e.target.closest ? e.target.closest('[data-tc-cat]') : null;
      if (cat) { var key = cat.getAttribute('data-tc-cat'); EXPANDED[key] = !EXPANDED[key]; render(); return; }
      var open = e.target.closest ? e.target.closest('[data-tc-open]') : null;
      if (open) { openAny(open.getAttribute('data-tc-open')); return; }
    });
    var mask = $('toolPanel');
    if (mask) mask.addEventListener('click', function (e) { if (e.target === mask) closeLocal(); });
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        var p = $('page-tools');
        if (p && p.classList.contains('on')) { e.preventDefault(); if (searchBox) { searchBox.focus(); searchBox.select(); } }
      }
      if (e.key === 'Escape' && $('toolPanel') && $('toolPanel').style.display !== 'none') closeLocal();
    });
    window.addEventListener('online', render);
    window.addEventListener('offline', render);
  }

  window.ToolsCenter = {
    enter: enter,
    leave: leave,
    open: openAny,
    closeLocal: closeLocal,
    render: render,
    setFilter: setFilter,
    search: search,
    favorite: toggleFav,
    catalog: function () { return CATALOG; }
  };

  init();
})();

