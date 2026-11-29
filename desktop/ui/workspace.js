/* 日常工作助手前端：菜单/页签、工作台、效率中心、AI、知识库、游戏库 */
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function token() {
    try { return sessionStorage.getItem('gd_token') || window.__GD_TOKEN__ || ''; } catch (e) { return window.__GD_TOKEN__ || ''; }
  }
  function api(path, method, body, opt) {
    var h = { 'Content-Type': 'application/json' };
    var t = token();
    if (t) h['X-GoldDesk-Token'] = t;
    var o = { method: method || 'GET', headers: h };
    if (body) o.body = JSON.stringify(body);
    if (opt && opt.signal) o.signal = opt.signal;
    return fetch(path, o).then(function (r) {
      return r.json().then(function (d) { return { ok: r.ok && d && d.ok !== false, data: d || {} }; });
    }).catch(function (e) { return { ok: false, data: { message: e.message || '网络请求失败' } }; });
  }
  function toast(msg) {
    var t = $('toast'); if (!t) return;
    t.textContent = msg; t.className = 'toast show';
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.className = 'toast'; }, 3600);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fmtTime(s) {
    var m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    return m ? (m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5]) : (s || '—');
  }
  function fmtShort(s) {
    var m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    return m ? (m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5]) : (s || '');
  }
  function weekday(d) { return ['日', '一', '二', '三', '四', '五', '六'][d.getDay()]; }
  function isEditingText() {
    var el = document.activeElement;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  }
  function mediaUrl(path) {
    if (!path) return '';
    return '/api/media?path=' + encodeURIComponent(path) + '&token=' + encodeURIComponent(token());
  }
  function copyText(txt) {
    txt = String(txt || '');
    if (!txt) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { toast('已复制'); }, function () { fallbackCopy(txt); });
    } else fallbackCopy(txt);
  }
  function fallbackCopy(txt) {
    var ta = document.createElement('textarea');
    ta.value = txt; ta.style.position = 'fixed'; ta.style.left = '-9999px';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('已复制'); } catch (e) { toast('复制失败，请手动选择'); }
    document.body.removeChild(ta);
  }

  var MENUS = [
    { key: 'workbench', name: '工作台', icon: '⌂', group: '首页', desc: '今日、待办、日程、便签、剪贴板与快捷工具', isNew: true, home: true },
    { key: 'cockpit', name: '总览', icon: '▦', group: '行情', desc: '原行情驾驶舱，保留为可选首页' },
    { key: 'overview', name: '黄金总览', icon: '◉', group: '行情', desc: '金价、走势与研判' },
    { key: 'stocks', name: '股市总览', icon: '◫', group: '行情', desc: '全球指数、走势与研判' },
    { key: 'holding', name: '持仓与交易', icon: '◎', group: '行情', desc: '手工持仓与成本' },
    { key: 'daily', name: '每日新闻', icon: '▤', group: '内容', desc: '每日新闻、黄金、股市、军事新闻' },
    { key: 'history', name: '时段新闻研判', icon: '◷', group: '内容', desc: '历史区间新闻报告' },
    { key: 'multisite', name: '多平台中心', icon: '▥', group: '内容', desc: '内嵌官方页面与平台登录' },
    { key: 'tools', name: '工具中心', icon: '⚒', group: '工具', desc: '86 个本机与联网工具' },
    { key: 'productivity', name: '效率中心', icon: '⚡', group: '效率', desc: '工作流、剪贴板、截图、文件、邮件、会议' },
    { key: 'assistant', name: 'AI 助手', icon: '✦', group: 'AI', desc: '对话、上下文与受控工具调用' },
    { key: 'knowledge', name: '知识库', icon: '▣', group: 'AI', desc: '本地文档检索与知识问答' },
    { key: 'entertainment', name: '娱乐与生活', icon: '◈', group: '娱乐', desc: '游戏库、存档、模组与截图墙' },
    { key: 'tasks', name: '任务中心', icon: '☷', group: '系统', desc: '后台任务与运行记录' },
    { key: 'settings', name: '设置', icon: '⚙', group: '系统', desc: '菜单开关、配置与数据管理', locked: true }
  ];
  var TABS = {
    daily: [
      { key: 'daily.news', name: '每日新闻（央视 + 热搜）', desc: '央视新闻与互联网热搜' },
      { key: 'daily.brief', name: '每日黄金（资讯与 AI 研判）', desc: '财经资讯、金价与研判' },
      { key: 'daily.stock', name: '每日股市（资讯与 AI 研判）', desc: '全球股市资讯与研判' },
      { key: 'daily.mil', name: '每日军事新闻（国内 + 国际）', desc: '军事新闻汇总' }
    ],
    productivity: [
      { key: 'productivity.workflow', name: '工作流', desc: '自由拖拽画布，串联工具与 AI' },
      { key: 'productivity.clipboard', name: '剪贴板', desc: '历史、搜索、收藏与暂停记录' },
      { key: 'productivity.capture', name: '截图与 OCR', desc: '区域截图、标注与文字识别' },
      { key: 'productivity.files', name: '文件工作台', desc: '批量重命名、重复文件与哈希' },
      { key: 'productivity.mail', name: '邮件助手', desc: '草稿、AI 起草与确认发送' },
      { key: 'productivity.meeting', name: '会议记录', desc: '录音、本地转写与纪要' }
    ],
    knowledge: [
      { key: 'knowledge.docs', name: '文档库', desc: '导入、索引与管理本地文档' },
      { key: 'knowledge.ask', name: '知识问答', desc: '基于本地文档回答并附出处' }
    ],
    entertainment: [
      { key: 'entertainment.games', name: '游戏库与存档', desc: 'Steam 扫描、存档备份与截图墙' }
    ]
  };

  function defaultPrefs() {
    var menus = {}, tabs = {}, cards = { order: ['brief', 'todo', 'calendar', 'quickTools', 'clipboard', 'workflow', 'market', 'news'], hidden: [], sizes: { brief: 2, todo: 1, calendar: 2, quickTools: 1, clipboard: 1, workflow: 1, market: 1, news: 3 } };
    MENUS.forEach(function (m) { menus[m.key] = true; });
    Object.keys(TABS).forEach(function (p) { TABS[p].forEach(function (t) { tabs[t.key] = true; }); });
    return {
      version: 1, home: 'workbench',
      menus: { order: MENUS.map(function (m) { return m.key; }), enabled: menus },
      tabs: { order: (function () { var o = {}; Object.keys(TABS).forEach(function (p) { o[p] = TABS[p].map(function (t) { return t.key; }); }); return o; })(), enabled: tabs },
      cards: cards,
      hotkeys: { commandPalette: 'Ctrl+K', clipboard: 'Ctrl+Shift+V', screenshot: 'Ctrl+Alt+A', newNote: 'Ctrl+Alt+N', showWindow: 'Ctrl+Alt+Space' },
      morningBrief: { enabled: true, time: '08:00' }
    };
  }

  var WS = {
    prefs: null, ready: false, menuOpen: {}, currentTab: {}, dailyKind: 'news',
    summary: null, state: null, stock: null,
    calMonth: new Date(), calSelected: '', calEvents: null,
    flow: null, flowSel: '', flowView: { x: 0, y: 0, zoom: 1 }, flowHistory: [], flowFuture: [], flowDirty: false, connecting: null,
    clipPaused: false, fileItems: [], capPath: '', mailDraftId: 0,
    convos: [], convo: 0, aiAbort: null, aiBusy: false, aiStopped: false,
    games: [], shots: [], gtab: 'entertainment.games',
    kb: { page: 0, size: 100, total: 0, job: '', timer: null, sources: [], collections: [] }
  };

  // ---------------- 菜单与页签 ----------------
  function tabList(menu) { return TABS[menu] || []; }
  function tabsOf(menu) { var a = []; (WS.prefs && WS.prefs.tabs.order[menu] || []).forEach(function (k) {
    var t = tabList(menu).filter(function (x) { return x.key === k; })[0]; if (t) a.push(t);
  }); return a; }
  function tabOn(key) { return !!(WS.prefs && WS.prefs.tabs.enabled[key]); }
  function menuOn(key) { return key === 'settings' || !!(WS.prefs && WS.prefs.menus.enabled[key]); }
  function allTabsOff(menu) { var ts = tabList(menu); return ts.length > 0 && !ts.some(function (t) { return tabOn(t.key); }); }
  function menuVisible(key) {
    if (key === 'settings') return true;
    if (!menuOn(key)) return false;
    if (tabList(key).length && allTabsOff(key)) return false;
    return true;
  }
  function firstMenu() {
    var order = WS.prefs.menus.order || MENUS.map(function (m) { return m.key; });
    for (var i = 0; i < order.length; i++) if (menuVisible(order[i])) return order[i];
    return 'settings';
  }
  function menuName(key) {
    var m = MENUS.filter(function (x) { return x.key === key; })[0];
    return m ? m.name : key;
  }
  function firstTab(menu) {
    var ts = tabsOf(menu);
    for (var i = 0; i < ts.length; i++) if (tabOn(ts[i].key)) return ts[i].key;
    return '';
  }
  function applyMenus() {
    if (!WS.prefs) return;
    document.querySelectorAll('.nav').forEach(function (b) {
      var key = b.getAttribute('data-menu-key') || b.getAttribute('data-page');
      var on = menuVisible(key);
      b.hidden = !on;
      // .nav 的 display:flex 会覆盖 [hidden] 的浏览器默认样式，必须显式收起
      b.style.display = on ? '' : 'none';
    });
    updateMenuSettingsSummary();
  }
  function enabledMenuCount() {
    var n = 0; MENUS.forEach(function (m) { if (menuOn(m.key)) n++; });
    return n;
  }
  function totalTabCount() {
    var n = 0; Object.keys(TABS).forEach(function (p) { n += (TABS[p] || []).length; });
    return n;
  }
  function enabledTabCount() {
    var n = 0; Object.keys(TABS).forEach(function (p) {
      (TABS[p] || []).forEach(function (t) { if (tabOn(t.key)) n++; });
    });
    return n;
  }
  function updateMenuSettingsSummary() {
    var menus = '菜单 ' + enabledMenuCount() + ' / ' + MENUS.length + ' 启用';
    var tabs = '页签 ' + enabledTabCount() + ' / ' + totalTabCount() + ' 启用';
    ['menuSummaryMenus', 'menuPrefsTag'].forEach(function (id) { var el = $(id); if (el) el.textContent = menus; });
    ['menuSummaryTabs', 'menuTabsTag'].forEach(function (id) { var el = $(id); if (el) el.textContent = tabs; });
  }
  function visibleMenuCount() {
    var n = 0; MENUS.forEach(function (m) { if (menuVisible(m.key)) n++; });
    return n;
  }
  function applyTabs() {
    if (!WS.prefs) return;
    document.querySelectorAll('#dlKind .ktab').forEach(function (b) {
      var k = b.getAttribute('data-tab-key');
      if (k) b.style.display = tabOn(k) ? '' : 'none';
    });
    ['productivity', 'knowledge', 'entertainment'].forEach(function (p) {
      renderTabBar(p);
    });
    if (allTabsOff('daily')) {
      // 所有每日页签都关闭时，父菜单隐藏；如果正在每日页，跳走
      if (document.getElementById('page-daily').className.indexOf('active') >= 0) go(firstMenu());
    }
    ensureDailyKind();
    updateMenuSettingsSummary();
  }
  function renderTabBar(page) {
    var bar = $({ productivity: 'prodTabs', knowledge: 'kbTabs', entertainment: 'gameTabs' }[page] || '');
    if (!bar) return;
    var ts = tabsOf(page), cur = WS.currentTab[page] || '';
    if (!cur || !tabOn(cur)) cur = firstTab(page);
    if (cur) WS.currentTab[page] = cur;
    bar.innerHTML = ts.map(function (t) {
      if (!tabOn(t.key)) return '';
      return '<button class="ws-tab' + (t.key === cur ? ' on' : '') + '" data-tab="' + t.key + '" onclick="Workspace.switchTab(\'' + page + '\',\'' + t.key + '\')">' + esc(t.name) + '</button>';
    }).join('');
  }
  function ensureDailyKind() {
    var btns = Array.prototype.slice.call(document.querySelectorAll('#dlKind .ktab'));
    if (!btns.length) return;
    var on = btns.filter(function (b) { return b.className.indexOf('on') >= 0; })[0];
    var cur = WS.dailyKind;
    var usable = btns.filter(function (b) { return tabOn(b.getAttribute('data-tab-key')); });
    if (!usable.length) return;
    var curBtn = btns.filter(function (b) { return b.getAttribute('data-kind') === cur; })[0];
    if (curBtn && tabOn(curBtn.getAttribute('data-tab-key'))) return;
    WS.dailyKind = usable[0].getAttribute('data-kind');
    if (window.__gdSetDailyKind) window.__gdSetDailyKind(WS.dailyKind);
  }
  function canEnter(page) {
    if (!page) return true;
    if (page === 'insight') page = 'daily';
    if (page === 'settings') return true;
    if (!WS.prefs) return true;
    if (!menuOn(page)) { toast('该功能已在设置中关闭'); return false; }
    if (tabList(page).length && allTabsOff(page)) { toast('该功能已在设置中关闭（无可用页签）'); return false; }
    return true;
  }
  function restoreFromLocal() {
    try {
      var raw = localStorage.getItem('gd.ui.menus.v1');
      if (raw) {
        var d = JSON.parse(raw);
        WS.prefs = d;
      }
    } catch (e) {}
  }
  function loadPrefs(then) {
    return api('/api/ui/prefs').then(function (r) {
      if (r.ok && r.data.prefs) {
        WS.prefs = r.data.prefs;
        try { localStorage.setItem('gd.ui.menus.v1', JSON.stringify(WS.prefs)); } catch (e) {}
      } else if (!WS.prefs) {
        WS.prefs = defaultPrefs();
      }
      WS.ready = true;
      applyMenus(); applyTabs(); renderMenuSettings(); applyCards();
      if (then) then();
    });
  }
  var saveTimer = null, prefsBefore = null;
  function schedulePrefsSave() {
    if (!prefsBefore) prefsBefore = clone(WS.prefs);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      var sent = clone(WS.prefs);
      api('/api/ui/prefs', 'POST', { prefs: sent }).then(function (r) {
        if (!r.ok) {
          toast(r.data.message || '菜单设置保存失败，已回滚');
          WS.prefs = prefsBefore || defaultPrefs();
          applyMenus(); applyTabs(); renderMenuSettings();
        } else {
          WS.prefs = r.data.prefs || sent;
          try { localStorage.setItem('gd.ui.menus.v1', JSON.stringify(WS.prefs)); } catch (e) {}
        }
        prefsBefore = null;
      });
    }, 300);
  }
  function toggleMenu(key, el) {
    if (key === 'settings') { toast('设置菜单已锁定，不能停用'); return; }
    if (!WS.prefs) return;
    WS.prefs.menus.enabled[key] = !WS.prefs.menus.enabled[key];
    applyMenus(); applyTabs(); renderMenuSettings();
    schedulePrefsSave();
    if (!menuOn(key) && currentPage() === key) go(firstMenu());
  }
  function toggleTab(key, el) {
    if (!WS.prefs) return;
    WS.prefs.tabs.enabled[key] = !WS.prefs.tabs.enabled[key];
    applyMenus(); applyTabs(); renderMenuSettings();
    schedulePrefsSave();
    var parent = key.split('.')[0], page = currentPage();
    if (page === parent && !tabOn(key) && WS.currentTab[parent] === key) {
      var f = firstTab(parent);
      if (f) switchTab(parent, f); else go(firstMenu());
    }
    if (page === 'daily' && key.indexOf('daily.') === 0 && !tabOn(key)) ensureDailyKind();
  }
  function bulkTabs(menu, on) {
    tabsOf(menu).forEach(function (t) { WS.prefs.tabs.enabled[t.key] = !!on; });
    applyMenus(); applyTabs(); renderMenuSettings(); schedulePrefsSave();
    if (!on && currentPage() === menu) go(firstMenu());
  }
  function expandAllMenus(on) {
    MENUS.forEach(function (m) { WS.menuOpen[m.key] = !!on; });
    renderMenuSettings();
  }
  function resetPrefs() {
    if (!confirm('恢复默认菜单、页签与卡片布局？当前开关状态会被覆盖。')) return;
    api('/api/ui/prefs/reset', 'POST', {}).then(function (r) {
      if (r.ok) {
        WS.prefs = r.data.prefs || defaultPrefs();
        applyMenus(); applyTabs(); renderMenuSettings(); applyCards();
        toast('已恢复默认');
      } else toast(r.data.message || '恢复失败');
    });
  }
  function renderMenuSettings() {
    var box = $('menuTree'); if (!box || !WS.prefs) return;
    var q = ($('menuSearch') && $('menuSearch').value || '').trim().toLowerCase();
    var html = '', lastGroup = '';
    var order = WS.prefs.menus.order || MENUS.map(function (m) { return m.key; });
    order.forEach(function (key) {
      var m = MENUS.filter(function (x) { return x.key === key; })[0]; if (!m) return;
      var ts = tabsOf(key);
      var nameHit = !!q && m.name.toLowerCase().indexOf(q) >= 0;
      var descHit = !!q && m.desc.toLowerCase().indexOf(q) >= 0;
      var childHit = !!q && ts.some(function (t) { return t.name.toLowerCase().indexOf(q) >= 0 || t.desc.toLowerCase().indexOf(q) >= 0; });
      var hit = !q || nameHit || descHit || childHit;
      if (!hit) return;
      if (!q && m.group !== lastGroup && key !== 'workbench') {
        // 分组标题只在无搜索时显示
      }
      if (!q && m.group !== lastGroup) {
        html += '<div class="wf-lib-cat" style="padding:8px 7px 2px">' + esc(m.group) + '</div>';
        lastGroup = m.group;
      }
      var isOpen = !!WS.menuOpen[key] || childHit;
      var enabled = menuOn(key);
      var off = allTabsOff(key);
      var tags = (m.home ? '<span class="tag blue">首页</span>' : '') + (m.isNew ? '<span class="tag green">新增</span>' : '') +
        (m.locked ? '<span class="tag line">锁定</span>' : '');
      html += '<div class="menu-row parent">' +
        (ts.length ? '<button class="arrow" onclick="Workspace.toggleMenuOpen(\'' + key + '\')">' + (isOpen ? '▾' : '▸') + '</button>' : '<span class="arrow"></span>') +
        '<span class="ic">' + m.icon + '</span><div class="tx"><b>' + esc(m.name) + tags +
        (off ? '<span class="no-tab">无可用页签</span>' : '') + '</b><small>' + esc(m.desc) + '</small></div>' +
        (ts.length ? '<span class="bulk"><button onclick="Workspace.bulkTabs(\'' + key + '\',true)">页签全开</button><button onclick="Workspace.bulkTabs(\'' + key + '\',false)">页签全关</button></span>' : '') +
        '<button class="sw' + (enabled ? ' on' : '') + (m.locked ? ' lock' : '') + '" ' + (m.locked ? 'disabled' : '') +
        ' onclick="Workspace.toggleMenu(\'' + key + '\',this)" title="' + (m.locked ? '锁定不可停用' : (enabled ? '点击停用' : '点击启用')) + '"><i></i></button></div>';
      if (isOpen) {
        ts.forEach(function (t) {
          if (q && !nameHit && !(t.name.toLowerCase().indexOf(q) >= 0 || t.desc.toLowerCase().indexOf(q) >= 0)) return;
          var te = tabOn(t.key);
          html += '<div class="menu-row child' + (!enabled ? ' disabled' : '') + '"><span class="ic">·</span><div class="tx"><b>' + esc(t.name) + '</b><small>' + esc(t.desc) + '</small></div>' +
            '<button class="sw' + (te ? ' on' : '') + '" ' + (!enabled ? 'disabled' : '') +
            ' onclick="Workspace.toggleTab(\'' + t.key + '\',this)"><i></i></button></div>';
        });
      }
    });
    box.innerHTML = html || '<div class="empty">没有匹配的菜单或页签</div>';
  }
  function searchMenuSettings(value) {
    var q = String(value || '').trim();
    if (q && !WS.menuSearchSaved) WS.menuSearchSaved = clone(WS.menuOpen || {});
    if (!q && WS.menuSearchSaved) {
      WS.menuOpen = clone(WS.menuSearchSaved);
      WS.menuSearchSaved = null;
    }
    renderMenuSettings();
  }
  function openMenuSettings() {
    var modal = $('menuSettingsModal'); if (!modal) return;
    WS.menuSettingsFocus = document.activeElement;
    var search = $('menuSearch');
    if (search) { search.value = ''; searchMenuSettings(''); }
    renderMenuSettings();
    updateMenuSettingsSummary();
    modal.classList.add('show');
    document.body.classList.add('menu-settings-open');
    setTimeout(function () { if (search) { search.focus(); search.select(); } }, 60);
  }
  function closeMenuSettings() {
    var modal = $('menuSettingsModal'); if (!modal) return;
    var search = $('menuSearch');
    if (search && search.value) { search.value = ''; searchMenuSettings(''); }
    modal.classList.remove('show');
    document.body.classList.remove('menu-settings-open');
    var entry = $('menuSettingsEntry');
    var back = entry && entry.querySelector('button');
    if (!back && WS.menuSettingsFocus && typeof WS.menuSettingsFocus.focus === 'function') back = WS.menuSettingsFocus;
    if (back) { try { back.focus(); } catch (e) {} }
  }
  function menuSettingsKeydown(e) {
    var modal = $('menuSettingsModal');
    if (!modal || !modal.classList.contains('show')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMenuSettings();
      return;
    }
    if (e.key !== 'Tab') return;
    var nodes = Array.prototype.slice.call(modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]'))
      .filter(function (n) { return n.offsetParent !== null; });
    if (!nodes.length) return;
    var first = nodes[0], last = nodes[nodes.length - 1], active = document.activeElement;
    if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  }
  function toggleMenuOpen(key) { WS.menuOpen[key] = !WS.menuOpen[key]; renderMenuSettings(); }

  // ---------------- 路由 ----------------
  function currentPage() {
    var p = document.querySelector('.page.active');
    return p ? p.id.replace(/^page-/, '') : '';
  }
  function afterGo(page) {
    if (page === 'workbench') loadWorkbench();
    if (page === 'productivity') {
      var p = WS.currentTab.productivity;
      if (!p || !tabOn(p)) p = firstTab('productivity');
      if (p) switchTab('productivity', p); else loadProductivity('');
    }
    if (page === 'knowledge') {
      var k = WS.currentTab.knowledge;
      if (!k || !tabOn(k)) k = firstTab('knowledge');
      if (k) switchTab('knowledge', k); else loadKnowledge();
    }
    if (page === 'entertainment') {
      var g = WS.currentTab.entertainment;
      if (!g || !tabOn(g)) g = firstTab('entertainment');
      if (g) switchTab('entertainment', g);
    }
    if (page === 'assistant') loadAssistant();
    if (page === 'settings') { renderMenuSettings(); loadPrefs(); }
  }
  function installRouter() {
    var base = window.go;
    window.go = function (page) {
      if (page === 'home' || page === 'dashboard') page = 'workbench';
      if (page && !canEnter(page)) return;
      if (page === 'daily') ensureDailyKind();
      base(page);
      afterGo(currentPage());
    };
    var baseSet = window.setDailyKind;
    if (baseSet) {
      window.__gdSetDailyKind = baseSet;
      window.setDailyKind = function (kind) {
        if (!tabOn('daily.' + kind)) { toast('该页签已在设置中关闭'); return; }
        WS.dailyKind = kind;
        return baseSet(kind);
      };
    }
  }
  function goTab(page, tab) {
    if (!canEnter(page)) return;
    if (tab) {
      if (!tabOn(tab)) { toast('该页签已在设置中关闭'); return; }
      WS.currentTab[page] = tab;
    }
    go(page);
  }

  // ---------------- 工作台 ----------------
  var CARD_DEFS = {
    brief: { name: '今日简报', dep: [] }, todo: { name: '今日待办', dep: [] },
    calendar: { name: '日历与日程', dep: [] }, quickTools: { name: '快捷工具', dep: [] },
    clipboard: { name: '最近剪贴板', dep: ['productivity.clipboard'] }, workflow: { name: '常用工作流', dep: ['productivity.workflow'] },
    market: { name: '市场速览', dep: ['overview'] }, news: { name: '今日要闻', dep: ['daily.news'] }
  };
  function initWorkbench() {
    var grid = $('wbGrid'); if (!grid) return;
    document.querySelectorAll('.wb-card').forEach(function (card) {
      var key = card.getAttribute('data-card');
      var ops = card.querySelector('.wb-card-ops');
      if (!ops || ops.getAttribute('data-ready')) return;
      ops.setAttribute('data-ready', '1');
      ops.innerHTML = [1, 2, 3].map(function (n) {
        return '<button data-size="' + n + '" onclick="Workspace.cardSize(\'' + key + '\',' + n + ')">' + n + '列</button>';
      }).join('') + '<button class="danger" onclick="Workspace.hideCard(\'' + key + '\')">×</button>';
      card.setAttribute('draggable', 'false');
      card.addEventListener('dragstart', function (e) {
        if (!grid.classList.contains('editing')) { e.preventDefault(); return; }
        e.dataTransfer.setData('text/plain', key); e.dataTransfer.effectAllowed = 'move';
      });
      card.addEventListener('dragover', function (e) {
        if (!grid.classList.contains('editing')) return;
        e.preventDefault(); card.classList.add('dragover');
      });
      card.addEventListener('dragleave', function () { card.classList.remove('dragover'); });
      card.addEventListener('dragend', function () { card.classList.remove('dragover'); });
      card.addEventListener('drop', function (e) {
        if (!grid.classList.contains('editing')) return;
        e.preventDefault(); card.classList.remove('dragover');
        var from = e.dataTransfer.getData('text/plain'); if (!from || from === key) return;
        var order = WS.prefs.cards.order.slice();
        var i = order.indexOf(from), j = order.indexOf(key);
        if (i < 0 || j < 0) return;
        order.splice(i, 1); order.splice(j, 0, from);
        WS.prefs.cards.order = order; applyCards(); schedulePrefsSave();
      });
    });
  }
  function applyCards() {
    if (!WS.prefs) return;
    var grid = $('wbGrid'); if (!grid) return;
    var def = defaultPrefs().cards;
    var order = WS.prefs.cards.order || def.order;
    var hidden = WS.prefs.cards.hidden || [];
    var sizes = WS.prefs.cards.sizes || def.sizes;
    var depHidden = 0;
    order.forEach(function (key) {
      var card = grid.querySelector('[data-card="' + key + '"]'); if (!card) return;
      card.style.display = hidden.indexOf(key) >= 0 ? 'none' : '';
      var dep = CARD_DEFS[key] && CARD_DEFS[key].dep || [];
      var off = dep.some(function (k) { return !menuVisible(k.split('.')[0]) || (k.indexOf('.') > 0 && !tabOn(k)); });
      if (off) { card.style.display = 'none'; depHidden++; }
      card.setAttribute('draggable', WS.layoutEditing ? 'true' : 'false');
      card.setAttribute('data-size', String(sizes[key] || 1));
      grid.appendChild(card);
    });
    var hint = $('wbDepHint');
    if (!hint) {
      hint = document.createElement('div'); hint.id = 'wbDepHint'; hint.className = 'wb-dep-hint';
      grid.insertBefore(hint, grid.firstChild);
    }
    hint.style.display = depHidden ? '' : 'none';
    if (depHidden) hint.innerHTML = '已隐藏 ' + depHidden + ' 张卡片：依赖的菜单或页签已关闭 <button class="btn sm" onclick="Workspace.goTab(\'settings\')">去设置里开启</button>';
    document.querySelectorAll('.wb-card-ops [data-size]').forEach(function (b) {
      b.className = String(sizes[b.closest('.wb-card').getAttribute('data-card')]) === b.getAttribute('data-size') ? 'on' : '';
    });
    grid.classList.toggle('editing', !!WS.layoutEditing);
    var tb = $('wbToolbar'); if (tb) tb.className = 'wb-toolbar' + (WS.layoutEditing ? ' on' : '');
    var btn = $('wbEditBtn'); if (btn) btn.textContent = WS.layoutEditing ? '完成布局' : '编辑布局';
  }
  function toggleLayout() { WS.layoutEditing = !WS.layoutEditing; applyCards(); }
  function cardSize(key, n) {
    WS.prefs.cards.sizes[key] = n; applyCards(); schedulePrefsSave();
  }
  function hideCard(key) {
    if (WS.prefs.cards.hidden.indexOf(key) < 0) WS.prefs.cards.hidden.push(key);
    applyCards(); schedulePrefsSave();
  }
  function resetCards() {
    if (!confirm('恢复默认卡片布局？')) return;
    var d = defaultPrefs().cards;
    WS.prefs.cards = clone(d); applyCards(); schedulePrefsSave();
  }
  function loadWorkbench() {
    initWorkbench(); applyCards();
    var sub = $('wbSub');
    if (sub) sub.textContent = todayStr() + ' · 星期' + weekday(new Date()) + ' · 本机在线';
    var q = [api('/api/workbench/summary'), api('/api/state')];
    var wantMarket = menuVisible('overview') || menuVisible('stocks');
    if (wantMarket) q.push(api('/api/stocks/overview'));
    Promise.all(q).then(function (rs) {
      WS.summary = rs[0] && rs[0].ok ? rs[0].data : { todos: [], events: [], clipboard: [], workflows: [], counts: {} };
      WS.state = rs[1] && rs[1].ok ? rs[1].data : {};
      WS.stock = rs[2] && rs[2].ok ? rs[2].data : null;
      renderBrief(); renderTodos(); renderCalendar(); renderClipboard(); renderFlows(); renderMarket(); renderNews();
      loadCalEvents();
    }).catch(function (e) {
      toast('工作台加载失败：' + (e.message || e));
    });
  }
  function nextEventText(events) {
    if (!events || !events.length) return '今天暂无日程';
    return fmtShort(events[0].start_at) + ' ' + events[0].title;
  }
  function priceOf(symbol) {
    var list = WS.state && WS.state.prices || [];
    for (var i = 0; i < list.length; i++) if (String(list[i].symbol || '').toUpperCase().indexOf(symbol) >= 0) return list[i];
    return null;
  }
  function marketLines() {
    var out = [];
    var p = priceOf('AU99.99') || priceOf('GOLD') || (WS.state.prices || [])[0];
    if (p) out.push({ label: '黄金', text: (p.name || p.symbol) + ' ' + (p.price == null ? '暂无' : p.price + (p.unit || '')), pct: p.change_pct });
    else out.push({ label: '黄金', text: '暂无行情' });
    if (WS.stock && WS.stock.groups) {
      var items = [];
      WS.stock.groups.forEach(function (g) { (g.items || []).forEach(function (x) { if (items.length < 3) items.push(x); }); });
      items.forEach(function (it) { out.push({ label: it.name || it.code || '指数', text: it.price == null ? '暂无' : it.price, pct: it.change_pct }); });
    }
    return out;
  }
  function renderBrief() {
    var el = $('wbBrief'); if (!el) return;
    var s = WS.summary || {}, c = s.counts || {};
    var now = new Date(), h = now.getHours();
    var greet = h < 6 ? '夜深了' : h < 9 ? '早上好' : h < 12 ? '上午好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
    var dstr = now.getFullYear() + '年' + (now.getMonth() + 1) + '月' + now.getDate() + '日 · 星期' + weekday(now);
    var lunar = '';
    try { lunar = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }).format(now); } catch (e) {}
    $('wbBriefDate').textContent = '实时汇总';
    var lines = [];
    lines.push('<div class="wb-line"><b>待办</b><span>今日 ' + (c.today || 0) + ' 项 · 逾期 ' + (c.overdue || 0) + ' 项 · 已完成 ' + (c.done_today || 0) + '</span></div>');
    lines.push('<div class="wb-line click" onclick="Workspace.focusTodo()"><b>下一项</b><span>' + esc(c.next_todo ? c.next_todo.title : '暂无待办') + '</span></div>');
    lines.push('<div class="wb-line"><b>日程</b><span>' + esc(nextEventText(s.events)) + '</span></div>');
    var m = marketLines()[0];
    lines.push('<div class="wb-line"><b>市场</b><span>' + esc(m ? m.text : '暂无行情') + '</span></div>');
    var news = WS.state && WS.state.news || [];
    lines.push('<div class="wb-line"><b>要闻</b><span>' + esc(news[0] ? news[0].title : '暂无') + '</span></div>');
    lines.push('<div class="wb-line"><b>天气</b><span>未配置城市，暂不展示天气</span></div>');
    el.innerHTML = '<div class="wb-brief"><div class="wb-brief-top"><div><div class="wb-brief-greet">' + greet + '，今天也要稳稳推进</div><div class="wb-brief-meta">' + dstr + (lunar ? ' · 农历' + lunar : '') + '</div></div><span class="tag blue">本机</span></div>' +
      '<div class="wb-brief-lines">' + lines.join('') + '</div>' +
      '<div class="wb-actions"><button onclick="Workspace.focusTodo()">新建待办</button><button onclick="Workspace.focusEvent()">新建日程</button><button onclick="Workspace.openCapture()">截图</button><button onclick="Workspace.goTab(\'assistant\')">问 AI</button></div></div>';
  }
  function renderTodos() {
    var el = $('wbTodo'); if (!el) return;
    var list = WS.summary && WS.summary.todos || [];
    var c = WS.summary && WS.summary.counts || {};
    var meta = $('wbTodoMeta'); if (meta) meta.textContent = '今日 ' + (c.today || 0) + ' · 逾期 ' + (c.overdue || 0);
    if (!list.length) { el.innerHTML = '<div class="wb-empty">今天还没有待办，先加一件最重要的事。</div>'; return; }
    var now = new Date();
    el.innerHTML = '<div class="wb-todo">' + list.map(function (t) {
      var over = t.due_at && new Date(t.due_at.replace(' ', 'T')) < now;
      var due = t.due_at ? fmtShort(t.due_at) : '无截止';
      return '<div class="wb-todo-item"><input type="checkbox" ' + (t.status === 'done' ? 'checked' : '') + ' onchange="Workspace.toggleTodo(' + t.id + ',this.checked)"><span class="t' + (t.status === 'done' ? ' done' : '') + '">' + esc(t.title) + '</span><span class="due' + (over ? ' over' : '') + '">' + esc(due) + '</span><button class="del" onclick="Workspace.deleteTodo(' + t.id + ')">×</button></div>';
    }).join('') + '</div>';
  }
  function addTodo(e) {
    e.preventDefault();
    var el = $('wbTodoInput'), title = (el.value || '').trim(); if (!title) return;
    api('/api/todos', 'POST', { title: title, due_at: todayStr() + 'T18:00', priority: 'P2' }).then(function (r) {
      if (r.ok) { el.value = ''; toast('已添加待办'); loadWorkbench(); } else toast(r.data.message || '添加失败');
    });
  }
  function toggleTodo(id, done) {
    api('/api/todos/' + id, 'POST', { status: done ? 'done' : 'todo' }).then(function (r) {
      if (r.ok) loadWorkbench(); else toast(r.data.message || '更新失败');
    });
  }
  function deleteTodo(id) {
    if (!confirm('删除这条待办？')) return;
    api('/api/todos/' + id, 'POST', { op: 'delete' }).then(function (r) { if (r.ok) loadWorkbench(); else toast(r.data.message || '删除失败'); });
  }
  function focusTodo() { var el = $('wbTodoInput'); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); } }
  function focusEvent() { var el = $('wbEventTitle'); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); } }
  function renderCalendar() {
    var cal = $('wbCal'), ev = $('wbEvents'); if (!cal || !ev) return;
    var d = WS.calMonth, y = d.getFullYear(), m = d.getMonth();
    var first = new Date(y, m, 1), start = new Date(y, m, 1 - first.getDay());
    var events = WS.summary && WS.summary.events || [];
    var marksEvents = WS.calEvents || [];
    var marks = {};
    marksEvents.forEach(function (e) { var s = String(e.start_at || '').slice(0, 10); marks[s] = (marks[s] || 0) + 1; });
    var cells = '';
    for (var i = 0; i < 42; i++) {
      var cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      var ds = cur.getFullYear() + '-' + pad(cur.getMonth() + 1) + '-' + pad(cur.getDate());
      var cls = cur.getMonth() === m ? '' : 'muted';
      if (ds === todayStr()) cls += ' today';
      if (marks[ds]) cls += ' has';
      cells += '<b class="' + cls + '" title="' + ds + '">' + cur.getDate() + '</b>';
    }
    cal.innerHTML = '<div class="wb-minical-head"><button class="btn sm" onclick="Workspace.calShift(-1)">‹</button><b>' + y + ' 年 ' + (m + 1) + ' 月</b><button class="btn sm" onclick="Workspace.calShift(1)">›</button></div><div class="wb-minical-grid"><span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span>' + cells + '</div>';
    var meta = $('wbCalMeta'); if (meta) meta.textContent = '今天 ' + events.filter(function (e) { return String(e.start_at).slice(0, 10) === todayStr(); }).length + ' 项';
    if (!events.length) { ev.innerHTML = '<div class="wb-empty">未来 3 天暂无日程</div>'; return; }
    ev.innerHTML = events.map(function (e) {
      return '<div class="wb-event"><div><b>' + esc(e.title) + '</b><small>' + esc(fmtTime(e.start_at)) + (e.location ? ' · ' + esc(e.location) : '') + '</small></div></div>';
    }).join('');
  }
  function loadCalEvents() {
    var d = WS.calMonth, y = d.getFullYear(), m = d.getMonth();
    var start = y + '-' + pad(m + 1) + '-01';
    var nd = new Date(y, m + 1, 1);
    var end = nd.getFullYear() + '-' + pad(nd.getMonth() + 1) + '-01';
    var key = y + '-' + m;
    api('/api/events?start=' + encodeURIComponent(start) + '&end=' + encodeURIComponent(end)).then(function (r) {
      var cur = WS.calMonth.getFullYear() + '-' + WS.calMonth.getMonth();
      if (r.ok && key === cur) { WS.calEvents = r.data.events || []; renderCalendar(); }
    });
  }
  function calShift(n) { WS.calMonth = new Date(WS.calMonth.getFullYear(), WS.calMonth.getMonth() + n, 1); WS.calEvents = null; renderCalendar(); loadCalEvents(); }
  function addEvent(e) {
    e.preventDefault();
    var title = ($('wbEventTitle').value || '').trim(); if (!title) return;
    var dt = $('wbEventTime').value;
    if (!dt) {
      var hm = title.match(/(\d{1,2})[:：](\d{2})/);
      if (hm) { dt = todayStr() + 'T' + pad(+hm[1]) + ':' + hm[2]; title = title.replace(hm[0], '').trim() || '日程'; }
      else dt = todayStr() + 'T09:00';
    }
    api('/api/events', 'POST', { title: title, start_at: dt, end_at: dt }).then(function (r) {
      if (r.ok) { $('wbEventTitle').value = ''; $('wbEventTime').value = ''; toast('日程已保存'); loadWorkbench(); }
      else toast(r.data.message || '保存失败');
    });
  }
  function renderClipboard() {
    var el = $('wbClip'); if (!el) return;
    var items = WS.summary && WS.summary.clipboard || [];
    if (!items.length) { el.innerHTML = '<div class="wb-empty">暂无剪贴板记录。复制一段文字后会自动出现。</div>'; return; }
    el.innerHTML = '<div class="wb-list">' + items.map(function (it) {
      var txt = it.sensitive ? '敏感内容已隐藏' : (it.preview || it.content || '');
      return '<div class="wb-row" onclick="Workspace.copyText(' + JSON.stringify(it.content || '').replace(/"/g, '&quot;') + ')"><span class="ic">' + (it.kind === 'file' ? '▤' : '❐') + '</span><div class="tx"><b>' + esc(txt) + '</b><small>' + esc(fmtShort(it.created_at)) + '</small></div><span class="tagx tag line">' + (it.favorite ? '收藏' : '') + '</span></div>';
    }).join('') + '</div><div class="wb-actions"><button onclick="Workspace.goTab(\'productivity\',\'productivity.clipboard\')">查看全部</button></div>';
  }
  function renderFlows() {
    var el = $('wbFlows'); if (!el) return;
    var flows = WS.summary && WS.summary.workflows || [];
    if (!flows.length) { el.innerHTML = '<div class="wb-empty">暂无工作流，去效率中心新建一条。</div>'; return; }
    el.innerHTML = '<div class="wb-list">' + flows.slice(0, 5).map(function (f) {
      return '<div class="wb-row"><span class="ic">⚡</span><div class="tx"><b>' + esc(f.name) + '</b><small>' + esc(f.description || '') + '</small></div><button class="wb-flow-run" onclick="Workspace.quickRunFlow(' + f.id + ',this)">运行</button></div>';
    }).join('') + '</div>';
  }
  function quickRunFlow(id, btn) {
    btn.disabled = true; btn.textContent = '运行中';
    api('/api/workflows/' + id + '/run', 'POST', {}).then(function (r) {
      btn.disabled = false; btn.textContent = '运行';
      toast(r.ok ? '已运行' : (r.data.message || '运行失败'));
      if (r.ok) goTab('productivity', 'productivity.workflow');
    });
  }
  function renderMarket() {
    var el = $('wbMarket'); if (!el) return;
    if (!menuVisible('overview') && !menuVisible('stocks')) { el.innerHTML = '<div class="wb-empty">行情菜单已关闭。</div>'; return; }
    var lines = marketLines();
    if (!lines.length) { el.innerHTML = '<div class="wb-empty">暂无行情数据</div>'; return; }
    el.innerHTML = '<div class="wb-list">' + lines.map(function (x) {
      var pct = x.pct == null ? '—' : ((x.pct > 0 ? '+' : '') + Number(x.pct).toFixed(2) + '%');
      var cls = x.pct > 0 ? 'up' : (x.pct < 0 ? 'down' : '');
      return '<div class="wb-row" onclick="Workspace.goTab(\'' + (x.label === '黄金' ? 'overview' : 'stocks') + '\')"><span class="ic">' + (x.label === '黄金' ? '◎' : '◫') + '</span><div class="tx"><b>' + esc(x.label) + '</b><small>' + esc(x.text) + '</small></div><span class="tagx ' + cls + '">' + pct + '</span></div>';
    }).join('') + '</div><div class="hint" style="font-size:10.5px;margin-top:6px">行情仅供参考，不构成投资建议</div>';
  }
  function renderNews() {
    var el = $('wbNews'); if (!el) return;
    var news = WS.state && WS.state.news || [];
    if (!news.length) { el.innerHTML = '<div class="wb-empty">暂无缓存新闻，去每日新闻采集一次。</div>'; return; }
    el.innerHTML = '<div class="wb-list">' + news.slice(0, 5).map(function (n) {
      return '<div class="wb-row" onclick="Workspace.goTab(\'daily\',\'daily.news\')"><span class="ic">▤</span><div class="tx"><b>' + esc(n.title) + '</b><small>' + esc(n.source || '') + ' · ' + esc(fmtShort(n.published_at_bj || n.fetched_at)) + '</small></div></div>';
    }).join('') + '</div>';
  }

  // ---------------- 通用页签 ----------------
  function switchTab(page, key) {
    if (!tabOn(key)) { toast('该页签已在设置中关闭'); return; }
    WS.currentTab[page] = key;
    renderTabBar(page);
    var root = document.getElementById('page-' + page); if (!root) return;
    root.querySelectorAll('.ws-pane').forEach(function (p) {
      p.classList.toggle('active', p.getAttribute('data-pane') === key);
    });
    if (page === 'productivity') loadProductivity(key);
    if (page === 'knowledge') loadKnowledge();
    if (page === 'entertainment') loadGames();
  }
  function loadProductivity(key) {
    if (key === 'productivity.workflow') loadWorkflows();
    if (key === 'productivity.clipboard') loadClipboard();
    if (key === 'productivity.mail') loadMailDrafts();
    if (key === 'productivity.meeting') loadMeetings();
  }

  // ---------------- 工作流 ----------------
  var NODE_DEFS = [
    { cat: '触发器', type: 'trigger.manual', name: '手动触发', desc: '按钮 / 工作台启动' },
    { cat: '触发器', type: 'trigger.hotkey', name: '快捷键触发', desc: '全局快捷键启动（P0）' },
    { cat: '输入输出', type: 'io.input', name: '输入', desc: '文本、文件或目录' },
    { cat: '输入输出', type: 'io.output', name: '输出', desc: '保存文件或写清单' },
    { cat: '工具', type: 'tool', name: '工具节点', desc: '调用 86 个工具中的一个' },
    { cat: 'AI', type: 'ai', name: 'AI 处理', desc: 'DeepSeek 提示词节点' },
    { cat: '逻辑', type: 'logic.condition', name: '条件判断', desc: '真 / 假分支' },
    { cat: '逻辑', type: 'logic.merge', name: '合并', desc: '合并多路结果' },
    { cat: '逻辑', type: 'data.set', name: '变量赋值', desc: '设置后续可引用变量' },
    { cat: '人工', type: 'human.confirm', name: '人工确认', desc: '暂停并等待确认' },
    { cat: '邮件', type: 'comm.email', name: '发送邮件', desc: '复用 SMTP 配置' },
    { cat: '注释', type: 'note', name: '注释', desc: '不参与执行' }
  ];
  function loadWorkflows() {
    api('/api/workflows').then(function (r) {
      if (!r.ok) { toast(r.data.message || '读取工作流失败'); return; }
      WS.flows = r.data.workflows || [];
      var sel = $('wfSelect');
      if (sel) sel.innerHTML = '<option value="">选择工作流</option>' + WS.flows.map(function (f) {
        return '<option value="' + f.id + '"' + (WS.flow && WS.flow.id == f.id ? ' selected' : '') + '>' + esc(f.name) + '</option>';
      }).join('');
      renderFlowLib();
      if (!WS.flow && WS.flows.length) openWorkflow(WS.flows[0].id);
      else if (!WS.flows.length) newWorkflow();
    });
  }
  function renderFlowLib(filter) {
    var box = $('wfLib'); if (!box) return;
    filter = String(filter || '').toLowerCase();
    var cat = '', html = '';
    NODE_DEFS.forEach(function (n) {
      if (filter && (n.name + n.type + n.desc).toLowerCase().indexOf(filter) < 0) return;
      if (n.cat !== cat) { html += '<div class="wf-lib-cat">' + esc(n.cat) + '</div>'; cat = n.cat; }
      html += '<div class="wf-node-chip" draggable="true" data-type="' + n.type + '" onclick="Workspace.addNodeType(\'' + n.type + '\')" ondragstart="Workspace.nodeDragStart(event,\'' + n.type + '\')"><span>▢</span>' + esc(n.name) + '</div>';
    });
    box.innerHTML = html || '<div class="hint">没有匹配节点</div>';
  }
  function filterNodes(v) { renderFlowLib(v); }
  function nodeDragStart(e, type) { try { e.dataTransfer.setData('text/plain', 'node:' + type); e.dataTransfer.effectAllowed = 'copy'; } catch (err) {} }
  function ensureFlow() {
    if (!WS.flow) WS.flow = { id: 0, name: '未命名工作流', description: '', graph: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } } };
    if (!WS.flow.graph) WS.flow.graph = { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
    if (!WS.flow.graph.nodes) WS.flow.graph.nodes = [];
    if (!WS.flow.graph.edges) WS.flow.graph.edges = [];
  }
  function newWorkflow() {
    WS.flow = { id: 0, name: '未命名工作流', description: '自由拖拽画布', graph: { nodes: [{ id: 'n1', type: 'trigger.manual', name: '开始', x: 60, y: 100, w: 220, h: 90, config: {} }], edges: [], viewport: { x: 0, y: 0, zoom: 1 } } };
    WS.flowSel = 'n1'; WS.flowHistory = []; WS.flowFuture = []; WS.flowView = { x: 0, y: 0, zoom: 1 };
    renderFlow(); renderProps();
  }
  function openWorkflow(id) {
    if (!id) return;
    api('/api/workflows/' + id).then(function (r) {
      if (!r.ok) { toast(r.data.message || '打开失败'); return; }
      WS.flow = r.data.workflow; WS.flow.graph = r.data.workflow.graph || { nodes: [], edges: [], viewport: {} };
      WS.flowHistory = []; WS.flowFuture = []; WS.flowSel = '';
      WS.flowView = { x: (WS.flow.graph.viewport && WS.flow.graph.viewport.x) || 0, y: (WS.flow.graph.viewport && WS.flow.graph.viewport.y) || 0, zoom: (WS.flow.graph.viewport && WS.flow.graph.viewport.zoom) || 1 };
      var sel = $('wfSelect'); if (sel) sel.value = String(id);
      renderFlow(); renderProps();
    });
  }
  function saveWorkflow(showToast) {
    ensureFlow();
    var body = { id: WS.flow.id || 0, name: WS.flow.name || '未命名工作流', description: WS.flow.description || '', graph: WS.flow.graph };
    return api('/api/workflows', 'POST', body).then(function (r) {
      if (!r.ok) { toast(r.data.message || '保存失败'); return false; }
      if (!WS.flow.id) { WS.flow.id = r.data.id; loadWorkflows(); }
      WS.flowDirty = false;
      if (showToast) toast('工作流已保存');
      return true;
    });
  }
  function scheduleFlowSave() {
    WS.flowDirty = true;
    clearTimeout(scheduleFlowSave._t);
    scheduleFlowSave._t = setTimeout(function () { if (WS.flowDirty) saveWorkflow(false); }, 2000);
  }
  function pushHistory() {
    ensureFlow();
    WS.flowHistory.push(JSON.stringify(WS.flow.graph));
    if (WS.flowHistory.length > 50) WS.flowHistory.shift();
    WS.flowFuture = [];
  }
  function undo() {
    if (!WS.flowHistory.length) { toast('没有可撤销的操作'); return; }
    WS.flowFuture.push(JSON.stringify(WS.flow.graph));
    WS.flow.graph = JSON.parse(WS.flowHistory.pop());
    WS.flowSel = ''; renderFlow(); renderProps(); scheduleFlowSave();
  }
  function redo() {
    if (!WS.flowFuture.length) { toast('没有可重做的操作'); return; }
    WS.flowHistory.push(JSON.stringify(WS.flow.graph));
    WS.flow.graph = JSON.parse(WS.flowFuture.pop());
    WS.flowSel = ''; renderFlow(); renderProps(); scheduleFlowSave();
  }
  function addNodeType(type, x, y) {
    ensureFlow(); pushHistory();
    var def = NODE_DEFS.filter(function (n) { return n.type === type; })[0] || { name: type };
    var id = 'n' + (Date.now().toString(36)) + Math.floor(Math.random() * 100).toString(36);
    var n = { id: id, type: type, name: def.name, x: x == null ? 90 + WS.flow.graph.nodes.length * 24 : x,
      y: y == null ? 90 + WS.flow.graph.nodes.length * 18 : y, w: 220, h: 92,
      config: type === 'ai' ? { system: '你是严谨的办公助手。', prompt: '请处理：{{input}}' } : {} };
    WS.flow.graph.nodes.push(n); WS.flowSel = id;
    renderFlow(); renderProps(); scheduleFlowSave();
  }
  function nodeById(id) { ensureFlow(); return WS.flow.graph.nodes.filter(function (n) { return n.id === id; })[0]; }
  function renderFlow() {
    ensureFlow();
    var nodesBox = $('wfNodes'), svg = $('wfEdges'); if (!nodesBox || !svg) return;
    var g = WS.flow.graph;
    nodesBox.innerHTML = g.nodes.map(function (n) {
      var out = n.type === 'io.output' || n.type === 'comm.email' || n.type === 'note' ? '' : '<span class="wf-port out" onmousedown="Workspace.startConnect(event,\'' + n.id + '\')"></span><span class="wf-port-label out">OUT</span>';
      var input = n.type === 'trigger.manual' || n.type === 'trigger.hotkey' || n.type === 'io.input' || n.type === 'note' ? '' : '<span class="wf-port in" onclick="Workspace.finishConnect(event,\'' + n.id + '\')"></span><span class="wf-port-label in">IN</span>';
      return '<div class="wf-node' + (WS.flowSel === n.id ? ' sel' : '') + '" data-node="' + n.id + '" style="left:' + (n.x || 0) + 'px;top:' + (n.y || 0) + 'px;width:' + (n.w || 220) + 'px;min-height:' + (n.h || 82) + 'px" onmousedown="Workspace.nodeMouseDown(event,\'' + n.id + '\')">' +
        input + out + '<div class="nh"><span class="nt">' + esc(n.type) + '</span></div><div class="nn">' + esc(n.name) + '</div><div class="nd">' + esc(nodeSummary(n)) + '</div></div>';
    }).join('');
    svg.innerHTML = g.edges.map(function (e) {
      var a = nodeById(e.from), b = nodeById(e.to); if (!a || !b) return '';
      var x1 = (a.x || 0) + (a.w || 220), y1 = (a.y || 0) + (a.h || 92) / 2;
      var x2 = b.x || 0, y2 = (b.y || 0) + (b.h || 92) / 2;
      return '<path d="M' + x1 + ' ' + y1 + ' C' + (x1 + 50) + ' ' + y1 + ' ' + (x2 - 50) + ' ' + y2 + ' ' + x2 + ' ' + y2 + '"></path>';
    }).join('');
    var cv = $('wfCanvas');
    if (cv) cv.style.transform = 'translate(' + WS.flowView.x + 'px,' + WS.flowView.y + 'px) scale(' + WS.flowView.zoom + ')';
    var z = $('wfZoom'); if (z) z.textContent = Math.round(WS.flowView.zoom * 100) + '%';
    var st = $('wfStatus');
    if (st) st.textContent = WS.flow.name + ' · ' + g.nodes.length + ' 节点 / ' + g.edges.length + ' 连线 · ' + (WS.flowDirty ? '未保存' : '已保存');
  }
  function nodeSummary(n) {
    var c = n.config || {};
    if (n.type === 'ai') return String(c.prompt || '').slice(0, 80) || '设置提示词';
    if (n.type === 'io.input') return String(c.value || '未设置输入');
    if (n.type === 'io.output') return String(c.path || 'workbench-output');
    if (n.type === 'tool') return String(c.tool_id || '选择工具');
    if (n.type === 'logic.condition') return (c.left || '') + ' ' + (c.op || 'contains') + ' ' + (c.right || '');
    if (n.type === 'comm.email') return String(c.to || '配置收件人');
    return n.type;
  }
  function renderProps() {
    var box = $('wfProps'); if (!box) return;
    if (!WS.flowSel) { box.innerHTML = '<div class="wf-props-head">画布概览</div><div class="wf-props-body"><div class="hint">节点：' + (WS.flow && WS.flow.graph.nodes.length || 0) + '<br>连线：' + (WS.flow && WS.flow.graph.edges.length || 0) + '<br>缩放：' + Math.round(WS.flowView.zoom * 100) + '%<br><br>拖入节点、拖动节点、点 OUT 再点 IN 建立连线。Delete 删除，Ctrl+Z 撤销。</div></div>'; return; }
    var n = nodeById(WS.flowSel); if (!n) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="wf-props-head">节点属性</div><div class="wf-props-body">' +
      '<label>名称</label><input id="wfpName" value="' + esc(n.name) + '">' +
      '<label>类型</label><input value="' + esc(n.type) + '" disabled>' +
      '<label>配置 JSON</label><textarea id="wfpConfig" rows="9">' + esc(JSON.stringify(n.config || {}, null, 2)) + '</textarea>' +
      '<div class="row2"><div><label>X</label><input id="wfpX" type="number" value="' + (n.x || 0) + '"></div><div><label>Y</label><input id="wfpY" type="number" value="' + (n.y || 0) + '"></div></div>' +
      '<div class="btnrow"><button class="btn sm pri" onclick="Workspace.applyProps()">应用</button><button class="btn sm" onclick="Workspace.deleteSelected()">删除节点</button></div>' +
      '<div class="hint">变量引用：{{input}} / {{节点id.output}}。工具节点只登记受控工具，不执行任意命令。</div></div>';
  }
  function applyProps() {
    var n = nodeById(WS.flowSel); if (!n) return;
    var cfg;
    try { cfg = JSON.parse($('wfpConfig').value || '{}'); } catch (e) { toast('配置不是合法 JSON'); return; }
    pushHistory();
    n.name = $('wfpName').value || n.name;
    n.config = cfg;
    n.x = +$('wfpX').value || 0; n.y = +$('wfpY').value || 0;
    renderFlow(); renderProps(); scheduleFlowSave();
  }
  function selectNode(id) { WS.flowSel = id; renderFlow(); renderProps(); }
  function deleteSelected() {
    if (!WS.flowSel) return;
    pushHistory();
    WS.flow.graph.nodes = WS.flow.graph.nodes.filter(function (n) { return n.id !== WS.flowSel; });
    WS.flow.graph.edges = WS.flow.graph.edges.filter(function (e) { return e.from !== WS.flowSel && e.to !== WS.flowSel; });
    WS.flowSel = ''; renderFlow(); renderProps(); scheduleFlowSave();
  }
  function startConnect(e, id) {
    if (e) { e.stopPropagation(); e.preventDefault(); }
    WS.connecting = { from: id };
    var st = $('wfStatus'); if (st) st.textContent = '已选择输出端，点击另一个节点的 IN 完成连线';
  }
  function finishConnect(e, to) {
    if (e) { e.stopPropagation(); e.preventDefault(); }
    if (!WS.connecting) return;
    var from = WS.connecting.from;
    if (from === to) { toast('不能连向自己'); WS.connecting = null; return; }
    if (WS.flow.graph.edges.some(function (x) { return x.from === from && x.to === to; })) { toast('这条线已经存在'); WS.connecting = null; return; }
    pushHistory();
    WS.flow.graph.edges.push({ id: 'e' + Date.now(), from: from, fromPort: 'any', to: to, toPort: 'any' });
    WS.connecting = null; renderFlow(); scheduleFlowSave();
  }
  function nodeMouseDown(e, id) {
    if (e.button !== 0) return;
    if (e.target && (e.target.className || '').indexOf('wf-port') >= 0) return;
    e.stopPropagation();
    WS.flowSel = id; renderFlow(); renderProps();
    pushHistory();
    var startX = e.clientX, startY = e.clientY, n = nodeById(id), ox = n.x, oy = n.y, moved = false;
    function move(ev) {
      var dx = (ev.clientX - startX) / WS.flowView.zoom, dy = (ev.clientY - startY) / WS.flowView.zoom;
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      n.x = Math.round(ox + dx); n.y = Math.round(oy + dy); renderFlow();
    }
    function up() {
      document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
      if (moved) scheduleFlowSave();
      else WS.flowHistory.pop();
    }
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  }
  function zoomBy(d) {
    WS.flowView.zoom = Math.max(0.25, Math.min(2, WS.flowView.zoom + d));
    renderFlow();
  }
  function fitCanvas() {
    ensureFlow(); var ns = WS.flow.graph.nodes; if (!ns.length) return;
    var minX = Infinity, minY = Infinity, maxX = 0, maxY = 0;
    ns.forEach(function (n) { minX = Math.min(minX, n.x || 0); minY = Math.min(minY, n.y || 0); maxX = Math.max(maxX, (n.x || 0) + (n.w || 220)); maxY = Math.max(maxY, (n.y || 0) + (n.h || 92)); });
    var wrap = $('wfCanvasWrap'); var w = wrap ? wrap.clientWidth : 800, h = wrap ? wrap.clientHeight : 500;
    var z = Math.max(0.25, Math.min(1.4, Math.min((w - 60) / Math.max(1, maxX - minX), (h - 60) / Math.max(1, maxY - minY))));
    WS.flowView.zoom = z; WS.flowView.x = 30 - minX * z; WS.flowView.y = 30 - minY * z;
    renderFlow();
  }
  function runWorkflow(mode) {
    if (!WS.flow) { toast('先打开或新建工作流'); return; }
    if (!WS.flow.id) { saveWorkflow(false).then(function (ok) { if (ok) doRun(); }); return; }
    function doRun() {
      var body = {};
      if (mode === 'selected') { if (!WS.flowSel) { toast('先选中一个节点'); return; } body.node_id = WS.flowSel; }
      var st = $('wfStatus'); if (st) st.textContent = '运行中…';
      api('/api/workflows/' + WS.flow.id + '/run', 'POST', body).then(function (r) {
        renderRunLog(r.data.logs || [], r.data.message || '');
        if (r.ok && r.data.status === 'pending') {
          if (st) st.textContent = '已暂停：需要人工确认';
          toast('流程已暂停：需要人工确认');
        } else if (r.ok) {
          if (st) st.textContent = '运行完成';
          toast('运行完成');
        } else {
          if (st) st.textContent = '运行失败';
          toast(r.data.message || '运行失败');
        }
      });
    }
    if (WS.flowDirty) saveWorkflow(false).then(function (ok) { if (ok) doRun(); });
    else doRun();
  }
  function renderRunLog(logs, msg) {
    var box = $('wfLog'); if (!box) return;
    if (!logs.length) { box.innerHTML = '<div class="hint">' + esc(msg || '没有日志') + '</div>'; return; }
    box.innerHTML = '<div class="hint" style="margin-bottom:5px">' + esc(msg) + '</div>' + logs.map(function (x) {
      return '<div class="run-node ' + (x.status === 'ok' ? 'ok' : x.status === 'pending' ? 'pending' : 'err') + '"><b>' + esc(x.name) + '</b> <span class="hint">' + x.ms + 'ms · ' + esc(x.status) + '</span><pre>' + esc(x.error || x.output || '') + '</pre></div>';
    }).join('');
  }
  function validateWorkflow() { saveWorkflow(false); toast('已按当前画布校验并保存；有错误会提示'); }
  function importFlow() {
    var input = document.createElement('input'); input.type = 'file'; input.accept = '.json,.gdflow.json';
    input.onchange = function () {
      var f = input.files && input.files[0]; if (!f) return;
      var rd = new FileReader(); rd.onload = function () {
        try {
          var d = JSON.parse(rd.result);
          if (!d.nodes || !d.edges) throw new Error('缺少 nodes / edges');
          WS.flow = { id: WS.flow && WS.flow.id || 0, name: (WS.flow && WS.flow.name) || f.name, description: '导入画布', graph: d };
          WS.flowSel = ''; WS.flowHistory = []; WS.flowFuture = []; renderFlow(); renderProps(); toast('已导入，请检查后保存');
        } catch (e) { toast('导入失败：' + e.message); }
      }; rd.readAsText(f);
    };
    input.click();
  }
  function exportFlow() {
    ensureFlow();
    var blob = new Blob([JSON.stringify(WS.flow.graph, null, 2)], { type: 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = (WS.flow.name || '工作流').replace(/[\\/:*?"<>|]/g, '_') + '.gdflow.json'; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  function initFlowCanvas() {
    var wrap = $('wfCanvasWrap'); if (!wrap || wrap.getAttribute('data-ready')) return;
    wrap.setAttribute('data-ready', '1');
    wrap.addEventListener('dragover', function (e) {
      if (String(e.dataTransfer.types || '').indexOf('text/plain') >= 0) e.preventDefault();
    });
    wrap.addEventListener('drop', function (e) {
      e.preventDefault();
      var data = e.dataTransfer.getData('text/plain') || ''; if (data.indexOf('node:') !== 0) return;
      var type = data.slice(5); var r = wrap.getBoundingClientRect();
      var x = (e.clientX - r.left - WS.flowView.x) / WS.flowView.zoom, y = (e.clientY - r.top - WS.flowView.y) / WS.flowView.zoom;
      addNodeType(type, Math.round(x), Math.round(y));
    });
    var drag = null;
    wrap.addEventListener('mousedown', function (e) {
      if (e.button === 1 || (e.button === 0 && (e.target === wrap || e.target.id === 'wfCanvas'))) {
        drag = { x: e.clientX, y: e.clientY, ox: WS.flowView.x, oy: WS.flowView.y };
        $('wfCanvas').classList.add('panning'); e.preventDefault();
      }
    });
    document.addEventListener('mousemove', function (e) {
      if (!drag) return;
      WS.flowView.x = drag.ox + e.clientX - drag.x; WS.flowView.y = drag.oy + e.clientY - drag.y;
      renderFlow();
    });
    document.addEventListener('mouseup', function () { if (drag) { drag = null; var c = $('wfCanvas'); if (c) c.classList.remove('panning'); } });
    wrap.addEventListener('wheel', function (e) {
      if (!document.getElementById('page-productivity').classList.contains('active')) return;
      e.preventDefault(); zoomBy(e.deltaY < 0 ? 0.08 : -0.08);
    }, { passive: false });
    document.addEventListener('keydown', function (e) {
      if (!document.getElementById('page-productivity') || !document.getElementById('page-productivity').classList.contains('active')) return;
      if (!$('page-productivity').querySelector('[data-pane="productivity.workflow"]').classList.contains('active')) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { if (WS.flowSel && !isEditingText()) { e.preventDefault(); deleteSelected(); } }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !isEditingText()) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !isEditingText()) { e.preventDefault(); redo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveWorkflow(true); }
    });
  }

  // ---------------- 剪贴板 ----------------
  function loadClipboard() {
    var q = $('clipSearch') ? $('clipSearch').value : '', kind = $('clipKind') ? $('clipKind').value : '';
    api('/api/clipboard?q=' + encodeURIComponent(q) + '&kind=' + encodeURIComponent(kind) + '&limit=80').then(function (r) {
      if (!r.ok) { toast(r.data.message || '读取失败'); return; }
      WS.clipPaused = !!r.data.paused;
      renderClipboardList(r.data.items || []);
      var btn = $('clipPauseBtn'); if (btn) btn.textContent = WS.clipPaused ? '恢复记录' : '暂停记录';
    });
  }
  function renderClipboardList(items) {
    var box = $('clipList'); if (!box) return;
    if (!items.length) { box.innerHTML = '<div class="empty">暂无记录</div>'; return; }
    box.innerHTML = '<div class="ws-list">' + items.map(function (it) {
      var txt = it.sensitive && !it._show ? '敏感内容已隐藏（手机号 / 身份证 / 银行卡 / 邮箱）' : (it.content || it.preview || '');
      return '<div class="ws-list-item"><div class="tx"><b>' + esc(it.kind === 'file' ? '文件路径' : '文本') + ' · ' + esc(fmtTime(it.created_at)) + '</b><small>' + esc(String(txt).slice(0, 220)) + '</small><div class="ops" style="margin-top:5px">' +
        (it.sensitive ? '' : '<button onclick="Workspace.copyText(' + JSON.stringify(it.content || '').replace(/"/g, '&quot;') + ')">复制</button>') +
        (it.sensitive ? '<button onclick="Workspace.revealClip(' + it.id + ',this)">显示</button>' : '') +
        '<button onclick="Workspace.flagClip(' + it.id + ',\'favorite\',' + !it.favorite + ')">' + (it.favorite ? '取消收藏' : '收藏') + '</button>' +
        '<button class="warn" onclick="Workspace.deleteClip(' + it.id + ')">删除</button></div></div></div>';
    }).join('') + '</div>';
  }
  function revealClip(id, btn) {
    var items = document.querySelectorAll('#clipList .ws-list-item');
    // 局部刷新：重新请求后直接显示该条
    api('/api/clipboard?limit=80').then(function (r) {
      var it = (r.data.items || []).filter(function (x) { return x.id === id; })[0];
      if (!it) return;
      btn.parentNode.parentNode.querySelector('small').textContent = it.content || '';
      btn.textContent = '复制';
      btn.onclick = function () { copyText(it.content || ''); };
    });
  }
  function readClipboard() { api('/api/clipboard/read', 'POST', {}).then(function (r) { if (r.ok) { toast('已读取'); loadClipboard(); } else toast(r.data.message || '读取失败'); }); }
  function toggleClipboardPause(btn) { api('/api/clipboard/pause', 'POST', { paused: !WS.clipPaused }).then(function (r) { if (r.ok) { WS.clipPaused = r.data.paused; btn.textContent = WS.clipPaused ? '恢复记录' : '暂停记录'; toast(WS.clipPaused ? '已暂停记录' : '已恢复记录'); } }); }
  function clearClipboard() { if (!confirm('清空剪贴板历史？')) return; api('/api/clipboard/clear', 'POST', {}).then(function (r) { if (r.ok) { toast('已清空'); loadClipboard(); } }); }
  function flagClip(id, field, val) { api('/api/clipboard/' + id, 'POST', { field: field, value: val }).then(function (r) { if (r.ok) loadClipboard(); }); }
  function deleteClip(id) { if (!confirm('删除这条记录？')) return; api('/api/clipboard/' + id, 'POST', { op: 'delete' }).then(function (r) { if (r.ok) loadClipboard(); }); }

  // ---------------- 截图 / 文件 / 邮件 / 会议 ----------------
  function captureScreen() {
    api('/api/capture/screen', 'POST', { mode: 'full' }).then(function (r) {
      if (!r.ok) { toast(r.data.message || '截图失败'); return; }
      WS.capPath = r.data.path;
      var el = $('capPreview');
      if (el) el.innerHTML = '<img src="' + mediaUrl(r.data.path) + '" alt="截图" style="max-width:100%;border-radius:8px">';
      toast('已保存截图');
    });
  }
  function ocrPath() {
    var path = WS.capPath || prompt('输入图片绝对路径：');
    if (!path) return;
    api('/api/capture/ocr', 'POST', { path: path }).then(function (r) {
      if (r.ok) { $('capOcr').value = r.data.text || ''; toast('识别完成'); }
      else { $('capOcr').value = r.data.message || 'OCR 不可用'; toast(r.data.message || 'OCR 不可用'); }
    });
  }
  function previewRename() {
    var body = { folder: $('fileDir').value, prefix: $('filePrefix').value, suffix: $('fileSuffix').value,
      start: +$('fileStart').value || 1, ext: $('fileExt').value, use_date: $('fileUseDate').checked };
    api('/api/files/rename/preview', 'POST', body).then(function (r) {
      if (!r.ok) { toast(r.data.message || '预览失败'); return; }
      WS.fileItems = r.data.items || [];
      var box = $('filePreview');
      box.innerHTML = '<div class="hint">共 ' + r.data.count + ' 个文件（最多展示 500 个）</div>' + WS.fileItems.map(function (it) {
        return '<div class="ws-list-item"><div class="tx"><b>' + esc(it.old) + ' → ' + esc(it.new) + '</b><small>' + esc(it.path) + '</small></div></div>';
      }).join('');
    });
  }
  function execRename() {
    if (!WS.fileItems.length) { toast('先预览'); return; }
    if (!confirm('确认重命名 ' + WS.fileItems.length + ' 个文件？可用系统回收站恢复的旧名不保留。')) return;
    api('/api/files/rename', 'POST', { items: WS.fileItems }).then(function (r) {
      toast(r.data.message || (r.ok ? '完成' : '失败')); WS.fileItems = []; previewRename();
    });
  }
  function loadMailDrafts() {
    api('/api/mail/drafts').then(function (r) {
      var box = $('mailDrafts'); if (!box) return;
      var ds = r.data.drafts || [];
      box.innerHTML = ds.length ? '<div class="ws-list">' + ds.map(function (d) {
        return '<div class="ws-list-item"><div class="tx"><b>' + esc(d.subject || '无主题') + '</b><small>' + esc(d.to_addr || '') + ' · ' + esc(fmtTime(d.updated_at)) + '</small></div><div class="ops"><button onclick="Workspace.editMailDraft(' + d.id + ')">载入</button></div></div>';
      }).join('') + '</div>' : '<div class="empty">暂无草稿</div>';
    });
  }
  function saveMailDraft() {
    var body = { id: WS.mailDraftId || 0, subject: $('mailSubject').value, body: $('mailBody').value, to_addr: $('mailTo').value, cc_addr: $('mailCc').value };
    api('/api/mail/draft', 'POST', body).then(function (r) { if (r.ok) { WS.mailDraftId = r.data.id || WS.mailDraftId; toast('草稿已保存'); loadMailDrafts(); } else toast(r.data.message || '保存失败'); });
  }
  function sendMail() {
    var body = { subject: $('mailSubject').value, body: $('mailBody').value, to_addr: $('mailTo').value, cc_addr: $('mailCc').value };
    if (!confirm('确认发送给：' + (body.to_addr || '（空）') + '？')) return;
    api('/api/mail/send', 'POST', body).then(function (r) {
      var st = $('mailState'); if (st) st.textContent = r.data.message || (r.ok ? '已发送' : '发送失败');
      toast(r.ok ? '已发送' : (r.data.message || '发送失败'));
    });
  }
  function aiDraftMail() {
    var points = $('mailBody').value || $('mailSubject').value;
    if (!points) { toast('先在正文里写要点'); return; }
    api('/api/assistant/chat', 'POST', { message: '请把下面的要点写成正式、简洁的邮件正文，只输出正文：\n' + points, context: {} }).then(function (r) {
      if (r.ok) { $('mailBody').value = r.data.answer || ''; toast('AI 起草完成，请核对后发送'); }
      else toast(r.data.message || 'AI 起草失败');
    });
  }
  function editMailDraft(id) { api('/api/mail/drafts').then(function (r) {
    var d = (r.data.drafts || []).filter(function (x) { return x.id === id; })[0]; if (!d) return;
    WS.mailDraftId = d.id;
    $('mailTo').value = d.to_addr; $('mailCc').value = d.cc_addr; $('mailSubject').value = d.subject; $('mailBody').value = d.body;
  }); }
  function loadMeetings() { api('/api/meetings').then(function (r) {
    WS.meetings = r.data.meetings || [];
    var box = $('meetList'); if (!box) return;
    if (!WS.meetings.length) { box.innerHTML = '<div class="empty">还没有保存的会议纪要</div>'; return; }
    box.innerHTML = WS.meetings.map(function (m) {
      var text = String(m.summary || m.transcript || '').replace(/\s+/g, ' ').slice(0, 120);
      return '<div class="ws-list-item"><div class="tx"><b>' + esc(m.title || '会议记录') + '</b><small>' + esc(fmtTime(m.created_at)) + ' · ' + esc(text || '无摘要') + '</small></div><div class="ops"><button onclick="Workspace.openMeeting(' + m.id + ')">载入</button></div></div>';
    }).join('');
  }); }
  function openMeeting(id) {
    var m = (WS.meetings || []).filter(function (x) { return x.id === id; })[0]; if (!m) return;
    $('meetTitle').value = m.title || ''; $('meetAudio').value = m.audio_path || '';
    $('meetTranscript').value = m.transcript || ''; $('meetSummary').value = m.summary || '';
    toast('已载入历史纪要');
  }
  function transcribeMeeting() {
    var body = { audio: $('meetAudio').value, config: { whisper_exe: $('meetExe').value, whisper_model: $('meetModel').value } };
    $('meetState').textContent = '本地转写中…';
    api('/api/meeting/transcribe', 'POST', body).then(function (r) {
      if (r.ok) { $('meetTranscript').value = r.data.text || ''; $('meetState').textContent = '转写完成，文本只在本机'; }
      else $('meetState').textContent = r.data.message || '转写失败';
    });
  }
  function summarizeMeeting() {
    var txt = $('meetTranscript').value; if (!txt) { toast('先转写或粘贴文本'); return; }
    api('/api/assistant/chat', 'POST', { message: '请把下面会议转写整理成纪要：议题、结论、待办，标注 AI 生成需核对。\n' + txt, context: {} }).then(function (r) {
      if (r.ok) { $('meetSummary').value = r.data.answer || ''; toast('摘要完成'); } else toast(r.data.message || '摘要失败');
    });
  }
  function saveMeeting() {
    var body = { title: $('meetTitle').value || '会议记录', audio_path: $('meetAudio').value, transcript: $('meetTranscript').value, summary: $('meetSummary').value };
    api('/api/meeting/save', 'POST', body).then(function (r) { toast(r.ok ? '纪要已保存' : (r.data.message || '保存失败')); if (r.ok) loadMeetings(); });
  }

  // ---------------- 知识库 ----------------
  function kbSize(n) {
    n = Number(n || 0);
    return n < 1024 ? '<1 KB' : (n < 1024 * 1024 ? Math.round(n / 1024) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB');
  }
  function kbStatusText(s) {
    return { ready: '已索引', failed: '失败', skipped: '已跳过', missing: '源文件缺失', stale: '源文件已变更' }[s] || (s || '—');
  }
  function kbStatusClass(s) { return 'kb-badge ' + ({ ready: 'ok', failed: 'bad', skipped: 'muted', missing: 'warn', stale: 'warn' }[s] || 'muted'); }
  function kbQuery(o) {
    var p = [];
    Object.keys(o).forEach(function (k) { if (o[k] !== undefined && o[k] !== null && o[k] !== '') p.push(encodeURIComponent(k) + '=' + encodeURIComponent(o[k])); });
    return p.join('&');
  }
  function renderKnowledgeCollections() {
    var opts = ['<option value="">全部集合</option>'];
    WS.kb.collections.forEach(function (c) { opts.push('<option value="' + esc(c) + '">' + esc(c) + '</option>'); });
    ['kbCollectionFilter', 'kbAskCollection'].forEach(function (id) {
      var el = $(id); if (!el) return;
      var old = el.value;
      el.innerHTML = opts.join('');
      if (old && WS.kb.collections.indexOf(old) >= 0) el.value = old;
    });
    var dl = $('kbCollectionList');
    if (dl) dl.innerHTML = WS.kb.collections.map(function (c) { return '<option value="' + esc(c) + '">'; }).join('');
  }
  function loadKnowledge() {
    if (!WS.prefs) return;
    var filters = {
      collection: ($('kbCollectionFilter') || {}).value || '',
      status: ($('kbStatusFilter') || {}).value || '',
      type: ($('kbTypeFilter') || {}).value || '',
      q: (($('kbDocSearch') || {}).value || '').trim(),
      limit: WS.kb.size, offset: WS.kb.page * WS.kb.size
    };
    Promise.all([
      api('/api/knowledge/docs?' + kbQuery(filters)),
      api('/api/knowledge/sources')
    ]).then(function (rs) {
      var d = rs[0] && rs[0].ok ? rs[0].data : {};
      var s = rs[1] && rs[1].ok ? rs[1].data : {};
      WS.kb.collections = d.collections || [];
      renderKnowledgeCollections();
      renderKnowledgeDocs(d);
      renderKnowledgeSources(s.sources || []);
    });
  }
  function renderKnowledgeDocs(d) {
    var docs = d.docs || [];
    WS.kb.total = Number(d.total || 0);
    var count = $('kbCount'); if (count) count.textContent = WS.kb.total + ' 份文档';
    var stat = $('kbDocStat');
    if (stat) {
      var from = WS.kb.total ? WS.kb.page * WS.kb.size + 1 : 0;
      var to = Math.min(WS.kb.total, WS.kb.page * WS.kb.size + docs.length);
      stat.textContent = WS.kb.total ? ('显示 ' + from + '-' + to + ' / ' + WS.kb.total + ' 份') : '暂无文档';
    }
    var info = $('kbPageInfo');
    if (info) info.textContent = '第 ' + (WS.kb.page + 1) + ' 页';
    if ($('kbPrev')) $('kbPrev').disabled = WS.kb.page <= 0;
    if ($('kbNext')) $('kbNext').disabled = (WS.kb.page + 1) * WS.kb.size >= WS.kb.total;
    var box = $('kbDocs'); if (!box) return;
    if (!docs.length) {
      box.innerHTML = '<div class="empty">还没有文档。先引用一个文件夹，或导入单个文件。</div>';
      return;
    }
    box.innerHTML = '<div class="ws-list">' + docs.map(function (d) {
      var rel = d.rel_path || d.title || '';
      var err = d.error ? '<small class="kb-error">' + esc(d.error) + '</small>' : '';
      return '<div class="ws-list-item kb-doc-row"><div class="tx"><b>' + esc(d.title || '未命名') +
        ' <span class="' + kbStatusClass(d.status) + '">' + esc(kbStatusText(d.status)) + '</span></b>' +
        '<small>' + esc(d.collection || '我的文档') + ' · ' + esc(rel) + ' · ' + kbSize(d.size) + ' · ' + (d.chars || 0) + ' 字 · ' + esc(fmtTime(d.updated_at || d.indexed_at)) + '</small>' +
        err + '</div><div class="ops">' +
        '<button onclick="Workspace.reindexKnowledge(' + d.id + ')">重新索引</button>' +
        '<button class="warn" onclick="Workspace.deleteKnowledge(' + d.id + ')">移除</button></div></div>';
    }).join('') + '</div>';
  }
  function renderKnowledgeSources(sources) {
    WS.kb.sources = sources || [];
    var box = $('kbSources'); if (!box) return;
    if (!sources.length) {
      box.innerHTML = '<div class="empty">还没有来源文件夹。输入路径后点「扫描并引用」。</div>';
      return;
    }
    box.innerHTML = sources.map(function (s) {
      var res = s.last_result || {};
      return '<div class="ws-list-item kb-source-row"><div class="tx"><b>' + esc(s.name || '来源文件夹') +
        ' <span class="kb-badge ok">引用</span></b><small>' + esc(s.path) + ' · 集合 ' + esc(s.collection || '我的文档') +
        ' · ' + (s.docs || 0) + ' 份 / 已索引 ' + (s.ready || 0) + ' · 失败 ' + (s.failed || 0) + ' · 缺失 ' + (s.missing || 0) +
        ' · ' + (s.last_scan_at ? esc(fmtTime(s.last_scan_at)) : '未扫描') + '</small>' +
        (res.added ? '<small>上次：新增 ' + res.added + ' · 更新 ' + (res.updated || 0) + ' · 跳过 ' + (res.skipped || 0) + '</small>' : '') +
        '</div><div class="ops"><button onclick="Workspace.rescanKnowledgeSource(' + s.id + ')">重新扫描</button>' +
        '<button class="warn" onclick="Workspace.removeKnowledgeSource(' + s.id + ')">移除引用</button></div></div>';
    }).join('');
  }
  function startKnowledgeJob(id, label) {
    WS.kb.job = id;
    if (WS.kb.timer) clearTimeout(WS.kb.timer);
    toast(label || '已开始扫描');
    pollKnowledgeJob(id);
  }
  function renderKnowledgeJob(job) {
    var box = $('kbJob'); if (!box) return;
    if (!job) { box.style.display = 'none'; box.innerHTML = ''; return; }
    box.style.display = 'block';
    var pct = job.total ? Math.min(100, Math.round((job.processed || 0) * 100 / job.total)) : 0;
    var active = job.status === 'queued' || job.status === 'scanning';
    box.innerHTML = '<div class="kb-job-head"><b>' + esc(job.phase || '扫描中') + '</b><span>' +
      (job.processed || 0) + ' / ' + (job.total || 0) + ' · 新增 ' + (job.added || 0) + ' · 更新 ' + (job.updated || 0) +
      ' · 跳过 ' + (job.skipped || 0) + ' · 失败 ' + (job.failed || 0) + ' · 缺失 ' + (job.missing || 0) + '</span></div>' +
      '<div class="kb-progress"><i style="width:' + pct + '%"></i></div>' +
      (job.message ? '<div class="hint">' + esc(job.message) + '</div>' : '') +
      (job.errors && job.errors.length ? '<div class="kb-errors">' + job.errors.slice(-5).map(function (e) { return '<small>× ' + esc(e.path) + '：' + esc(e.reason) + '</small>'; }).join('') + '</div>' : '') +
      (active ? '<div class="btnrow"><button class="btn sm" onclick="Workspace.cancelKnowledgeJob()">取消扫描</button></div>' : '');
  }
  function pollKnowledgeJob(id) {
    api('/api/knowledge/jobs/' + encodeURIComponent(id)).then(function (r) {
      if (!r.ok) { toast(r.data.message || '读取扫描进度失败'); return; }
      var job = r.data.job || {};
      renderKnowledgeJob(job);
      if (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') {
        WS.kb.job = '';
        if (WS.kb.timer) clearTimeout(WS.kb.timer);
        toast(job.status === 'done' ? ('扫描完成：新增 ' + (job.added || 0) + '，更新 ' + (job.updated || 0)) : (job.status === 'cancelled' ? '扫描已取消' : (job.message || '扫描失败')));
        loadKnowledge();
        return;
      }
      WS.kb.timer = setTimeout(function () { pollKnowledgeJob(id); }, 700);
    });
  }
  function pickKnowledgeFolder() {
    if (!(window.pywebview && window.pywebview.api && window.pywebview.api.pick_folder)) {
      toast('浏览器模式下请手动输入文件夹路径');
      return;
    }
    window.pywebview.api.pick_folder().then(function (p) {
      if (p) $('kbFolderPath').value = p;
    }).catch(function () { toast('打开文件夹选择失败，请手动输入路径'); });
  }
  function scanKnowledgeFolder() {
    var path = (($('kbFolderPath') || {}).value || '').trim();
    if (!path) { toast('输入文件夹绝对路径'); return; }
    var collection = (($('kbFolderCollection') || {}).value || '').trim() || '我的文档';
    var recursive = !!($('kbRecursive') || {}).checked;
    var exclude = (($('kbExclude') || {}).value || '').split('|').map(function (x) { return x.trim(); }).filter(Boolean);
    api('/api/knowledge/preflight?' + kbQuery({ path: path, recursive: recursive ? 1 : 0, exclude: exclude.join('|') })).then(function (r) {
      if (!r.ok) { toast(r.data.message || '预检失败'); return; }
      var p = r.data || {};
      if (p.over_limit) { toast(p.message || '超过默认文件夹上限'); return; }
      if (p.requires_confirm) {
        var ok = confirm('将扫描：' + p.path + '\n文件 ' + p.files + ' 个，共 ' + kbSize(p.size) + '\n支持格式 ' + p.supported + ' 个，跳过 ' + (p.unsupported + p.too_large) + ' 个。\n\n确认开始索引？');
        if (!ok) return;
      }
      api('/api/knowledge/sources', 'POST', { path: p.path, collection: collection, recursive: recursive, exclude: exclude }).then(function (x) {
        if (!x.ok) { toast(x.data.message || '创建来源失败'); return; }
        startKnowledgeJob(x.data.job_id, '已开始扫描：' + (p.files || 0) + ' 个文件');
        loadKnowledge();
      });
    });
  }
  function rescanKnowledgeSource(id) {
    api('/api/knowledge/sources/' + id + '/scan', 'POST', {}).then(function (r) {
      if (!r.ok) { toast(r.data.message || '启动扫描失败'); return; }
      startKnowledgeJob(r.data.job_id, '已开始重新扫描');
    });
  }
  function cancelKnowledgeJob() {
    if (!WS.kb.job) return;
    api('/api/knowledge/jobs/' + WS.kb.job + '/cancel', 'POST', {}).then(function (r) { toast(r.data.message || (r.ok ? '已取消' : '取消失败')); });
  }
  function removeKnowledgeSource(id) {
    if (!confirm('只移除知识库索引，不会删除源文件夹中的文件。继续？')) return;
    api('/api/knowledge/sources/' + id + '/remove', 'POST', {}).then(function (r) {
      toast(r.ok ? '已移除引用' : (r.data.message || '移除失败'));
      if (r.ok) loadKnowledge();
    });
  }
  function newKnowledgeCollection() {
    var name = prompt('新建集合名称：');
    if (!name || !name.trim()) return;
    api('/api/knowledge/collections', 'POST', { name: name.trim() }).then(function (r) {
      toast(r.ok ? '集合已创建' : (r.data.message || '创建失败'));
      if (r.ok) loadKnowledge();
    });
  }
  function importKnowledge() {
    var path = (($('kbPath') || {}).value || '').trim();
    if (!path) { toast('输入本机文件路径'); return; }
    api('/api/knowledge/import', 'POST', { path: path, collection: (($('kbCollection') || {}).value || '').trim() || '我的文档' }).then(function (r) {
      toast(r.ok ? '已导入 ' + (r.data.title || '') : (r.data.message || '导入失败'));
      if (r.ok) { $('kbPath').value = ''; loadKnowledge(); }
    });
  }
  function reindexKnowledge(id) {
    api('/api/knowledge/docs/' + id + '/reindex', 'POST', {}).then(function (r) {
      toast(r.ok ? ('已重新索引，' + (r.data.chunks || 0) + ' 个片段') : (r.data.message || '重新索引失败'));
      if (r.ok) loadKnowledge();
    });
  }
  function deleteKnowledge(id) {
    if (!confirm('只删除知识库索引，不会删除源文件。继续？')) return;
    api('/api/knowledge/docs/' + id, 'POST', {}).then(function (r) {
      toast(r.ok ? '已移除索引' : (r.data.message || '移除失败'));
      if (r.ok) loadKnowledge();
    });
  }
  function applyKnowledgeFilters() { WS.kb.page = 0; loadKnowledge(); }
  function knowledgePage(delta) {
    var next = WS.kb.page + delta;
    if (next < 0 || next * WS.kb.size >= WS.kb.total) return;
    WS.kb.page = next; loadKnowledge();
  }
  function askKnowledge() {
    var q = (($('kbQuestion') || {}).value || '').trim();
    if (!q) { toast('输入问题'); return; }
    var col = ($('kbAskCollection') || {}).value || '';
    $('kbAnswer').textContent = '检索并回答中…';
    $('kbSourcesHits').innerHTML = '';
    api('/api/knowledge/ask', 'POST', { question: q, top_k: 5, collection: col }).then(function (r) {
      if (!r.ok) { $('kbAnswer').textContent = r.data.message || '回答失败'; return; }
      $('kbAnswer').textContent = r.data.answer || '';
      var src = r.data.sources || [];
      $('kbSourcesHits').innerHTML = src.map(function (s, i) {
        var loc = s.rel_path || s.title || '';
        if (s.page) loc += ' · 第 ' + s.page + ' 页';
        return '<div class="ws-list-item"><div class="tx"><b>[' + (i + 1) + '] ' + esc(s.title) + '</b><small>' + esc(loc) + ' · ' + esc(s.collection || '') + '</small><small>' + esc(s.snippet) + '</small></div></div>';
      }).join('');
    });
  }

  // ---------------- AI 助手 ----------------
  function loadAssistant() {
    api('/api/assistant/conversations').then(function (r) {
      WS.convos = r.data.conversations || [];
      if (!WS.convo && WS.convos.length) WS.convo = WS.convos[0].id;
      renderConversations(); if (WS.convo) loadMessages();
    });
  }
  function renderConversations() {
    var box = $('aiConvos'); if (!box) return;
    var q = ($('aiSearch') && $('aiSearch').value || '').toLowerCase();
    var list = WS.convos.filter(function (c) { return !q || String(c.title || '').toLowerCase().indexOf(q) >= 0; });
    box.innerHTML = list.length ? list.map(function (c) {
      return '<div class="ai-convo' + (WS.convo === c.id ? ' on' : '') + '" onclick="Workspace.openChat(' + c.id + ')"><div class="tx">' + esc(c.title || '新对话') + '<small>' + esc(fmtShort(c.updated_at)) + ' · ' + (c.n || 0) + ' 条</small></div><button class="del" onclick="event.stopPropagation();Workspace.deleteChat(' + c.id + ')">×</button></div>';
    }).join('') : '<div class="empty">暂无会话</div>';
  }
  function loadMessages() {
    if (!WS.convo) return;
    api('/api/assistant/conversations/' + WS.convo + '/messages').then(function (r) {
      renderMessages(r.data.messages || []);
    });
  }
  function renderMessages(msgs) {
    var box = $('aiMessages'); if (!box) return;
    if (!msgs.length) { box.innerHTML = '<div class="empty">开始提问吧。</div>'; return; }
    box.innerHTML = msgs.map(function (m) {
      var src = [];
      try { src = JSON.parse(m.sources_json || '[]'); } catch (e) {}
      return '<div class="ai-msg ' + (m.role === 'user' ? 'user' : 'assistant') + '">' + esc(m.content) +
        (src.length ? '<span class="src">出处：' + src.map(function (s) { return esc(s.title); }).join('、') + '</span>' : '') + '</div>';
    }).join('');
    box.scrollTop = box.scrollHeight;
  }
  function newChat() { api('/api/assistant/conversations', 'POST', { title: '新对话' }).then(function (r) { if (r.ok) { WS.convo = r.data.id; loadAssistant(); } }); }
  function openChat(id) { WS.convo = id; renderConversations(); loadMessages(); }
  function deleteChat(id) { if (!confirm('删除这个会话？')) return; api('/api/assistant/conversations/' + id, 'POST', {}).then(function (r) { if (r.ok) { if (WS.convo === id) WS.convo = 0; loadAssistant(); } }); }
  function sendAi() {
    if (WS.aiBusy) { toast('正在生成，先停止或等待'); return; }
    var txt = ($('aiInput').value || '').trim(); if (!txt) return;
    var ctx = {};
    if ($('ctxPage').checked) {
      ctx.page = currentPage();
      var pageEl = document.getElementById('page-' + ctx.page);
      ctx.page_text = pageEl ? String(pageEl.innerText || '').replace(/\s+/g, ' ').slice(0, 2000) : '';
    }
    if ($('ctxKnowledge').checked) ctx.knowledge = true;
    var tasks = [];
    if ($('ctxClip').checked) tasks.push(api('/api/clipboard?limit=1').then(function (r) {
      if (r.data.items && r.data.items[0]) ctx.clipboard = r.data.items[0].content;
      if (ctx.clipboard) $('aiHint').textContent = '本轮会携带最近 1 条剪贴板文本';
    }));
    if ($('ctxTodo').checked) tasks.push(api('/api/todos?view=today').then(function (r) { ctx.todos = (r.data.todos || []).slice(0, 8).map(function (t) { return { title: t.title, due_at: t.due_at, priority: t.priority }; }); }));
    Promise.all(tasks).then(function () {
      var seq = WS.aiSeq = (WS.aiSeq || 0) + 1;
      WS.aiBusy = true; WS.aiStopped = false; WS.aiAbort = new AbortController();
      $('aiHint').textContent = '生成中…';
      var box = $('aiMessages'); if (box.querySelector('.empty')) box.innerHTML = '';
      box.innerHTML += '<div class="ai-msg user">' + esc(txt) + '</div><div class="ai-msg assistant" id="aiPending">正在生成…</div>';
      box.scrollTop = box.scrollHeight;
      $('aiInput').value = '';
      api('/api/assistant/chat', 'POST', { conversation_id: WS.convo || 0, message: txt, context: ctx }, { signal: WS.aiAbort.signal }).then(function (r) {
        if (seq !== WS.aiSeq) return;
        WS.aiBusy = false; $('aiHint').textContent = '生成完成';
        var pend = $('aiPending'); if (pend) pend.parentNode.removeChild(pend);
        if (!r.ok) {
          box.innerHTML += '<div class="ai-msg assistant">' + esc(r.data.message || '生成失败') + '</div>';
          return;
        }
        WS.convo = r.data.conversation_id;
        var src = r.data.sources || [];
        box.innerHTML += '<div class="ai-msg assistant">' + esc(r.data.answer) + (src.length ? '<span class="src">出处：' + src.map(function (s) { return esc(s.title); }).join('、') + '</span>' : '') + '</div>';
        box.scrollTop = box.scrollHeight;
        loadAssistant();
      });
    });
  }
  function stopAi() {
    WS.aiStopped = true;
    WS.aiSeq = (WS.aiSeq || 0) + 1;
    if (WS.aiAbort) { WS.aiAbort.abort(); WS.aiAbort = null; }
    WS.aiBusy = false; $('aiHint').textContent = '已停止（本轮结果丢弃）';
    var p = $('aiPending'); if (p) p.textContent = '已停止生成';
  }

  // ---------------- 游戏库 ----------------
  function loadGames() {
    if (!WS.prefs) return;
    api('/api/games').then(function (r) {
      if (!r.ok) { toast(r.data.message || '读取游戏库失败'); return; }
      WS.games = r.data.games || [];
      renderGames(); fillShotGames();
    });
  }
  function renderGames() {
    var box = $('gameList'); if (!box) return;
    var q = ($('gameSearch') && $('gameSearch').value || '').toLowerCase();
    var filter = $('gameFilter') ? $('gameFilter').value : 'all';
    var now = Date.now();
    var list = WS.games.filter(function (g) {
      if (q && String(g.name || '').toLowerCase().indexOf(q) < 0) return false;
      if (filter === 'recent') return g.last_played_at && (now - new Date(g.last_played_at.replace(' ', 'T')).getTime() < 14 * 86400000);
      if (filter === 'idle') return !g.last_played_at || (now - new Date(g.last_played_at.replace(' ', 'T')).getTime() > 60 * 86400000);
      if (filter === 'nobackup') return !g.saves || !g.saves.length;
      return true;
    });
    var tag = $('gameTag'); if (tag) tag.textContent = WS.games.length + ' 个游戏';
    if (!list.length) { box.innerHTML = '<div class="empty">没有匹配的游戏。先扫描 Steam 或手动添加。</div>'; return; }
    box.innerHTML = '<div class="game-grid">' + list.map(function (g) {
      var saves = g.saves || [];
      var cover = g.cover_path ? '<img src="' + mediaUrl(g.cover_path) + '" alt="">' : esc((g.name || '?').slice(0, 1));
      return '<div class="game-card"><div class="game-cover">' + cover + '</div><div class="game-body"><b>' + esc(g.name) + '</b><div class="game-meta"><span>' + esc(g.platform === 'steam' ? 'Steam' : '本地') + '</span><span>累计 ' + fmtDuration(g.total_seconds) + '</span><span>' + (g.last_played_at ? '上次 ' + esc(fmtShort(g.last_played_at)) : '未玩过') + '</span></div>' +
        '<div class="game-actions"><button class="primary" onclick="Workspace.launchGame(' + g.id + ')">启动</button><button onclick="Workspace.backupGame(' + g.id + ')">备份存档</button><button onclick="Workspace.openGame(' + g.id + ',\'install\')">安装目录</button><button onclick="Workspace.openGame(' + g.id + ',\'save\')">存档目录</button><button onclick="Workspace.editGame(' + g.id + ')">编辑</button><button onclick="Workspace.deleteGame(' + g.id + ')">隐藏</button></div>' +
        (saves.length ? '<div class="game-saves"><div class="game-meta">最近备份</div>' + saves.slice(0, 3).map(function (s) {
          return '<div class="game-save-row"><span>' + esc(fmtShort(s.created_at)) + ' · ' + Math.round((s.size || 0) / 1024) + 'KB</span><span class="ops"><button onclick="Workspace.restoreGame(' + g.id + ',' + s.id + ')">恢复</button></span></div>';
        }).join('') + '</div>' : '<div class="game-saves game-meta">尚未备份存档</div>') +
        '</div></div>';
    }).join('') + '</div>';
  }
  function fmtDuration(sec) { sec = +sec || 0; if (sec < 60) return sec + ' 秒'; if (sec < 3600) return Math.round(sec / 60) + ' 分钟'; return (sec / 3600).toFixed(1) + ' 小时'; }
  function scanGames() { toast('正在扫描 Steam…'); api('/api/games/scan', 'POST', {}).then(function (r) { toast(r.ok ? ('扫描完成：新增 ' + r.data.added + '，更新 ' + r.data.updated) : (r.data.message || '扫描失败')); loadGames(); }); }
  function toggleGameAdd() { var el = $('gameAdd'); el.style.display = el.style.display === 'none' ? '' : 'none'; }
  function addGame() {
    var body = { name: $('gameName').value, exe_path: $('gameExe').value, install_path: $('gameInstall').value, cover_path: $('gameCover').value,
      save_paths: ($('gameSaves').value || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean) };
    api('/api/games', 'POST', body).then(function (r) { if (r.ok) { toast('已添加'); toggleGameAdd(); loadGames(); } else toast(r.data.message || '添加失败'); });
  }
  function launchGame(id) { api('/api/games/' + id + '/launch', 'POST', {}).then(function (r) { toast(r.ok ? '已启动，计时开始' : (r.data.message || '启动失败')); setTimeout(loadGames, 1500); }); }
  function backupGame(id) { api('/api/games/' + id + '/save/backup', 'POST', { note: '手动备份' }).then(function (r) { toast(r.ok ? '存档已备份' : (r.data.message || '备份失败')); loadGames(); }); }
  function restoreGame(gid, sid) { if (!confirm('恢复会覆盖当前存档，系统会先自动备份当前存档。继续？')) return; api('/api/games/' + gid + '/save/restore', 'POST', { save_id: sid, confirm: true }).then(function (r) { toast(r.ok ? '已恢复' : (r.data.message || '恢复失败')); loadGames(); }); }
  function openGame(id, mode) { api('/api/games/' + id + '/open', 'POST', { mode: mode }).then(function (r) { if (!r.ok) toast(r.data.message || '打开失败'); }); }
  function editGame(id) {
    var g = WS.games.filter(function (x) { return x.id === id; })[0]; if (!g) return;
    var exe = prompt('exe 路径（留空保持）：', g.exe_path || ''); if (exe === null) return;
    var saves = prompt('存档目录/文件，逗号分隔：', (g.save_paths || []).join(',')); if (saves === null) return;
    api('/api/games/' + id, 'POST', { exe_path: exe, save_paths: saves.split(',').map(function (s) { return s.trim(); }).filter(Boolean) }).then(function (r) { toast(r.ok ? '已更新' : (r.data.message || '更新失败')); loadGames(); });
  }
  function deleteGame(id) { if (!confirm('从列表隐藏该游戏？不会删除游戏文件或存档。')) return; api('/api/games/' + id, 'POST', { op: 'delete' }).then(function (r) { toast(r.data.message || '已隐藏'); loadGames(); }); }
  function fillShotGames() {
    var sel = $('shotGame'); if (!sel) return;
    sel.innerHTML = '<option value="0">全部游戏</option>' + WS.games.map(function (g) { return '<option value="' + g.id + '">' + esc(g.name) + '</option>'; }).join('');
  }
  function loadScreenshots() {
    var gid = $('shotGame') ? $('shotGame').value : '0';
    api('/api/games/' + (gid && gid !== '0' ? gid + '/screenshots' : 'screenshots')).then(function (r) {
      WS.shots = r.data.screenshots || [];
      var box = $('shotWall'); if (!box) return;
      if (!WS.shots.length) { box.innerHTML = '<div class="empty">尚未导入截图</div>'; return; }
      box.innerHTML = WS.shots.map(function (s) {
        return '<div class="shot"><img src="' + mediaUrl(s.thumb_path || s.path) + '" onclick="Workspace.openShot(' + s.id + ')" alt=""><div class="bar"><button class="' + (s.favorite ? 'on' : '') + '" onclick="Workspace.favShot(' + s.id + ',' + !s.favorite + ')">★</button></div></div>';
      }).join('');
    });
  }
  function importScreenshots() {
    var gid = $('shotGame').value; if (!gid || gid === '0') { toast('先选择一个游戏'); return; }
    api('/api/games/' + gid + '/screenshots/import', 'POST', { folder: $('shotFolder').value }).then(function (r) { toast(r.ok ? ('导入 ' + r.data.added + ' 张') : (r.data.message || '导入失败')); loadScreenshots(); });
  }
  function favShot(id, val) { api('/api/games/screenshots/' + id + '/favorite', 'POST', { favorite: val }).then(function (r) { if (r.ok) loadScreenshots(); }); }
  function openShot(id) { api('/api/games/screenshots/' + id + '/open', 'POST', {}).then(function (r) { if (!r.ok) toast(r.data.message || '打开失败'); }); }

  // ---------------- 命令面板 ----------------
  function initPalette() {
    var el = document.createElement('div');
    el.className = 'modal-mask'; el.id = 'cmdMask';
    el.innerHTML = '<div class="modal" style="width:600px"><h3>命令面板</h3><input id="cmdInput" placeholder="搜索菜单、动作，回车执行" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:7px;margin:7px 0"><div id="cmdList" class="ws-list"></div><div class="hint" style="margin-top:7px">Ctrl+K 打开 / Esc 关闭</div></div>';
    document.body.appendChild(el);
    el.addEventListener('click', function (e) { if (e.target === el) closePalette(); });
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
      if (e.key === 'Escape') closePalette();
      if ($('cmdInput') === document.activeElement && e.key === 'Enter') { e.preventDefault(); var first = document.querySelector('#cmdList .cmd-item'); if (first) first.click(); }
    });
    if ($('cmdInput')) $('cmdInput').addEventListener('input', renderCmdList);
  }
  function openPalette() { var m = $('cmdMask'); if (!m) return; m.classList.add('show'); $('cmdInput').value = ''; renderCmdList(); setTimeout(function () { $('cmdInput').focus(); }, 30); }
  function closePalette() { var m = $('cmdMask'); if (m) m.classList.remove('show'); }
  function cmdActions() {
    var a = MENUS.filter(function (m) { return m.key !== 'settings'; }).map(function (m) {
      return { label: '打开 · ' + m.name, fn: function () { goTab(m.key); } };
    });
    a.push({ label: '截图并保存', fn: function () { goTab('productivity', 'productivity.capture'); setTimeout(captureScreen, 200); } });
    a.push({ label: '剪贴板历史', fn: function () { goTab('productivity', 'productivity.clipboard'); } });
    a.push({ label: '新建便签', fn: newNote });
    a.push({ label: '问 AI', fn: function () { goTab('assistant'); } });
    return a;
  }
  function renderCmdList() {
    var q = ($('cmdInput').value || '').toLowerCase();
    var list = cmdActions().filter(function (a) { return !q || a.label.toLowerCase().indexOf(q) >= 0; });
    var box = $('cmdList');
    box.innerHTML = list.slice(0, 10).map(function (a, i) {
      return '<div class="cmd-item ws-list-item" data-i="' + i + '"><div class="tx"><b>' + esc(a.label) + '</b></div></div>';
    }).join('') || '<div class="empty">没有匹配</div>';
    Array.prototype.forEach.call(box.querySelectorAll('.cmd-item'), function (el, i) {
      el.onclick = function () { closePalette(); list[i].fn(); };
    });
  }
  function newNote() {
    var title = prompt('便签标题：', ''); if (title === null) return;
    var content = prompt('便签内容：', ''); if (content === null) content = '';
    api('/api/notes', 'POST', { title: title || '无标题', content: content }).then(function (r) { toast(r.ok ? '便签已保存' : (r.data.message || '保存失败')); });
  }

  // ---------------- 初始化 ----------------
  function initGlobalKeys() {
    var ai = $('aiInput');
    if (ai && !ai.getAttribute('data-enter-ready')) {
      ai.setAttribute('data-enter-ready', '1');
      ai.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); sendAi(); }
      });
    }
    document.addEventListener('keydown', function (e) {
      if (isEditingText()) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault(); goTab('productivity', 'productivity.clipboard');
      }
      if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'a') { e.preventDefault(); goTab('productivity', 'productivity.capture'); setTimeout(captureScreen, 120); }
      if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newNote(); }
    });
  }
  function initMenuSettingsModal() {
    var modal = $('menuSettingsModal');
    if (!modal || modal.getAttribute('data-ready')) return;
    modal.setAttribute('data-ready', '1');
    modal.addEventListener('click', function (e) { if (e.target === modal) closeMenuSettings(); });
    modal.addEventListener('keydown', menuSettingsKeydown);
  }
  function init() {
    restoreFromLocal();
    initWorkbench();
    initPalette();
    initFlowCanvas();
    initGlobalKeys();
    initMenuSettingsModal();
    installRouter();
    loadPrefs(function () {
      var pm = /[?&]page=([a-z0-9-]+)/i.exec(location.search);
      var wanted = pm ? pm[1].toLowerCase() : '';
      if (wanted && canEnter(wanted)) {
        if (wanted === 'daily') {
          var km = /[?&]kind=(news|brief|stock|mil)/i.exec(location.search);
          if (km && tabOn('daily.' + km[1].toLowerCase())) {
            WS.dailyKind = km[1].toLowerCase();
            if (window.__gdSetDailyKind) window.__gdSetDailyKind(WS.dailyKind);
          }
        }
        go(wanted);
      } else if (WS.prefs && WS.prefs.home && menuVisible(WS.prefs.home)) {
        go(WS.prefs.home);
      } else {
        go(firstMenu());
      }
    });
  }
  window.Workspace = {
    init: init, loadPrefs: loadPrefs,
    toggleMenu: toggleMenu, toggleTab: toggleTab, bulkTabs: bulkTabs, toggleMenuOpen: toggleMenuOpen,
    expandAllMenus: expandAllMenus, resetPrefs: resetPrefs, renderMenuSettings: renderMenuSettings,
    searchMenuSettings: searchMenuSettings, openMenuSettings: openMenuSettings, closeMenuSettings: closeMenuSettings,
    goTab: goTab, switchTab: switchTab,
    toggleLayout: toggleLayout, cardSize: cardSize, hideCard: hideCard, resetCards: resetCards,
    refresh: function () { loadWorkbench(); },
    openCapture: function () { goTab('productivity', 'productivity.capture'); },
    newNote: newNote, renderConversations: renderConversations,
    addTodo: addTodo, toggleTodo: toggleTodo, deleteTodo: deleteTodo, focusTodo: focusTodo, focusEvent: focusEvent,
    addEvent: addEvent, calShift: calShift,
    copyText: copyText, go: function (p) { go(p); },
    readClipboard: readClipboard, toggleClipboardPause: toggleClipboardPause, clearClipboard: clearClipboard,
    flagClip: flagClip, deleteClip: deleteClip, revealClip: revealClip,
    captureScreen: captureScreen, ocrPath: ocrPath, previewRename: previewRename, execRename: execRename,
    saveMailDraft: saveMailDraft, sendMail: sendMail, aiDraftMail: aiDraftMail, editMailDraft: editMailDraft,
    transcribeMeeting: transcribeMeeting, summarizeMeeting: summarizeMeeting, saveMeeting: saveMeeting,
    loadMeetings: loadMeetings, openMeeting: openMeeting,
    loadClipboard: loadClipboard, loadKnowledge: loadKnowledge, importKnowledge: importKnowledge,
    deleteKnowledge: deleteKnowledge, askKnowledge: askKnowledge,
    scanKnowledgeFolder: scanKnowledgeFolder, rescanKnowledgeSource: rescanKnowledgeSource,
    pickKnowledgeFolder: pickKnowledgeFolder,
    removeKnowledgeSource: removeKnowledgeSource, cancelKnowledgeJob: cancelKnowledgeJob,
    newKnowledgeCollection: newKnowledgeCollection, reindexKnowledge: reindexKnowledge,
    applyKnowledgeFilters: applyKnowledgeFilters, knowledgePage: knowledgePage,
    newChat: newChat, openChat: openChat, deleteChat: deleteChat, sendAi: sendAi, stopAi: stopAi,
    loadGames: loadGames, renderGames: renderGames, scanGames: scanGames, toggleGameAdd: toggleGameAdd,
    addGame: addGame, launchGame: launchGame, backupGame: backupGame, restoreGame: restoreGame,
    openGame: openGame, editGame: editGame, deleteGame: deleteGame, loadScreenshots: loadScreenshots,
    importScreenshots: importScreenshots, favShot: favShot, openShot: openShot,
    addNodeType: addNodeType, nodeDragStart: nodeDragStart, filterNodes: filterNodes,
    openWorkflow: openWorkflow, newWorkflow: newWorkflow, saveWorkflow: saveWorkflow,
    validateWorkflow: validateWorkflow, runWorkflow: runWorkflow, quickRunFlow: quickRunFlow,
    undo: undo, redo: redo, zoomBy: zoomBy, fitCanvas: fitCanvas, importFlow: importFlow, exportFlow: exportFlow,
    applyProps: applyProps, deleteSelected: deleteSelected, startConnect: startConnect, finishConnect: finishConnect,
    nodeMouseDown: nodeMouseDown
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
