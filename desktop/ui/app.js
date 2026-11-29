/* GoldDesk v1.0 前端：Windows 桌面端（单端，无手机端） */
(function () {
  'use strict';
  var GD_TOKEN = (function () {
    var q = new URLSearchParams(location.search).get('token') || '';
    if (q) { try { sessionStorage.setItem('gd_token', q); } catch (e) {} return q; }
    try { return sessionStorage.getItem('gd_token') || window.__GD_TOKEN__ || ''; }
    catch (e) { return window.__GD_TOKEN__ || ''; }
  })();
  var S = null, C = null, reportCache = null, reportMode = 'html', setupChecked = false;
  var syncState = null, syncTimer = null;
  var historyPreset = '6m', historyTouched = false;
  var CN = { bullish: '偏多', bearish: '偏空', neutral: '中性', unclear: '信号不明确' };
  var HIDIR = { bullish: '偏多倾向', bearish: '偏空倾向', neutral: '中性', unclear: '信号不明确' };
  var HORIZON_CN = { '1-4w': '未来 2–4 周', '1-3m': '未来 1–3 个月', '3-6m': '未来 3–6 个月' };
  var STANCE_CN = { supportive: '偏利多', pressuring: '偏利空', mixed: '混合', unclear: '不明确' };
  var CNF = { high: '高', medium: '中', low: '低' };
  var CNH = { intraday: '日内', '1-3d': '1–3 日', '1-2w': '1–2 周' };
  var FACTOR_CN = { usd_real_rates: '美元与实际利率', inflation_fed: '通胀与美联储', geopolitics: '地缘避险',
                    central_bank_etf: '央行购金与 ETF', fx_supply: '汇率与供给', macro: '宏观' };
  var QFLAG = { cached: '缓存值，可能滞后', stale: '陈旧数据', divergent: '源间分歧',
                derived: '折算参考价 · 非成交价', unknown_ts: '源未提供报价时间', mock: '演示数据', ok: '正常' };

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v === undefined || v === null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  // 后端时间统一是 ISO（2026-11-26T17:30:39+08:00），界面只展示到分钟
  function fmtBj(s) {
    var m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    return m ? (m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5]) : (s || '—');
  }
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.className = 'toast show';
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.className = 'toast'; }, 3600);
  }
  function api(path, method, body) {
    var h = { 'Content-Type': 'application/json' };
    if (GD_TOKEN) h['X-GoldDesk-Token'] = GD_TOKEN;
    return fetch(path, { method: method || 'GET', headers: h,
      body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); });
  }
  function ok(d) { return d && d.data && d.data.ok !== false; }

  /* ---------------- 平台登录 ---------------- */
  var PLAT = null, PLAT_TIMER = null, PLAT_CUR = '', PLAT_JOB_TIMER = null;
  var PLAT_METHOD = '', PLAT_JOB_ACTIVE = false;
  var PLAT_METHODS_FALLBACK = {
    weibo: { password: true, sms: true, qr: true },
    baidu: { password: true, sms: false, qr: true },
    douyin: { password: false, sms: true, qr: true },
    bilibili: { password: true, sms: false, qr: true },
    zhihu: { password: true, sms: true, qr: false },
    taobao: { password: true, sms: true, qr: true },
    pinduoduo: { password: false, sms: true, qr: true },
    xiaohongshu: { password: false, sms: true, qr: true },
    kuaishou: { password: false, sms: true, qr: true },
    toutiao: { password: false, sms: true, qr: true },
    netease_music: { password: true, sms: false, qr: true }
  };
  var PLAT_META = [
    { key: 'weibo', name: '微博', short: '微', color: '#E6162D' },
    { key: 'baidu', name: '百度（贴吧）', short: '百', color: '#2932E1', site: 'tieba' },
    { key: 'douyin', name: '抖音', short: '抖', color: '#161823' },
    { key: 'bilibili', name: 'B站', short: 'B', color: '#FB7299' },
    { key: 'zhihu', name: '知乎', short: '知', color: '#1772F6' },
    { key: 'taobao', name: '淘宝', short: '淘', color: '#FF5000' },
    { key: 'pinduoduo', name: '拼多多', short: '拼', color: '#E02E24' },
    { key: 'xiaohongshu', name: '小红书', short: '红', color: '#FF2442' },
    { key: 'kuaishou', name: '快手', short: '快', color: '#FF6600' },
    { key: 'toutiao', name: '今日头条', short: '头', color: '#F04142' },
    { key: 'netease_music', name: '网易云音乐', short: '云', color: '#C20C0C' }
  ];
  function platformMeta(key) {
    return PLAT_META.filter(function (x) { return x.key === key; })[0] || { key: key, name: key, short: key.slice(0, 1), color: '#2456C4' };
  }
  function platformSiteKey(key) {
    var m = platformMeta(key);
    return m.site || m.key;
  }
  function platformLoginKey(siteKey) {
    var m = PLAT_META.filter(function (x) { return platformSiteKey(x.key) === siteKey; })[0];
    return m ? m.key : siteKey;
  }
  function platformState(p) {
    if (!p) return '未登录';
    if (p.job && p.job.state === 'running') return p.job.message || '正在登录…';
    if (p.job && p.job.state === 'need_code') return p.job.message || '等待短信验证码';
    if (p.job && p.job.state === 'qr') return p.job.message || '等待扫码登录';
    if (p.active) return p.mode === 'logout' ? '正在退出…' : '登录窗口已打开，完成后关闭即可';
    if (p.logged_in) return '已登录' + (p.last_login ? ' · 上次 ' + fmtBj(p.last_login) : '');
    if (p.job && p.job.state === 'fail' && p.job.message) return p.job.message;
    return '未登录';
  }
  function platformEnabled(key) {
    var siteKey = platformSiteKey(key);
    var site = ((MS && MS.sites) || []).filter(function (x) { return x.key === siteKey; })[0];
    if (site) return !!site.enabled;
    var p = ((PLAT && PLAT.platforms) || []).filter(function (x) { return x.key === key; })[0] || {};
    return p.enabled !== false;
  }
  function platformEnableCount() {
    return PLAT_META.filter(function (m) { return platformEnabled(m.key); }).length;
  }
  function platformRowsHtml() {
    if (!PLAT) return '<div class="empty">正在读取登录状态…</div>';
    if (PLAT.supported === false) {
      return '<div class="empty">当前版本无法创建内置登录窗口' +
        (PLAT.error ? '：' + esc(PLAT.error) : '，请确认 WebView2 运行库已安装') + '</div>';
    }
    var enabledCount = platformEnableCount();
    if ($('platformEnabledCount')) $('platformEnabledCount').textContent = '已启用 ' + enabledCount + ' / ' + PLAT_META.length;
    return PLAT_META.map(function (m) {
      var p = ((PLAT.platforms || []).filter(function (x) { return x.key === m.key; })[0]) || {};
      var enabled = platformEnabled(m.key);
      var active = !!p.active, logged = !!p.logged_in;
      var jobPending = !!(p.job && (p.job.state === 'running' || p.job.state === 'need_code' || p.job.state === 'qr'));
      var jobFailed = !!(p.job && p.job.state === 'fail' && p.job.message);
      var loginTxt = jobPending ? '登录中…' : (active ? (p.mode === 'logout' ? '退出中…' : '请完成登录') : '登录');
      var loginBtn = enabled
        ? '<button class="btn sm pri" onclick="openPlatformLogin(\'' + m.key + '\')"' +
          (active || jobPending || PLAT.supported === false ? ' disabled' : '') + '>' + loginTxt + '</button>'
        : '';
      var outBtn = logged || (active && p.mode === 'logout')
        ? '<button class="btn sm" onclick="platformLogout(\'' + m.key + '\')"' +
          (active && p.mode === 'logout' ? ' disabled' : '') + '>退出账号</button>' : '';
      var clearBtn = logged
        ? '<button class="btn sm" onclick="platformClear(\'' + m.key + '\')">清除记录</button>' : '';
      var state = enabled
        ? ((logged ? '<b>已登录</b>' : '<b>未登录</b>') +
          (active || jobPending || jobFailed ? ' · ' + esc(platformState(p)) : (p.last_login ? ' · 上次 ' + esc(fmtBj(p.last_login)) : '')))
        : ('<b>已关闭</b>' + (logged ? ' · 账号仍保持登录' : '') + ' · 多平台卡片和登录入口已隐藏');
      return '<div class="prow' + (enabled ? '' : ' pl-off') + '"><div><div class="pname">' + esc(m.name) + '</div>' +
        '<div class="pstate ' + (enabled && logged ? 'on' : 'off') + '">' + state + '</div></div>' +
        '<div class="pact">' + loginBtn + outBtn + clearBtn +
        '<button class="sw' + (enabled ? ' on' : '') + '" title="' + (enabled ? '关闭平台入口' : '启用平台入口') + '" ' +
        'data-plat-sw="' + esc(platformSiteKey(m.key)) + '" onclick="togglePlatformEnabled(\'' + platformSiteKey(m.key) + '\',this)"><i></i></button></div></div>';
    }).join('');
  }

  function loadPlatforms(silent) {
    if (!PLAT && !silent && $('platformList')) {
      $('platformList').innerHTML = '<div class="empty">正在读取登录状态…</div>';
    }
    return api('/api/platforms/status').then(function (r) {
      if (!ok(r)) {
        if ($('platformList')) $('platformList').innerHTML = '<div class="empty">' + esc((r.data || {}).message || '读取登录状态失败') + '</div>';
        return;
      }
      PLAT = r.data || {};
      if ($('platformList')) $('platformList').innerHTML = platformRowsHtml();
    }).catch(function () {
      if ($('platformList')) $('platformList').innerHTML = '<div class="empty">读取登录状态失败</div>';
    });
  }
  function startPlatformPoll() {
    if (PLAT_TIMER) return;
    PLAT_TIMER = setInterval(function () {
      if (!document.querySelector('#page-settings.active')) { stopPlatformPoll(); return; }
      loadPlatforms(true);
    }, 2500);
  }
  function stopPlatformPoll() {
    if (PLAT_TIMER) { clearInterval(PLAT_TIMER); PLAT_TIMER = null; }
  }
  function platformLogout(key) {
    var name = (PLAT_META.filter(function (x) { return x.key === key; })[0] || {}).name || key;
    if (!confirm('将清除本机保存的' + name + '登录 Cookie 并退出；只影响本机，不会修改平台账号。继续？')) return;
    api('/api/platforms/logout', 'POST', { platform: key }).then(function (r) {
      var d = (r && r.data) || {};
      toast(d.message || (ok(r) ? '已退出账号' : '退出账号失败'));
      loadPlatforms(true); loadMultiSite(true); startPlatformPoll();
    }).catch(function () { toast('退出账号失败'); });
  }
  function platformClear(key) {
    if (!confirm('只清除本机登录记录，不会修改平台账号。继续？')) return;
    api('/api/platforms/clear', 'POST', { platform: key }).then(function (r) {
      var d = (r && r.data) || {};
      toast(d.message || (ok(r) ? '已清除本机登录记录' : '清除失败'));
      loadPlatforms(true);
    }).catch(function () { toast('清除登录记录失败'); });
  }

  function platMsg(text, cls) {
    var el = $('platMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'plmsg' + (cls ? ' ' + cls : '');
  }
  function platTabsHtml() {
    return PLAT_META.map(function (m) {
      return '<button type="button" class="' + (m.key === PLAT_CUR ? 'on' : '') +
        '" onclick="platPick(\'' + m.key + '\')">' + esc(m.name) + '</button>';
    }).join('');
  }
  function renderPlatTabs() {
    if ($('platTabs')) $('platTabs').innerHTML = platTabsHtml();
  }
  function platMethods(key) {
    var p = ((PLAT && PLAT.platforms) || []).filter(function (x) { return x.key === key; })[0] || {};
    return p.methods || PLAT_METHODS_FALLBACK[key] || { password: true };
  }
  function renderPlatMethods() {
    if (!$('platMethods') || !PLAT_CUR) return;
    var m = platMethods(PLAT_CUR);
    var labels = { password: '账号密码', sms: '手机验证码', qr: '扫码登录' };
    var html = '';
    ['password', 'sms', 'qr'].forEach(function (k) {
      if (!m[k]) return;
      html += '<button type="button" class="' + (k === PLAT_METHOD ? 'on' : '') +
        '" onclick="setPlatMethod(\'' + k + '\')">' + labels[k] + '</button>';
    });
    $('platMethods').innerHTML = html;
  }
  function setPlatMethod(method) {
    if (!PLAT_CUR) return;
    var m = platMethods(PLAT_CUR);
    if (!m[method]) method = m.password ? 'password' : (m.sms ? 'sms' : 'qr');
    PLAT_METHOD = method;
    renderPlatMethods();
    if ($('platPassPane')) $('platPassPane').style.display = method === 'password' ? 'flex' : 'none';
    if ($('platSmsPane')) $('platSmsPane').style.display = method === 'sms' ? 'flex' : 'none';
    if ($('platQrPane')) $('platQrPane').style.display = method === 'qr' ? 'flex' : 'none';
    if (method === 'qr' && $('platQrImg') && !$('platQrImg').getAttribute('src')) {
      if ($('platQrHint')) $('platQrHint').textContent = '点击下面按钮生成二维码，用对应平台 App 扫码。';
    }
    if (method === 'password' && $('platUser')) setTimeout(function () { $('platUser').focus(); }, 60);
    if (method === 'sms' && $('platPhone')) setTimeout(function () { $('platPhone').focus(); }, 60);
  }
  function platSetBusy(busy) {
    PLAT_JOB_ACTIVE = !!busy;
    ['platSubmit', 'platSend', 'platQrStart', 'platOfficial', 'platCodeSubmit'].forEach(function (id) {
      if ($(id)) $(id).disabled = !!busy;
    });
  }
  function clearPlatFields() {
    ['platUser', 'platPass', 'platPhone', 'platCode'].forEach(function (id) { if ($(id)) $(id).value = ''; });
    if ($('platQrImg')) {
      $('platQrImg').removeAttribute('src');
      $('platQrImg').className = '';
    }
    if ($('platQrHint')) $('platQrHint').textContent = '点击下面按钮生成二维码，用对应平台 App 扫码。';
    platSetBusy(false);
  }
  function openPlatformLogin(key) {
    var cur = ((PLAT && PLAT.platforms) || []).filter(function (x) { return x.key === key; })[0] || {};
    if (cur.enabled === false) {
      toast(platformMeta(key).name + '已在设置中关闭，请先在「平台登录」中打开');
      return;
    }
    var m = platformMeta(key);
    PLAT_CUR = key;
    clearPlatFields();
    if ($('platIcon')) {
      $('platIcon').textContent = m.short;
      $('platIcon').style.background = 'linear-gradient(135deg,' + m.color + ',' + m.color + 'CC)';
    }
    if ($('platTitle')) $('platTitle').textContent = '登录' + m.name;
    renderPlatTabs();
    var p = ((PLAT && PLAT.platforms) || []).filter(function (x) { return x.key === key; })[0] || {};
    var methods = platMethods(key);
    var startMethod = methods.password ? 'password' : (methods.qr ? 'qr' : 'sms');
    if (p.job && p.job.kind) {
      if (p.job.kind === 'sms') startMethod = 'sms';
      else if (p.job.kind === 'qr') startMethod = 'qr';
      else if (p.job.kind === 'password' && methods.password) startMethod = 'password';
    }
    if (p.job && p.job.state === 'need_code') startMethod = 'sms';
    if (p.job && p.job.state === 'qr') startMethod = 'qr';
    setPlatMethod(startMethod);
    platMsg('');
    $('platModal').className = 'modal-mask show';
    if (p.job && p.job.state === 'running') {
      platMsg(p.job.message || '正在登录…');
      platSetBusy(true);
      startPlatformJobPoll(key);
    } else if (p.job && p.job.state === 'need_code') {
      platMsg(p.job.message || '请输入短信验证码');
      platSetBusy(false);
      if ($('platCodeSubmit')) $('platCodeSubmit').disabled = false;
      startPlatformJobPoll(key);
    } else if (p.job && p.job.state === 'qr') {
      platMsg(p.job.message || '请扫码登录');
      platSetBusy(true);
      showPlatformQr(p.job.qr);
      startPlatformJobPoll(key);
    } else if (p.job && p.job.state === 'fail' && p.job.message) {
      platMsg(p.job.message, 'err');
      if (p.job.kind === 'qr') showPlatformQr('');
    }
    if (startMethod === 'qr' && (!p.job || !p.job.state) && PLAT_CUR === 'douyin') {
      setTimeout(function () { if (PLAT_CUR === 'douyin') startPlatformQr(); }, 120);
    }
  }
  function closePlatformLogin() {
    var key = PLAT_CUR;
    if (PLAT_JOB_ACTIVE && key) {
      api('/api/platforms/cancel', 'POST', { platform: key }).catch(function () {});
    }
    clearPlatFields();
    PLAT_CUR = '';
    PLAT_METHOD = '';
    stopPlatformJobPoll();
    $('platModal').className = 'modal-mask';
    setTimeout(function () { loadPlatforms(true); }, 350);
  }
  function platPick(key) {
    if (!key) return;
    var p = ((PLAT && PLAT.platforms) || []).filter(function (x) { return x.key === key; })[0] || {};
    if (p.job && p.job.state === 'running' && key !== PLAT_CUR) { toast('该平台正在登录，请稍候'); return; }
    if (PLAT_JOB_ACTIVE && PLAT_CUR && PLAT_CUR !== key) {
      api('/api/platforms/cancel', 'POST', { platform: PLAT_CUR }).catch(function () {});
      PLAT_JOB_ACTIVE = false;
    }
    openPlatformLogin(key);
  }
  function stopPlatformJobPoll() {
    if (PLAT_JOB_TIMER) { clearInterval(PLAT_JOB_TIMER); PLAT_JOB_TIMER = null; }
  }
  function showPlatformQr(data) {
    if (!$('platQrImg')) return;
    if (data) {
      $('platQrImg').src = data;
      $('platQrImg').className = 'show';
      if ($('platQrHint')) $('platQrHint').textContent = '请用对应平台 App 扫码；二维码过期后可点下面按钮刷新。';
    } else {
      $('platQrImg').removeAttribute('src');
      $('platQrImg').className = '';
      if ($('platQrHint')) $('platQrHint').textContent = '还没有二维码，点下面按钮生成。';
    }
  }
  function startPlatformJobPoll(key) {
    stopPlatformJobPoll();
    PLAT_JOB_TIMER = setInterval(function () {
      if (PLAT_CUR !== key) { stopPlatformJobPoll(); return; }
      api('/api/platforms/status').then(function (r) {
        if (!ok(r)) return;
        var p = ((r.data || {}).platforms || []).filter(function (x) { return x.key === key; })[0] || {};
        if (!p.job || !p.job.state) return;
        if (p.job.state === 'running') {
          platMsg(p.job.message || '正在登录…');
          platSetBusy(true);
          if (p.job.kind === 'sms') setPlatMethod('sms');
          if (p.job.kind === 'qr') setPlatMethod('qr');
        } else if (p.job.state === 'need_code') {
          setPlatMethod('sms');
          platMsg(p.job.message || '请输入短信验证码');
          platSetBusy(false);
          if ($('platCodeSubmit')) $('platCodeSubmit').disabled = false;
          if ($('platCode')) setTimeout(function () { $('platCode').focus(); }, 50);
        } else if (p.job.state === 'qr') {
          setPlatMethod('qr');
          platMsg(p.job.message || '请扫码登录');
          platSetBusy(true);
          showPlatformQr(p.job.qr || '');
        } else if (p.job.state === 'ok') {
          PLAT_JOB_ACTIVE = false;
          platMsg(p.job.message || '登录成功', 'ok');
          stopPlatformJobPoll();
          loadPlatforms(true);
          toast(platformMeta(key).name + '登录成功');
          setTimeout(closePlatformLogin, 900);
        } else if (p.job.state === 'fail') {
          PLAT_JOB_ACTIVE = false;
          platMsg(p.job.message || '登录未完成', 'err');
          platSetBusy(false);
          stopPlatformJobPoll();
          loadPlatforms(true);
          if (p.job.kind === 'qr') { setPlatMethod('qr'); showPlatformQr(''); }
        }
      }).catch(function () {});
    }, 1200);
  }
  function submitPlatformLogin() {
    if (!PLAT_CUR) return;
    var user = ($('platUser') && $('platUser').value || '').trim();
    var pass = ($('platPass') && $('platPass').value || '');
    if (!user || !pass) { platMsg('请填写账号和密码', 'err'); return; }
    if ($('platPass')) $('platPass').value = '';
    platSetBusy(true);
    platMsg('正在后台登录，请稍候…');
    api('/api/platforms/login_password', 'POST', { platform: PLAT_CUR, username: user, password: pass }).then(function (r) {
      var d = (r && r.data) || {};
      if (!ok(r)) {
        platMsg(d.message || '登录没有启动', 'err');
        platSetBusy(false);
        return;
      }
      platMsg(d.message || '正在后台登录…');
      startPlatformJobPoll(PLAT_CUR);
    }).catch(function () {
      platMsg('登录请求失败，请重试', 'err');
      platSetBusy(false);
    });
  }
  function startPlatformSms() {
    if (!PLAT_CUR) return;
    var phone = ($('platPhone') && $('platPhone').value || '').replace(/[\s-]/g, '');
    if (!phone) { platMsg('请填写手机号', 'err'); return; }
    if ($('platCode')) $('platCode').value = '';
    setPlatMethod('sms');
    platSetBusy(true);
    platMsg('正在向平台请求短信验证码…');
    api('/api/platforms/login_sms', 'POST', { platform: PLAT_CUR, phone: phone }).then(function (r) {
      var d = (r && r.data) || {};
      if (!ok(r)) {
        platMsg(d.message || '短信验证码登录没有启动', 'err');
        platSetBusy(false);
        return;
      }
      platMsg(d.message || '正在发送验证码…');
      startPlatformJobPoll(PLAT_CUR);
    }).catch(function () {
      platMsg('短信登录请求失败，请重试', 'err');
      platSetBusy(false);
    });
  }
  function submitPlatformCode() {
    if (!PLAT_CUR) return;
    var code = ($('platCode') && $('platCode').value || '').trim();
    if (!code) { platMsg('请输入短信验证码', 'err'); return; }
    platSetBusy(true);
    platMsg('正在提交验证码…');
    api('/api/platforms/login_code', 'POST', { platform: PLAT_CUR, code: code }).then(function (r) {
      var d = (r && r.data) || {};
      if (!ok(r)) {
        platMsg(d.message || '提交验证码失败', 'err');
        platSetBusy(false);
        if ($('platCodeSubmit')) $('platCodeSubmit').disabled = false;
        return;
      }
      platMsg(d.message || '正在提交验证码…');
      startPlatformJobPoll(PLAT_CUR);
    }).catch(function () {
      platMsg('验证码请求失败，请重试', 'err');
      platSetBusy(false);
    });
  }
  function startPlatformQr() {
    if (!PLAT_CUR) return;
    setPlatMethod('qr');
    showPlatformQr('');
    platSetBusy(true);
    platMsg('正在生成平台二维码…');
    api('/api/platforms/login_qr', 'POST', { platform: PLAT_CUR }).then(function (r) {
      var d = (r && r.data) || {};
      if (!ok(r)) {
        platMsg(d.message || '二维码登录没有启动', 'err');
        platSetBusy(false);
        return;
      }
      platMsg(d.message || '正在准备二维码…');
      startPlatformJobPoll(PLAT_CUR);
    }).catch(function () {
      platMsg('二维码请求失败，请重试', 'err');
      platSetBusy(false);
    });
  }
  function openPlatformOfficial() {
    if (!PLAT_CUR) return;
    var key = PLAT_CUR;
    api('/api/platforms/login_official', 'POST', { platform: key }).then(function (r) {
      var d = (r && r.data) || {};
      if (!ok(r)) { platMsg(d.message || '官方页面没有打开', 'err'); return; }
      PLAT_JOB_ACTIVE = false;
      closePlatformLogin();
      toast(d.message || '已打开官方登录页');
    }).catch(function () { platMsg('打开官方页面失败，请重试', 'err'); });
  }
  window.loadPlatforms = loadPlatforms;
  window.platformLogout = platformLogout;
  window.platformClear = platformClear;
  window.openPlatformLogin = openPlatformLogin;
  window.closePlatformLogin = closePlatformLogin;
  window.setPlatMethod = setPlatMethod;
  window.submitPlatformLogin = submitPlatformLogin;
  window.startPlatformSms = startPlatformSms;
  window.submitPlatformCode = submitPlatformCode;
  window.startPlatformQr = startPlatformQr;
  window.openPlatformOfficial = openPlatformOfficial;
  window.platPick = platPick;
  window.submitPlatformLogin = submitPlatformLogin;
  window.startPlatformPoll = startPlatformPoll;
  window.stopPlatformPoll = stopPlatformPoll;

  /* ---------------- 多平台中心（内嵌官方页面） ---------------- */
  var MS_META = {
    bilibili: { name: 'B站', label: '打开 B站' },
    tieba: { name: '贴吧', label: '打开 贴吧' },
    weibo: { name: '微博', label: '打开 微博' },
    zhihu: { name: '知乎', label: '打开 知乎' },
    douyin: { name: '抖音', label: '打开 抖音' },
    taobao: { name: '淘宝', label: '打开 淘宝' },
    pinduoduo: { name: '拼多多', label: '打开 拼多多' },
    xiaohongshu: { name: '小红书', label: '打开 小红书' },
    kuaishou: { name: '快手', label: '打开 快手' },
    toutiao: { name: '今日头条', label: '打开 今日头条' },
    netease_music: { name: '网易云音乐', label: '打开 网易云音乐' }
  };
  var MS = null;
  var MS_BUSY = false, MS_OPEN = false, MS_SITE = '', MS_FULL = false;
  /* 工具中心的联网工具复用同一个 WebView2 内嵌窗口，但顶栏文案和状态独立 */
  var TOOL_OPEN = false, TOOL_FULL = false, TOOL_BUSY = false;
  function msButtons(key) {
    return document.querySelectorAll('[data-ms-btn="' + key + '"]');
  }
  function msBusy(key, busy) {
    var meta = MS_META[key]; if (!meta) return;
    var btns = msButtons(key);
    for (var i = 0; i < btns.length; i++) {
      btns[i].disabled = !!busy;
      btns[i].textContent = busy ? '打开中…' : meta.label;
    }
  }
  function paintPanelButtons() {
    var close = $('msCloseBtn');
    var full = $('msFullBtn');
    var open = MS_OPEN || TOOL_OPEN;
    if (close) close.style.display = open ? '' : 'none';
    if (full) {
      full.style.display = open ? '' : 'none';
      if (TOOL_OPEN) {
        full.textContent = TOOL_FULL ? '工具还原' : '工具全屏';
        if (close) close.textContent = '关闭工具页面';
      } else {
        full.textContent = MS_FULL ? '应用还原' : '应用全屏';
        if (close) close.textContent = '关闭官方页面';
      }
    }
  }
  function setMsPanelOpen(open) {
    MS_OPEN = !!open;
    paintPanelButtons();
  }
  function setToolPanelOpen(open) {
    TOOL_OPEN = !!open;
    if (!open) TOOL_FULL = false;
    paintPanelButtons();
  }
  function toggleMultiSiteFull() {
    if (!MS_OPEN || MS_BUSY) return;
    var next = !MS_FULL;
    MS_BUSY = true;
    api('/api/multisite/fullscreen', 'POST', { on: next }).then(function (r) {
      var d = (r && r.data) || {};
      if (d.ok === false) {
        toast(d.message || '切换官方应用全屏失败');
      } else {
        MS_FULL = next;
        setMsPanelOpen(true);
      }
      MS_BUSY = false;
    }).catch(function () {
      toast('切换官方应用全屏失败');
      MS_BUSY = false;
    });
  }
  function toggleToolFull() {
    if (!TOOL_OPEN || TOOL_BUSY) return;
    var next = !TOOL_FULL;
    TOOL_BUSY = true;
    api('/api/tools/fullscreen', 'POST', { on: next }).then(function (r) {
      var d = (r && r.data) || {};
      if (d.ok === false) {
        toast(d.message || '切换工具页面全屏失败');
      } else {
        TOOL_FULL = next;
        paintPanelButtons();
      }
      TOOL_BUSY = false;
    }).catch(function () {
      toast('切换工具页面全屏失败');
      TOOL_BUSY = false;
    });
  }
  function toggleActivePanelFull() {
    if (TOOL_OPEN) return toggleToolFull();
    return toggleMultiSiteFull();
  }
  function loadMultiSite(silent) {
    return api('/api/multisite/sites').then(function (r) {
      if (!ok(r)) {
        return;
      }
      MS = r.data || {};
      applyMsVisibility();
      if ($('platformList')) $('platformList').innerHTML = platformRowsHtml();
    }).catch(function () {
    });
  }
  function msSiteEnabled(key) {
    var s = ((MS && MS.sites) || []).filter(function (x) { return x.key === key; })[0];
    return !s || !!s.enabled;
  }
  function applyMsVisibility() {
    var sites = (MS && MS.sites) || [];
    if (!sites.length) return;
    var enabled = sites.filter(function (s) { return s.enabled; });
    var all = document.querySelectorAll('[data-ms-card]');
    for (var i = 0; i < all.length; i++) {
      var key = all[i].getAttribute('data-ms-card');
      all[i].style.display = msSiteEnabled(key) ? '' : 'none';
    }
    var grid = document.querySelector('#page-multisite .msgrid');
    if (grid) grid.style.display = enabled.length ? '' : 'none';
    if ($('msEmpty')) $('msEmpty').style.display = enabled.length ? 'none' : '';
    if ($('msSub')) {
      $('msSub').textContent = enabled.length
        ? enabled.map(function (s) { return s.name; }).join(' / ') + ' · 官方页面嵌入程序内容区'
        : '所有平台已关闭 · 可在「设置 → 平台登录」重新启用';
    }
    if ($('msEnabledTag')) $('msEnabledTag').textContent = '已启用 ' + enabled.length + ' / ' + sites.length;
  }
  function toggleMsEnable(key, btn) {
    if (!btn || btn.disabled) return;
    var site = ((MS && MS.sites) || []).filter(function (x) { return x.key === key; })[0] ||
      MS_META[key] || platformMeta(key);
    var next = !btn.classList.contains('on');
    btn.disabled = true;
    api('/api/multisite/enabled', 'POST', { site: key, enabled: next }).then(function (r) {
      var d = (r && r.data) || {};
      if (!ok(r)) {
        toast(d.message || ('切换' + site.name + '失败'));
        btn.disabled = false;
        return;
      }
      var msg = d.enabled ? ('已启用' + site.name) : ('已关闭' + site.name + (d.closed_open_site ? '，已关闭正在打开的官方页面' : ''));
      toast(msg);
      if (!d.enabled && MS_SITE === key) {
        MS_SITE = ''; MS_FULL = false; setMsPanelOpen(false);
      }
      var loginKey = platformLoginKey(key);
      if (!d.enabled && PLAT_CUR === loginKey && $('platModal') && $('platModal').className.indexOf('show') >= 0) {
        closePlatformLogin();
      }
      loadMultiSite(true).then(function () { loadPlatforms(true); });
    }).catch(function () {
      toast('切换' + site.name + '失败');
      btn.disabled = false;
    });
  }
  function togglePlatformEnabled(siteKey, btn) {
    return toggleMsEnable(siteKey, btn);
  }
  window.loadMultiSite = loadMultiSite;
  window.toggleMsEnable = toggleMsEnable;
  window.togglePlatformEnabled = togglePlatformEnabled;

  function openMultiSite(key) {
    var meta = MS_META[key];
    if (!meta || MS_BUSY) return;
    if (!msSiteEnabled(key)) {
      toast(meta.name + '已在设置中关闭，请先启用');
      return;
    }
    var loginP = ((PLAT && PLAT.platforms) || []).filter(function (x) {
      return x.key === platformLoginKey(key);
    })[0];
    if (loginP && loginP.active && loginP.mode === 'logout') {
      toast(meta.name + '正在退出账号，请等待退出窗口完成后再打开');
      return;
    }
    MS_BUSY = true; msBusy(key, true);
    api('/api/multisite/show', 'POST', { site: key }).then(function (r) {
      var d = (r && r.data) || {};
      if (d.ok === false) {
        toast(d.message || ('打开' + meta.name + '官方页面失败'));
        setMsPanelOpen(false);
      } else {
        MS_SITE = key;
        MS_FULL = false;
        setMsPanelOpen(true);
        toast(d.message || ('已在程序内打开' + meta.name + '官方页面'));
      }
      MS_BUSY = false; msBusy(key, false);
    }).catch(function () {
      toast('打开' + meta.name + '官方页面失败，请确认程序窗口已启动');
      setMsPanelOpen(false);
      MS_BUSY = false; msBusy(key, false);
    });
  }
  function closeMultiSitePanel() {
    if (MS_BUSY) return;
    api('/api/multisite/hide', 'POST', {}).then(function (r) {
      var d = (r && r.data) || {};
      if (d.ok === false) toast(d.message || '关闭官方页面失败');
    }).catch(function () {});
    MS_SITE = '';
    MS_FULL = false;
    setMsPanelOpen(false);
  }
  function closeToolPanel() {
    if (TOOL_BUSY) return;
    api('/api/tools/hide', 'POST', {}).then(function (r) {
      var d = (r && r.data) || {};
      if (d.ok === false) toast(d.message || '关闭工具页面失败');
    }).catch(function () {});
    TOOL_FULL = false;
    setToolPanelOpen(false);
  }
  function closeActivePanel() {
    if (TOOL_OPEN) return closeToolPanel();
    return closeMultiSitePanel();
  }
  window.openMultiSite = openMultiSite;
  window.closeMultiSitePanel = closeMultiSitePanel;
  window.toggleMultiSiteFull = toggleMultiSiteFull;
  window.closeToolPanel = closeToolPanel;
  window.closeActivePanel = closeActivePanel;
  window.toggleActivePanelFull = toggleActivePanelFull;
  window.gdSetToolPanelOpen = setToolPanelOpen;
  window.gdToolPanelOpen = function () { return TOOL_OPEN; };
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (TOOL_OPEN) closeToolPanel();
      else if (MS_OPEN) closeMultiSitePanel();
    }
  });
  function go(page) {
    if (page === 'home' || page === 'dashboard') page = 'cockpit';
    if (page === 'market' || page === 'strategy') page = 'overview';
    /* 旧侧栏「资讯与 AI 研判」已并入每日黄金，旧路由/书签统一跳转过去 */
    var toGold = false;
    if (page === 'insight') { page = 'daily'; toGold = true; }
    if (MS_OPEN) closeMultiSitePanel();
    if (TOOL_OPEN) closeToolPanel();
    document.body.classList.toggle('is-cockpit', page === 'cockpit');
    var pages = document.querySelectorAll('.page');
    for (var i = 0; i < pages.length; i++) {
      /* 只切换 active，保留各页自带的修饰类（如总览的 cockpit cp-v2 cp-v3），否则返回总览样式会丢 */
      pages[i].className = pages[i].className.replace(/\s*\bactive\b/g, '') + (pages[i].id === 'page-' + page ? ' active' : '');
    }
    var navs = document.querySelectorAll('.nav,.tab');
    for (var j = 0; j < navs.length; j++) {
      var c = navs[j].className.replace(/\s*on\b/g, '').trim();
      navs[j].className = c + (navs[j].getAttribute('data-page') === page ? ' on' : '');
    }
    window.scrollTo(0, 0);
    if (page === 'cockpit') loadCockpit(false);
    if (page === 'multisite') { loadMultiSite(true); loadPlatforms(true); }
    if (page === 'settings') { loadConfig(); loadMultiSite(); loadPlatforms(); startPlatformPoll(); startSyncPoll(); }
    else { stopPlatformPoll(); stopSyncPoll(); }
    if (page === 'tasks') loadScheduler();
    if (page === 'tools' && window.ToolsCenter) window.ToolsCenter.enter();
    if (page !== 'tools' && window.ToolsCenter) window.ToolsCenter.leave();
    if (page === 'history') loadHistoryRuns();
    if (page === 'daily') { if (toGold) setDailyKind('brief'); else loadDaily(); }
    if (page === 'stocks') { loadStocks(); loadStockChart(); loadStockInsight(); startStockPoll(); }
    else stopStockPoll();
  }
  window.go = go;

  function num(v, d) { var x = parseFloat(v); return isNaN(x) ? (d === undefined ? '—' : d) : x; }
  function fmt(v, n) { var x = num(v, null); return x === null ? '—' : x.toFixed(n === undefined ? 2 : n); }
  /* 快照间涨跌经常只有千分之几，固定两位小数会显示成 +0.00%，低于 0.1% 时多给一位 */
  function pct(v) {
    var x = num(v, null);
    if (x === null) return '—';
    var n = Math.abs(x) < 0.1 ? 3 : 2;
    return (x > 0 ? '+' : '') + x.toFixed(n) + '%';
  }
  function cls(v) { var x = num(v, 0); return x > 0 ? 'up' : (x < 0 ? 'down' : 'flat'); }
  /* 后端时间统一是带 +08:00 的 ISO 串，直接展示会出现 T 与偏移量，这里转成人读格式 */
  function fmtTs(v) {
    var s = String(v === undefined || v === null ? '' : v);
    if (!s) return '—';
    return s.replace('T', ' ').replace(/(\+08:00|Z)$/, '');
  }
  function fmtShort(v) {
    var s = fmtTs(v);
    return s.length >= 16 ? s.slice(5, 16) : s;
  }
  /* 只在用户没在编辑该输入框时才回填，避免 30 秒自动刷新清掉正在输入的内容 */
  function fillInput(id, v) {
    var e = $(id); if (!e) return;
    if (document.activeElement === e) return;
    var cur = String(e.value || '').trim();
    if (cur === '' || cur === e.getAttribute('data-last')) {
      e.value = v === undefined || v === null ? '' : v;
      e.setAttribute('data-last', String(e.value || ''));
    }
  }
  function tog(el) { el.className = el.className.indexOf('on') >= 0 ? 'sw' : 'sw on'; }
  window.tog = tog;
  function isOn(id) { var e = $(id); return !!e && e.className.indexOf('on') >= 0; }
  function setSw(id, v) { var e = $(id); if (e) e.className = v ? 'sw on' : 'sw'; }
  function toggleSecret(id, btn) {
    var e = $(id); e.type = e.type === 'password' ? 'text' : 'password';
    btn.textContent = e.type === 'password' ? '显示' : '隐藏';
  }
  window.toggleSecret = toggleSecret;

  /* ---------------- 状态渲染 ---------------- */
  function loadState() {
    return api('/api/state').then(function (r) {
      if (!r.data || r.data.error) { $('statusChip').textContent = '连接失败'; return; }
      S = r.data;
      $('statusChip').textContent = '本端运行中';
      $('statusChip').className = 'chip line tag down';
      $('kindLabel').textContent = 'Windows 桌面程序';
      $('sideKind').textContent = 'Windows 桌面程序';
      $('sideInst').textContent = '实例 ' + S.instance_id;
      $('sideNext').textContent = '下一次推送：' + (S.next_push || '—');
      $('setInst').textContent = S.instance_id;
      $('setPort').textContent = '端口 ' + S.port;
      $('setNext').textContent = '下一次推送：' + (S.next_push || '—');
      $('setVer').textContent = '本端配置 v' + S.config_version;
      $('ovVer').textContent = 'v' + S.config_version + ' · 桌面';
      $('ovSub').textContent = '北京时间 ' + fmtTs(S.server_time) + ' · 本端实例 ' + S.instance_id + ' · 准实时 2–5 分钟级';
      setSw('masterSw', S.push_master_switch);
      $('disclaimer').textContent = S.disclaimer || '';
      renderOverview(); renderInsight(); renderHolding(); renderStockNews();
      if (CP.loaded) renderCockpit();
      if (ST.data || SI.data) renderStockTop();
      if ($('inBudget')) $('inBudget').textContent = '本端今日 ' + S.usage.calls + ' 次调用 / ' +
        ((S.usage.prompt_tokens || 0) + (S.usage.completion_tokens || 0)) + ' tokens · 上限 ' +
        S.budget.max_calls_per_day + ' 次 / ' + S.budget.daily_token_budget + ' tokens';
      $('hiBudget').textContent = '本端今日 ' + S.usage.calls + ' 次 / ' + S.budget.max_calls_per_day + ' 次调用上限';
      $('dsUsage').textContent = '本端今日：' + S.usage.calls + ' 次调用，prompt ' +
        (S.usage.prompt_tokens || 0) + ' tokens，completion ' + (S.usage.completion_tokens || 0) +
        ' tokens；预算 ' + S.budget.max_calls_per_day + ' 次 / ' + S.budget.daily_token_budget + ' tokens。手动获取计入同一预算，超限自动降级为仅数据。';
      renderSettingsInfo();
    }).catch(function () { $('statusChip').textContent = '连接失败'; });
  }
  window.loadState = loadState;

  /* ---------------- 总览 · 软件驾驶舱 ---------------- */
  var CP = { stocks: null, insight: null, sched: null, health: null, goldHist: null,
             docs: {}, loaded: false, loading: null, lastLoad: 0, monthShift: 0 };

  function cpGet(path) {
    return api(path).then(function (r) {
      return (r.data && r.data.ok !== false) ? r.data : null;
    }).catch(function () { return null; });
  }
  function cpPad(n) { return ('0' + n).slice(-2); }
  function cpDateStr(v) {
    var m = String(v || '').match(/(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[0] : '';
  }
  function cpTime(v) {
    var m = String(v || '').match(/(\d{2}):(\d{2})/);
    return m ? m[1] + ':' + m[2] : '—';
  }
  function cpClip(s, n) {
    s = String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }
  function cpStripLead(s, lead) {
    s = String(s === undefined || s === null ? '' : s).trim();
    if (s.indexOf(lead) === 0) s = s.slice(lead.length).replace(/^[：:，,、 ]+/, '');
    return s;
  }
  function cpNum(v, d) { var x = parseFloat(v); return isNaN(x) ? d : x; }
  function cpAvg(arr) {
    var sum = 0, n = 0;
    for (var i = 0; i < arr.length; i++) { var x = parseFloat(arr[i]); if (!isNaN(x)) { sum += x; n++; } }
    return n ? sum / n : 0;
  }
  function cpNowDate() {
    var s = (S && (S.now || S.server_time)) || '';
    var m = s.match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    return new Date();
  }
  function cpTodayStr() {
    var d = cpNowDate();
    return d.getFullYear() + '-' + cpPad(d.getMonth() + 1) + '-' + cpPad(d.getDate());
  }
  function cpWeekday() {
    return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][cpNowDate().getDay()];
  }
  function cpWeekend() { var d = cpNowDate().getDay(); return d === 0 || d === 6; }
  function cpAgeHours(ts) {
    if (!ts) return 9999;
    var s = String(ts);
    var m = s.match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (!m) return 9999;
    var d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    return (cpNowDate() - d) / 3600000;
  }
  function cpSign(v) { var x = cpNum(v, 0); return x > 0 ? 'up' : (x < 0 ? 'down' : 'flat'); }

  function cpGoldPrice() {
    var arr = latestPrices().filter(function (x) { return x.symbol === 'Au99.99'; });
    return arr[0] || null;
  }
  function cpStockRegions() {
    var gs = (CP.stocks && CP.stocks.groups) || [];
    var out = [];
    for (var i = 0; i < gs.length; i++) {
      var items = gs[i].items || [];
      out.push({ id: gs[i].id, name: gs[i].name, avg: cpAvg(items.map(function (x) { return x.change_pct; })) });
    }
    return out;
  }
  function cpStockItems() {
    var gs = (CP.stocks && CP.stocks.groups) || [], out = [];
    for (var i = 0; i < gs.length; i++) {
      for (var j = 0; j < (gs[i].items || []).length; j++) out.push(gs[i].items[j]);
    }
    return out;
  }
  function cpGoldSignal() {
    if (!S || !S.signals || !S.signals.length) return null;
    var s = S.signals[0], j = s.signal_json;
    try { if (typeof j === 'string') j = JSON.parse(j); } catch (e) { j = null; }
    return { meta: s, data: j || {} };
  }
  function cpDocCount(kind, d) {
    var c = {};
    try { c = JSON.parse((d && d.counts_json) || '{}'); } catch (e) { c = {}; }
    if (kind === 'news') return cpNum(c.content, 0) || (cpNum(c.cctv, 0) + cpNum(c.hot, 0));
    if (kind === 'brief') return cpNum(c.brief, 0) || cpNum(c.content, 0);
    if (kind === 'stock') return cpNum(c.stock, 0) || cpNum(c.content, 0);
    if (kind === 'mil') return (cpNum(c.mil_domestic, 0) + cpNum(c.mil_world, 0)) || cpNum(c.content, 0);
    return 0;
  }
  function cpDocLatest(kind) {
    var d = CP.docs[kind];
    if (!d || !d.docs || !d.docs.length) return null;
    var today = cpTodayStr();
    for (var i = 0; i < d.docs.length; i++) if (d.docs[i].day === today) return d.docs[i];
    return d.docs[0];
  }
  function cpDocsTodayCount() {
    var today = cpTodayStr(), n = 0;
    var kinds = ['news', 'brief', 'stock', 'mil'];
    for (var i = 0; i < kinds.length; i++) {
      var d = CP.docs[kinds[i]], hit = false;
      for (var j = 0; d && d.docs && j < d.docs.length; j++) if (d.docs[j].day === today) hit = true;
      if (hit) n++;
    }
    return n;
  }
  function cpSchedList(d) {
    d = d || {};
    return (d.upcoming && d.upcoming.length) ? d.upcoming : (d.next || []);
  }
  function cpRecentFailures() {
    var tasks = (S && S.tasks) || [], n = 0;
    for (var i = 0; i < tasks.length; i++) if (tasks[i].status === 'error' || tasks[i].status === 'failed') n++;
    return n;
  }
  function cpRecentSuccess() {
    var tasks = (S && S.tasks) || [];
    for (var i = 0; i < tasks.length; i++) if (tasks[i].status === 'ok' && tasks[i].finished_at) return fmtBj(tasks[i].finished_at);
    return '—';
  }

  function loadCockpit(force) {
    if (CP.loading) return CP.loading;
    if (!force && CP.loaded && (Date.now() - CP.lastLoad) < 120000) { renderCockpit(); return Promise.resolve(); }
    var q = force ? '?force=1' : '';
    CP.loading = Promise.all([
      cpGet('/api/stocks/overview' + q),
      cpGet('/api/stocks/insight' + q),
      cpGet('/api/scheduler/status'),
      cpGet('/api/system/health'),
      cpGet('/api/gold_history?symbol=domestic&period=1m'),
      cpGet('/api/daily/docs?kind=news'),
      cpGet('/api/daily/docs?kind=brief'),
      cpGet('/api/daily/docs?kind=stock'),
      cpGet('/api/daily/docs?kind=mil')
    ]).then(function (r) {
      if (r[0]) CP.stocks = r[0];
      if (r[1]) CP.insight = r[1];
      if (r[2]) CP.sched = r[2];
      if (r[3]) CP.health = r[3];
      if (r[4]) CP.goldHist = r[4];
      if (r[5]) CP.docs.news = r[5];
      if (r[6]) CP.docs.brief = r[6];
      if (r[7]) CP.docs.stock = r[7];
      if (r[8]) CP.docs.mil = r[8];
      CP.loaded = true; CP.lastLoad = Date.now();
      renderCockpit();
    }).catch(function (e) {
      if (window.console) console.warn('cockpit load failed', e);
    }).then(function () { CP.loading = null; });
    return CP.loading;
  }
  window.loadCockpit = loadCockpit;

  function cpRenderStrip() {
    var host = $('cpStrip'); if (!host) return;
    var g = cpGoldPrice(), to = cpTime((g || {}).source_ts);
    var news = (S && S.news && S.news[0]) || null;
    var mail = (S && S.deliveries && S.deliveries[0]) || null;
    var sched = CP.sched || {};
    var next = cpSchedList(sched)[0];
    var busy = !!(sched.busy || sched.daily_running);
    var need = [];
    need.push('<span><i class="dot ' + (g && g.quality_flag === 'ok' && !cpWeekend() ? 'ok' : 'warn') + '"></i>' +
      (g ? ('黄金 ' + esc(to) + (g.quality_flag === 'ok' ? '' : ' · 缓存')) : '黄金 —') + '</span>');
    need.push('<span><i class="dot ' + (CP.stocks && !CP.stocks.stale ? 'ok' : 'warn') + '"></i>股市 ' +
      (CP.stocks ? esc(cpTime(CP.stocks.fetched_at)) : '—') + '</span>');
    need.push('<span><i class="dot ' + (news && cpAgeHours(news.fetched_at) < 24 ? 'ok' : 'warn') + '"></i>新闻 ' +
      (news ? esc(cpTime(news.fetched_at)) : '—') + '</span>');
    need.push('<span><i class="dot ' + (mail && cpAgeHours(mail.sent_at) < 48 ? 'ok' : 'warn') + '"></i>邮件 ' +
      (mail ? esc(cpTime(mail.sent_at)) : '—') + '</span>');
    var right = '<span>下次任务</span><b>' + (next ? esc(next.time + ' ' + next.label) : '—') +
      (next ? (' · ' + esc(fmtRemain(next.seconds))) : '') + '</b>' +
      '<span class="tag ' + (busy ? 'blue' : 'line') + '">' + (busy ? '运行中' : '空闲') + '</span>';
    host.innerHTML = need.join('') + '<span class="right">' + right + '</span>';
    var as = $('cpAsOf'); if (as) as.textContent = '更新 ' + cpTime((S && (S.now || S.server_time)) || '');
    var sub = $('cpSub'); if (sub) sub.textContent = '软件驾驶舱 · ' + cpTodayStr() + ' ' + cpWeekday() + ' · 本端运行中';
  }

  function cpRenderCal() {
    var host = $('cpCal'); if (!host) return;
    var base = cpNowDate(); base.setDate(1); base.setMonth(base.getMonth() + CP.monthShift);
    var y = base.getFullYear(), m = base.getMonth();
    var title = $('cpCalTitle'); if (title) title.textContent = y + ' 年 ' + (m + 1) + ' 月';
    var today = cpTodayStr();
    var tag = $('cpCalToday'); if (tag) tag.textContent = '今天 ' + today.slice(5);

    var docMap = {}, taskMap = {};
    var kinds = ['news', 'brief', 'stock', 'mil'];
    for (var i = 0; i < kinds.length; i++) {
      var ds = (CP.docs[kinds[i]] && CP.docs[kinds[i]].docs) || [];
      for (var j = 0; j < ds.length; j++) if (ds[j].day) docMap[ds[j].day] = 1;
    }
    var up = cpSchedList(CP.sched);
    for (var k = 0; k < up.length; k++) if (up[k].date) taskMap[up[k].date] = 1;
    var bk = (CP.health && CP.health.latest_backup) || null;
    if (bk && bk.mtime) { var bd = cpDateStr(bk.mtime); if (bd) docMap[bd] = 1; }

    var first = new Date(y, m, 1), offset = (first.getDay() + 6) % 7;
    var days = new Date(y, m + 1, 0).getDate();
    var prevDays = new Date(y, m, 0).getDate();
    var cells = [], nodeCount = 0, nodeDays = {};
    for (var n = 0; n < 42; n++) {
      var dayNo = n - offset + 1, cy = y, cm = m, cur = true;
      if (dayNo < 1) { cm = m - 1; cy = y; dayNo += prevDays; cur = false; }
      else if (dayNo > days) { cm = m + 1; cy = y; dayNo -= days; cur = false; }
      var dt = new Date(cy, cm, dayNo);
      if (dt.getMonth() !== ((cm % 12 + 12) % 12)) dt = new Date(cy, cm, dayNo); // 防御性
      var dateStr = dt.getFullYear() + '-' + cpPad(dt.getMonth() + 1) + '-' + cpPad(dt.getDate());
      var has = cur && (docMap[dateStr] || taskMap[dateStr]);
      var cls = 'cp-day';
      if (!cur) cls += ' muted';
      if (dt.getDay() === 0 || dt.getDay() === 6) cls += ' weekend';
      if (cur && (has || dateStr === today)) cls += ' hot';
      if (dateStr === today) cls += ' today';
      if (has) { nodeCount++; nodeDays[dateStr] = 1; }
      cells.push('<div class="' + cls + '"' + (cur && (has || dateStr === today) ? ' onclick="cpDayClick(\'' + dateStr + '\')"' : '') + '>' +
        dayNo + (has ? '<i class="cd"></i>' : '') + '</div>');
    }
    var monthNodes = 0;
    for (var dkey in nodeDays) if (dkey.indexOf(y + '-' + cpPad(m + 1)) === 0) monthNodes++;

    var todayUp = [];
    for (var u = 0; u < up.length; u++) if (up[u].date === today) todayUp.push(up[u]);
    todayUp.sort(function (a, b) { return String(a.time || '').localeCompare(String(b.time || '')); });
    var agenda = '<div class="ah"><b>今天 · ' + (todayUp.length ? (todayUp.length + ' 项') : '无安排') +
      '</b><span>本月 ' + days + ' 天 · ' + monthNodes + ' 个节点</span></div>';
    if (todayUp.length) {
      for (var v = 0; v < todayUp.length && v < 3; v++) {
        agenda += '<div class="ag"><i class="' + (v ? 'amber' : '') + '"></i><time>' + esc(todayUp[v].time || '—') +
          '</time><span>' + esc(todayUp[v].label || todayUp[v].kind || '任务') + '</span></div>';
      }
    } else {
      agenda += '<div class="emptyline">今天没有待执行任务；已生成文档 ' + cpDocsTodayCount() + '/4。</div>';
    }
    host.innerHTML = '<div class="cp-week"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>' +
      '<div class="cp-days">' + cells.join('') + '</div><div class="cp-agenda">' + agenda + '</div>';
  }

  function cpShiftMonth(delta) {
    CP.monthShift += delta;
    cpRenderCal();
  }
  window.cpShiftMonth = cpShiftMonth;

  function cpDayClick(day) {
    if (day === cpTodayStr()) toast('今天 · 打开任务中心查看安排');
    else toast(day + ' · 打开任务中心查看安排');
    go('tasks');
  }
  window.cpDayClick = cpDayClick;

  function cpSparkSvg(series) {
    var vals = [];
    for (var i = 0; i < series.length; i++) {
      var c = cpNum(series[i].c, null);
      if (c !== null) vals.push(c);
    }
    if (vals.length < 2) return '';
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    var span = hi - lo || 1, W = 400, H = 56, pad = 4;
    var pts = [];
    for (var j = 0; j < vals.length; j++) {
      var x = j / (vals.length - 1) * W;
      var y = H - pad - (vals[j] - lo) / span * (H - pad * 2);
      pts.push(x.toFixed(1) + ',' + y.toFixed(1));
    }
    var poly = pts.join(' ');
    return '<svg viewBox="0 0 400 56" preserveAspectRatio="none">' +
      '<defs><linearGradient id="cpGoldGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#D7AE45" stop-opacity=".26"/><stop offset="1" stop-color="#D7AE45" stop-opacity="0"/>' +
      '</linearGradient></defs>' +
      '<polygon points="0,56 ' + poly + ' 400,56" fill="url(#cpGoldGrad)"/>' +
      '<polyline points="' + poly + '" fill="none" stroke="#C79A2D" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>';
  }

  function cpRenderGold() {
    var host = $('cpGold'); if (!host) return;
    var p = cpGoldPrice();
    if (!p) {
      host.innerHTML = '<div class="ch"><h3>国内黄金</h3><span class="sub">上金所 Au99.99</span></div>' +
        '<div class="cp-empty">暂无 Au99.99 报价，请刷新或等待采集</div>';
      return;
    }
    var ex = p.extra || {}, px = cpNum(p.price, 0), pc = cpNum(ex.prev_close, null);
    var chg = pc ? (px - pc) / pc * 100 : cpNum(p.change_pct, 0);
    var amt = pc ? (px - pc) : cpNum(p.change_pct, 0);
    var qtip = p.quality_flag === 'ok' ? '实时' : (QFLAG[p.quality_flag] || '缓存');
    if (cpWeekend() && p.quality_flag !== 'ok') qtip = '周末休市 · 缓存';
    var hist = (CP.goldHist && CP.goldHist.series) || [];
    var stats = (CP.goldHist && CP.goldHist.stats) || {};
    var range = (stats.low !== undefined && stats.high !== undefined)
      ? (fmt(stats.low, 2) + ' – ' + fmt(stats.high, 2)) : '—';
    var spark = cpSparkSvg(hist);
    host.innerHTML = '<div class="ghead"><div><div class="glabel">国内黄金 · 上金所 Au99.99</div>' +
      '<div class="gprice">' + esc(fmt(px, 2)) + '<span>元 / 克</span></div></div>' +
      '<span class="tag ' + (p.quality_flag === 'ok' ? 'line' : 'gold') + '">' + esc(qtip) + '</span></div>' +
      '<div class="gdelta ' + cpSign(chg) + '"><b>' + (chg >= 0 ? '↑ +' : '↓ ') + esc(fmt(amt, 2)) + '</b><b>' +
      esc(pct(chg)) + '</b><span class="tag line">较昨收</span></div>' +
      '<div class="gmetrics"><div class="gm"><small>今日高</small><b>' + esc(fmt(ex.day_high, 2)) + '</b></div>' +
      '<div class="gm"><small>今日低</small><b>' + esc(fmt(ex.day_low, 2)) + '</b></div>' +
      '<div class="gm"><small>昨收</small><b>' + esc(fmt(pc, 2)) + '</b></div></div>' +
      '<div class="gfoot"><span>报价 ' + esc(cpTime(p.source_ts)) + ' · ' + esc(String(p.source || '').indexOf('新浪') >= 0 ? '上金所 · 新浪' : '上金所') + '</span><span>1 月区间 ' + esc(range) + '</span></div>' +
      (spark ? '<div class="gchart"><div class="lab"><span>近 1 月走势（沪金主力）</span><b>区间 ' + esc(pct(stats.chg_pct)) + '</b></div>' + spark + '</div>' : '');
  }

  function cpRenderStock() {
    var host = $('cpStock'); if (!host) return;
    if (!CP.stocks) {
      host.innerHTML = '<div class="ch"><h3>全球股市温度</h3><span class="sub">14 个指数</span></div><div class="cp-empty">暂无股市行情，请刷新</div>';
      return;
    }
    var items = cpStockItems();
    var total = items.length, up = 0, down = 0, flat = 0, sum = 0;
    for (var i = 0; i < items.length; i++) {
      var c = cpNum(items[i].change_pct, 0); sum += c;
      if (c > 0) up++; else if (c < 0) down++; else flat++;
    }
    var avg = total ? sum / total : 0;
    var regs = cpStockRegions();
    var ins = CP.insight || {};
    var met = ins.metrics || {};
    var rel = ins.relative_market || {};
    var pref = (rel.preferred_markets || []).map(function (x) { return x.name; }).join('、') || '暂无';
    var periodUp = cpNum(met.period_up, 0), periodDown = cpNum(met.period_down, 0);
    var med = cpNum(met.period_median, null);
    var basis = med === null ? '近 6 个月区域中位数暂无' : ('近 6 个月中位数 ' + pct(med) + ' · ' + periodUp + ' 涨 / ' + periodDown + ' 跌');
    var tone = ins.available ? 'AI 基调' : '本地规则';
    var desc = ins.available
      ? ((ins.ai_view && ins.ai_view.tone) ? ('AI 基调：' + ins.ai_view.tone + '。' + cpClip((ins.long_term || {}).summary, 48)) : cpClip((ins.ai_view || {}).short && ins.ai_view.short.text, 70))
      : ('本地规则：' + cpClip((ins.long_term || {}).summary, 58));
    var best = items[0], worst = items[0];
    for (var b = 1; b < items.length; b++) {
      if (cpNum(items[b].change_pct, 0) > cpNum(best.change_pct, 0)) best = items[b];
      if (cpNum(items[b].change_pct, 0) < cpNum(worst.change_pct, 0)) worst = items[b];
    }
    var regHtml = regs.map(function (r) {
      return '<div class="reg"><small>' + esc(r.name) + '</small><b class="' + cpSign(r.avg) + '">' + esc(pct(r.avg)) + '</b></div>';
    }).join('');
    host.innerHTML = '<div class="ch"><h3>全球股市温度</h3><span class="sub">' + total + ' 个指数 · 最近报价</span></div>' +
      '<div class="big ' + cpSign(avg) + '">' + esc(pct(avg)) + '<span>今日平均涨跌</span></div>' +
      '<div class="sub2">' + up + ' 涨 / ' + down + ' 跌 / ' + flat + ' 平 · 红涨绿跌，↑ / ↓ 标注方向</div>' +
      '<div class="regs">' + regHtml + '</div>' +
      '<div class="note"><div class="t"><b>相对占优：' + esc(pref) + '</b><span class="tag ' + (ins.available ? 'up' : 'gold') + '">' + esc(ins.source || tone) + '</span></div>' +
      '<p>' + esc(desc) + '</p></div>' +
      '<div class="basis">' + esc(basis) + '</div>' +
      '<div class="sft"><span>今日最强 <b class="' + cpSign(best.change_pct) + '">' + esc(best.name) + ' ' + esc(pct(best.change_pct)) + '</b></span>' +
      '<span>最弱 <b>' + esc(worst.name) + ' ' + esc(pct(worst.change_pct)) + '</b></span><span style="color:var(--brand)">14 指数 ›</span></div>';
  }

  function cpJudgeBox(title, dir, tagCls, rows, time) {
    return '<div class="jbox"><div class="jh"><b>' + esc(title) + '</b>' +
      '<span class="tag ' + tagCls + '" style="margin-left:0">' + esc(dir) + '</span>' +
      '<span class="jt">' + esc(time) + '</span></div>' +
      rows.map(function (r) {
        return '<div class="one"><span>' + esc(r[0]) + '</span><b title="' + esc(r[1]) + '">' + esc(cpClip(r[1], 32)) + '</b></div>';
      }).join('') + '</div>';
  }

  function cpRenderJudge() {
    var host = $('cpJudge'); if (!host) return;
    var gs = cpGoldSignal(), gd = (gs && gs.data) || {};
    var gi = CP.insight || {};
    var goldDir = CN[(gd.outlook || {}).short && gd.outlook.short.direction || 'unclear'] || '—';
    var stockDir = (gi.ai_view && gi.ai_view.tone) || '—';
    var goldRows = [
      ['短期', cpStripLead(((gd.outlook || {}).short || {}).view, '短期') || '暂无研判'],
      ['中长期', cpStripLead(((gd.outlook || {}).long || {}).view, '中长期') || '暂无研判'],
      ['风险', gd.counter_case || '暂无风险提示'],
      ['观察', ((gd.watch_points || [])[0]) || '暂无观察点']
    ];
    var stockRows = [
      ['短期', cpStripLead(((gi.ai_view || {}).short || {}).text, '短期') || '暂无研判'],
      ['中长期', cpStripLead((gi.long_term || {}).summary, '中长期') || '暂无研判'],
      ['风险', ((gi.ai_view || {}).risks || [])[0] || '暂无风险提示'],
      ['观察', ((gi.ai_view || {}).watch || [])[0] || '暂无观察点']
    ];
    var gcls = goldDir.indexOf('偏多') >= 0 ? 'up' : (goldDir.indexOf('偏空') >= 0 ? 'down' : 'line');
    var scls = String(stockDir).indexOf('强') >= 0 ? 'up' : (String(stockDir).indexOf('弱') >= 0 ? 'down' : 'line');
    host.innerHTML = '<div class="jwrap">' +
      cpJudgeBox('黄金', goldDir, gcls, goldRows, gs ? fmtShort(gs.meta.as_of_bj) : '—') +
      cpJudgeBox('股市', stockDir, scls, stockRows, gi.generated_at ? fmtShort(gi.generated_at) : '—') +
      '</div><div class="jfoot"><span>黄金 ' + (gs ? esc(fmtShort(gs.meta.as_of_bj)) : '—') +
      ' · 股市 ' + (gi.generated_at ? esc(fmtShort(gi.generated_at)) : '—') +
      (gi.available ? ' · AI' : ' · 本地规则') + '</span><span class="lk" onclick="cpOpenDaily(\'stock\')">查看完整研判 ›</span></div>';
    var meta = $('cpJudgeMeta'); if (meta) meta.textContent = '短期 / 中长期 / 风险 / 观察点';
  }

  function cpRenderTasks() {
    var host = $('cpTasks'); if (!host) return;
    var d = CP.sched || {};
    var busy = !!(d.busy || d.daily_running), cur = d.current_job || '';
    var tag = $('cpTaskTag');
    if (tag) { tag.className = 'tag ' + (busy ? 'blue' : 'down'); tag.textContent = busy ? '运行中' : '空闲'; }
    var up = cpSchedList(d).filter(function (x) { return x.date === cpTodayStr(); });
    up.sort(function (a, b) { return String(a.time || '').localeCompare(String(b.time || '')); });
    var rows = up.slice(0, 3).map(function (x) {
      return '<div class="trow"><time>' + esc(x.time || '—') + '</time><span class="nm">' + esc(x.label || x.kind) +
        '</span><span class="lf">' + esc(fmtRemain(x.seconds)) + ' 后</span></div>';
    }).join('');
    if (!rows) rows = '<div class="cp-empty" style="padding:10px 0">今天没有待执行任务</div>';
    var fail = cpRecentFailures();
    host.innerHTML = '<div class="now"><b>' + (busy ? ('执行中 · ' + esc(cur || '任务')) : '当前无任务') +
      '</b><small>' + (d.running ? '调度器运行中' : '调度器未运行') + '</small></div>' +
      '<div class="tasklist">' + rows + '</div>' +
      '<div class="tf"><span>24h 失败 ' + fail + ' 次 · 最近成功 ' + esc(cpTime(cpRecentSuccess())) +
      '</span><span class="lk" onclick="go(\'tasks\')">任务中心 ›</span></div>';
  }

  function cpRenderHealth() {
    var host = $('cpHealth'); if (!host) return;
    var h = CP.health || {};
    var g = cpGoldPrice(), st = CP.stocks || {}, news = (S && S.news && S.news[0]) || null, mail = (S && S.deliveries && S.deliveries[0]) || null;
    var bad = 0, total = 4;
    if (!g || g.quality_flag !== 'ok') bad++;
    if (!st.ok || st.stale || st.cached) bad++;
    if (!news || cpAgeHours(news.fetched_at) >= 24) bad++;
    if (!mail || cpAgeHours(mail.sent_at) >= 48) bad++;
    var src = (total - bad) + ' 正常' + (bad ? (' · ' + bad + ' 缓存') : '');
    var db = h.db_check === 'ok' ? 'quick_check 正常' : (h.db_check ? cpClip(h.db_check, 20) : '未检查');
    var bk = h.latest_backup ? cpTime(h.latest_backup.mtime) : '—';
    var bd = h.latest_backup ? cpDateStr(h.latest_backup.mtime).slice(5) : '';
    var free = h.disk_free_gb === undefined ? '—' : (h.disk_free_gb + ' GB');
    var docsN = cpDocsTodayCount();
    var fail = cpRecentFailures();
    host.innerHTML =
      '<div class="hrow"><span>数据源</span><b class="' + (bad ? 'warn' : 'ok') + '">' + esc(src) + '</b></div>' +
      '<div class="hrow"><span>数据库</span><b class="' + (h.db_check === 'ok' ? 'ok' : 'warn') + '">' + esc(db) + '</b></div>' +
      '<div class="hrow"><span>最近备份</span><b>' + esc(bd ? (bd + ' ' + bk) : bk) + '</b></div>' +
      '<div class="hrow"><span>磁盘可用</span><b>' + esc(free) + '</b></div>' +
      '<div class="hrow"><span>今日文档</span><b class="' + (docsN === 4 ? 'ok' : 'warn') + '">' + docsN + ' / 4 齐全</b></div>' +
      '<div class="hrow"><span>最近失败</span><b class="' + (fail ? 'bad' : 'ok') + '">' + fail + ' 次 · ' + esc(cpTime(cpRecentSuccess())) + ' 成功</b></div>';
    var tg = $('cpHealthTag'); if (tg) { tg.className = 'tag ' + (bad || fail || docsN < 4 ? 'gold' : 'down'); tg.textContent = (bad || fail || docsN < 4) ? '有提示' : '正常'; }
    var fc = $('cpFootCheck'); if (fc) fc.textContent = (bad || fail || docsN < 4) ? '有提示' : '正常';
  }

  function cpRenderDocs() {
    var host = $('cpDocs'); if (!host) return;
    var defs = [
      { kind: 'news', name: '每日新闻', unit: '条' },
      { kind: 'brief', name: '每日黄金', unit: '条' },
      { kind: 'stock', name: '每日股市', unit: '条' },
      { kind: 'mil', name: '军事新闻', unit: '条' }
    ];
    var today = cpTodayStr(), generated = 0, latest = '';
    var html = defs.map(function (x) {
      var d = cpDocLatest(x.kind);
      var isToday = !!(d && d.day === today);
      if (isToday) generated++;
      var c = d ? cpDocCount(x.kind, d) : 0;
      var at = d && d.generated_at ? fmtBj(d.generated_at) : '';
      if (at && at > latest) latest = at;
      return '<div class="cp-doc' + (d ? '' : ' miss') + '" onclick="cpOpenDaily(\'' + x.kind + '\')">' +
        '<div class="dh"><span>' + esc(x.name) + '</span><span class="tag ' + (isToday ? 'down' : (d ? 'line' : 'gold')) + '">' +
        (isToday ? '已生成' : (d ? '最新' : '待生成')) + '</span></div>' +
        '<div class="num">' + (d ? (c + '<small>' + x.unit + '</small>') : '暂无') + '</div>' +
        '<div class="dm">' + (d ? (esc(at ? ('生成 ' + cpTime(at)) : '已生成') + (isToday ? '' : ' · ' + esc(d.day.slice(5)))) : '点此进入每日页生成') + '</div>' +
        '<div class="dl">打开 Markdown ›</div></div>';
    }).join('');
    host.innerHTML = '<div class="dgrid">' + html + '</div>';
    var meta = $('cpDocsMeta'); if (meta) meta.textContent = today.slice(5) + ' · 已生成 ' + generated + '/4' + (latest ? ' · 最近 ' + cpTime(latest) : '');
  }

  function renderCockpit() {
    if (!$('cpGold')) return;
    cpRenderStrip(); cpRenderCal(); cpRenderGold(); cpRenderStock(); cpRenderJudge(); cpRenderTasks(); cpRenderHealth(); cpRenderDocs();
  }

  function cpOpenDaily(kind) {
    go('daily');
    setDailyKind(kind);
  }
  window.cpOpenDaily = cpOpenDaily;
  function cpOpenDigest() {
    go('daily');
    setDailyKind('news');
    toast('已打开每日新闻；今日综合在历史文档与汇总中查看');
  }
  window.cpOpenDigest = cpOpenDigest;


  function latestPrices() {
    if (!S || !S.prices) return [];
    var seen = {}, out = [];
    for (var i = S.prices.length - 1; i >= 0; i--) {
      var p = S.prices[i];
      if (seen[p.symbol]) continue;
      seen[p.symbol] = 1; out.push(p);
    }
    return out.reverse();
  }
  /* ---------- 总览：国内实时金价卡 + 长期投资建议卡 ---------- */
  var LONH = { '6-12m': '6–12 个月', '1-2y': '1–2 年', '3y+': '3 年以上' };
  function goldCardHtml() {
    var p = latestPrices().filter(function (x) { return x.symbol === 'Au99.99'; })[0];
    if (!p) return '<div class="pcard"><div class="top"><span>国内实时金价</span></div><div class="empty">暂无上金所 Au99.99 报价，请点「一键获取」或等待定时采集</div></div>';
    var ex = p.extra || {}, pc = num(ex.prev_close, null), px = num(p.price, null);
    var chg = (pc && px) ? (px - pc) / pc * 100 : num(p.change_pct, null);
    var chgBase = (pc && px) ? '较昨收 ' + fmt(pc, 2) : '相对本端上一快照';
    var f = QFLAG[p.quality_flag] || p.quality_flag || '';
    return '<div class="pcard hero"><div class="top"><span>国内实时金价 <span style="color:var(--ink3)">· 上金所 Au99.99</span></span>' +
      '<span class="tag ' + (p.quality_flag === 'ok' ? 'line' : 'gold') + '">' + esc(f) + '</span></div>' +
      '<div class="val xl">' + esc(fmt(px, 2)) + '<span class="unit"> 元/克</span>' +
      '<span class="chg ' + cls(chg) + '" style="display:inline-block;margin-left:10px;font-size:15px;vertical-align:middle">' + esc(pct(chg)) + '</span></div>' +
      '<div class="ba"><span>买价<b>' + esc(fmt(ex.bid, 2)) + '</b></span><span>卖价<b>' + esc(fmt(ex.ask, 2)) + '</b></span>' +
      '<span>日内最高<b class="up">' + esc(fmt(ex.day_high, 2)) + '</b></span><span>日内最低<b class="down">' + esc(fmt(ex.day_low, 2)) + '</b></span></div>' +
      '<div class="meta">' + esc(chgBase) + '（非银行积存金成交价）<br>来源：' + esc(p.source || '—') +
      '<br>源报价时间：' + esc(p.source_ts || '源未提供') + ' ｜ 抓取：' + esc(fmtTs(p.fetched_at)) + '</div></div>';
  }
  function longAdviceCardHtml() {
    var s = S.signal, n = (S.news || []).length;
    var head = '<div class="top"><span>长期投资建议 <span style="color:var(--ink3)">· AI 依据国际新闻与区间走势</span></span>' +
      '<span class="tag line">' + n + ' 条要闻</span></div>';
    if (!s) return '<div class="pcard">' + head + '<div class="empty">尚无研判结果，点「一键获取并研判」生成</div></div>';
    var ol = (s.outlook || {}).long, adv = (s.advice || {}).long_term;
    if (!ol && !adv) return '<div class="pcard">' + head + '<div class="empty">当前是旧版研判（无走向预判与建议字段），点「重新研判」生成</div></div>';
    var d = (ol && ol.direction) || 'unclear';
    return '<div class="pcard">' + head +
      '<div class="advice"><div class="hd"><span class="tag ' + (d === 'bullish' ? 'up' : d === 'bearish' ? 'down' : 'line') + '">' + esc(CN[d]) + '</span>' +
      '<span style="font-size:11.5px;font-weight:500;color:var(--ink3)">长期走向 · ' + esc(LONH[(ol && ol.horizon)] || '1–2 年') + '</span></div>' +
      '<div>' + esc(adv || _SAFE_LONG) + '</div>' +
      (ol && ol.view ? '<div class="why"><b>判断依据：</b>' + esc(ol.view) + '</div>' : '') +
      '<div class="ft"><span>' + esc(fmtTs(s.as_of_bj)) + ' · ' + esc(s.model || '—') + (s._fallback ? ' · 服务不可用' : '') + '</span>' +
      '<button class="btn sm" onclick="quickFetch(\'fetch_and_analyze\')">重新研判</button></div></div></div>';
  }
  var _SAFE_LONG = '长期按既定积存计划分批、定期进行，不以短期波动改变节奏；先留足应急资金，不加杠杆。';

  /* ---------- 总览：金价详细走势 ---------- */
  var GT_PERIODS = [['1d', '今日'], ['1m', '近 1 月'], ['3m', '近 3 月'], ['6m', '近半年'], ['1y', '近 1 年'], ['5y', '近 5 年']];
  var GT = { symbol: 'domestic', period: '6m', data: null, at: 0, loading: false, tipIdx: -1 };
  window.setGoldChart = function (sym, per) {
    if (sym) GT.symbol = sym;
    if (per) GT.period = per;
    GT.data = null; GT.at = 0;
    renderGtTabs(); loadGoldChart();
  };
  function renderGtTabs() {
    var a = $('gtSym').querySelectorAll('.tab'), i;
    for (i = 0; i < a.length; i++) a[i].className = 'tab' + (a[i].getAttribute('data-sym') === GT.symbol ? ' on' : '');
    $('gtPeriods').innerHTML = GT_PERIODS.map(function (x) {
      return '<button class="tab' + (x[0] === GT.period ? ' on' : '') + '" onclick="setGoldChart(null,\'' + x[0] + '\')">' + x[1] + '</button>';
    }).join('');
  }
  function loadGoldChart(force) {
    renderGtTabs();
    // 今日分时 60 秒内不重复请求；日 K 周期已有数据就不重复请求（后端本身有缓存）
    if (!force && GT.data && (GT.period !== '1d' || Date.now() - GT.at < 60000)) { drawGoldChart(); return; }
    if (GT.loading) return;
    GT.loading = true;
    $('gtNote').textContent = '正在获取 ' + (GT.symbol === 'domestic' ? '国内' : '国际') + '金价走势…';
    api('/api/gold_history?symbol=' + GT.symbol + '&period=' + GT.period).then(function (r) {
      GT.loading = false; GT.at = Date.now();
      GT.data = r.data && r.data.ok ? r.data : null;
      GT.err = (!GT.data && r.data && (r.data.message || r.data.error)) || '';
      drawGoldChart();
    }).catch(function (e) { GT.loading = false; GT.at = Date.now(); GT.data = null; GT.err = String(e); drawGoldChart(); });
  }
  function drawGoldChart() {
    var d = GT.data, el = $('ovChart');
    if (!d || !d.series || d.series.length < 2) {
      // 接口失败：回退到本端已落库的 XAU/USD 快照，并如实标注
      var h = (S.price_history || []).filter(function (x) { return x.price; });
      $('gtStats').innerHTML = '';
      if (h.length >= 2) {
        $('gtNote').innerHTML = '<span style="color:var(--up)">走势接口失败：' + esc(GT.err || '无数据') + '</span><br>以下回退为本端已落库的 XAU/USD 快照（非所选周期）：' +
          esc(fmtTs(h[0].fetched_at)) + ' ~ ' + esc(fmtTs(h[h.length - 1].fetched_at));
        seriesChart(el, h.map(function (x) { return { t: fmtShort(x.fetched_at), c: parseFloat(x.price) }; }), 2, '#2456C4', false);
      } else {
        $('gtNote').innerHTML = '<span style="color:var(--up)">走势接口失败：' + esc(GT.err || '无数据') + '</span>；本端快照也不足，暂无法绘图';
        el.innerHTML = '<div class="chart-empty">暂无走势数据</div>';
      }
      return;
    }
    var st = d.stats || {}, dec = 2;
    $('gtStats').innerHTML =
      '<div class="st"><small>区间涨跌</small><b class="' + cls(st.chg_pct) + '">' + esc(pct(st.chg_pct)) + '</b></div>' +
      '<div class="st"><small>区间最高</small><b class="up">' + fmt(st.high, dec) + '</b></div>' +
      '<div class="st"><small>区间最低</small><b class="down">' + fmt(st.low, dec) + '</b></div>' +
      '<div class="st"><small>区间均价</small><b>' + fmt(st.avg, dec) + '</b></div>' +
      '<div class="st"><small>样本</small><b>' + esc(st.points || d.series.length) + ' <span style="font-size:10px;font-weight:500;color:var(--ink3)">点</span></b></div>';
    var rising = num(st.chg_pct, 0) >= 0;
    seriesChart(el, d.series, dec, rising ? '#D33A3A' : '#12946B', d.period !== '1d');
    $('gtNote').innerHTML = '<b>' + esc(d.title) + '</b> · 单位 ' + esc(d.unit) + ' · 来源：' + esc(d.source) +
      ' · 抓取 ' + esc(fmtTs(d.fetched_at)) + (d.note ? '<br>' + esc(d.note) : '') + '<br>鼠标悬停查看每个点的日期与价格；数据为准实时行情，非逐笔。';
  }
  function seriesChart(el, series, dec, color, band) {
    var n = series.length;
    if (n < 2) { el.innerHTML = '<div class="chart-empty">数据点不足</div>'; return; }
    var cs = series.map(function (s) { return num(s.c, 0); });
    var hs = series.map(function (s) { return num(s.h, null) || num(s.c, 0); });
    var ls = series.map(function (s) { return num(s.l, null) || num(s.c, 0); });
    var lo = Math.min.apply(null, ls), hi = Math.max.apply(null, hs), pad = (hi - lo) * .08 || 1;
    lo -= pad; hi += pad;
    var W = 760, H = 300, L = 58, R = 16, T = 14, B = 26;
    function X(i) { return L + i * (W - L - R) / (n - 1); }
    function Y(v) { return T + (hi - v) / (hi - lo) * (H - T - B); }
    var i, line = '', top = '', bot = [];
    for (i = 0; i < n; i++) {
      line += (i ? ' L' : 'M') + X(i).toFixed(1) + ',' + Y(cs[i]).toFixed(1);
      top += (i ? ' L' : 'M') + X(i).toFixed(1) + ',' + Y(hs[i]).toFixed(1);
      bot.push(X(i).toFixed(1) + ',' + Y(ls[i]).toFixed(1));
    }
    var area = 'M' + X(0).toFixed(1) + ',' + (H - B) + ' L' + line.slice(1).replace(/M/g, 'L') + ' L' + X(n - 1).toFixed(1) + ',' + (H - B) + ' Z';
    var bandPath = band && (hs.some(function (v, k) { return v !== cs[k]; })) ? top + ' L' + bot.reverse().join(' L') + ' Z' : '';
    var grid = '';
    for (i = 0; i <= 4; i++) {
      var v = lo + (hi - lo) * i / 4, y = Y(v).toFixed(1);
      grid += '<line x1="' + L + '" y1="' + y + '" x2="' + (W - R) + '" y2="' + y + '" stroke="#EDF1F7"/>' +
        '<text x="' + (L - 8) + '" y="' + (+y + 3.5) + '" text-anchor="end" fill="#8490A3" font-size="10">' + fmt(v, dec) + '</text>';
    }
    var mid = Math.floor(n / 2);
    function xt(i, anchor) { return '<text x="' + X(i).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="' + anchor + '" fill="#8490A3" font-size="10">' + esc(series[i].t) + '</text>'; }
    var ly = Y(cs[n - 1]).toFixed(1), lastLabel = fmt(cs[n - 1], dec);
    el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' +
      '<defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + color + '" stop-opacity=".18"/><stop offset="1" stop-color="' + color + '" stop-opacity="0"/></linearGradient></defs>' +
      grid +
      (bandPath ? '<path d="' + bandPath + '" fill="' + color + '" fill-opacity=".10"/>' : '') +
      '<path d="' + area + '" fill="url(#ag)"/>' +
      '<path d="' + line + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<line x1="' + L + '" y1="' + ly + '" x2="' + (W - R) + '" y2="' + ly + '" stroke="' + color + '" stroke-dasharray="3 4" stroke-opacity=".55"/>' +
      '<circle cx="' + X(n - 1).toFixed(1) + '" cy="' + ly + '" r="3.5" fill="' + color + '"/>' +
      '<rect x="' + (W - R - 52) + '" y="' + Math.max(T, +ly - 18).toFixed(1) + '" width="52" height="16" rx="4" fill="' + color + '"/>' +
      '<text x="' + (W - R - 26) + '" y="' + (Math.max(T, +ly - 18) + 11.5).toFixed(1) + '" text-anchor="middle" fill="#fff" font-size="10" font-weight="700">' + esc(lastLabel) + '</text>' +
      xt(0, 'start') + xt(mid, 'middle') + xt(n - 1, 'end') +
      '<line id="gtCross" x1="0" y1="' + T + '" x2="0" y2="' + (H - B) + '" stroke="#8490A3" stroke-dasharray="2 3" style="display:none"/>' +
      '<circle id="gtDot" r="4" fill="#fff" stroke="' + color + '" stroke-width="2" style="display:none"/>' +
      '<rect id="gtHit" x="' + L + '" y="' + T + '" width="' + (W - L - R) + '" height="' + (H - T - B) + '" fill="transparent"/></svg>';
    var svg = el.querySelector('svg'), hit = el.querySelector('#gtHit'), cross = el.querySelector('#gtCross'),
      dot = el.querySelector('#gtDot'), tip = $('gtTip'), wrap = el.parentNode;
    function onMove(ev) {
      var rc = svg.getBoundingClientRect(), k = W / rc.width;
      var mx = (ev.clientX - rc.left) * k;
      var idx = Math.round((mx - L) / ((W - L - R) / (n - 1)));
      idx = Math.max(0, Math.min(n - 1, idx));
      var x = X(idx), y = Y(cs[idx]), s = series[idx];
      cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.style.display = '';
      dot.setAttribute('cx', x); dot.setAttribute('cy', y); dot.style.display = '';
      tip.innerHTML = '<b>' + esc(s.t) + '</b>　<span style="color:#FFD98A">' + fmt(s.c, dec) + '</span>' +
        (band ? '<br>开 ' + fmt(s.o, dec) + ' ｜ 高 ' + fmt(s.h, dec) + ' ｜ 低 ' + fmt(s.l, dec) : '') + (s.v ? ' ｜ 量 ' + esc(s.v) : '');
      var wr = wrap.getBoundingClientRect();
      tip.style.left = (x / k + (rc.left - wr.left)) + 'px';
      tip.style.top = (y * rc.height / H + (rc.top - wr.top)) + 'px';
      tip.className = 'gttip show';
    }
    function onLeave() { tip.className = 'gttip'; cross.style.display = 'none'; dot.style.display = 'none'; }
    hit.addEventListener('mousemove', onMove); hit.addEventListener('mouseleave', onLeave);
  }

  function renderOverview() {
    $('ovPriceCards').innerHTML = goldCardHtml() + longAdviceCardHtml();
    loadGoldChart();
    var sig = S.signal;
    $('ovSigTime').textContent = sig ? fmtTs(sig.as_of_bj) : '—';
    $('ovSignal').innerHTML = sig ? signalHtml(sig, true) :
      '<div class="empty">尚无研判结果，配置 DeepSeek API Key 后可获取</div>';
    $('ovNews').innerHTML = (S.news && S.news.length) ? S.news.slice(0, 4).map(newsHtml).join('') :
      '<div class="empty">暂无要闻（新闻源可能不可用，AI 输入会标注 news_available=false）</div>';
  }
  function newsHtml(n) {
    return '<div class="nitem"><a href="' + esc(n.url || '#') + '" target="_blank" rel="noopener">' + esc(n.title) + '</a>' +
      '<div class="m">' + esc(n.source || '—') + ' ｜ 本地 ' + esc(n.published_at_local || '—') +
      ' / 北京时间 ' + esc(n.published_at_bj || '—') + ' ｜ ' + esc(n.topic || '—') + ' ｜ 重要性 ' + esc(n.importance) + '</div>' +
      (n.summary ? '<div class="s">' + esc(n.summary) + '</div>' : '') + '</div>';
  }
  /* 走势预判块：短期 / 长期走向，放在研判最前面 */
  function outlookHtml(s) {
    var ol = s.outlook;
    if (!ol || !ol.short) return '<div class="warn" style="margin-bottom:9px">当前是旧版研判（Prompt ' + esc(s.prompt_version || '—') +
      '），没有走向预判与投资建议；点「重新研判」按新版生成。</div>';
    function one(k, lb, hmap, defH) {
      var o = ol[k] || {}, d = o.direction || 'unclear';
      return '<div class="ol"><div class="lb">' + lb + '</div><div class="dr ' + (d === 'bullish' ? 'up' : d === 'bearish' ? 'down' : '') + '">' +
        esc(CN[d]) + ' <span style="font-size:10.5px;font-weight:500;color:var(--ink3)">· ' + esc(hmap[o.horizon] || defH) + '</span></div>' +
        '<div class="v">' + esc(o.view || '—') + '</div></div>';
    }
    return '<div class="olgrid">' + one('short', '短期走向', CNH, '1–3 日') + one('long', '长期走向', LONH, '1–2 年') + '</div>';
  }
  function adviceHtml(s) {
    var a = s.advice;
    if (!a) return '';
    return '<div class="advgrid"><div class="adv short"><b>短期投资建议</b>' + esc(a.short_term || _SAFE_SHORT) + '</div>' +
      '<div class="adv long"><b>长期投资建议</b>' + esc(a.long_term || _SAFE_LONG) + '</div></div>';
  }
  var _SAFE_SHORT = '数据或置信度不足，暂不做单笔追入或集中操作；可维持原有积存节奏，等价格与消息面补齐后再研判。';
  function signalHtml(s, brief) {
    var d = (s.key_drivers || []).map(function (x) {
      return '<li>' + esc(FACTOR_CN[x.factor] || x.factor) + '（' + esc(STANCE_CN[x.stance] || x.stance) + '）：' + esc(x.note) + '　<span style="color:#8490A3">依据 ' + esc(x.evidence_ref || '—') + '</span></li>';
    }).join('');
    return '<div class="sigbox">' + outlookHtml(s) + adviceHtml(s) +
      '<div class="big ' + (s.direction === 'bullish' ? 'up' : s.direction === 'bearish' ? 'down' : '') + '">' +
      esc(CN[s.direction] || '信号不明确') + ' <span style="font-size:12px;font-weight:500;color:var(--ink2)">置信度 ' +
      esc(CNF[s.confidence] || '低') + '</span></div>' +
      '<div class="note">' + esc(s.summary_cn || '') + '</div>' +
      (s._fallback ? '<div class="warn" style="margin-top:8px">AI 研判暂不可用／数据不足，按规则不输出方向结论</div>' : '') +
      '<div class="kv"><b>置信度依据</b><span>' + esc(s.confidence_reason || '—') + '</span></div>' +
      (brief ? '<div class="kv"><b>反向情形</b><span style="color:#B45309">' + esc(s.counter_case || '—') + '</span></div>' :
        '<div class="kv"><b>主要驱动</b><span><ul class="dlist">' + (d || '<li>本次未列出可追溯驱动</li>') + '</ul></span></div>' +
        '<div class="kv"><b>反向情形</b><span style="color:#B45309">' + esc(s.counter_case || '—') + '</span></div>' +
        '<div class="kv"><b>关注</b><span>' + esc((s.watch_points || []).join('；') || '—') + '</span></div>' +
        '<div class="kv"><b>数据缺口</b><span>' + esc((s.data_gaps || []).join('；') || '无') + '</span></div>' +
        '<div class="kv"><b>模型</b><span>' + esc(s.model || '—') + ' ｜ Prompt ' + esc(s.prompt_version || '—') + '</span></div>') +
      '<div class="hint" style="margin-top:8px">走向预判与投资建议均为 AI 基于公开信息的条件化参考，不含买卖点位与仓位比例，不构成交易指令。</div>' +
      '</div>';
  }
  var REPORT_PAGE_SIZE = 6, GOLD_REPORT_PAGE = 1, STOCK_REPORT_PAGE = 1;
  function isGoldReport(r) {
    var t = String((r && r.report_type) || '');
    if (t === 'flash' || t === 'daily_brief' || t === 'digest_brief') return true;
    // 旧版「每日总结 / 时段研判」由黄金模块生成时，主题里带黄金或积存字样
    if (t === 'daily_summary' || t === 'history_analysis') {
      return /黄金|积存/.test(String((r && r.subject) || ''));
    }
    return false;
  }
  function reportRows(kind) {
    var all = (S && S.reports) || [];
    if (kind === 'stock') return all.filter(function (r) { return String(r.report_type || '') === 'daily_stock'; });
    if (kind === 'gold') return all.filter(isGoldReport);
    return all;
  }
  function renderReportPager(kind) {
    var rows = reportRows(kind);
    var page = kind === 'gold' ? GOLD_REPORT_PAGE : STOCK_REPORT_PAGE;
    var pages = Math.max(1, Math.ceil(rows.length / REPORT_PAGE_SIZE));
    if (page > pages) page = pages;
    if (page < 1) page = 1;
    if (kind === 'gold') GOLD_REPORT_PAGE = page; else STOCK_REPORT_PAGE = page;
    var start = (page - 1) * REPORT_PAGE_SIZE;
    var pageRows = rows.slice(start, start + REPORT_PAGE_SIZE);
    var html = pageRows.length ? pageRows.map(function (r) {
      return '<div class="row"><div><div class="t">' + esc(r.subject) + '</div><div class="d">' +
        esc(r.generated_at) + ' ｜ ' + esc(r.report_type) + '</div></div><div class="r">' +
        '<button class="btn sm" onclick="openReport(' + r.id + ')">预览</button></div></div>';
    }).join('') : '<div class="empty">尚无报告，点上方「生成日报并发信」或等待定时推送</div>';
    var box = $(kind === 'gold' ? 'dlGoldReports' : 'dlStockReports');
    var pager = $(kind === 'gold' ? 'dlGoldReportPager' : 'dlStockReportPager');
    var info = $(kind === 'gold' ? 'dlGoldReportPageInfo' : 'dlStockReportPageInfo');
    if (box) box.innerHTML = html;
    if (pager) pager.style.display = pages > 1 ? 'flex' : 'none';
    if (info) info.textContent = pages > 1 ? ('第 ' + page + ' / ' + pages + ' 页') : '';
  }
  function reportPage(kind, delta) {
    if (kind === 'gold') GOLD_REPORT_PAGE += (delta || 0); else STOCK_REPORT_PAGE += (delta || 0);
    renderReportPager(kind);
  }
  window.reportPage = reportPage;
  function renderInsight() {
    if ($('inNewsCount')) $('inNewsCount').textContent = (S.news || []).length + ' 条 · 最近 24 小时';
    if ($('inNews')) $('inNews').innerHTML = (S.news || []).length ? S.news.map(newsHtml).join('') : '<div class="empty">暂无要闻</div>';
    var sigHtml = S.signal ? signalHtml(S.signal, false) : '<div class="empty">尚无研判结果</div>';
    if ($('inSignal')) $('inSignal').innerHTML = sigHtml;
    if ($('dlGoldSignal')) $('dlGoldSignal').innerHTML = sigHtml;
    renderReportPager('gold');
    renderReportPager('stock');
  }
  function renderHolding() {
    var h = S.holdings;
    var folded = latestPrices().filter(function (p) { return p.symbol === 'FOLDED_CNY_G'; })[0];
    if (!h) { $('hdSummary').innerHTML = '<div class="hint">尚未录入持仓。持仓只保存在本机数据库。</div>'; }
    else {
      var px = folded ? parseFloat(folded.price) : null;
      var mv = px ? h.grams * px : null, cost = h.grams * h.cost_per_gram;
      fillInput('hdGrams', h.grams); fillInput('hdCost', h.cost_per_gram); fillInput('hdNote', h.note || '');
      $('hdSummary').innerHTML = '<div class="sigbox"><div class="kv"><b>持有</b><span>' + fmt(h.grams, 4) + ' 克 ｜ 成本 ' + fmt(h.cost_per_gram) + ' 元/克</span></div>' +
        '<div class="kv"><b>成本合计</b><span>¥ ' + fmt(cost) + '</span></div>' +
        '<div class="kv"><b>参考市值</b><span>' + (mv === null ? '折算价不可用' : '¥ ' + fmt(mv)) + '</span></div>' +
        '<div class="kv"><b>浮动盈亏</b><span class="' + (mv !== null && mv - cost > 0 ? 'up' : (mv !== null && mv - cost < 0 ? 'down' : '')) + '">' +
        (mv === null ? '—' : '¥ ' + fmt(mv - cost) + '（' + pct((mv - cost) / cost * 100) + '）') + '</span></div>' +
        '<div class="hint mt">参考市值按<b>折算参考价</b>计算，<b>非银行成交价</b>；未扣点差与手续费，仅作信息展示，不构成加仓/减仓建议。</div></div>';
    }
    $('hdAudit').innerHTML = (S.audit || []).length ? S.audit.map(function (a) {
      return '<div class="row"><div><div class="t">' + esc(a.action) + '</div><div class="d">' + esc(fmtTs(a.at)) + ' ｜ ' + esc(a.instance_id) + '</div></div><div class="r" style="font-size:11px;color:var(--ink3)">' + esc(a.detail) + '</div></div>';
    }).join('') : '<div class="empty">暂无审计记录</div>';
  }
  function renderSettingsInfo() {
    $('setInfo').innerHTML = '<div class="kv"><b>实例标识</b><span>' + esc(S.instance_id) + '</span></div>' +
      '<div class="kv"><b>程序形态</b><span>Windows 桌面程序</span></div>' +
      '<div class="kv"><b>配置版本</b><span>v' + esc(S.config_version) + ' ｜ 最后修改 ' + esc(fmtTs(S.last_modified)) + '</span></div>' +
      '<div class="kv"><b>调度器</b><span>' + (S.scheduler_running ? '运行中' : '未运行') + ' ｜ 下一次推送 ' + esc(S.next_push || '—') + '</span></div>' +
      '<div class="kv"><b>本端今日用量</b><span>' + esc(S.usage.calls) + ' 次调用 / ' +
      ((S.usage.prompt_tokens || 0) + (S.usage.completion_tokens || 0)) + ' tokens</span></div>' +
      '<div class="kv"><b>今日邮件</b><span>' + (S.deliveries || []).filter(function (d) { return d.status === 'ok'; }).length + ' 封成功（仅本端）</span></div>' +
      '<div class="hint mt">配置、数据库、密钥、调度与用量都只保存在本机，升级或重装程序不会动这些数据。</div>';
  }

  /* ---------------- 股市总览 ---------------- */
  var ST = { data: null, loading: false, timer: null, err: '' };
  var SC = { period: '6m', data: null, loading: false, err: '', req: 0 };
  var SI = { data: null, loading: false, err: '' };
  var ST_PERIODS = [['1m', '近 1 月'], ['3m', '近 3 月'], ['6m', '近半年'], ['1y', '近 1 年'], ['5y', '近 5 年']];
  var ST_REGIONS = [
    { name: 'A 股', ids: ['cn'], lead: '000001.SH' },
    { name: '港股', ids: ['hk'], lead: 'HSI' },
    { name: '美股', ids: ['us'], lead: 'SPX' },
    { name: '日经 / 欧洲', ids: ['jp', 'eu'], lead: 'N225' }
  ];
  var ST_DIR = { bullish: '偏多', bearish: '偏空', unclear: '不明确' };

  function stockNum(v, n) {
    var x = num(v, null);
    if (x === null) return '—';
    var s = x.toFixed(n === undefined ? 2 : n).split('.');
    s[0] = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return s.join('.');
  }

  function stockGroups() {
    return ((ST.data || {}).groups) || [];
  }

  function stockGroupItems(ids) {
    var groups = stockGroups(), out = [];
    groups.forEach(function (g) {
      if (ids.indexOf(g.id) >= 0) out = out.concat(g.items || []);
    });
    return out;
  }

  function stockAllItems() {
    var out = [];
    stockGroups().forEach(function (g) { out = out.concat(g.items || []); });
    return out;
  }

  function stockBreadth(items) {
    var up = 0, down = 0, flat = 0;
    items.forEach(function (x) {
      if (x.change_pct === null || x.change_pct === undefined) flat++;
      else if (x.change_pct > 0) up++;
      else if (x.change_pct < 0) down++;
      else flat++;
    });
    return { up: up, down: down, flat: flat };
  }

  function stockChangeLine(x) {
    if (!x || x.change_pct === null || x.change_pct === undefined) return '—';
    var arrow = x.change_pct > 0 ? '↑ ' : (x.change_pct < 0 ? '↓ ' : '');
    var pts = x.change === null || x.change === undefined ? '' : (' ' + (x.change > 0 ? '+' : '') + stockNum(x.change, 2));
    return arrow + (x.change_pct > 0 ? '+' : '') + stockNum(x.change_pct, 2) + '%' + pts;
  }

  function stockStatus(x) {
    var st = (x && x.status) || 'closed';
    var klass = 'st-status' + (st === 'delayed' ? ' st-delay' : (st === 'trading' ? ' st-trading' : ''));
    return '<span class="' + klass + '">' + esc((x && x.status_cn) || '已收盘') + '</span>';
  }

  function stockAvgDay() {
    var p = stockAllItems().map(function (x) { return x.change_pct; })
      .filter(function (x) { return x !== null && x !== undefined; });
    if (!p.length) return null;
    return p.reduce(function (a, b) { return a + b; }, 0) / p.length;
  }

  function stockRegionMini(region) {
    var items = stockGroupItems(region.ids);
    var lead = items.filter(function (x) { return x.code === region.lead; })[0] || items[0] || null;
    var empty = !lead || lead.price === null || lead.price === undefined;
    return '<div class="rm" title="' + esc(lead ? lead.name : '') + '">' +
      '<div class="lb">' + esc(region.name) + '</div>' +
      '<div class="v">' + (empty ? '—' : stockNum(lead.price, 2)) + '</div>' +
      '<div class="p ' + (empty ? 'flat' : cls(lead.change_pct)) + '">' + (empty ? '—' : stockChangeLine(lead).replace(/\s+\S+$/, '')) + '</div></div>';
  }

  function stockHeroHtml() {
    var d = ST.data;
    if (!d || !d.ok) {
      return '<div class="pcard hero st-hero"><div class="top"><span>全球股市温度 <span style="color:var(--ink3)">· 14 个主要指数</span></span></div>' +
        '<div class="empty">暂时拿不到全球指数行情，正在等待行情源恢复。</div></div>';
    }
    var sum = d.summary || {};
    var avg = stockAvgDay();
    var stale = !!d.stale;
    return '<div class="pcard hero st-hero">' +
      '<div class="top"><span>全球股市温度 <span style="color:var(--ink3)">· 14 个主要指数</span></span>' +
      '<span class="tag ' + (stale ? 'gold' : 'line') + '">' + (stale ? '缓存' : '最近报价') + '</span></div>' +
      '<div class="st-hero-val ' + cls(avg) + '">' + (avg === null ? '—' : ((avg > 0 ? '+' : '') + stockNum(avg, 2) + '%')) +
      '<span class="unit">今日平均涨跌</span></div>' +
      '<div class="st-hero-tag">' + esc((sum.up || 0) + ' 涨 / ' + (sum.down || 0) + ' 跌 / ' + (sum.flat || 0) + ' 平 · ' +
        (stale ? '行情更新失败，展示上次数据' : '红涨绿跌，↑ / ↓ 标注方向')) + '</div>' +
      '<div class="st-region-grid">' + ST_REGIONS.map(stockRegionMini).join('') + '</div>' +
      '<div class="meta">数据时间：' + esc(d.fetched_at ? fmtTs(d.fetched_at) : '—') + ' ｜ 来源：' + esc(d.source || '—') +
      (stale ? '<br><span style="color:#B45309">' + esc(d.message || '行情源暂不可用，展示上次成功数据') + '</span>' : '') +
      '</div></div>';
  }

  function stockLongHtml() {
    var n = ((S && S.news) || []).length;
    var head = '<div class="top"><span>长期投资建议 <span style="color:var(--ink3)">· AI 依据国际新闻与区间走势</span></span>' +
      '<span class="tag line">' + n + ' 条要闻</span></div>';
    if (!SI.data || !SI.data.long_term) {
      return '<div class="pcard st-long">' + head + '<div class="empty">' +
        (SI.err ? esc(SI.err) : '正在结合 14 个指数区间走势与最新要闻生成长期建议…') + '</div></div>';
    }
    var lt = SI.data.long_term;
    var dir = lt.direction || 'unclear';
    return '<div class="pcard st-long">' + head +
      '<div class="advice"><div class="hd"><span class="tag ' + (dir === 'bullish' ? 'up' : (dir === 'bearish' ? 'down' : 'line')) + '">' +
      esc(lt.stance || ST_DIR[dir] || '中性') + '</span><span style="font-size:11.5px;font-weight:500;color:var(--ink3)">长期 · ' +
      esc(lt.horizon || '6–12 个月') + '</span></div>' +
      '<div>' + esc(lt.summary || '暂无结论') + '</div>' +
      '<div class="why">' + esc(lt.basis || '') + '</div>' +
      '<ul class="st-acts">' + (lt.actions || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' +
      '</div></div>';
  }

  function renderStockTop() {
    $('stTopCards').innerHTML = stockHeroHtml() + stockLongHtml();
  }

  function stockCard(x) {
    var empty = x.price === null || x.price === undefined;
    var line1 = [];
    if (x.prev_close !== null && x.prev_close !== undefined) line1.push('昨收 ' + stockNum(x.prev_close, 2));
    line1.push('报价 ' + (x.quote_time ? fmtTs(x.quote_time).slice(5, 16) : '—'));
    var line2 = '来源 ' + (x.source || '—') + (x.stale ? ' · 上次数据' : '');
    return '<div class="pcard st-card" title="' + esc((x.error || '') + ' ' + (x.quote_time || '')) + '">' +
      '<div class="top"><span><span class="st-name">' + esc(x.name) + '</span><span class="st-code">' + esc(x.code) + '</span></span>' + stockStatus(x) + '</div>' +
      '<div class="val ' + (empty ? 'flat' : cls(x.change_pct)) + '">' + (empty ? '—' : stockNum(x.price, 2)) + '</div>' +
      '<div class="chg ' + (empty ? 'flat' : cls(x.change_pct)) + '">' + (empty ? '暂无数据' : stockChangeLine(x)) + '</div>' +
      '<div class="meta">' + esc(line1.join(' ｜ ')) + '<br>' + esc(line2) + '</div></div>';
  }

  function stockRow(x) {
    var empty = x.price === null || x.price === undefined;
    var c = empty ? 'flat' : cls(x.change_pct);
    var pts = empty || x.change === null || x.change === undefined ? '—' :
      ((x.change > 0 ? '↑ +' : (x.change < 0 ? '↓ ' : '')) + stockNum(x.change, 2));
    return '<tr title="' + esc(x.error || '') + '">' +
      '<td><span class="st-tb-name">' + esc(x.name) + '</span><span class="st-code">' + esc(x.code) + '</span></td>' +
      '<td class="num ' + c + '">' + (empty ? '—' : stockNum(x.price, 2)) + '</td>' +
      '<td class="num prev">' + (x.prev_close === null || x.prev_close === undefined ? '—' : stockNum(x.prev_close, 2)) + '</td>' +
      '<td class="num ' + c + '">' + pts + '</td>' +
      '<td class="num ' + c + '"><b>' + (empty ? '—' : pct(x.change_pct)) + '</b></td>' +
      '<td class="st-tb-status">' + stockStatus(x) + '</td>' +
      '<td class="time">' + esc(x.quote_time ? fmtTs(x.quote_time).slice(5, 16) : '—') + '</td>' +
      '<td class="src">' + esc(x.source || '—') + (x.stale ? ' · 缓存' : '') + '</td></tr>';
  }

  function stockTable() {
    var head = '<div class="st-table-wrap"><table class="st-table"><thead><tr>' +
      '<th>指数</th><th class="num">点位</th><th class="num">昨收</th><th class="num">涨跌</th><th class="num">涨跌幅</th>' +
      '<th>状态</th><th>报价时间</th><th>来源</th></tr></thead><tbody>';
    var body = stockGroups().map(function (g) {
      var b = stockBreadth(g.items || []);
      return '<tr class="st-ghead"><td colspan="8"><span>' + esc(g.name) + '</span>' +
        '<span class="sub">' + (g.items || []).length + ' 个指数 · <span class="up">' + b.up + ' 涨</span> · <span class="down">' +
        b.down + ' 跌</span> · ' + b.flat + ' 平</span></td></tr>' +
        (g.items || []).map(stockRow).join('');
    }).join('');
    return head + body + '</tbody></table></div>';
  }

  function renderStockNews() {
    var list = (S && S.stock_news) || [];
    var n = list.length;
    $('stNewsCount').textContent = n ? (n + ' 条 · 最近 24 小时') : '—';
    $('stNews').innerHTML = n ? list.slice(0, 8).map(newsHtml).join('') :
      '<div class="empty">暂无股市资讯（可点上方「获取资讯」或到「每日股市」采集）</div>';
  }

  function renderStocks() {
    var d = ST.data;
    var summary = $('stSummary'), groups = $('stGroups');
    renderStockTop();
    renderStockNews();
    if (!d || !d.ok) {
      summary.innerHTML = '<span class="st-warn">行情源暂不可用</span><span>' + esc(ST.err || (d && d.message) || '请稍后重试') + '</span>';
      groups.innerHTML = '<div class="empty">暂时拿不到全球指数行情，点右上角「刷新」重试；如果本机已有上次数据，会自动回退展示。</div>';
      $('stAsOf').textContent = '—';
      $('stSub').textContent = '全球主要指数 · 等待行情';
      $('stLiveCount').textContent = '—';
      return;
    }
    var sum = d.summary || {};
    var stale = !!d.stale;
    $('stAsOf').textContent = (d.fetched_at ? fmtTs(d.fetched_at).slice(5, 16) : '—') + (stale ? ' · 缓存' : '');
    $('stSub').textContent = (sum.total || 14) + ' 个指数 · ' + (stale ? '缓存数据' : '最近报价');
    $('stLiveCount').textContent = (sum.total || 14) + ' 个指数 · 来源 ' + (d.source || '—');
    summary.innerHTML = '<span><b>' + esc(sum.total || 14) + '</b> 个指数</span>' +
      '<span class="up">↑ <b>' + esc(sum.up || 0) + '</b> 上涨</span>' +
      '<span class="down">↓ <b>' + esc(sum.down || 0) + '</b> 下跌</span>' +
      '<span>' + esc(sum.flat || 0) + ' 平盘</span>' +
      '<span>数据时间 ' + esc(d.fetched_at ? fmtTs(d.fetched_at) : '—') + '</span>' +
      '<span>来源 ' + esc(d.source || '—') + '</span>' +
      (stale ? '<span class="st-warn">行情更新失败，展示上次成功数据</span>' : '');
    groups.innerHTML = stockTable();
  }

  function loadStocks(force) {
    if (ST.loading) return;
    if (!document.querySelector('#page-stocks.active')) return;
    ST.loading = true;
    $('stSub').textContent = '正在获取全球指数行情…';
    var path = '/api/stocks/overview' + (force ? '?force=1' : '');
    api(path, 'GET').then(function (r) {
      ST.loading = false;
      var d = r.data || {};
      ST.data = d.ok ? d : null;
      ST.err = d.message || (d.errors && d.errors[0]) || (d.ok ? '' : '请求失败');
      renderStocks();
      if (document.querySelector('#page-stocks.active')) startStockPoll();
    }).catch(function (e) {
      ST.loading = false;
      ST.data = null;
      ST.err = String(e);
      renderStocks();
      if (document.querySelector('#page-stocks.active')) startStockPoll();
    });
  }
  window.loadStocks = loadStocks;

  /* ---------- 14 指数多线走势图 ---------- */
  window.setStockChart = function (period) {
    SC.period = period || '6m';
    SC.data = null;
    renderStockPeriods();
    loadStockChart();
  };

  function renderStockPeriods() {
    $('stPeriods').innerHTML = ST_PERIODS.map(function (x) {
      return '<button class="tab' + (x[0] === SC.period ? ' on' : '') + '" onclick="setStockChart(\'' + x[0] + '\')">' + x[1] + '</button>';
    }).join('');
  }

  function loadStockChart(force) {
    renderStockPeriods();
    if (!force && SC.data && SC.data.period === SC.period && SC.data.ok) { drawStockChart(); return; }
    if (SC.loading) return;
    SC.loading = true;
    var req = ++SC.req;
    $('stChartNote').textContent = '正在获取 ' + (ST_PERIODS.filter(function (x) { return x[0] === SC.period; })[0] || ['', ''])[1] + ' 的 14 个指数走势…';
    api('/api/stocks/chart?period=' + SC.period + (force ? '&force=1' : ''), 'GET').then(function (r) {
      if (req !== SC.req) return;
      SC.loading = false;
      var d = r.data || {};
      SC.data = d.ok ? d : null;
      SC.err = d.message || (d.errors && d.errors[0]) || (d.ok ? '' : '请求失败');
      drawStockChart();
    }).catch(function (e) {
      if (req !== SC.req) return;
      SC.loading = false;
      SC.data = null;
      SC.err = String(e);
      drawStockChart();
    });
  }
  window.loadStockChart = loadStockChart;

  function stockChartStatsHtml(d) {
    var st = d.stats || {};
    return '<div class="st"><small>区间中位数</small><b class="' + cls(st.median_pct) + '">' + esc(pct(st.median_pct)) + '</b></div>' +
      '<div class="st"><small>区间领涨</small><b class="up">' + esc(st.best ? st.best.name : '—') + '</b><span style="font-size:10px;color:var(--ink3)"> ' + esc(pct(st.best && st.best.pct)) + '</span></div>' +
      '<div class="st"><small>区间领跌</small><b class="down">' + esc(st.worst ? st.worst.name : '—') + '</b><span style="font-size:10px;color:var(--ink3)"> ' + esc(pct(st.worst && st.worst.pct)) + '</span></div>' +
      '<div class="st"><small>区间涨跌家数</small><b><span class="up">' + esc(st.up || 0) + '</span> / <span class="down">' + esc(st.down || 0) + '</span></b></div>' +
      '<div class="st"><small>样本</small><b>' + esc((d.dates || []).length) + ' <span style="font-size:10px;font-weight:500;color:var(--ink3)">日</span></b></div>';
  }

  function drawStockChart() {
    var d = SC.data, el = $('stChart');
    if (!d || !d.ok || !d.series || !d.series.length || !(d.dates || []).length) {
      $('stChartStats').innerHTML = '';
      $('stChartLegend').innerHTML = '';
      el.innerHTML = '<div class="chart-empty" style="height:340px">' + esc(SC.err || '暂无走势数据') + '</div>';
      $('stChartNote').innerHTML = '<span style="color:var(--up)">走势数据暂不可用</span>；' + esc(SC.err || '请稍后重试');
      return;
    }
    $('stChartStats').innerHTML = stockChartStatsHtml(d);
    $('stChartLegend').innerHTML = d.series.map(function (s) {
      return '<span class="lg"><i class="dot" style="background:' + esc(s.color) + '"></i>' + esc(s.name) +
        ' <span class="pv ' + cls(s.period_pct) + '">' + esc(pct(s.period_pct)) + '</span></span>';
    }).join('');
    $('stChartNote').innerHTML = '<b>' + esc(d.title) + '</b> · 单位 % · 来源：' + esc(d.source || '—') +
      ' · 抓取 ' + esc(fmtTs(d.fetched_at)) + '<br>' + esc(d.note || '') +
      (d.errors && d.errors.length ? '<br><span style="color:#B45309">部分指数未取到：' + esc(d.errors.slice(0, 3).join('；')) + '</span>' : '');
    stockMultiChart(el, d);
  }

  function stockMultiChart(el, d) {
    var n = d.dates.length, series = d.series.filter(function (s) { return (s.values || []).length === n; });
    if (!n || !series.length) { el.innerHTML = '<div class="chart-empty">数据点不足</div>'; return; }
    var all = [];
    series.forEach(function (s) { s.values.forEach(function (v) { if (v !== null && v !== undefined) all.push(v); }); });
    if (all.length < 2) { el.innerHTML = '<div class="chart-empty">数据点不足</div>'; return; }
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
    lo = Math.min(0, lo); hi = Math.max(0, hi);
    var pad = (hi - lo) * .08 || 1; lo -= pad; hi += pad;
    var W = 780, H = 350, L = 44, R = 16, T = 14, B = 26;
    function X(i) { return L + i * (W - L - R) / Math.max(1, n - 1); }
    function Y(v) { return T + (hi - v) / (hi - lo) * (H - T - B); }
    var grid = '', i;
    for (i = 0; i <= 4; i++) {
      var v = lo + (hi - lo) * i / 4, y = Y(v).toFixed(1);
      grid += '<line x1="' + L + '" y1="' + y + '" x2="' + (W - R) + '" y2="' + y + '" stroke="#EDF1F7"/>' +
        '<text x="' + (L - 7) + '" y="' + (+y + 3.5) + '" text-anchor="end" fill="#8490A3" font-size="9.5">' + stockNum(v, 1) + '%</text>';
    }
    var paths = series.map(function (s) {
      var pts = [], k;
      for (k = 0; k < n; k++) if (s.values[k] !== null && s.values[k] !== undefined) pts.push(k);
      if (pts.length < 2) return '';
      var path = '';
      for (k = 0; k < pts.length; k++) path += (k ? ' L' : 'M') + X(pts[k]).toFixed(1) + ',' + Y(s.values[pts[k]]).toFixed(1);
      return '<path d="' + path + '" fill="none" stroke="' + esc(s.color) + '" stroke-width="1.35" stroke-opacity=".92" stroke-linejoin="round"/>';
    }).join('');
    var zeroY = Y(0).toFixed(1);
    var dates = d.dates;
    var mid = Math.floor((n - 1) / 2);
    function xt(k, anchor) {
      return '<text x="' + X(k).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="' + anchor + '" fill="#8490A3" font-size="9.5">' + esc(dates[k]) + '</text>';
    }
    el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' +
      grid +
      '<line x1="' + L + '" y1="' + zeroY + '" x2="' + (W - R) + '" y2="' + zeroY + '" stroke="#8490A3" stroke-dasharray="3 4"/>' +
      paths +
      xt(0, 'start') + xt(mid, 'middle') + xt(n - 1, 'end') +
      '<line id="stCross" x1="0" y1="' + T + '" x2="0" y2="' + (H - B) + '" stroke="#8490A3" stroke-dasharray="2 3" style="display:none"/>' +
      '<rect id="stHit" x="' + L + '" y="' + T + '" width="' + (W - L - R) + '" height="' + (H - T - B) + '" fill="transparent"/></svg>';
    var svg = el.querySelector('svg'), hit = el.querySelector('#stHit'), cross = el.querySelector('#stCross');
    var tip = $('stTip'), wrap = el.parentNode;
    function onMove(ev) {
      var rc = svg.getBoundingClientRect(), k = W / rc.width;
      var mx = (ev.clientX - rc.left) * k;
      var idx = Math.round((mx - L) / ((W - L - R) / Math.max(1, n - 1)));
      idx = Math.max(0, Math.min(n - 1, idx));
      var x = X(idx);
      cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.style.display = '';
      var rows = series.map(function (s) {
        var v = s.values[idx];
        return v === null || v === undefined ? '' : '<span class="tr"><i class="dot" style="background:' + esc(s.color) + '"></i><span class="nm">' +
          esc(s.name) + '</span><b class="' + cls(v) + '">' + esc(pct(v)) + '</b></span>';
      }).join('');
      tip.innerHTML = '<b>' + esc(dates[idx]) + '</b><div class="st-tip-grid">' + rows + '</div>';
      var wr = wrap.getBoundingClientRect();
      var left = x / k + (rc.left - wr.left);
      left = Math.max(150, Math.min(wr.width - 150, left));
      tip.style.left = left + 'px'; tip.style.top = '6px';
      tip.className = 'gttip st-tip show';
    }
    function onLeave() { tip.className = 'gttip'; cross.style.display = 'none'; }
    hit.addEventListener('mousemove', onMove); hit.addEventListener('mouseleave', onLeave);
  }

  /* ---------- 长期建议 + AI 研判 ---------- */
  function loadStockInsight(force, anyPage) {
    if (SI.loading) return;
    if (!anyPage && !document.querySelector('#page-stocks.active')) return;
    if (!force && SI.data) { renderStockTop(); renderStockInsight(); return; }
    SI.loading = true;
    if ($('stSignal')) $('stSignal').innerHTML = '<div class="empty">正在结合区间走势与新闻生成研判…</div>';
    api('/api/stocks/insight' + (force ? '?force=1' : ''), 'GET').then(function (r) {
      SI.loading = false;
      var d = r.data || {};
      SI.data = d.ok ? d : null;
      SI.err = d.message || (d.errors && d.errors[0]) || '';
      renderStockTop();
      renderStockInsight();
    }).catch(function (e) {
      SI.loading = false;
      SI.data = null;
      SI.err = String(e);
      renderStockTop();
      renderStockInsight();
    });
  }
  window.loadStockInsight = loadStockInsight;

  function renderStockReports() { renderReportPager('stock'); }
  function renderStockInsight() {
    renderStockReports();
    var d = SI.data;
    if ($('stSigTime')) $('stSigTime').textContent = d && d.generated_at ? (fmtTs(d.generated_at).slice(5, 16) + ' · ' + (d.source || '—')) : '—';
    if (!d) {
      var empty = '<div class="empty">' + esc(SI.err || '正在生成全球股市研判…') + '</div>';
      if ($('stSignal')) $('stSignal').innerHTML = empty;
      if ($('dlStockSignal')) $('dlStockSignal').innerHTML = empty;
      return;
    }
    var av = d.ai_view || {}, lt = d.long_term || {}, rm = d.relative_market || {};
    var dir = av.direction || lt.direction || 'unclear';
    var tone = av.tone || lt.stance || ST_DIR[dir] || '中性';
    var short = av.short || {}, mid = av.mid || {};
    var prefer = (rm.preferred_markets || []).map(function (x) {
      return esc(x.name || '') + (x.median_pct === null || x.median_pct === undefined ? '' : ' ' + esc(pct(x.median_pct)));
    }).join('、') || '—';
    var html =
      '<div class="st-ai-block" style="margin-bottom:8px"><div class="lb">相对占优市场</div><div class="tx">' +
      '<span class="tag line">' + esc(rm.relative_view || '中性') + '</span> ' + prefer +
      (rm.basis ? '<div style="font-size:11px;color:var(--ink3);margin-top:4px">' + esc(rm.basis) + '</div>' : '') +
      '</div></div>' +
      '<div class="st-ai-block" style="margin-bottom:8px"><div class="lb">综合基调</div><div class="tx">' +
      '<span class="tag ' + (dir === 'bullish' ? 'up' : (dir === 'bearish' ? 'down' : 'line')) + '">' + esc(ST_DIR[dir] || '不明确') + '</span> ' +
      '<span style="font-size:11px;color:var(--ink3);margin-left:4px">' + esc(tone) + '</span></div></div>' +
      '<div class="olgrid">' +
      '<div class="st-ai-block"><div class="lb">' + esc(short.title || '短期研判 · 1–3 日') + '</div><div class="tx">' + esc(short.text || '暂无') + '</div></div>' +
      '<div class="st-ai-block"><div class="lb">' + esc(mid.title || '中长期研判 · 1–6 月') + '</div><div class="tx">' + esc(mid.text || '暂无') + '</div></div>' +
      '</div>' +
      '<div class="st-ai-block" style="margin-top:8px"><div class="lb">主要风险</div><ul class="st-ai-list">' +
      (av.risks || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
      '<div class="st-ai-block" style="margin-top:8px"><div class="lb">观察点</div><ul class="st-ai-list">' +
      (av.watch || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
      '<div class="st-ai-note">' + esc(av.reason || (d.available ? 'DeepSeek 基于输入数据生成。' : 'AI 暂不可用，已展示本地规则研判。')) +
      '<br>仅供信息参考，不构成投资建议；不使用具体点位或仓位比例。</div>';
    if ($('stSignal')) $('stSignal').innerHTML = html;
    if ($('dlStockSignal')) $('dlStockSignal').innerHTML = html;
  }

  function refreshStocksAll() {
    loadState();
    loadStocks(true);
    loadStockChart(true);
    loadStockInsight(true);
  }
  window.refreshStocksAll = refreshStocksAll;

  function stockFetch(action, sendMail) {
    var st1 = $('stFetchSt'), st2 = $('dlStockFetchSt');
    function status(t) { if (st1) st1.textContent = t; if (st2) st2.textContent = t; }
    status('正在处理…');
    var label = { refresh: '刷新报价', news: '获取股市资讯', insight: '重新研判',
                  all: '一键获取并研判', daily: '生成每日股市' }[action] || action;
    toast(label + ' 进行中，约需 10–60 秒');
    api('/api/stocks/fetch', 'POST', { action: action, send_mail: !!sendMail }).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { status('失败：' + (d.message || '未知错误')); toast('失败：' + (d.message || '未知错误')); return; }
      var bits = [];
      if (d.stock_news) bits.push('资讯入库 ' + (d.stock_news.stored || 0) + ' 条');
      if (d.insight) bits.push('研判' + (d.insight.available ? '完成' : '回退本地规则'));
      if (d.daily) bits.push('文档' + (d.daily.ok ? '已生成' : '生成失败') + (d.daily.items !== undefined ? '（' + d.daily.items + ' 条）' : ''));
      status(bits.join(' · ') || '完成');
      toast(label + '完成' + (bits.length ? '：' + bits.join('，') : ''));
      loadStocks(action !== 'news'); loadStockChart(action === 'refresh' || action === 'all');
      loadStockInsight(action === 'insight' || action === 'all');
      loadState();
      if (DK === 'stock') loadDaily();
    }).catch(function (e) { status('失败：' + e); toast('请求失败：' + e); });
  }
  window.stockFetch = stockFetch;

  function startStockPoll() {
    if (ST.timer) return;
    ST.timer = setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      if (!document.querySelector('#page-stocks.active')) { stopStockPoll(); return; }
      loadStocks();
    }, 120000);
  }

  function stopStockPoll() {
    if (ST.timer) { clearInterval(ST.timer); ST.timer = null; }
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      stopStockPoll();
      return;
    }
    if (document.querySelector('#page-stocks.active')) {
      loadStocks();
      startStockPoll();
    }
  });

  /* ---------------- 手动获取 / 报告 ---------------- */
  function quickFetch(action, sendMail) {
    toast('正在执行：' + action + ' …');
    api('/api/fetch', 'POST', { action: action, send_mail: !!sendMail }).then(function (r) {
      var d = r.data || {};
      if (d.throttled) { toast(d.message); return; }
      if (!d.ok) { toast('失败：' + (d.message || '未知错误')); loadState(); return; }
      var extra = d.delivery ? ('；邮件：' + (d.delivery.ok ? '已投递' : (d.delivery.message || '未发送'))) : '';
      toast('完成 · ' + fmtBj(d.finished_at) + ' · 价格 ' + ((d.snapshot && d.snapshot.prices) || []).length +
        ' 项 / 新闻 ' + ((d.news && d.news.news) || []).length + ' 条' + extra);
      var st = action + ' · ' + fmtBj(d.finished_at) + ' · ' +
        ((d.ai && d.ai.available) ? 'AI 研判完成' : 'AI 研判未启用/不可用');
      if ($('ovFetchSt')) $('ovFetchSt').textContent = st;
      if ($('inFetchSt')) $('inFetchSt').textContent = st;
      if ($('dlGoldFetchSt')) $('dlGoldFetchSt').textContent = st;
      loadState();
      if (DK === 'brief') loadDaily();
    }).catch(function (e) { toast('请求失败：' + e); });
  }
  window.quickFetch = quickFetch;

  function openReport(id) {
    api('/api/report?id=' + id).then(function (r) {
      reportCache = r.data; reportMode = 'html'; switchReport('html');
      $('reportModal').className = 'modal-mask show';
    });
  }
  window.openReport = openReport;
  function switchReport(mode) {
    reportMode = mode;
    if (!reportCache) return;
    $('reportBody').innerHTML = mode === 'html' ?
      '<iframe sandbox="" srcdoc="' + esc(reportCache.html || '') + '"></iframe>' :
      '<pre>' + esc(reportCache.text_body || '') + '</pre>';
  }
  window.switchReport = switchReport;
  function closeReport() { $('reportModal').className = 'modal-mask'; }
  window.closeReport = closeReport;

  /* ---------------- 时段新闻研判（FR-16） ---------------- */
  function fmtDate(d) {
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function setHistoryPreset(p, init) {
    var btns = document.querySelectorAll('#hiPresets .preset');
    for (var i = 0; i < btns.length; i++)
      btns[i].className = 'preset' + (btns[i].getAttribute('data-preset') === p ? ' on' : '');
    var today = new Date(), s = new Date(today);
    if (p === '3m') s.setMonth(s.getMonth() - 3);
    else if (p === '1y') s.setFullYear(s.getFullYear() - 1);
    else if (p === '6m') s.setMonth(s.getMonth() - 6);
    if (p === 'custom') {
      if (!$('hiStart').value) $('hiStart').value = fmtDate(new Date(today.getFullYear(), 0, 1));
      if (!$('hiEnd').value) $('hiEnd').value = fmtDate(today);
    } else {
      $('hiStart').value = fmtDate(s);
      $('hiEnd').value = fmtDate(today);
    }
    $('hiStart').disabled = p !== 'custom';
    $('hiEnd').disabled = p !== 'custom';
    historyPreset = p;
    if (!init) historyTouched = true;
    $('hiStatus').textContent = '已选择：' + (p === 'custom' ? '自定义日期' : ($('hiStart').value + ' ~ ' + $('hiEnd').value)) + '；点「开始采集并 AI 研判」执行。';
  }
  window.setHistoryPreset = setHistoryPreset;

  function runHistory() {
    var btn = $('hiRunBtn');
    if (btn.disabled) return;
    if (!$('hiStart').value || !$('hiEnd').value) { toast('请先填写起止日期'); return; }
    var body = {
      preset: historyPreset, start: $('hiStart').value, end: $('hiEnd').value,
      horizon: $('hiHorizon').value,
      max_items: parseInt($('hiMaxItems').value, 10) || 60,
      send_mail: $('hiSendMail').checked
    };
    btn.disabled = true;
    $('hiStatus').textContent = '正在采集区间新闻并调用 AI（外部档案源不可达时最多约 15 秒）…';
    api('/api/history/analyze', 'POST', body).then(function (r) {
      btn.disabled = false;
      var d = r.data || {};
      if (!d.ok) {
        $('hiStatus').textContent = '未执行：' + (d.message || '未知错误');
        toast(d.message || '执行失败');
        return;
      }
      renderHistory(d);
      var mail = d.delivery ? ('；邮件：' + (d.delivery.ok ? '已投递' : (d.delivery.message || '未发送'))) : '';
      $('hiStatus').textContent = '完成 · ' + fmtBj(d.finished_at) + ' · 报告 #' +
        ((d.report || {}).id || '—') + ' · 样本 ' + ((d.collection || {}).total || 0) + ' 条' + mail;
      toast('时段研判完成 · 样本 ' + ((d.collection || {}).total || 0) + ' 条');
      loadState(); loadHistoryRuns();
    }).catch(function (e) {
      btn.disabled = false;
      $('hiStatus').textContent = '请求失败：' + e;
      toast('请求失败：' + e);
    });
  }
  window.runHistory = runHistory;

  function barHtml(label, count, max, gold) {
    var w = max > 0 ? Math.max(3, Math.round(count / max * 100)) : 0;
    return '<div class="barrow"><span class="lb" title="' + esc(label) + '">' + esc(label) + '</span>' +
      '<span class="bartrack"><span class="barfill' + (gold ? ' gold' : '') + '" style="width:' + w + '%"></span></span>' +
      '<span class="vl">' + esc(count) + '</span></div>';
  }
  function renderHistory(d) {
    var col = d.collection || {}, rng = d.range || {}, an = d.analysis || {}, res = an.result || {};
    $('hiCount').textContent = (col.total || 0) + ' 条 · ' + (rng.start || '—') + ' ~ ' + (rng.end || '—');
    var src = col.sources || {}, keys = Object.keys(src);
    $('hiSources').innerHTML = keys.length ? keys.map(function (k) {
      var good = String(src[k]).indexOf('ok') === 0;
      return '<div class="srcrow"><span class="sid">' + esc(k) + '</span><span class="sv">' +
        '<span class="tag ' + (good ? 'down' : 'gold') + '">' + (good ? '可用' : '不可用') + '</span> ' +
        esc(src[k]) + '</span></div>';
    }).join('') : '<div class="empty">无数据源</div>';
    var ts = col.topic_stats || [], tmax = ts.length ? ts[0].count : 0;
    $('hiTopics').innerHTML = '<div class="ch"><h3>主题分布</h3></div>' +
      (ts.length ? ts.map(function (t) { return barHtml(t.label || t.topic, t.count, tmax, true); }).join('') :
        '<div class="hint">无样本</div>');
    var ms = col.monthly || [], mmax = 0;
    ms.forEach(function (m) { if (m.count > mmax) mmax = m.count; });
    $('hiMonthly').innerHTML = '<div class="ch"><h3>月度分布</h3></div>' +
      (ms.length ? ms.map(function (m) { return barHtml(m.month, m.count, mmax, false); }).join('') :
        '<div class="hint">无样本</div>');
    $('hiCoverage').textContent = '覆盖说明：' + (col.coverage_note || '—');

    var dir = res.direction || 'unclear';
    $('hiModel').textContent = (res.model || '—') + ' ｜ Prompt ' + (res.prompt_version || '—');
    var themes = (res.key_themes || []).map(function (t) {
      return '<li><span class="tone ' + esc(t.stance) + '">' + esc(STANCE_CN[t.stance] || '混合') + '</span>' +
        '<b>' + esc(t.theme) + '</b>：' + esc(t.note) + ' <span style="color:#8490A3">依据 ' + esc(t.evidence_ref || '—') + '</span></li>';
    }).join('');
    var timeline = (res.timeline || []).map(function (t) {
      return '<li><span class="tone ' + esc(t.tone) + '">' + esc(STANCE_CN[t.tone] || '不明确') + '</span>' +
        esc(t.month) + '：' + esc(t.note) + '</li>';
    }).join('');
    $('hiResult').innerHTML = '<div class="sigbox">' +
      '<div class="hibig ' + (dir === 'bullish' ? 'up' : dir === 'bearish' ? 'down' : '') + '">' +
      esc(HIDIR[dir] || '信号不明确') + ' <span class="hidir">置信度 ' +
      esc(CNF[res.confidence] || '低') + ' ｜ ' + esc(HORIZON_CN[res.forward_horizon] || '—') + '</span></div>' +
      '<div class="note">' + esc(res.summary_cn || '') + '</div>' +
      (res._fallback ? '<div class="warn mt">AI 研判暂不可用／数据不足，按规则不输出方向结论：' + esc(an.reason || '') + '</div>' : '') +
      '<div class="kv"><b>置信度依据</b><span>' + esc(res.confidence_reason || '—') + '</span></div>' +
      '<div class="kv"><b>关键主题</b><span><ul class="dlist">' + (themes || '<li>本次未列出可追溯主题</li>') + '</ul></span></div>' +
      '<div class="kv"><b>月度节奏</b><span><ul class="dlist">' + (timeline || '<li>样本不足，未生成月度节奏</li>') + '</ul></span></div>' +
      '<div class="kv"><b>反向情形</b><span style="color:#B45309">' + esc(res.counter_case || '—') + '</span></div>' +
      '<div class="kv"><b>关注</b><span>' + esc((res.watch_points || []).join('；') || '—') + '</span></div>' +
      '<div class="kv"><b>数据缺口</b><span>' + esc((res.data_gaps || []).join('；') || '无') + '</span></div>' +
      '<div class="hint mt">' + esc(res.disclaimer || d.disclaimer || '') + '</div></div>';
    $('hiNewsCount').textContent = '共 ' + (col.total || 0) + ' 条 · 展示最新 12 条';
    var news = (col.news || []).slice(0, 12);
    $('hiNews').innerHTML = news.length ? news.map(function (n) {
      return '<div class="nitem"><a href="' + esc(n.url || '#') + '" target="_blank" rel="noopener">' + esc(n.title) + '</a>' +
        '<div class="m">' + esc(n.date || '—') + ' ｜ ' + esc(n.source || '—') + ' ｜ ' + esc(n.topic || '—') + ' ｜ ' + esc(n.origin || '') + '</div>' +
        (n.summary ? '<div class="s">' + esc(n.summary) + '</div>' : '') + '</div>';
    }).join('') : '<div class="empty">该区间未采集到新闻，请检查数据源状态或缩短/调整日期范围</div>';
  }

  function loadHistoryRuns() {
    return api('/api/history/runs').then(function (r) {
      var runs = (r.data || {}).runs || [];
      $('hiRuns').innerHTML = runs.length ? runs.map(function (x) {
        return '<div class="row"><div><div class="t">' + esc(x.start_date) + ' ~ ' + esc(x.end_date) +
          ' · ' + esc(HIDIR[x.direction] || '信号不明确') + '</div><div class="d">' + esc(fmtTs(x.created_at)) +
          ' ｜ 样本 ' + esc(x.news_count) + ' 条 ｜ ' + (x.ai_available ? 'AI 研判完成' : 'AI 不可用/数据不足') +
          ' ｜ 邮件 ' + (x.delivered ? '已发送' : '未发送') + '</div></div><div class="r">' +
          (x.report_id ? '<button class="btn sm" onclick="openReport(' + x.report_id + ')">预览报告</button>' : '') +
          '</div></div>';
      }).join('') : '<div class="empty">尚无记录</div>';
    }).catch(function () { });
  }
  window.loadHistoryRuns = loadHistoryRuns;

  /* ---------------- 退出本端程序 ---------------- */
  function quitApp() {
    /* 官方页作为子窗口时，原生 confirm() 会变成挂在主窗口上的模态框，容易被官方页遮住而像是“卡死”。
       这里直接退出，不再弹原生确认框。 */
    var done = function () { $('exitMask').className = 'exitmask show'; };
    api('/api/window', 'POST', { action: 'quit' }).then(function (r) {
      if (!r.data || !r.data.ok) {
        api('/api/shutdown', 'POST', {}).then(done, done);
      } else done();
    }).catch(function () { api('/api/shutdown', 'POST', {}).then(done, done); });
  }
  window.quitApp = quitApp;

  /* ---------------- 自检 ---------------- */
  function runSelfcheck(target) {
    toast('正在检测外部依赖…');
    api('/api/selfcheck', 'GET').then(function (r) {
      var d = r.data || {}, html = '<div class="hint mb">检测时间 ' + esc(fmtTs(d.checked_at)) +
        ' ｜ 通过 ' + esc(d.passed) + '/' + esc(d.total) + ' ｜ ' + esc(d.note || '') + '</div>';
      html += (d.items || []).map(function (x) {
        return '<div class="row"><div><div class="t">' + esc(x.category) + ' · ' + esc(x.name) + '</div>' +
          '<div class="d">' + esc(x.detail) + '</div></div><div class="r"><span class="tag ' +
          (x.ok ? 'down' : 'gold') + '">' + (x.ok ? '正常' : '未通过/未配置') + '</span></div></div>';
      }).join('');
      $('setSelfcheck').innerHTML = html;
      toast('自检完成：' + d.passed + '/' + d.total + ' 项通过');
    });
  }
  window.runSelfcheck = runSelfcheck;

  /* ---------------- 配置 ---------------- */
  var CONFIG_MODAL_IDS = { smtp: 'smtpConfigModal', ds: 'dsConfigModal', ha: 'haConfigModal' };
  var configModalFocus = null;
  function openConfigModal(kind) {
    var id = CONFIG_MODAL_IDS[kind] || kind;
    var m = $(id); if (!m) return;
    configModalFocus = document.activeElement;
    Object.keys(CONFIG_MODAL_IDS).forEach(function (k) {
      var other = $(CONFIG_MODAL_IDS[k]); if (other) other.classList.remove('show');
    });
    m.classList.add('show');
    document.body.classList.add('config-settings-open');
    setTimeout(function () {
      var first = m.querySelector('input:not([readonly]), select, button');
      if (first) { try { first.focus(); } catch (e) {} }
    }, 60);
  }
  window.openConfigModal = openConfigModal;
  function closeConfigModal() {
    Object.keys(CONFIG_MODAL_IDS).forEach(function (k) {
      var m = $(CONFIG_MODAL_IDS[k]); if (m) m.classList.remove('show');
    });
    document.body.classList.remove('config-settings-open');
    if (configModalFocus && typeof configModalFocus.focus === 'function') {
      try { configModalFocus.focus(); } catch (e) {}
    }
    configModalFocus = null;
  }
  window.closeConfigModal = closeConfigModal;
  function saveConfigClose() {
    saveConfig().then(function (good) { if (good) closeConfigModal(); });
  }
  window.saveConfigClose = saveConfigClose;
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && document.body.classList.contains('config-settings-open')) {
      e.preventDefault();
      closeConfigModal();
    }
  });

  function shortModel(v) { return String(v || '—').replace(/^deepseek-/, ''); }
  function fmtWan(n) {
    n = Number(n) || 0;
    return n >= 10000 ? (Math.round(n / 1000) / 10) + ' 万' : String(n);
  }
  function updateConfigSummaries(c) {
    var s = c.smtp || {}, d = c.deepseek || {}, ha = c.history_analysis || {};
    var preset = { '3m': '近 3 个月', '6m': '近半年', '1y': '近一年', 'custom': '自定义' }[ha.default_preset] || '近半年';
    var horizon = { '1-4w': '未来 2–4 周', '1-3m': '未来 1–3 个月', '3-6m': '未来 3–6 个月' }[ha.forward_horizon] || '未来 1–3 个月';
    var toCount = (s.to || []).length;
    var smtpMail = s.user ? '发件 ' + s.user : '发件未设置';
    var smtpTo = toCount ? '收件 ' + toCount + ' 个' : '收件未设置';
    var modelLine = '模型 ' + shortModel(d.model_flash) + ' / ' + shortModel(d.model_pro);
    var budgetLine = '每日 ' + (d.max_calls_per_day || 40) + ' 次 · ' + fmtWan(d.daily_token_budget || 200000) + ' tokens';
    var sampleLine = '样本 ' + (ha.max_items || 60) + ' / AI ' + (ha.max_ai_items || 40);
    var haDefault = '默认 ' + preset;
    ['smtpState', 'smtpModalState'].forEach(function (id) {
      var el = $(id); if (el) el.textContent = s.enabled ? '已启用' : '未启用';
    });
    ['smtpMailSummary', 'smtpModalMail'].forEach(function (id) {
      var el = $(id); if (el) el.textContent = smtpMail;
    });
    ['smtpToSummary', 'smtpModalTo'].forEach(function (id) {
      var el = $(id); if (el) el.textContent = smtpTo;
    });
    ['dsState', 'dsModalState'].forEach(function (id) {
      var el = $(id); if (el) el.textContent = d.api_key_set ? '已配置 Key' : '未配置 Key';
    });
    ['dsModelSummary', 'dsModalModel'].forEach(function (id) {
      var el = $(id); if (el) el.textContent = modelLine;
    });
    ['dsBudgetSummary', 'dsModalBudget'].forEach(function (id) {
      var el = $(id); if (el) el.textContent = budgetLine;
    });
    ['haState', 'haModalState'].forEach(function (id) {
      var el = $(id); if (el) el.textContent = haDefault;
    });
    ['haState2', 'haModalHorizon'].forEach(function (id) {
      var el = $(id); if (el) el.textContent = '观察 ' + horizon;
    });
    ['haState3', 'haModalSample'].forEach(function (id) {
      var el = $(id); if (el) el.textContent = sampleLine;
    });
  }

  function loadConfig() {
    return api('/api/config').then(function (r) {
      C = r.data;
      var s = C.smtp || {}, d = C.deepseek || {}, sch = C.push_schedule || {}, mf = C.manual_fetch || {};
      var kb = C.knowledge || {};
      $('f_kb_file_mb').value = kb.file_mb || 200;
      $('f_kb_folder_gb').value = kb.folder_gb || 10;
      $('f_kb_folder_files').value = kb.folder_files || 10000;
      setSw('f_smtp_enabled', s.enabled);
      $('f_smtp_host').value = s.host || ''; $('f_smtp_port').value = s.port || 465;
      $('f_smtp_security').value = s.security || 'ssl_tls'; $('f_smtp_user').value = s.user || '';
      $('f_smtp_credential').value = '';
      $('f_smtp_credential').placeholder = s.credential_set ? '已录入 ' + s.credential + '（留空保持原值）' : '尚未录入';
      $('f_smtp_from_name').value = s.from_name || '';
      $('f_smtp_to').value = (s.to || []).join(', '); $('f_smtp_cc').value = (s.cc || []).join(', ');
      $('f_smtp_max_mails_per_day').value = s.max_mails_per_day || 12;
      $('f_smtp_timeout_seconds').value = s.timeout_seconds || 20;
      $('f_smtp_retry_times').value = s.retry_times || 3;
      setSw('f_smtp_html_and_text', s.html_and_text !== false);
      $('smtpState').textContent = s.enabled ? '已启用' : '未启用';
      $('smtpTip').textContent = '授权码仅存本端安全存储（' + (C.secure_backend || '') + '），界面默认掩码；不入库、不入日志、不入邮件、不外传。';

      $('f_ds_api_key').value = '';
      $('f_ds_api_key').placeholder = d.api_key_set ? '已录入 ' + d.api_key + '（留空保持原值）' : '尚未录入';
      $('f_ds_base_url').value = d.base_url || ''; $('f_ds_model_flash').value = d.model_flash || '';
      $('f_ds_model_pro').value = d.model_pro || ''; $('f_ds_max_tokens').value = d.max_tokens || 1200;
      $('f_ds_timeout_seconds').value = d.timeout_seconds || 60; $('f_ds_retry_times').value = d.retry_times || 2;
      $('f_ds_max_calls_per_day').value = d.max_calls_per_day || 40;
      $('f_ds_reserved_calls').value = d.reserved_calls_for_daily || 0;
      $('f_ds_daily_token_budget').value = d.daily_token_budget || 200000;
      $('f_ds_reserved_tokens').value = d.reserved_tokens_for_daily || 0;
      $('f_ds_prompt_version').value = d.prompt_version || '';
      setSw('f_ds_json_output', d.json_output !== false);
      $('dsState').textContent = d.api_key_set ? '已配置 Key' : '未配置 Key';

      $('f_q_start').value = (sch.quiet_hours || {}).start || '23:00';
      $('f_q_end').value = (sch.quiet_hours || {}).end || '07:00';
      $('f_max_event').value = sch.max_event_mails_per_day || 4;
      setSw('f_skip_closed', sch.skip_on_market_closed !== false);
      $('f_mf_interval').value = mf.min_interval_seconds || 60;
      $('f_mf_cache').value = mf.snapshot_cache_seconds || 300;
      setSw('f_mf_budget', mf.count_toward_daily_budget !== false);
      renderSlots(sch.slots || []);
      var ha = C.history_analysis || {};
      $('f_ha_alpha_key').value = '';
      $('f_ha_alpha_key').placeholder = ha.alpha_vantage_api_key_set ?
        '已录入 ' + ha.alpha_vantage_api_key + '（留空保持原值）' : '尚未录入（可选）';
      $('f_ha_preset').value = ha.default_preset || '6m';
      $('f_ha_horizon').value = ha.forward_horizon || '1-3m';
      $('f_ha_max_items').value = ha.max_items || 60;
      $('f_ha_max_ai').value = ha.max_ai_items || 40;
      $('f_ha_min_news').value = ha.min_news_for_direction || 8;
      $('f_ha_timeout').value = ha.per_source_timeout_seconds || 10;
      $('f_ha_deadline').value = ha.total_deadline_seconds || 22;
      $('f_ha_interval').value = (ha.min_interval_seconds === 0 ? 0 : (ha.min_interval_seconds || 20));
      setSw('f_ha_send_mail', !!ha.send_mail_by_default);
      renderHaSources(ha.sources || []);
      $('hiHorizon').value = ha.forward_horizon || '1-3m';
      $('hiMaxItems').value = ha.max_items || 60;
      $('hiSendMail').checked = !!ha.send_mail_by_default;
      if (!historyTouched) setHistoryPreset(ha.default_preset || '6m', true);
      $('setVer').textContent = '本端配置 v' + C.config_version;
      updateConfigSummaries(C);
      var sb = $('setSecBackend'); if (sb) sb.textContent = (C.secure_backend || '—') + ' ｜ 密钥只落本端';
      // 开机自启动：真实状态来自注册表 Run 项
      var as = C.autostart_status || {};
      setSw('f_autostart', !!as.enabled);
      $('asState').textContent = !as.supported ? '不支持' : (as.enabled ? (as.stale ? '已开启 · 路径待更新' : '已开启') : '未开启');
      $('asPath').textContent = as.command || (as.frozen ? '当前为打包版，可直接开启' : '当前为源码运行，将注册 pythonw + run.py');
      $('asTip').textContent = as.message || '开关只写入 / 删除当前 Windows 用户的启动项（注册表 Run，不需要管理员权限），随时可以在这里关掉。';
      // 每日内容：一套时间与汇总周期（daily_all），三个模块只保留采集范围
      try {
        loadDailyAll(C.daily_all || {}, C.daily || {}, C.brief || {}, C.stock || {}, C.mil || {});
      } catch (e) {
        // 单个区块回填失败不能阻断后面的文档目录、存储与提醒规则回填
        console.warn('每日内容设置回填失败', e);
      }
      $('f_doc_dir').value = C.doc_dir || '';
      var st = C.storage || {};
      $('f_keep_body_days').value = st.keep_body_days === undefined ? 365 : st.keep_body_days;
      $('f_keep_cache_days').value = st.keep_cache_days === undefined ? 180 : st.keep_cache_days;
      $('f_backup_keep').value = st.backup_keep === undefined ? 10 : st.backup_keep;
      loadSyncStatus();
      // 首次配置向导：只在第一次打开、且 SMTP 还没配好时自动弹一次
      if (!setupChecked) {
        setupChecked = true;
        if (!(C.setup || {}).done && !(s.enabled && (s.to || []).length)) setTimeout(openSetup, 800);
      }
    });
  }
  window.loadConfig = loadConfig;

  function renderHaSources(list) {
    $('haSourceList').innerHTML = (list || []).map(function (s, i) {
      return '<div class="row"><div><div class="t">' + esc(s.name || s.id) + '</div>' +
        '<div class="d">' + esc(s.id) + ' ｜ ' + esc(s.kind || '') + '</div></div>' +
        '<div class="r"><button class="sw' + (s.enabled ? ' on' : '') + '" data-ha="' + i +
        '" onclick="tog(this)"><i></i></button></div></div>';
    }).join('') || '<div class="empty">未配置数据源</div>';
  }
  function collectHistoryConfig() {
    var ha = (C && C.history_analysis) ? JSON.parse(JSON.stringify(C.history_analysis)) : { sources: [] };
    ha.default_preset = $('f_ha_preset').value;
    ha.forward_horizon = $('f_ha_horizon').value;
    ha.max_items = parseInt($('f_ha_max_items').value, 10) || 60;
    ha.max_ai_items = parseInt($('f_ha_max_ai').value, 10) || 40;
    ha.min_news_for_direction = parseInt($('f_ha_min_news').value, 10) || 8;
    ha.per_source_timeout_seconds = parseInt($('f_ha_timeout').value, 10) || 6;
    ha.total_deadline_seconds = parseInt($('f_ha_deadline').value, 10) || 12;
    var iv = parseInt($('f_ha_interval').value, 10);
    ha.min_interval_seconds = isNaN(iv) ? 20 : iv;
    ha.send_mail_by_default = isOn('f_ha_send_mail');
    ha.alpha_vantage_api_key = $('f_ha_alpha_key').value || '__KEEP_EXISTING__';
    var sws = document.querySelectorAll('#haSourceList .sw');
    for (var i = 0; i < sws.length; i++) {
      var idx = parseInt(sws[i].getAttribute('data-ha'), 10);
      if (ha.sources[idx]) ha.sources[idx].enabled = sws[i].className.indexOf('on') >= 0;
    }
    return ha;
  }

  function renderSlots(slots) {
    $('slotList').innerHTML = slots.length ? slots.map(function (s) {
      return '<div class="slot"><input class="time" value="' + esc(s.time) + '" onchange="editSlot(\'' + esc(s.id) + '\',\'time\',this.value)">' +
        '<select onchange="editSlot(\'' + esc(s.id) + '\',\'type\',this.value)">' +
        '<option value="daily_summary"' + (s.type === 'daily_summary' ? ' selected' : '') + '>每日总结</option>' +
        '<option value="flash"' + (s.type === 'flash' ? ' selected' : '') + '>实时快报</option>' +
        '<option value="both"' + (s.type === 'both' ? ' selected' : '') + '>两者</option></select>' +
        '<button class="sw' + (s.enabled ? ' on' : '') + '" onclick="toggleSlot(\'' + esc(s.id) + '\',this)"><i></i></button>' +
        '<span class="nt">' + esc((s.channels || []).join('+')) + ' ' + esc(s.note || '') + '</span>' +
        '<button class="mini del" onclick="delSlot(\'' + esc(s.id) + '\')">删除</button></div>';
    }).join('') : '<div class="empty">时点列表为空，仅保留事件级告警</div>';
  }
  function addSlot() {
    api('/api/schedule', 'POST', { op: 'add', time: '07:15', type: 'flash', channels: ['mail'] })
      .then(afterSlot);
  }
  window.addSlot = addSlot;
  function editSlot(id, field, v) { api('/api/schedule', 'POST', { op: 'update', id: id, [field]: v }).then(afterSlot); }
  window.editSlot = editSlot;
  function toggleSlot(id, el) { api('/api/schedule', 'POST', { op: 'toggle', id: id }).then(afterSlot); }
  window.toggleSlot = toggleSlot;
  function delSlot(id) { api('/api/schedule', 'POST', { op: 'del', id: id }).then(afterSlot); }
  window.delSlot = delSlot;
  function clearSlots() { if (confirm('确认清空本端全部推送时点？')) api('/api/schedule', 'POST', { op: 'clear' }).then(afterSlot); }
  window.clearSlots = clearSlots;
  function afterSlot(r) {
    if (!ok(r)) {
      toast('失败：' + ((r.data || {}).message || '未知错误'));
      loadConfig();   // 后端拒绝时立刻用真实配置回填，避免输入框停在非法值上
      return;
    }
    toast((r.data || {}).message || '已更新'); loadConfig(); loadState();
  }

  function collectConfig() {
    var split = function (v) { return String(v || '').split(/[,，;；\s]+/).map(function (x) { return x.trim(); }).filter(Boolean); };
    return {
      smtp: {
        enabled: isOn('f_smtp_enabled'), host: $('f_smtp_host').value.trim(),
        port: parseInt($('f_smtp_port').value, 10), security: $('f_smtp_security').value,
        user: $('f_smtp_user').value.trim(), credential: $('f_smtp_credential').value || '__KEEP_EXISTING__',
        from_name: $('f_smtp_from_name').value.trim(), to: split($('f_smtp_to').value),
        cc: split($('f_smtp_cc').value), max_mails_per_day: parseInt($('f_smtp_max_mails_per_day').value, 10),
        timeout_seconds: parseInt($('f_smtp_timeout_seconds').value, 10),
        retry_times: parseInt($('f_smtp_retry_times').value, 10),
        html_and_text: isOn('f_smtp_html_and_text')
      },
      knowledge: {
        file_mb: parseInt($('f_kb_file_mb').value, 10) || 200,
        folder_gb: parseInt($('f_kb_folder_gb').value, 10) || 10,
        folder_files: parseInt($('f_kb_folder_files').value, 10) || 10000
      },
      deepseek: {
        api_key: $('f_ds_api_key').value || '__KEEP_EXISTING__',
        base_url: $('f_ds_base_url').value.trim(), model_flash: $('f_ds_model_flash').value.trim(),
        model_pro: $('f_ds_model_pro').value.trim(), max_tokens: parseInt($('f_ds_max_tokens').value, 10),
        timeout_seconds: parseInt($('f_ds_timeout_seconds').value, 10),
        retry_times: parseInt($('f_ds_retry_times').value, 10),
        max_calls_per_day: parseInt($('f_ds_max_calls_per_day').value, 10),
        reserved_calls_for_daily: parseInt($('f_ds_reserved_calls').value, 10) || 0,
        daily_token_budget: parseInt($('f_ds_daily_token_budget').value, 10),
        reserved_tokens_for_daily: parseInt($('f_ds_reserved_tokens').value, 10) || 0,
        json_output: isOn('f_ds_json_output')
      },
      history_analysis: collectHistoryConfig()
    };
  }
  function saveConfig(silent) {
    return api('/api/config', 'POST', { config: collectConfig(), summary: '设置页保存' }).then(function (r) {
      if (!ok(r)) { toast('保存失败：' + ((r.data || {}).message || '未知错误')); return false; }
      if (!silent) toast('本端配置已保存（v' + r.data.config_version + '）');
      loadConfig(); loadState(); return true;
    });
  }
  window.saveConfig = saveConfig;
  function testSmtp() {
    saveConfig(true).then(function (good) {
      if (!good) return;
      toast('正在测试 SMTP 连接…');
      api('/api/test/smtp', 'POST', {}).then(function (r) {
        toast((r.data.ok ? '✓ ' : '✗ ') + r.data.message + (r.data.server_reply ? ' (' + r.data.server_reply + ')' : ''));
      });
    });
  }
  window.testSmtp = testSmtp;
  function testMail() {
    saveConfig(true).then(function (good) {
      if (!good) return;
      toast('正在发送测试邮件…');
      api('/api/test/mail', 'POST', {}).then(function (r) {
        toast((r.data.ok ? '✓ ' : '✗ ') + (r.data.message || ''));
        loadState();
      });
    });
  }
  window.testMail = testMail;
  function testDeepseek() {
    saveConfig(true).then(function (good) {
      if (!good) return;
      toast('正在测试 DeepSeek 连接（会产生极小额调用）…');
      api('/api/test/deepseek', 'POST', {}).then(function (r) {
        toast((r.data.ok ? '✓ ' : '✗ ') + (r.data.message || '') +
          (r.data.latency_ms ? ' · ' + r.data.latency_ms + 'ms' : ''));
        loadState();
      });
    });
  }
  window.testDeepseek = testDeepseek;
  function rollbackConfig() {
    if (!confirm('恢复本端上一版本配置？')) return;
    api('/api/config/rollback', 'POST', {}).then(function (r) {
      toast(ok(r) ? '已恢复上一版本（v' + r.data.config_version + '）' : '失败：' + r.data.message);
      loadConfig(); loadState();
    });
  }
  window.rollbackConfig = rollbackConfig;
  function saveScheduleSettings() {
    var sch = (C && C.push_schedule) ? JSON.parse(JSON.stringify(C.push_schedule)) : { slots: [] };
    sch.quiet_hours = { start: $('f_q_start').value.trim(), end: $('f_q_end').value.trim(),
                        allow_major_events: (sch.quiet_hours || {}).allow_major_events !== false };
    sch.max_event_mails_per_day = parseInt($('f_max_event').value, 10);
    sch.skip_on_market_closed = isOn('f_skip_closed');
    var mf = { min_interval_seconds: parseInt($('f_mf_interval').value, 10),
               snapshot_cache_seconds: parseInt($('f_mf_cache').value, 10),
               count_toward_daily_budget: isOn('f_mf_budget'),
               send_mail_by_default: false };
    api('/api/config', 'POST', { config: { push_schedule: sch, manual_fetch: mf }, summary: '时点与策略保存' })
      .then(function (r) {
        toast(ok(r) ? '本端时点与策略已保存，调度器即时重载' : '保存失败：' + (r.data.message || ''));
        loadConfig(); loadState();
      });
  }
  window.saveScheduleSettings = saveScheduleSettings;
  function toggleMaster(el) {
    var v = el.className.indexOf('on') < 0;
    api('/api/master', 'POST', { enabled: v }).then(function (r) {
      if (ok(r)) { toast(v ? '本端定时推送已开启' : '本端定时推送已关闭'); loadState(); }
      else { toast('操作失败'); loadState(); }
    });
  }
  window.toggleMaster = toggleMaster;

  /* ---------------- 持仓 / 交易 / 回测 ---------------- */
  function saveHoldings() {
    api('/api/holdings', 'POST', { grams: $('hdGrams').value, cost_per_gram: $('hdCost').value, note: $('hdNote').value })
      .then(function (r) { toast(ok(r) ? r.data.message : '失败：' + (r.data.message || '')); loadState(); });
  }
  window.saveHoldings = saveHoldings;
  function openTradeConfirm() {
    $('cmType').textContent = $('tdType').value;
    $('cmAmount').textContent = '¥ ' + $('tdAmount').value + '（示例）';
    $('cmInst').textContent = (S ? S.instance_id : '本端') + ' / 本端';
    $('tradeModal').className = 'modal-mask show';
  }
  window.openTradeConfirm = openTradeConfirm;
  function closeTradeConfirm() { $('tradeModal').className = 'modal-mask'; }
  window.closeTradeConfirm = closeTradeConfirm;
  function confirmTrade() {
    api('/api/trade', 'POST', { type: $('tdType').value, amount: $('tdAmount').value }).then(function (r) {
      closeTradeConfirm(); toast(r.data.message || '已完成'); loadState();
    });
  }
  window.confirmTrade = confirmTrade;

  /* ---------------- 无标题栏桌面窗口控制（WebView2 宿主 / Edge --app 回退） ---------------- */
  function initWindowControls() {
    if (document.body.className.indexOf('kind-desktop') < 0) return;
    var host = 'edge';   // webview：顶栏拖动由宿主按物理光标位置移动；edge：裁剪 + 逐帧移动（回退）
    // pywebview 注入的 js_api（拖动）可能晚于本脚本就绪，用到时再取，不缓存
    function wvApi() { return (window.pywebview && window.pywebview.api && window.pywebview.api.drag_start) ? window.pywebview.api : null; }
    var wvDragOn = false, wvDragging = false;
    // 页面测得标题栏高度（CSS px）后交给 Win32 裁剪；窗口未创建好时后端会暂存
    function pushCaption() {
      var cap = Math.round((window.outerHeight || 0) - (window.innerHeight || 0));
      var dpr = window.devicePixelRatio || 1;
      api('/api/window', 'POST', {
        action: 'caption', cap: cap > 0 ? cap : 30, dpr: dpr
      });
    }
    var tries = 0, bound = false;
    // compact-win = 普通窗口形态；最大化时顶栏不再是拖动区，避免把铺满的窗口拖散
    function setCompact(v) { document.body.classList.toggle('compact-win', !!v); }
    function setDrag(on) {
      wvDragOn = !!on && host === 'webview';
      var els = [document.querySelector('.brand'), $('dragFill')];
      for (var i = 0; i < els.length; i++) {
        if (els[i]) els[i].classList.toggle('gdk-drag', wvDragOn);
      }
      if (!wvDragOn && wvDragging) { wvDragging = false; var a0 = wvApi(); if (a0) a0.drag_end(); }
    }
    // 顶栏拖动：页面只上报「开始 / 移动 / 结束」，位置由宿主读取物理光标计算，终点不会偏
    function inDragZone(e) {
      var t = e.target;
      return !!(t && t.closest && t.closest('.brand, #dragFill'));
    }
    document.addEventListener('mousedown', function (e) {
      var a = wvApi();
      if (!wvDragOn || !a || e.button !== 0 || !inDragZone(e)) return;
      wvDragging = true;
      a.drag_start();
      e.preventDefault();
    });
    document.addEventListener('mousemove', function () { if (wvDragging) { var a = wvApi(); if (a) a.drag_move(); } });
    function endDrag() { if (wvDragging) { wvDragging = false; var a = wvApi(); if (a) a.drag_end(); } }
    document.addEventListener('mouseup', endDrag);
    document.addEventListener('mouseleave', endDrag);
    // 最小化后还原：通知宿主检查 WebView2 子窗口是否停在最小化位置（是则触发一次重排），
    // 否则页面会出现「画不出来 / 点哪都没反应」，直到下一次改窗口尺寸
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible' || host !== 'webview') return;
      var a = wvApi(); if (a && a.restored) a.restored();
      setTimeout(syncFromHost, 300);
    });
    function toggleMax() {
      api('/api/window', 'POST', { action: 'maximize' }).then(function (r) {
        if (r.data && r.data.ok) { setCompact(!r.data.maximized); setDrag(!r.data.maximized); }
      });
    }
    function syncFromHost() {
      api('/api/window', 'POST', { action: 'info' }).then(function (r) {
        if (!ok(r)) return;
        var max = !!(r.data || {}).maximized;
        setCompact(!max); setDrag(!max);
      });
    }
    // 窗口是异步创建的，短轮询直到后端能拿到窗口句柄
    function probe() {
      api('/api/window', 'POST', { action: 'info' }).then(function (r) {
        if (!ok(r)) { if (tries++ < 16) setTimeout(probe, 450); return; }
        host = (r.data || {}).host || 'edge';
        var max = !!(r.data || {}).maximized;
        setCompact(host === 'webview' ? !max : !!(r.data || {}).compact);
        if (bound) return;
        bound = true;
        setup();
      }).catch(function () { if (tries++ < 16) setTimeout(probe, 700); });
    }
    function setup() {
      var ctrls = $('winCtrls'); if (ctrls) ctrls.className = 'winctrls show';
      $('winMin').onclick = function () { api('/api/window', 'POST', { action: 'minimize' }); };
      $('winMax').onclick = toggleMax;
      var rt;
      window.addEventListener('resize', function () {
        clearTimeout(rt);
        if (host === 'webview') { rt = setTimeout(syncFromHost, 250); return; }
        rt = setTimeout(function () { api('/api/window', 'POST', { action: 'refresh' }); }, 350);
      });
      var bar = document.querySelector('.topbar');
      if (!bar) return;
      if (host === 'webview') {
        setDrag(document.body.classList.contains('compact-win'));
        // 任务栏还原/最大化等宿主侧变化后同步按钮状态
        setTimeout(syncFromHost, 300);
        bar.addEventListener('dblclick', function (e) {
          if (e.target.closest('button,input,select,a,.winctrls')) return;
          toggleMax();
        });
        return;
      }
      pushCaption();
      // Chromium 启动时会在页面加载后自己再摆一次窗口位置，把裁剪/上移覆盖掉；
      // 页面稳定后再补发几次，保证最终停在无边框形态
      setTimeout(pushCaption, 1000);
      setTimeout(pushCaption, 2600);
      window.addEventListener('load', pushCaption);
      bar.className = 'topbar dragzone';
      var drag = false, lx = 0, ly = 0, busy = false, moved = false;
      // 拖动请求按帧合并：一帧最多发一次，位移累加后一起发，避免每个 mousemove
      // 都打一次 HTTP 造成窗口一顿一顿/闪
      var accX = 0, accY = 0, raf = 0;
      function schedule() {
        if (raf || busy) return;
        raf = requestAnimationFrame(flush);
      }
      function flush() {
        raf = 0;
        if (busy || (!accX && !accY)) return;
        var dx = accX, dy = accY; accX = 0; accY = 0; busy = true;
        api('/api/window', 'POST', { action: 'move', dx: dx, dy: dy })
          .then(function (r) {
            busy = false;
            if (r.data && r.data.restored) { setCompact(true); drag = false; }
            else schedule();
          }, function () { busy = false; schedule(); });
      }
      bar.addEventListener('mousedown', function (e) {
        if (e.target.closest('button,input,select,a,.winctrls')) return;
        drag = true; moved = false;
        // 必须用屏幕坐标：窗口跟着鼠标移动后 clientX 几乎不变，用 client 差值会越拖越慢
        lx = e.screenX; ly = e.screenY;
        accX = 0; accY = 0;
        e.preventDefault();
      });
      document.addEventListener('mousemove', function (e) {
        if (!drag) return;
        var dx = e.screenX - lx, dy = e.screenY - ly;
        // 先累计 4px 再发第一次移动：避免手抖把最大化窗口误还原
        if (!moved) {
          if (Math.abs(dx) + Math.abs(dy) < 4) return;
          moved = true;
        }
        lx = e.screenX; ly = e.screenY;
        if (!dx && !dy) return;
        accX += dx; accY += dy;
        schedule();
      });
      document.addEventListener('mouseup', function () {
        if (accX || accY) flush();
        drag = false;
      });
    }
    probe();
  }

  /* ---------------- 每日新闻 / 每日黄金 / 每日股市 / 每日军事新闻 ---------------- */
  var DK = 'news', DL = null, DLSRC = 'all', DLPATHS = [];
  var DLK = { news: '每日新闻', brief: '每日黄金', stock: '每日股市', mil: '每日军事新闻' };
  var PERIOD_CN = { '1d': '每天', '1w': '每周', '1m': '每月', '6m': '每半年', '1y': '每年', 'custom': '自定义' };
  var PERIOD_ORDER = ['1d', '1w', '1m', '6m', '1y', 'custom'];
  /* 汇总周期是多选：设置页是一组同名复选框，配置里是列表 digest_periods（旧配置的单值 digest_period 兼容读取） */
  function periodBoxes(p) { return document.getElementsByName(p.slice(2) + '_per'); }
  function periodsOf(sec) {
    sec = sec || {};
    if (Array.isArray(sec.digest_periods)) return sec.digest_periods;
    return sec.digest_period ? [sec.digest_period] : ['1m'];
  }
  function setPeriods(p, list) {
    var bs = periodBoxes(p);
    for (var i = 0; i < bs.length; i++) bs[i].checked = list.indexOf(bs[i].value) >= 0;
  }
  function getPeriods(p) {
    var bs = periodBoxes(p), out = [];
    for (var i = 0; i < bs.length; i++) if (bs[i].checked) out.push(bs[i].value);
    return PERIOD_ORDER.filter(function (v) { return out.indexOf(v) >= 0; });
  }
  function periodText(sec) {
    var ps = periodsOf(sec);
    if (!ps.length) return '未勾选（不做周期汇总）';
    return ps.map(function (v) {
      return PERIOD_CN[v] || v; }).join(' + ').replace('自定义', function () {
      return '自定义（每 ' + ((sec && sec.digest_custom_days) || 15) + ' 天）'; });
  }
  var DL_ORDER = ['cctv_news', 'cctv_china', 'cctv_world', 'cctv_society', 'cctv_tech',
                  'mil_81', 'mil_people', 'mil_cctv', 'mil_cctv_intl',
                  'mil_defensenews', 'mil_defenseone', 'mil_militarytimes', 'mil_airforcetimes',
                  'mil_navalnews', 'mil_taskpurpose', 'mil_globaltimes', 'mil_france24', 'mil_un',
                  'mil_reuters', 'mil_ap',
                  'weibo', 'baidu', 'douyin', 'bilibili', 'zhihu', 'toutiao'];

  function loadDailyAll(plan, daily, brief, stock, mil) {
    /* 统一设置：时间 / AI / 合并邮件 / 汇总周期 / 汇总时间 */
    setSw('f_da_enabled', plan.enabled !== false);
    $('f_da_time').value = plan.time || '20:30';
    setSw('f_da_ai', plan.ai_enabled !== false);
    setSw('f_da_mail', !!plan.send_mail);
    $('f_da_catchup').value = plan.catchup_days === undefined ? 2 : plan.catchup_days;
    setPeriods('f_da', periodsOf(plan));
    $('f_da_custom').value = plan.digest_custom_days || 15;
    $('f_da_dtime').value = plan.digest_time || '21:30';
    setSw('f_da_dmail', plan.digest_send_mail !== false);
    /* 各模块只保留采集范围 */
    setSw('f_dn_cctv', daily.cctv_enabled !== false); $('f_dn_cctv_max').value = daily.cctv_max_items || 20;
    setSw('f_dn_hot', daily.hot_enabled !== false); $('f_dn_hot_max').value = daily.hot_max_items || 10;
    setSw('f_dn_hot_body', daily.hot_body_enabled !== false);
    var hs = daily.hot_sources || {};
    ['weibo', 'baidu', 'douyin', 'bilibili', 'zhihu', 'toutiao'].forEach(function (k) {
      $('f_dn_hs_' + k).checked = hs[k] !== false; });
    $('f_bf_max').value = brief.max_items || 40;
    $('f_st_max').value = stock.max_items || 40;
    $('f_mn_max').value = mil.max_items || 60;
  }
  window.loadDailyAll = loadDailyAll;

  function saveDailyAll() {
    var all = { enabled: isOn('f_da_enabled'), time: $('f_da_time').value.trim(),
                ai_enabled: isOn('f_da_ai'), send_mail: isOn('f_da_mail'),
                catchup_days: parseInt($('f_da_catchup').value, 10) || 0,
                digest_periods: getPeriods('f_da'),
                digest_custom_days: parseInt($('f_da_custom').value, 10) || 15,
                digest_time: $('f_da_dtime').value.trim(),
                digest_send_mail: isOn('f_da_dmail') };
    var config = {
      daily_all: all,
      /* 四个模块不再单独发信：邮件统一由 daily_all 合并发送 */
      daily: { cctv_enabled: isOn('f_dn_cctv'), cctv_max_items: parseInt($('f_dn_cctv_max').value, 10) || 20,
               hot_enabled: isOn('f_dn_hot'), hot_max_items: parseInt($('f_dn_hot_max').value, 10) || 10,
               hot_body_enabled: isOn('f_dn_hot_body'),
               hot_sources: { weibo: $('f_dn_hs_weibo').checked, baidu: $('f_dn_hs_baidu').checked,
                              douyin: $('f_dn_hs_douyin').checked, bilibili: $('f_dn_hs_bilibili').checked,
                              zhihu: $('f_dn_hs_zhihu').checked, toutiao: $('f_dn_hs_toutiao').checked },
               send_mail: false, digest_send_mail: false },
      brief: { max_items: parseInt($('f_bf_max').value, 10) || 40, send_mail: false, digest_send_mail: false },
      stock: { max_items: parseInt($('f_st_max').value, 10) || 40, send_mail: false, digest_send_mail: false },
      mil: { max_items: parseInt($('f_mn_max').value, 10) || 60, send_mail: false, digest_send_mail: false },
      doc_dir: $('f_doc_dir').value.trim()
    };
    return api('/api/config', 'POST', { config: config, summary: '每日内容设置保存' }).then(function (r) {
      if (!ok(r)) { toast('保存失败：' + ((r.data || {}).message || '未知错误')); return false; }
      toast('每日内容设置已保存（v' + r.data.config_version + '），调度器即时生效');
      loadConfig(); loadState(); return true;
    });
  }
  window.saveDailyAll = saveDailyAll;

  var DA_POLL = null;
  function renderDaProgress(p) {
    var box = $('daProgress'); if (!box) return;
    if (!p || !p.running) { if (!p || !p.text) { box.style.display = 'none'; return; } }
    box.style.display = 'block';
    var total = p.total || 5, step = p.step || 0;
    var pct = total ? Math.round(step * 100 / total) : 0;
    box.innerHTML = '<b>' + esc(p.text || '进行中') + '</b>' +
      '<div class="bar" style="height:6px;background:#EEF1F6;border-radius:4px;margin:6px 0;overflow:hidden">' +
      '<div style="width:' + pct + '%;height:100%;background:linear-gradient(90deg,#3B82F6,#7FB2FF)"></div></div>' +
      '<span class="hint">' + step + '/' + total + (p.error ? ' · 失败：' + esc(p.error) : '') + '</span>';
  }
  function startDaProgress() {
    if (DA_POLL) return;
    var tick = function () {
      api('/api/daily/progress').then(function (r) {
        var p = (r && r.data) || {};
        renderDaProgress(p);
        if (!p.running && DA_POLL) { clearInterval(DA_POLL); DA_POLL = null; }
      }).catch(function () {});
    };
    tick(); DA_POLL = setInterval(tick, 2000);
  }
  function stopDaProgress() { if (DA_POLL) { clearInterval(DA_POLL); DA_POLL = null; } setTimeout(function () { renderDaProgress(null); }, 1200); }
  function notifyDesktop(title, text) {
    api('/api/window', 'POST', { action: 'notify', title: title, text: text }).catch(function () {});
  }
  function runDailyAll() {
    var sm = isOn('f_da_mail');
    if (!confirm('将依次采集新闻、黄金、股市、军事四份内容（约 1–3 分钟），' +
                 (sm ? '完成后 AI 合成一封邮件发出' : '不发邮件，仍会生成本地合并文档') + '。继续？')) return;
    toast('开始生成四份每日内容…');
    startDaProgress();
    api('/api/daily/run_all', 'POST', { send_mail: sm }).then(function (r) {
      var d = r.data || {};
      stopDaProgress();
      if (!ok(r)) {
        toast('生成失败：' + (d.message || '未知错误'));
        notifyDesktop('每日内容生成失败', d.message || '未知错误');
        return;
      }
      var part = ['news', 'brief', 'stock', 'mil'].filter(function (k) {
        return (d.results || {})[k] && d.results[k].ok;
      }).length;
      var mail = (d.combined || {}).delivery || d.delivery || {};
      var msg = '完成：' + part + '/4 份文档已生成' +
        (d.combined ? ('；合并邮件' + (mail.ok ? '已发送' : ('未发送：' + (mail.message || '未开启')))) : '');
      toast(msg);
      notifyDesktop('每日内容已生成', part + '/4 份文档' + (mail.ok ? '，合并邮件已发送' : ''));
      loadState(); loadDaily(); loadConfig(); loadScheduler();
    }).catch(function (e) { stopDaProgress(); toast('请求失败：' + e); notifyDesktop('每日内容生成失败', String(e)); });
  }
  window.runDailyAll = runDailyAll;
  function toggleAutostart(el) {
    var v = el.className.indexOf('on') < 0;
    api('/api/autostart', 'POST', { enabled: v }).then(function (r) {
      var d = r.data || {};
      if (!d.ok) { toast('操作失败：' + (d.message || '未知错误')); }
      else { toast(v ? '已开启开机自启动' : '已关闭开机自启动'); if (d.stale) toast(d.message); }
      loadConfig();
    }).catch(function (e) { toast('请求失败：' + e); });
  }
  window.toggleAutostart = toggleAutostart;

  function mdInline(s) {
    return esc(s)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }
  /* 与后端 md_to_html 同一套极简 Markdown：标题 / 列表 / 引用 / 粗体 / 链接 / 分隔线 */
  function mdToHtml(md) {
    var out = [], list = '';
    var close = function () { if (list) { out.push('</' + list + '>'); list = ''; } };
    String(md || '').split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim(), m;
      if (!line) { close(); return; }
      m = /^(#{1,4})\s+(.*)$/.exec(line);
      if (m) { close(); var lv = Math.min(4, m[1].length + 1); out.push('<h' + lv + '>' + mdInline(m[2]) + '</h' + lv + '>'); return; }
      if (/^(-{3,}|\*{3,})$/.test(line)) { close(); out.push('<hr>'); return; }
      if (/^&gt;/.test(line)) { close(); out.push('<blockquote>' + mdInline(line.replace(/^(&gt;)+\s*/, '')) + '</blockquote>'); return; }
      m = /^[-*+]\s+(.*)$/.exec(line);
      if (m) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push('<li>' + mdInline(m[1]) + '</li>'); return; }
      m = /^\d+[.、)]\s*(.*)$/.exec(line);
      if (m) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push('<li>' + mdInline(m[1]) + '</li>'); return; }
      close(); out.push('<p>' + mdInline(line) + '</p>');
    });
    close();
    return out.join('\n');
  }
  function setDailyKind(k) {
    DK = (k === 'brief' || k === 'stock' || k === 'mil') ? k : 'news'; DLSRC = 'all';
    var t = document.querySelectorAll('#dlKind .ktab');
    for (var i = 0; i < t.length; i++) t[i].className = 'ktab' + (t[i].getAttribute('data-kind') === DK ? ' on' : '');
    var subs = {
      news: '央视新闻 + 互联网热搜 → AI 总结 → 每日本地文档 → 周期汇总发送到邮箱',
      brief: '每日黄金页当日财经要闻 + 当日研判 → 每日本地文档 → 周期汇总发送到邮箱',
      stock: 'A 股 / 港股 / 美股 / 日经 / 欧洲股市资讯 + 当日股市研判 → 每日本地文档 → 周期汇总发送到邮箱',
      mil: '中国军网 / 人民网军事（国内）+ 央视国际军事（国际）→ AI 总结（含与黄金积存买卖的关系）→ 每日本地文档 → 周期汇总发送到邮箱'
    };
    $('dlSub').textContent = subs[DK];
    $('dlRunBtn').textContent = DK === 'news' ? '立即采集并 AI 总结'
      : (DK === 'mil' ? '立即采集军事要闻并 AI 总结'
        : (DK === 'stock' ? '立即采集股市资讯并 AI 总结' : '立即获取资讯并 AI 总结'));
    $('dlListTitle').textContent = DK === 'news' ? '今日新闻列表'
      : (DK === 'mil' ? '今日军事新闻列表'
        : (DK === 'stock' ? '今日股市资讯列表' : '今日要闻列表（每日黄金）'));
    var gb = $('dlGoldBar'), sb = $('dlStockBar');
    if (gb) gb.style.display = DK === 'brief' ? '' : 'none';
    if (sb) sb.style.display = DK === 'stock' ? '' : 'none';
    var gc = $('dlGoldSignalCard'), gr = $('dlGoldReportsCard'), sc = $('dlStockSignalCard'), sr = $('dlStockReportsCard');
    if (gc) gc.style.display = DK === 'brief' ? '' : 'none';
    if (gr) gr.style.display = DK === 'brief' ? '' : 'none';
    if (sc) sc.style.display = DK === 'stock' ? '' : 'none';
    if (sr) sr.style.display = DK === 'stock' ? '' : 'none';
    if (DK === 'stock' && !SI.data) loadStockInsight(false, true);
    DL = null;
    $('dlAi').innerHTML = '<div class="empty">加载中…</div>';
    $('dlList').innerHTML = ''; $('dlSrcTabs').innerHTML = ''; $('dlDocs').innerHTML = '<div class="empty">加载中…</div>';
    loadDaily();
  }
  window.setDailyKind = setDailyKind;
  function setDailySrc(s) { DLSRC = s; renderDaily(); }
  window.setDailySrc = setDailySrc;
  function loadDaily() {
    var k = DK;   /* 切页签时旧请求可能后到：只接受当前页签的返回 */
    return api('/api/daily?kind=' + k).then(function (r) {
      if (k !== DK) return;
      if (ok(r)) { DL = r.data; renderDaily(); loadDailyDocs(); }
      else toast('读取失败：' + ((r.data || {}).message || '未知错误'));
    })
      .catch(function () { $('dlAi').innerHTML = '<div class="empty">加载失败，请点击顶栏「刷新」或切换页签重试</div>'; });
  }
  window.loadDaily = loadDaily;
  function renderDaily() {
    var d = DL; if (!d) return;
    var doc = d.today_doc, cfg = d.config || {};
    var c = {}; try { c = (doc && JSON.parse(doc.counts_json || '{}')) || {}; } catch (e) { c = {}; }
    $('dlAiTitle').textContent = '今日 AI 总结 · ' + d.today;
    $('dlToday').textContent = d.today;
    if (doc && doc.summary_md) {
      $('dlAi').innerHTML = mdToHtml(doc.summary_md);
      $('dlAiTime').textContent = '生成于 ' + fmtTs(doc.generated_at);
      $('dlAiNote').textContent = DK === 'mil'
        ? '由 DeepSeek 归纳当日军事要闻，并单列「地缘风险与黄金」与「对黄金积存买卖的参考」；只给条件化提示，不构成投资建议。'
        : (DK === 'stock'
          ? '由 DeepSeek 归纳当日股市资讯，并转述相对占优市场结论；只陈述市场事实，不给个股、ETF、点位或仓位。'
          : '由 DeepSeek 根据当日清单归纳，仅陈述事实，不构成投资建议。');
    } else {
      $('dlAi').innerHTML = '<div class="empty">' + (doc && doc.ai_reason && !doc.summary_md ? '今日未生成 AI 总结：' + esc(doc.ai_reason)
        : (cfg.enabled === false ? '每日' + (DK === 'news' ? '新闻' : (DK === 'stock' ? '股市' : '黄金')) + '已在设置中关闭' : '今日尚未生成，可点右上角按钮立即生成')) + '</div>';
      $('dlAiTime').textContent = doc ? fmtTs(doc.generated_at) : '—';
      $('dlAiNote').textContent = '';
    }
    var per = periodText(cfg);
    var stats = DK === 'news'
      ? [['央视新闻', c.cctv === undefined ? '—' : c.cctv, '条'], ['互联网热搜', c.hot === undefined ? '—' : c.hot, '条'],
         ['热搜平台', c.hot_sources ? c.hot_sources.length : '—', '个'], ['文档', doc ? '已生成' : '未生成', '']]
      : DK === 'mil'
      ? [['国内军事', c.mil_domestic === undefined ? '—' : c.mil_domestic, '条'], ['国际军事', c.mil_world === undefined ? '—' : c.mil_world, '条'],
         ['文档', doc ? '已生成' : '未生成', ''], ['AI 总结', doc ? (doc.ai_available ? '已生成' : '未生成') : '—', '']]
      : DK === 'stock'
      ? [['股市资讯', c.stock === undefined ? '—' : c.stock, '条'], ['相对占优', c.preferred && c.preferred.length ? c.preferred[0].name : '暂无', ''],
         ['文档', doc ? '已生成' : '未生成', ''], ['AI 总结', doc ? (doc.ai_available ? '已生成' : '未生成') : '—', '']]
      : [['当日要闻', c.brief === undefined ? '—' : c.brief, '条'], ['当日 AI 研判', c.signal ? '已纳入' : '暂无', ''],
         ['文档', doc ? '已生成' : '未生成', ''], ['AI 总结', doc ? (doc.ai_available ? '已生成' : '未生成') : '—', '']];
    $('dlSummary').innerHTML = '<div class="gtstats" style="grid-template-columns:repeat(4,1fr)">' +
      stats.map(function (s) { return '<div class="st"><small>' + s[0] + '</small><b>' + s[1] + '</b> ' + s[2] + '</div>'; }).join('') + '</div>' +
      '<div class="kv"><b>正文本机保存</b><span>' + (d.article
        ? (d.article.with_content + ' / ' + d.article.total + ' 条' +
           (d.article.hot_total ? ' · 热搜正文 ' + d.article.hot_with_content + '/' + d.article.hot_total : '') +
           (d.article.exists ? ' · 已写入 ' + String(d.article.path || '').split(/[\\/]/).pop() : ' · 文件未生成'))
        : '—') + '</span></div>' +
      '<div class="kv"><b>下一次生成</b><span>' + esc(d.next_daily) + '</span></div>' +
      '<div class="kv"><b>下一次汇总</b><span>' + esc(d.next_digest) + '</span></div>' +
      '<div class="kv"><b>汇总周期</b><span>' + esc(per) + ' · ' + (cfg.digest_send_mail ? '汇总后发邮箱' : '汇总后不发邮箱') +
        ' · 每日' + (cfg.send_mail ? '发邮箱' : '不发邮箱') + '</span></div>' +
      '<div class="kv" title="' + esc(d.doc_dir) + '"><b>文档目录</b><span style="word-break:break-all">' + esc(d.doc_dir) + '</span></div>';
    var gs = d.digests || [];
    $('dlDigest').innerHTML = gs.length ? gs.slice(0, 5).map(function (g) {
      return '<div class="kv"><b>' + esc(String(g.start_date).slice(2)) + '</b><span>' + esc(g.label) + ' · ' + g.days + ' 天' +
        (g.ai_available ? '' : ' · AI 未生成') + (g.mailed ? ' · 已发邮箱' : ' · 未发邮箱') + '</span></div>'; }).join('')
      : '<div class="empty">尚无汇总记录</div>';
    $('dlDigestBtn').textContent = cfg.digest_send_mail ? '立即汇总并发信' : '立即汇总（不发邮箱）';
    renderDailyList();
    DLPATHS = [];
    var docs = (d.docs || []).slice(0, 48).map(function (x) {
      DLPATHS.push(x.path); var i = DLPATHS.length - 1, xc = x.counts || {};
      return '<div class="dc" onclick="viewDoc(' + i + ')" title="' + esc(x.path) + '"><b>' + esc(x.day) + '</b><small>' +
        (x.ai_available ? 'AI 总结' : '无 AI 总结') + ' · ' + (DK === 'news' ? (xc.cctv || 0) + '+' + (xc.hot || 0) + ' 条'
          : (DK === 'mil' ? (xc.mil_domestic || 0) + '+' + (xc.mil_world || 0) + ' 条'
            : (DK === 'stock' ? (xc.stock || 0) + ' 条' : (xc.brief || 0) + ' 条'))) +
        (xc.content ? ' · 正文 ' + xc.content + ' 篇' : '') + '</small></div>';
    }).join('');
    var dgs = gs.slice(0, 12).map(function (g) {
      DLPATHS.push(g.path); var i = DLPATHS.length - 1;
      return '<div class="dc dg" onclick="viewDoc(' + i + ')" title="' + esc(g.path) + '"><b>' + esc(g.label) + '</b><small>' + g.days + ' 天' +
        (g.mailed ? ' · 已发邮箱' : ' · 未发邮箱') + '</small></div>';
    }).join('');
    $('dlDocs').innerHTML = '<div class="hint" style="margin-bottom:8px">每日文档（每天一份）</div><div class="docgrid">' +
      (docs || '<div class="empty" style="grid-column:1/-1">尚无每日文档</div>') + '</div>' +
      (dgs ? '<div class="hint" style="margin:14px 0 8px">周期汇总（AI 二次归纳）</div><div class="docgrid">' + dgs + '</div>' : '');
  }
  function renderDailyList() {
    var items = (DL && DL.items) || [], names = {}, srcs = [];
    items.forEach(function (it) { if (names[it.src] === undefined) { names[it.src] = it.src_name; srcs.push(it.src); } });
    srcs.sort(function (a, b) { return DL_ORDER.indexOf(a) - DL_ORDER.indexOf(b); });
    if (DLSRC !== 'all' && names[DLSRC] === undefined) DLSRC = 'all';
    var html = '';
    var one = function (it, i) {
      var hv = it.hot_value ? '<span class="meta"> · 热度 ' + (it.hot_value >= 10000 ? Math.round(it.hot_value / 1000) / 10 + ' 万' : it.hot_value) + '</span>' : '';
      var pub = String(it.published_at_bj || '').slice(11, 16);
      var key = it.akey || '';
      var title = key
        ? '<a href="javascript:void(0)" onclick="viewArticle(\'' + key + '\')" title="看本机保存的正文">' + esc(it.title) + '</a>'
        : (it.url ? '<a href="' + esc(it.url) + '" target="_blank" rel="noopener">' + esc(it.title) + '</a>' : esc(it.title));
      var mark = '';
      if (key && it.has_content) {
        var kindCn = { article: '本机正文', topic: '聚合正文', question: '问答正文',
                       search_summary: '搜索摘要', video_summary: '视频摘要' }[it.art_kind || ''] || '本机正文';
        mark = '<span class="meta"> · ' + kindCn + '</span>';
      } else if (key && it.art_status) {
        var stCn = { need_login: '需登录', blocked: '抓取受限', fail: '抓取失败',
                     no_body: '无正文', skip: '热搜词条无正文' }[it.art_status] || '';
        if (stCn) mark = '<span class="meta" title="' + esc(it.art_reason || '') + '"> · ' + stCn + '</span>';
      }
      var meta = it.source ? '<span class="meta"> · ' + esc(it.source) + '</span>' : '';
      if (DK === 'stock' && it.market) {
        var mk = { cn: 'A 股', hk: '港股', us: '美股', jp: '日经', eu: '欧洲', global: '全球' }[it.market] || it.market;
        meta += '<span class="meta"> · ' + esc(mk) + '</span>';
      }
      return '<li>' + title +
        (pub ? '<span class="meta"> · ' + pub + '</span>' : '') + (DK === 'brief' || DK === 'stock' ? meta : '') + mark + hv +
        (it.summary && it.summary !== it.title ? '<div class="sum">' + esc(it.summary) + '</div>' : '') + '</li>';
    };
    if (DK === 'brief' || DK === 'stock') {
      html = items.length ? '<ol class="nlist">' + items.map(one).join('') + '</ol>'
        : '<div class="empty">' + (DK === 'stock'
          ? '今日暂无股市资讯，可点上方「立即获取资讯」或右上角按钮采集'
          : '今日暂无已采集的财经要闻，可点上方「立即获取资讯」或右上角按钮') + '</div>';
      $('dlSrcTabs').innerHTML = '';
    } else {
      $('dlSrcTabs').innerHTML = ['all'].concat(srcs).map(function (s) {
        return '<button class="ktab' + (s === DLSRC ? ' on' : '') + '" onclick="setDailySrc(\'' + s + '\')">' +
          esc(s === 'all' ? '全部' : names[s]) + '</button>'; }).join('');
      var groups = srcs.filter(function (s) { return DLSRC === 'all' || s === DLSRC; });
      if (!groups.length) html = '<div class="empty">今日尚未采集，点右上角「立即采集并 AI 总结」</div>';
      groups.forEach(function (s) {
        html += '<div class="ch" style="margin-top:12px"><h3>' + esc(names[s]) + '</h3><span class="sub">' +
          items.filter(function (it) { return it.src === s; }).length + ' 条</span></div><ol class="nlist">' +
          items.filter(function (it) { return it.src === s; }).map(one).join('') + '</ol>';
      });
    }
    $('dlList').innerHTML = html;
    $('dlListSub').textContent = DK === 'news'
      ? '按栏目 / 平台排名排列，点标题看本机保存的正文'
      : (DK === 'mil' ? '国内（中国军网 / 人民网军事）+ 国际（央视国际军事），点标题看本机保存的正文'
        : (DK === 'stock' ? 'A 股 / 港股 / 美股 / 日经 / 欧洲股市资讯，点标题看本机保存的正文'
          : '每日黄金页当日财经要闻，点标题看本机保存的正文'));
  }
  function viewDocPath(p) {
    if (!p) { toast('这份文档没有路径'); return; }
    api('/api/daily?kind=' + DK + '&path=' + encodeURIComponent(p)).then(function (r) {
      var d = (r && r.data) || {};
      if (!ok(r)) { toast(d.message || '读取失败：文件可能被移动或删除了'); return; }
      $('docTitle').textContent = String(p).split(/[\\/]/).pop();
      $('docPath').textContent = p;
      $('docBody').innerHTML = mdToHtml(d.markdown || '');
      $('docModal').className = 'modal-mask show';
    }).catch(function () { toast('读取失败，请检查文档目录是否可访问'); });
  }
  function viewDoc(i) { viewDocPath(DLPATHS[i]); }
  window.viewDocPath = viewDocPath;
  window.viewDoc = viewDoc;
  /* 今日 AI 总结卡点击 → 打开今天这份完整文档 */
  function viewTodayDoc() {
    var doc = DL && DL.today_doc;
    if (!doc || !doc.path) { toast('今日还没有生成文档，可点右上角按钮立即生成'); return; }
    var i = DLPATHS.indexOf(doc.path);
    if (i >= 0) viewDoc(i); else viewDocPath(doc.path);
  }
  window.viewTodayDoc = viewTodayDoc;
  /* 列表点标题 → 读本机保存的正文（没存过就让后端按需抓一次） */
  var ART = null, ART_PLATFORM = '', ART_KEY = '';
  function articleItem(key) {
    var items = (DL && DL.items) || [];
    for (var i = 0; i < items.length; i++) if (items[i].akey === key) return items[i];
    return {};
  }
  function viewArticle(key, force) {
    var it = articleItem(key) || {};
    ART = null; ART_PLATFORM = ''; ART_KEY = key;
    $('artTitle').textContent = it.title || '正文';
    $('artMeta').textContent = '正在读取本机正文…';
    $('artBody').innerHTML = '<div class="empty">正在读取…</div>';
    $('artOpen').style.display = 'none';
    $('artLogin').style.display = 'none';
    $('artRetry').style.display = 'none';
    $('artModal').className = 'modal-mask show';
    api('/api/daily/article?key=' + encodeURIComponent(key) +
        '&url=' + encodeURIComponent(it.url || '') +
        '&title=' + encodeURIComponent(it.title || '') +
        '&platform=' + encodeURIComponent(it.src || '') +
        (force ? '&force=1' : '')).then(function (r) {
      var d = (r && r.data) || {};
      ART = d;
      if (!ok(r)) {
        $('artMeta').textContent = '';
        $('artBody').innerHTML = '<div class="empty">' + esc(d.message || '读取失败') + '</div>';
        return;
      }
      var kindCn = { article: '文章正文', topic: '话题聚合', question: '问答正文',
                     search_summary: '搜索摘要', video_summary: '视频摘要' }[d.content_kind || ''] || '';
      var meta = [it.src_name || it.source || '', it.published_at_bj ? String(it.published_at_bj).slice(11, 16) : '']
        .filter(function (x) { return !!x; }).join(' · ');
      $('artMeta').textContent = meta + (kindCn ? ' · ' + kindCn : '') +
        (d.chars ? ' · ' + d.chars + ' 字' : '') +
        (d.fetched_at ? ' · 本机保存于 ' + fmtTs(d.fetched_at) : '');
      $('artBody').innerHTML = (d.status === 'ok' && d.content)
        ? d.content.split(/\n{2,}/).map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('')
        : '<div class="empty">' + esc(d.message || d.reason || '这篇没抓到正文') + '</div>';
      var openUrl = d.source_url || d.final_url || d.url || it.url || '';
      if (openUrl) { $('artOpen').href = openUrl; $('artOpen').style.display = ''; }
      if (d.status === 'need_login' && d.platform) {
        ART_PLATFORM = d.platform;
        $('artLogin').textContent = '登录' + (d.platform_name || '') + '后查看';
        $('artLogin').style.display = '';
      }
      if (['fail', 'blocked', 'need_login'].indexOf(d.status) >= 0) {
        $('artRetry').style.display = '';
      }
    }).catch(function () {
      $('artMeta').textContent = '';
      $('artBody').innerHTML = '<div class="empty">读取失败，请稍后重试</div>';
    });
  }
  window.viewArticle = viewArticle;
  function retryArticle() {
    if (!ART_KEY) return;
    toast('正在重新抓取这条正文…');
    viewArticle(ART_KEY, true);
  }
  window.retryArticle = retryArticle;
  function openArticlePlatformLogin() {
    if (!ART_PLATFORM) return;
    openPlatformLogin(ART_PLATFORM);
    toast('登录完成后关闭正文弹窗，再重新点标题读取');
  }
  window.openArticlePlatformLogin = openArticlePlatformLogin;
  function closeArticle() { $('artModal').className = 'modal-mask'; }
  window.closeArticle = closeArticle;
  function openArticleFile() {
    api('/api/daily/article/open', 'POST', { kind: DK, day: (DL && DL.today) || '' }).then(function (r) {
      var d = (r && r.data) || {};
      toast(ok(r) ? '已用默认浏览器打开本地正文文件' : (d.message || '打开失败'));
    });
  }
  window.openArticleFile = openArticleFile;
  function closeDoc() { $('docModal').className = 'modal-mask'; }
  window.closeDoc = closeDoc;
  function runDaily() {
    var b = $('dlRunBtn'); b.disabled = true; b.textContent = '正在生成…';
    toast('正在' + (DK === 'news' ? '采集央视新闻、热搜并抓取正文' : (DK === 'mil' ? '采集国内与国际军事要闻' : (DK === 'stock' ? '采集股市资讯并研判' : '获取当日资讯')) ) + '并做 AI 总结，' + (DK === 'news' ? '首次抓热搜正文约需 1–3 分钟' : '约需 10–40 秒'));
    api('/api/daily/run', 'POST', { kind: DK }).then(function (r) {
      b.disabled = false; b.textContent = DK === 'news' ? '立即采集并 AI 总结'
        : (DK === 'mil' ? '立即采集军事要闻并 AI 总结'
          : (DK === 'stock' ? '立即采集股市资讯并 AI 总结' : '立即获取资讯并 AI 总结'));
      var d = r.data || {};
      if (!ok(r)) { toast('失败：' + (d.message || '未知错误')); }
      else {
        toast(DLK[DK] + ' 已生成（' + ((d.items) || 0) + ' 条' + (d.ai && d.ai.available ? '，AI 总结完成' : '，AI 未生成：' + (d.ai && d.ai.reason || '—')) + '）');
      }
      loadDaily(); loadState();
    }).catch(function (e) { b.disabled = false; toast('请求失败：' + e); });
  }
  window.runDaily = runDaily;
  function runDigestNow() {
    var cfg = (DL && DL.config) || {}, ps = periodsOf(cfg);
    if (!ps.length) { toast('未勾选任何汇总周期，请先到设置页选择'); return; }
    if (cfg.digest_send_mail && !confirm('将按已勾选的周期（' + periodText(cfg) + '）各做一次 AI 汇总，并各发一封邮件，继续？')) return;
    var b = $('dlDigestBtn'); b.disabled = true; b.textContent = '正在汇总…';
    api('/api/daily/digest', 'POST', { kind: DK, force: true }).then(function (r) {
      b.disabled = false; b.textContent = '立即汇总';
      var d = r.data || {};
      if (!ok(r)) { toast(d.not_due ? (d.message || '未到汇总周期') : '失败：' + (d.message || '未知错误')); }
      else {
        var rs = d.results || [d], names = rs.filter(function (x) { return x.ok; }).map(function (x) {
          return (PERIOD_CN[x.period] || x.period) + ' ' + x.days + ' 天'; });
        toast('汇总完成 ' + names.length + ' 份：' + names.join('、') +
          (d.ai && d.ai.available ? '，AI 完成' : '，AI 未生成') +
          (d.delivery ? (d.delivery.ok ? '，邮件已发送' : '，邮件发送失败') : ''));
      }
      loadDaily(); loadState();
    }).catch(function (e) { b.disabled = false; b.textContent = '立即汇总'; toast('请求失败：' + e); });
  }
  window.runDigestNow = runDigestNow;
  function runDigestAllNow() {
    var cfg = (C && C.daily_all) || (DL && DL.config) || {};
    var ps = periodsOf(cfg);
    if (!ps.length) { toast('未勾选任何汇总周期，请先到设置页选择'); return; }
    if (cfg.digest_send_mail && !confirm('将按已勾选的周期（' + periodText(cfg) + '）生成四板块汇总并发送合并邮件，继续？')) return;
    toast('正在生成每日综合汇总…');
    api('/api/daily/digest_all', 'POST', { force: true, period: ps[0],
      send_mail: !!cfg.digest_send_mail }).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { toast(d.not_due ? (d.message || '未到汇总周期') : '失败：' + (d.message || '未知错误')); return; }
      toast('汇总完成：' + (d.label || '') + (d.missing && d.missing.length ? '（缺：' + d.missing.join('、') + '）' : ''));
      loadDaily(); loadState(); loadScheduler();
    }).catch(function (e) { toast('请求失败：' + e); });
  }
  window.runDigestAllNow = runDigestAllNow;
  function openDocFolder() {
    api('/api/daily/open', 'POST', { kind: DK }).then(function (r) {
      var d = r.data || {}; if (!ok(r)) toast('打开失败：' + (d.message || '未知错误'));
    }).catch(function (e) { toast('请求失败：' + e); });
  }
  window.openDocFolder = openDocFolder;

  /* ---------------- 历史文档：日历 / 搜索 / 导出 / 重生成 ---------------- */
  var DLD = { docs: [], digests: [], month: '', start: '', end: '' };
  function curMonth() {
    var m = ($('dlMonth') && $('dlMonth').value) || '';
    if (!m) { var d = new Date(); m = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2); }
    return m;
  }
  function loadDailyDocs() {
    var m = curMonth(), q = ($('dlSearch') && $('dlSearch').value || '').trim();
    var mi = $('dlMonth'); if (mi && !mi.value) mi.value = m;
    var start = ($('dlStart') && $('dlStart').value || '').trim();
    var end = ($('dlEnd') && $('dlEnd').value || '').trim();
    DLD.month = m; DLD.start = start; DLD.end = end;
    var qs = '/api/daily/docs?kind=' + DK + '&q=' + encodeURIComponent(q);
    if (start || end) qs += '&start=' + encodeURIComponent(start) + '&end=' + encodeURIComponent(end);
    else qs += '&month=' + encodeURIComponent(m);
    return api(qs).then(function (r) {
      if (!ok(r)) { toast('查询失败：' + ((r.data || {}).message || '未知错误')); return; }
      DLD.docs = (r.data.docs || []); DLD.digests = (r.data.digests || []);
      renderDocHistory();
    }).catch(function (e) { toast('查询失败：' + e); });
  }
  window.loadDailyDocs = loadDailyDocs;
  function onMonthChange() {
    if ($('dlStart')) $('dlStart').value = '';
    if ($('dlEnd')) $('dlEnd').value = '';
    loadDailyDocs();
  }
  window.onMonthChange = onMonthChange;
  var DL_SEARCH_T = null;
  function searchDailyDocs() {
    if (DL_SEARCH_T) clearTimeout(DL_SEARCH_T);
    DL_SEARCH_T = setTimeout(loadDailyDocs, 400);
  }
  window.searchDailyDocs = searchDailyDocs;
  function renderDocHistory() {
    var month = DLD.month || curMonth(), docs = DLD.docs || [];
    var byDay = {}; docs.forEach(function (x) { byDay[x.day] = x; });
    var y = parseInt(month.slice(0, 4), 10), mo = parseInt(month.slice(5, 7), 10);
    var first = new Date(y, mo - 1, 1), days = new Date(y, mo, 0).getDate();
    var lead = (first.getDay() + 6) % 7;   // 周一为第一列
    var today = new Date();
    var todayStr = today.getFullYear() + '-' + ('0' + (today.getMonth() + 1)).slice(-2) + '-' + ('0' + today.getDate()).slice(-2);
    var cal = ['<div class="cd hd">一</div><div class="cd hd">二</div><div class="cd hd">三</div><div class="cd hd">四</div><div class="cd hd">五</div><div class="cd hd">六</div><div class="cd hd">日</div>'];
    for (var i = 0; i < lead; i++) cal.push('<div></div>');
    for (var d = 1; d <= days; d++) {
      var ds = month + '-' + ('0' + d).slice(-2), x = byDay[ds];
      cal.push('<div class="cd' + (x ? ' has' : '') + (ds === todayStr ? ' today' : '') + '"' +
        (x ? ' onclick="viewDocPath(\'' + esc(String(x.path).replace(/\\/g, '\\\\').replace(/'/g, "\\'")) + '\')" title="' + esc(x.path) + '"' : '') + '>' +
        '<b>' + d + '</b>' + (x ? '<span>' + (x.ai_available ? 'AI 总结' : '已生成') + '</span>' : '') + '</div>');
    }
    $('dlCal').innerHTML = cal.join('');
    var cards = docs.map(function (x) {
      var xc = {}; try { xc = JSON.parse(x.counts_json || '{}') || {}; } catch (e) {}
      return '<div class="dc" onclick="viewDocPath(\'' + esc(String(x.path).replace(/\\/g, '\\\\').replace(/'/g, "\\'")) + '\')" title="' + esc(x.path) + '"><b>' + esc(x.day) + '</b><small>' +
        (x.ai_available ? 'AI 总结' : '无 AI 总结') + ' · ' + (DK === 'news' ? (xc.cctv || 0) + '+' + (xc.hot || 0) + ' 条'
          : (DK === 'mil' ? (xc.mil_domestic || 0) + '+' + (xc.mil_world || 0) + ' 条'
            : (DK === 'stock' ? (xc.stock || 0) + ' 条' : (xc.brief || 0) + ' 条'))) +
        (xc.content ? ' · 正文 ' + xc.content + ' 篇' : '') + '</small>' +
        (x.snippet ? '<small style="display:block;white-space:normal;line-height:1.4">' + esc(x.snippet.slice(0, 46)) + '…</small>' : '') + '</div>';
    }).join('');
    var dgs = (DLD.digests || []).map(function (g) {
      return '<div class="dc dg" onclick="viewDocPath(\'' + esc(String(g.path).replace(/\\/g, '\\\\').replace(/'/g, "\\'")) + '\')" title="' + esc(g.path) + '">' +
        '<b>' + esc(g.label) + '</b><small>' + g.days + ' 天 · ' + esc(String(g.start_date || '').slice(2, 10)) + '</small>' +
        '<button class="mini" onclick="event.stopPropagation();regenDigest(\'' + esc(g.period) + '\')" style="margin-top:5px">重新生成</button></div>';
    }).join('');
    $('dlDocs').innerHTML = '<div class="hint" style="margin-bottom:8px">每日文档 · ' +
      esc((DLD.start || DLD.end) ? ((DLD.start || '…') + ' 至 ' + (DLD.end || '…')) : month) +
      '（' + docs.length + ' 份）</div>' +
      (cards ? '<div class="docgrid">' + cards + '</div>' : '<div class="empty">这个月还没有文档</div>') +
      '<div class="hint" style="margin:14px 0 8px">周期汇总记录（最近 60 条）</div>' +
      (dgs ? '<div class="docgrid">' + dgs + '</div>' : '<div class="empty">尚无汇总记录</div>');
  }
  function exportDailyRange(kind) {
    var m = curMonth();
    var start = ($('dlStart') && $('dlStart').value) || (m + '-01');
    var end = ($('dlEnd') && $('dlEnd').value) || (m + '-31');
    var label = (kind === 'all' ? '四板块' : '本板块') + ' ' + start + ' 至 ' + end;
    api('/api/export/daily', 'POST', { kind: kind || DK, start: start, end: end }).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { toast('导出失败：' + (d.message || '未知错误')); return; }
      toast('已导出 ' + label + '：' + d.files + ' 个文件（' + Math.round((d.size || 0) / 1024) + ' KB），已打开文件夹');
      api('/api/export/open', 'POST', { path: d.path });
    }).catch(function (e) { toast('导出失败：' + e); });
  }
  window.exportDailyRange = exportDailyRange;
  function exportDailyMonth() { exportDailyRange(DK); }
  window.exportDailyMonth = exportDailyMonth;
  function exportTodayDoc(fmt) {
    var d0 = (DL && DL.docs && DL.docs[0]) || (DLD.docs && DLD.docs[0]);
    if (!d0) { toast('今天还没有文档，先生成一次'); return; }
    api('/api/export/doc', 'POST', { path: d0.path, format: fmt }).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) {
        toast(d.message || '导出失败');
        if (d.fallback === 'print' && d.path) api('/api/export/open', 'POST', { path: d.path });
        return;
      }
      toast('已导出 ' + (fmt === 'pdf' ? 'PDF' : 'Word') + '：' + d.path);
      api('/api/export/open', 'POST', { path: d.path });
    }).catch(function (e) { toast('导出失败：' + e); });
  }
  window.exportTodayDoc = exportTodayDoc;
  function regenDigest(per) {
    if (!confirm('重新生成 ' + per + ' 汇总？会调用 AI 并覆盖同区间文档（不发邮件）。')) return;
    toast('正在重新生成汇总…');
    api('/api/daily/digest', 'POST', { kind: DK, period: per, force: true, send_mail: false }).then(function (r) {
      var d = r.data || {};
      toast(d.ok ? '汇总已重新生成' : ('失败：' + (d.message || '未知错误')));
      loadDailyDocs(); loadDaily();
    }).catch(function (e) { toast('请求失败：' + e); });
  }
  window.regenDigest = regenDigest;

  /* ---------------- 邮件预览 ---------------- */
  function previewMail(mode, period) {
    api('/api/daily/preview', 'POST', { mode: mode || 'day', period: period || null }).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { toast(d.message || '还没有可预览的合并文档'); return; }
      $('mergeMailTitle').textContent = d.subject || '合并邮件预览';
      $('mailPath').textContent = d.path || '';
      $('mailFrame').srcdoc = '<!doctype html><body style="margin:0;padding:16px;background:#fff">' + (d.html || '') + '</body>';
      $('mailModal').className = 'modal-mask show';
    }).catch(function (e) { toast('预览失败：' + e); });
  }
  window.previewMail = previewMail;
  function setMailWidth(w) { $('mailFrame').style.width = w + 'px'; }
  window.setMailWidth = setMailWidth;
  function closeMail() { $('mailModal').className = 'modal-mask'; }
  window.closeMail = closeMail;

  /* ---------------- 导出 / 备份 ---------------- */
  function exportBackup() {
    if (!confirm('备份会打包配置、数据库和全部每日文档，可能要几十秒。继续？')) return;
    toast('正在打包备份…');
    api('/api/export/backup', 'POST', {}).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { toast('备份失败：' + (d.message || '未知错误')); return; }
      toast('备份完成：' + Math.round((d.size || 0) / 1024 / 1024 * 10) / 10 + ' MB，已打开文件夹');
      api('/api/export/open', 'POST', { path: d.path });
    }).catch(function (e) { toast('备份失败：' + e); });
  }
  window.exportBackup = exportBackup;
  function exportBackupSecret() {
    var p = prompt('设置含密钥备份的密码（至少 6 位）。备份里的 SMTP 授权码/DeepSeek Key 会用该密码加密。');
    if (!p) return;
    if (p.length < 6) { toast('密码至少 6 位'); return; }
    if (!confirm('将生成含密钥的备份，请妥善保管密码。继续？')) return;
    toast('正在打包含密钥备份…');
    api('/api/export/backup', 'POST', { include_secrets: true, password: p }).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { toast('备份失败：' + (d.message || '未知错误')); return; }
      toast('含密钥备份完成：' + Math.round((d.size || 0) / 1024 / 1024 * 10) / 10 + ' MB');
      api('/api/export/open', 'POST', { path: d.path });
    }).catch(function (e) { toast('备份失败：' + e); });
  }
  window.exportBackupSecret = exportBackupSecret;
  function exportDiagnostics() {
    toast('正在生成诊断包…');
    api('/api/diagnostics', 'POST', {}).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { toast('诊断包失败：' + (d.message || '未知错误')); return; }
      toast('诊断包已生成：' + Math.round((d.size || 0) / 1024) + ' KB');
      api('/api/export/open', 'POST', { path: d.path });
    }).catch(function (e) { toast('诊断包失败：' + e); });
  }
  window.exportDiagnostics = exportDiagnostics;
  var BK_SELECTED = '';
  function openRestore() {
    BK_SELECTED = ''; $('bkTip').textContent = ''; $('bkPass').value = '';
    $('bkList').innerHTML = '<div class="empty">正在读取备份…</div>';
    $('restoreModal').className = 'modal-mask show';
    api('/api/export/backups', 'GET').then(function (r) {
      var bs = (r.data || {}).backups || [];
      if (!bs.length) { $('bkList').innerHTML = '<div class="empty">还没有备份文件</div>'; return; }
      $('bkList').innerHTML = bs.map(function (b, i) {
        return '<div class="bkrow" data-name="' + esc(b.name) + '" onclick="selectBackup(this)">' +
          '<b>' + esc(b.name) + '</b><small>' + b.mtime + ' · ' +
          (Math.round((b.size || 0) / 1024 / 1024 * 10) / 10) + ' MB' +
          (b.include_secrets ? ' · 含加密密钥' : ' · 不含密钥') + '</small></div>';
      }).join('');
      BK_SELECTED = bs[0].name;
      var first = $('bkList').firstChild; if (first) first.classList.add('sel');
    }).catch(function (e) { $('bkList').innerHTML = '<div class="empty">读取失败：' + esc(String(e)) + '</div>'; });
  }
  window.openRestore = openRestore;
  function selectBackup(el) {
    var all = document.querySelectorAll('#bkList .bkrow');
    for (var i = 0; i < all.length; i++) all[i].classList.remove('sel');
    el.classList.add('sel'); BK_SELECTED = el.getAttribute('data-name') || '';
  }
  window.selectBackup = selectBackup;
  function closeRestore() { $('restoreModal').className = 'modal-mask'; }
  window.closeRestore = closeRestore;
  function restoreSelected() {
    if (!BK_SELECTED) { $('bkTip').textContent = '请先选择一个备份'; return; }
    if (!confirm('恢复会用备份覆盖当前配置、数据库与同名文档，并先把当前数据移到 pre-restore 目录。确定继续？')) return;
    $('bkTip').textContent = '正在校验备份…';
    api('/api/export/restore', 'POST', { name: BK_SELECTED, password: $('bkPass').value || '' }).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { $('bkTip').textContent = '恢复失败：' + (d.message || '未知错误'); return; }
      $('bkTip').textContent = d.message || '已暂存，重启后生效';
      toast('恢复已暂存；请退出程序并重新启动');
    }).catch(function (e) { $('bkTip').textContent = '恢复失败：' + e; });
  }
  window.restoreSelected = restoreSelected;
  var MG_SELECTED = '';
  var MG_BUSY = false;
  var MG_PREVIEW = null;
  var MG_PREVIEW_SEQ = 0;
  var MG_POLL = null;
  var MG_SECTIONS_BOUND = false;
  var MG_PREVIEW_TIMER = null;
  var MG_SECTION_DEFS = [
    { key: 'news', label: '新闻/榜单' },
    { key: 'articles', label: '正文缓存' },
    { key: 'prices', label: '黄金价格' },
    { key: 'tasks', label: '任务记录' },
    { key: 'signals', label: 'AI 研判' },
    { key: 'reports', label: '报告/发送记录' },
    { key: 'history', label: '历史分析' },
    { key: 'logs', label: '运行日志' },
    { key: 'documents', label: '每日文档' }
  ];

  function backupRowsHtml(bs, action) {
    return bs.map(function (b) {
      return '<div class="bkrow" data-name="' + esc(b.name) + '" onclick="' + action + '(this)">' +
        '<b>' + esc(b.name) + '</b><small>' + b.mtime + ' · ' +
        (Math.round((b.size || 0) / 1024 / 1024 * 10) / 10) + ' MB' +
        (b.include_secrets ? ' · 含加密密钥' : ' · 不含密钥') + '</small></div>';
    }).join('');
  }

  function mgSectionsHtml() {
    return MG_SECTION_DEFS.map(function (s) {
      return '<label class="chk"><input type="checkbox" data-sec="' + s.key + '" checked>' +
        esc(s.label) + '</label>';
    }).join('');
  }

  function mgSelectedSections() {
    var nodes = document.querySelectorAll('#mgSections input');
    var out = [];
    for (var i = 0; i < nodes.length; i++) if (nodes[i].checked) out.push(nodes[i].getAttribute('data-sec'));
    return out;
  }

  function mgUpdateBtn() {
    $('mgBtn').disabled = MG_BUSY || !MG_PREVIEW || !MG_PREVIEW.has_changes ||
      mgSelectedSections().length === 0;
    $('mgPreviewBtn').disabled = MG_BUSY;
  }

  function mgSetBusy(on) {
    MG_BUSY = !!on;
    var nodes = document.querySelectorAll('#mgSections input');
    for (var i = 0; i < nodes.length; i++) nodes[i].disabled = MG_BUSY;
    if (MG_BUSY) {
      $('mgBtn').disabled = true;
      $('mgPreviewBtn').disabled = true;
    } else {
      mgUpdateBtn();
    }
  }

  function mgPreviewLoading(on, text) {
    var wrap = $('mgPreviewWrap');
    if (!wrap) return;
    if (text) $('mgLoad').textContent = text;
    wrap.classList.toggle('loading', !!on);
  }

  function mgModalEl() {
    return document.querySelector('#mergeModal .modal');
  }

  function mgCategoryHtml(d) {
    var cats = d.categories || [];
    var html = '';
    for (var i = 0; i < cats.length; i++) {
      var c = cats[i];
      if (!c.selected) continue;
      var val;
      if (c.key === 'documents') {
        val = '新增 ' + (c.added || 0) + ' · 冲突另存 ' + (c.conflict || 0) +
          ' · 重复 ' + (c.duplicate || 0);
      } else {
        val = '+' + (c.added || 0) + '，重复 ' + (c.duplicate || 0) +
          (c.skipped ? '，跳过 ' + c.skipped : '');
      }
      html += '<div class="srcrow"><span class="sid">' + esc(c.label) + '</span>' +
        '<span class="sv">' + esc(val) + '</span></div>';
    }
    return html;
  }

  function mgConflictHtml(docs) {
    docs = docs || {};
    if (!docs.conflicts || !docs.conflicts.length) return '';
    var html = '<div class="hint mt"><b>冲突文档副本（' + (docs.conflict || docs.conflicts.length) + '）：</b><br>';
    var n = Math.min(8, docs.conflicts.length);
    for (var i = 0; i < n; i++) html += esc(docs.conflicts[i]) + '<br>';
    if (docs.conflicts.length > n) html += '…等 ' + docs.conflicts.length + ' 个';
    return html + '</div>';
  }

  function mgPreviewHtml(d) {
    var src = d.source || {};
    var docs = d.documents || {};
    var html = '<div class="srcrow"><span class="sid">来源备份</span><span class="sv">' +
      esc(d.backup || '') + ' · ' + (Math.round((src.size || 0) / 1024 / 1024 * 10) / 10) + ' MB</span></div>';
    html += '<div class="srcrow"><span class="sid">备份版本</span><span class="sv">v' +
      esc(src.version == null ? '—' : src.version) + ' · 数据库 v' +
      esc(src.schema_version == null ? '—' : src.schema_version) + ' · 创建 ' +
      esc(fmtBj(src.created_at)) + '</span></div>';
    if (src.instance_id) {
      html += '<div class="srcrow"><span class="sid">来源实例</span><span class="sv">' +
        esc(src.instance_id) + '</span></div>';
    }
    html += '<div class="mt">' + mgCategoryHtml(d) + '</div>';
    html += mgConflictHtml(docs);
    if (!d.has_changes) html += '<div class="hint mt">没有可补充的新记录或文档。</div>';
    return html;
  }

  function mgMergeResultHtml(d) {
    var html = '<div class="hint"><b>' + esc(d.message || '合并完成') + '</b></div>';
    html += '<div class="mt">' + mgCategoryHtml(d) + '</div>';
    html += mgConflictHtml(d.documents || {});
    if (d.pre_merge_backup) {
      html += '<div class="hint mt">合并前本机备份：' + esc(d.pre_merge_backup) + '</div>';
    }
    return html;
  }

  function mgStopPoll() {
    if (MG_POLL) { clearInterval(MG_POLL); MG_POLL = null; }
  }

  function mgStartPoll() {
    mgStopPoll();
    MG_POLL = setInterval(function () {
      api('/api/export/merge/status', 'GET').then(function (r) {
        var d = r.data || {};
        if (!d.ok) return;
        if (typeof d.percent === 'number') {
          $('mgBarWrap').style.display = 'flex';
          $('mgBar').style.width = Math.max(0, Math.min(100, d.percent)) + '%';
          $('mgPct').textContent = Math.max(0, Math.min(100, d.percent)) + '%';
        }
        if (d.message) $('mgTip').textContent = d.message;
      }).catch(function () {});
    }, 700);
  }

  function previewMerge(manual) {
    if (MG_BUSY) return;
    MG_PREVIEW_SEQ += 1;
    var seq = MG_PREVIEW_SEQ;
    if (!MG_SELECTED) { $('mgTip').textContent = '请先选择一个备份'; return; }
    var sections = mgSelectedSections();
    MG_PREVIEW = null;
    mgUpdateBtn();
    if (!sections.length) {
      $('mgPreview').innerHTML = '';
      mgPreviewLoading(false);
      $('mgTip').textContent = '请至少选择一个合并类别';
      return;
    }
    $('mgPreviewBtn').disabled = true;
    $('mgTip').textContent = '正在预览，不会写入任何数据…';
    mgPreviewLoading(true, '正在比对 ' + MG_SELECTED + '…');
    api('/api/export/merge/preview', 'POST', { name: MG_SELECTED, sections: sections }).then(function (r) {
      if (seq !== MG_PREVIEW_SEQ) return;
      $('mgPreviewBtn').disabled = false;
      var d = r.data || {};
      if (!ok(r)) {
        MG_PREVIEW = null;
        $('mgPreview').innerHTML = '';
        mgPreviewLoading(false);
        $('mgTip').textContent = '预览失败：' + (d.message || '未知错误');
        mgUpdateBtn();
        return;
      }
      MG_PREVIEW = d;
      var modal = mgModalEl();
      var scrollTop = modal ? modal.scrollTop : 0;
      $('mgPreview').innerHTML = mgPreviewHtml(d);
      mgPreviewLoading(false);
      if (modal) modal.scrollTop = scrollTop;
      $('mgTip').textContent = d.has_changes ? '预览不会写入数据，确认范围后再点“开始合并”。' : '没有可补充的数据';
      mgUpdateBtn();
    }).catch(function (e) {
      if (seq !== MG_PREVIEW_SEQ) return;
      $('mgPreviewBtn').disabled = false;
      MG_PREVIEW = null;
      $('mgPreview').innerHTML = '';
      mgPreviewLoading(false);
      $('mgTip').textContent = '预览失败：' + e;
      mgUpdateBtn();
    });
  }

  function openMerge() {
    MG_SELECTED = ''; MG_BUSY = false; MG_PREVIEW = null; MG_PREVIEW_SEQ += 1;
    mgStopPoll();
    if (MG_PREVIEW_TIMER) { clearTimeout(MG_PREVIEW_TIMER); MG_PREVIEW_TIMER = null; }
    $('mgTip').textContent = ''; $('mgPreview').innerHTML = '';
    mgPreviewLoading(false);
    $('mgBarWrap').style.display = 'none'; $('mgBar').style.width = '0%'; $('mgPct').textContent = '0%';
    $('mgSections').innerHTML = mgSectionsHtml();
    if (!MG_SECTIONS_BOUND) {
      MG_SECTIONS_BOUND = true;
      $('mgSections').addEventListener('change', function () {
        if (MG_BUSY) return;
        MG_PREVIEW_SEQ += 1;
        MG_PREVIEW = null;
        mgUpdateBtn();
        if (MG_PREVIEW_TIMER) clearTimeout(MG_PREVIEW_TIMER);
        MG_PREVIEW_TIMER = setTimeout(function () { previewMerge(); }, 300);
      });
    }
    mgUpdateBtn();
    $('mgList').innerHTML = '<div class="empty">正在读取备份…</div>';
    $('mergeModal').className = 'modal-mask show';
    api('/api/export/backups', 'GET').then(function (r) {
      var bs = (r.data || {}).backups || [];
      if (!bs.length) {
        $('mgList').innerHTML = '<div class="empty">还没有备份文件，请先把另一台电脑的备份放入 data\\exports</div>';
        mgUpdateBtn();
        return;
      }
      $('mgList').innerHTML = backupRowsHtml(bs, 'selectMerge');
      MG_SELECTED = bs[0].name;
      var first = $('mgList').firstChild; if (first) first.classList.add('sel');
      previewMerge();
    }).catch(function (e) {
      $('mgList').innerHTML = '<div class="empty">读取失败：' + esc(String(e)) + '</div>';
      mgUpdateBtn();
    });
  }
  window.openMerge = openMerge;

  function selectMerge(el) {
    if (MG_BUSY) return;
    var all = document.querySelectorAll('#mgList .bkrow');
    for (var i = 0; i < all.length; i++) all[i].classList.remove('sel');
    el.classList.add('sel'); MG_SELECTED = el.getAttribute('data-name') || '';
    MG_PREVIEW = null;
    $('mgTip').textContent = '';
    previewMerge();
  }
  window.selectMerge = selectMerge;

  function closeMerge() {
    if (MG_BUSY) { toast('合并正在进行，请稍候'); return; }
    MG_PREVIEW_SEQ += 1;
    if (MG_PREVIEW_TIMER) { clearTimeout(MG_PREVIEW_TIMER); MG_PREVIEW_TIMER = null; }
    mgPreviewLoading(false);
    $('mergeModal').className = 'modal-mask';
  }
  window.closeMerge = closeMerge;

  function mergeSelected() {
    if (MG_BUSY) return;
    if (!MG_SELECTED) { $('mgTip').textContent = '请先选择一个备份'; return; }
    var sections = mgSelectedSections();
    if (!sections.length) { $('mgTip').textContent = '请至少选择一个合并类别'; return; }
    if (!MG_PREVIEW || (MG_PREVIEW.sections || []).join(',') !== sections.join(',')) {
      $('mgTip').textContent = '合并范围已变化，正在重新预览…';
      previewMerge();
      return;
    }
    if (!MG_PREVIEW.has_changes) { $('mgTip').textContent = '没有可补充的数据'; return; }
    var docs = MG_PREVIEW.documents || {};
    if (!confirm('将向本机补充 ' + (MG_PREVIEW.summary.news || 0) + ' 条新闻/榜单、' +
      (MG_PREVIEW.summary.prices || 0) + ' 条价格、' + (MG_PREVIEW.summary.tasks || 0) +
      ' 条任务记录，新增文档 ' + (docs.added || 0) + ' 份、冲突另存 ' + (docs.conflict || 0) +
      ' 份。本机配置、密钥、持仓和调度状态不会被覆盖，继续？')) return;
    $('mgBarWrap').style.display = 'flex';
    $('mgBar').style.width = '0%'; $('mgPct').textContent = '0%';
    $('mgTip').textContent = '正在合并，程序会先自动备份本机数据…';
    mgSetBusy(true);
    mgStartPoll();
    api('/api/export/merge', 'POST', { name: MG_SELECTED, sections: sections }).then(function (r) {
      mgStopPoll();
      mgSetBusy(false);
      var d = r.data || {};
      if (!ok(r)) {
        $('mgTip').textContent = '合并失败：' + (d.message || '未知错误');
        return;
      }
      $('mgBar').style.width = '100%'; $('mgPct').textContent = '100%';
      $('mgPreview').innerHTML = mgMergeResultHtml(d);
      $('mgTip').textContent = '合并完成，本机数据已补充';
      MG_PREVIEW = null;
      mgUpdateBtn();
      toast('合并完成，本机数据已补充');
      loadState();
    }).catch(function (e) {
      mgStopPoll();
      mgSetBusy(false);
      $('mgTip').textContent = '合并失败：' + e;
    });
  }
  window.mergeSelected = mergeSelected;
  function exportTrades() {
    api('/api/export/trades', 'POST', {}).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { toast('导出失败：' + (d.message || '未知错误')); return; }
      toast('持仓 CSV 已导出'); api('/api/export/open', 'POST', { path: d.path });
    }).catch(function (e) { toast('导出失败：' + e); });
  }
  window.exportTrades = exportTrades;
  function hideToTray() {
    api('/api/window', 'POST', { action: 'hide', cap: 0 }).then(function (r) {
      if (!ok(r)) { toast('收进托盘失败：' + ((r.data || {}).message || '未知错误')); }
    }).catch(function () {});
  }
  window.hideToTray = hideToTray;
  function closeToTray() {
    api('/api/window', 'POST', { action: 'close' }).then(function (r) {
      if (!ok(r)) toast('关闭到托盘失败：' + ((r.data || {}).message || '未知错误'));
    }).catch(function () {});
  }
  window.closeToTray = closeToTray;

  /* ---------------- 任务中心 ---------------- */
  function taskStatusCn(s) {
    s = String(s || '');
    if (s === 'ok' || s === 'done') return '成功';
    if (s === 'error' || s === 'failed') return '失败';
    if (s === 'running' || s === 'firing') return '执行中';
    if (s === 'no_data') return '无数据';
    if (s === 'daily_limit') return '超限跳过';
    if (s === 'quiet') return '静默跳过';
    if (s === 'market_closed') return '休市跳过';
    return s || '—';
  }
  function taskTagCls(s) {
    s = String(s || '');
    return (s === 'ok' || s === 'done') ? 'blue' : ((s === 'error' || s === 'failed') ? 'red' : 'gray');
  }
  function fmtRemain(sec) {
    var s = parseInt(sec, 10);
    if (isNaN(s)) return '';
    if (s <= 60) return '即将到点';
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? ('还有 ' + h + ' 小时' + (m ? ' ' + m + ' 分钟' : '')) : ('还有 ' + m + ' 分钟');
  }
  function taskLatency(ms) {
    var n = parseInt(ms, 10) || 0;
    if (!n) return '';
    return n >= 1000 ? (n / 1000).toFixed(1) + ' 秒' : n + ' ms';
  }
  function triggerCn(s) {
    s = String(s || '');
    return { scheduled: '定时', manual: '手动', startup: '启动', retry: '重试' }[s] || (s || '—');
  }
  var TASK_RUNS = [], TASK_PAGE = 1, TASK_PAGE_SIZE = 6, TASK_DETAIL = null;
  var MAIL_RUNS = [], MAIL_PAGE = 1, MAIL_PAGE_SIZE = 6;
  var TASK_DOC_KIND = '', TASK_DOC_DAY = '';
  function renderTaskTimeline() {
    if (!$('taskTimeline')) return;
    var pages = Math.max(1, Math.ceil(TASK_RUNS.length / TASK_PAGE_SIZE));
    if (TASK_PAGE > pages) TASK_PAGE = pages;
    if (TASK_PAGE < 1) TASK_PAGE = 1;
    var start = (TASK_PAGE - 1) * TASK_PAGE_SIZE;
    var pageRows = TASK_RUNS.slice(start, start + TASK_PAGE_SIZE);
    $('taskTimeline').innerHTML = pageRows.length ? pageRows.map(function (x) {
      var lat = taskLatency(x.latency_ms);
      return '<div class="runrow clickable" onclick="openTaskDetail(\'' + esc(x.id) + '\')">' +
        '<div class="rhead"><b>' + esc(x.name_cn || x.task_name || '任务') + '</b>' +
        '<span class="tag ' + taskTagCls(x.status) + '">' + esc(taskStatusCn(x.status)) + '</span>' +
        '<small>' + esc(fmtBj(x.finished_at || x.started_at)) + '</small></div>' +
        '<div class="rdesc">触发：' + esc(triggerCn(x.trigger_source)) +
        (lat ? ' · 耗时 ' + esc(lat) : '') + (x.finished_at ? ' · 完成于 ' + esc(fmtBj(x.finished_at)) : '') +
        '</div>' + (x.error ? '<div class="errline">' + esc(x.error) + '</div>' : '') +
        '<div class="rclick">点开查看内容 →</div></div>';
    }).join('') : '<div class="empty">还没有任务运行记录。</div>';
    var pager = $('taskPager');
    if (pager) pager.style.display = pages > 1 ? 'flex' : 'none';
    if ($('taskPageInfo')) $('taskPageInfo').textContent = pages > 1 ? ('第 ' + TASK_PAGE + ' / ' + pages + ' 页') : '';
    if ($('taskPrev')) $('taskPrev').disabled = TASK_PAGE <= 1;
    if ($('taskNext')) $('taskNext').disabled = TASK_PAGE >= pages;
  }
  function taskPage(delta) {
    TASK_PAGE += (delta || 0);
    renderTaskTimeline();
  }
  window.taskPage = taskPage;
  function mailStatusCn(s) {
    s = String(s || '');
    return { ok: '已发送', sent: '已发送', failed: '发送失败', error: '发送失败', pending: '待发送' }[s] || (s || '—');
  }
  function mailStatusCls(s) {
    s = String(s || '');
    return (s === 'ok' || s === 'sent') ? 'blue' : ((s === 'failed' || s === 'error') ? 'red' : 'gray');
  }
  function reportTypeCn(t) {
    t = String(t || '');
    return { daily_all: '每日综合', daily_stock: '每日股市', daily_brief: '每日黄金',
             daily_news: '每日新闻', daily_mil: '每日军事', daily_summary: '每日总结',
             digest_all: '综合汇总', digest_brief: '黄金汇总', digest_stock: '股市汇总',
             flash: '黄金快报', history_analysis: '时段研判' }[t] || (t || '报告');
  }
  function renderTaskMails() {
    if (!$('taskMailList')) return;
    var pages = Math.max(1, Math.ceil(MAIL_RUNS.length / MAIL_PAGE_SIZE));
    if (MAIL_PAGE > pages) MAIL_PAGE = pages;
    if (MAIL_PAGE < 1) MAIL_PAGE = 1;
    var start = (MAIL_PAGE - 1) * MAIL_PAGE_SIZE;
    var pageRows = MAIL_RUNS.slice(start, start + MAIL_PAGE_SIZE);
    $('taskMailList').innerHTML = pageRows.length ? pageRows.map(function (x) {
      var canOpen = x.report_id ? '<button class="btn sm" onclick="openReport(' + x.report_id + ')">预览报告</button>' : '';
      return '<div class="runrow">' +
        '<div class="rhead"><b>' + esc(x.subject || '（无主题记录）') + '</b>' +
        '<span class="tag ' + mailStatusCls(x.status) + '">' + esc(mailStatusCn(x.status)) + '</span>' +
        '<small>' + esc(fmtBj(x.sent_at)) + '</small></div>' +
        '<div class="rdesc">' + esc(reportTypeCn(x.report_type)) +
        ' · 收件人 ' + esc(x.recipient || '—') + ' · 渠道 ' + esc(x.channel || '—') +
        (x.attempt_count ? ' · 尝试 ' + esc(x.attempt_count) + ' 次' : '') + '</div>' +
        (x.error ? '<div class="errline">' + esc(x.error) + '</div>' : '') +
        (canOpen ? '<div class="rclick">' + canOpen + '</div>' : '') + '</div>';
    }).join('') : '<div class="empty">还没有邮件发送记录。</div>';
    if ($('taskMailSub')) $('taskMailSub').textContent = '最近邮件记录 · 共 ' + MAIL_RUNS.length + ' 封 · 每页 6 条';
    var pager = $('mailPager');
    if (pager) pager.style.display = pages > 1 ? 'flex' : 'none';
    if ($('mailPageInfo')) $('mailPageInfo').textContent = pages > 1 ? ('第 ' + MAIL_PAGE + ' / ' + pages + ' 页') : '';
    if ($('mailPrev')) $('mailPrev').disabled = MAIL_PAGE <= 1;
    if ($('mailNext')) $('mailNext').disabled = MAIL_PAGE >= pages;
  }
  function mailPage(delta) {
    MAIL_PAGE += (delta || 0);
    renderTaskMails();
  }
  window.mailPage = mailPage;
  function taskResult(raw) {
    if (!raw) return '无运行结果字段';
    try {
      var obj = JSON.parse(raw);
      return '<pre class="tdjson">' + esc(JSON.stringify(obj, null, 2)) + '</pre>';
    } catch (e) {
      return '<pre class="tdjson">' + esc(raw) + '</pre>';
    }
  }
  function openTaskDetail(id) {
    var r = null;
    for (var i = 0; i < TASK_RUNS.length; i++) {
      if (String(TASK_RUNS[i].id) === String(id)) { r = TASK_RUNS[i]; break; }
    }
    if (!r) return;
    TASK_DETAIL = r;
    $('tdTitle').textContent = r.name_cn || r.task_name || '任务详情';
    $('tdStatus').className = 'tag ' + taskTagCls(r.status);
    $('tdStatus').textContent = taskStatusCn(r.status);
    $('tdWhen').textContent = fmtBj(r.finished_at || r.started_at);
    $('tdMeta').innerHTML = [
      ['任务标识', r.task_name || '—'],
      ['触发来源', triggerCn(r.trigger_source)],
      ['开始时间', fmtBj(r.started_at)],
      ['完成时间', fmtBj(r.finished_at)],
      ['耗时', taskLatency(r.latency_ms) || '—'],
      ['记录编号', String(r.id || '—')]
    ].map(function (x) {
      return '<div class="tdmeta"><span>' + x[0] + '</span><b>' + esc(x[1]) + '</b></div>';
    }).join('');
    $('tdResult').innerHTML = taskResult(r.source_status_json);
    $('tdError').textContent = r.error || '无';
    $('tdError').style.color = r.error ? '#A33' : '';
    var docMap = { 'daily:news': 'news', 'daily:brief': 'brief', 'daily:stock': 'stock', 'daily:mil': 'mil' };
    TASK_DOC_KIND = docMap[r.task_name] || '';
    TASK_DOC_DAY = String(r.started_at || '').slice(0, 10);
    var btn = $('tdDocBtn');
    if (btn) btn.style.display = (TASK_DOC_KIND && TASK_DOC_DAY && r.status === 'ok') ? '' : 'none';
    $('taskModal').className = 'modal-mask show';
  }
  window.openTaskDetail = openTaskDetail;
  function closeTaskDetail() { $('taskModal').className = 'modal-mask'; }
  window.closeTaskDetail = closeTaskDetail;
  function openTaskDoc() {
    if (!TASK_DOC_KIND || !TASK_DOC_DAY) return;
    var q = '/api/daily/docs?kind=' + encodeURIComponent(TASK_DOC_KIND) +
      '&start=' + TASK_DOC_DAY + '&end=' + TASK_DOC_DAY;
    api(q).then(function (r) {
      var d = r.data || {};
      var doc = (d.docs || []).filter(function (x) { return x.day === TASK_DOC_DAY; })[0];
      if (!doc || !doc.path) { toast('当天没有找到对应文档'); return; }
      closeTaskDetail();
      viewDocPath(doc.path);
    }).catch(function (e) { toast('打开文档失败：' + e); });
  }
  window.openTaskDoc = openTaskDoc;
  function loadScheduler() {
    return api('/api/scheduler/status').then(function (r) {
      var d = r.data || {};
      if (!ok(r)) {
        if ($('taskNow')) $('taskNow').textContent = '读取失败';
        if ($('taskUpcoming')) $('taskUpcoming').innerHTML = '<div class="empty">任务状态读取失败</div>';
        return;
      }
      CP.sched = d;
      if (CP.loaded) { cpRenderTasks(); cpRenderCal(); cpRenderStrip(); }
      if (!$('taskUpcoming')) return;
      $('taskNow').textContent = d.running
        ? ('调度器运行中' + (d.daily_running ? ' · 文档任务执行中' : ''))
        : '调度器未运行';
      $('taskClock').textContent = '本机时间 ' + fmtBj(d.now);
      $('taskNextPush').textContent = '下一次自定义推送：' + (d.next_push || '无');
      $('taskHint').textContent = d.busy || d.daily_running
        ? '每日任务正在写文档，此时不会再启动第二个文档任务。' : '';

      var up = d.upcoming || d.next || [];
      $('taskUpcoming').innerHTML = up.length ? up.map(function (x) {
        var last = x.last_status
          ? '<span class="jmeta">上次：' + esc(taskStatusCn(x.last_status)) + ' · ' + esc(fmtBj(x.last_at)) + '</span>'
          : '';
        return '<div class="jobcard">' +
          '<div class="jtime"><b>' + esc(x.time || '—') + '</b><span>' +
          (x.tomorrow ? '明天' : '今天') + '</span></div>' +
          '<div class="jbody"><div class="jtit"><b>' + esc(x.label || x.kind) + '</b>' +
          '<span class="tag ' + (x.source === 'slot' ? 'gray' : 'blue') + '">' +
          (x.source === 'slot' ? '自定义时点' : '每日任务') + '</span>' +
          '<span class="jd">' + esc(fmtRemain(x.seconds)) + '</span></div>' +
          '<div class="jdesc">' + esc(x.desc || '') + '</div>' +
          '<div class="jmeta">执行时间 ' + esc(fmtBj(x.at)) + (last ? last : '') + '</div>' +
          '</div></div>';
      }).join('') : '<div class="empty">没有已启用的定时任务；到设置页开启每日内容或添加推送时点。</div>';

      var statusRows = [
        ['调度线程', d.running ? '运行中' : '已停止', d.running ? 'blue' : 'red'],
        ['日报/汇总线程', d.daily_running ? '执行中' : '空闲', d.daily_running ? 'blue' : 'gray'],
        ['补生成线程', d.catchup_running ? '执行中' : '空闲', d.catchup_running ? 'blue' : 'gray'],
        ['文档任务互斥', d.busy ? '正在占用' : '空闲', d.busy ? 'blue' : 'gray']
      ];
      $('taskStatus').innerHTML = (d.current_job
        ? '<div class="kvrow"><span>当前执行</span><b class="tag blue">' + esc(d.current_job) + '</b></div>'
        : '') + statusRows.map(function (r) {
        return '<div class="kvrow"><span>' + r[0] + '</span><b class="tag ' + r[2] + '">' + r[1] + '</b></div>';
      }).join('');

      var fails = d.failures || [];
      $('taskFailCount').textContent = fails.length ? ('共 ' + fails.length + ' 条失败记录') : '暂无失败记录';
      $('taskFailures').innerHTML = fails.length ? fails.map(function (x) {
        var retry = x.key
          ? '<button class="btn sm" data-k="' + esc(x.key) + '" onclick="retrySlot(this.getAttribute(\'data-k\'))">重试</button>'
          : '';
        var lat = taskLatency(x.latency_ms);
        return '<div class="failrow"><div class="fhead"><b>' + esc(x.name || '任务') + '</b>' +
          '<span class="tag red">' + esc(taskStatusCn(x.status)) + '</span>' +
          '<small>' + esc(fmtBj(x.at)) + '</small></div>' +
          '<div class="fmsg">' + esc(x.error || '任务返回错误，详情见运行日志') + '</div>' +
          '<div class="fmeta">来源：' + (x.source === 'slot' ? '定时时点' : '任务运行') +
          (x.trigger ? ' · 触发：' + esc(triggerCn(x.trigger)) : '') + (lat ? ' · 耗时 ' + esc(lat) : '') +
          (retry ? ' ' + retry : '') + '</div></div>';
      }).join('') : '<div class="empty">最近没有失败记录。任务成功或正常跳过不会显示在这里。</div>';

      TASK_RUNS = (d.recent_tasks || []).filter(function (x) { return x.task_name !== 'pipeline:prices'; });
      var polls = d.price_poll_count !== undefined ? d.price_poll_count :
        ((d.recent_tasks || []).length - TASK_RUNS.length);
      if ($('taskTimelineSub')) {
        $('taskTimelineSub').textContent = '文档、汇总与采集任务 · 每页 6 条' + (polls ? ' · 已折叠 ' + polls + ' 次价格轮询' : '');
      }
      renderTaskTimeline();
      MAIL_RUNS = d.recent_mails || [];
      renderTaskMails();
    }).catch(function (e) {
      if ($('taskNow')) $('taskNow').textContent = '读取失败：' + e;
      if ($('taskUpcoming')) $('taskUpcoming').innerHTML = '<div class="empty">读取任务状态失败：' + esc(e) + '</div>';
    });
  }
  window.loadScheduler = loadScheduler;
  function retrySlot(key) {
    if (!confirm('清除 ' + key + ' 的完成标记，让调度器下一轮重试？')) return;
    api('/api/scheduler/retry', 'POST', { key: key }).then(function (r) {
      var d = r.data || {};
      toast(d.ok ? '已安排重试' : ('失败：' + (d.message || '未知错误')));
      loadScheduler();
    }).catch(function (e) { toast('重试失败：' + e); });
  }
  window.retrySlot = retrySlot;

  /* ---------------- 存储 / 提醒 / 配置向导 ---------------- */
  function saveKnowledgeLimits() {
    var kn = {
      file_mb: parseInt($('f_kb_file_mb').value, 10) || 200,
      folder_gb: parseInt($('f_kb_folder_gb').value, 10) || 10,
      folder_files: parseInt($('f_kb_folder_files').value, 10) || 10000
    };
    api('/api/config', 'POST', { config: { knowledge: kn }, summary: '知识库容量设置' }).then(function (r) {
      if (!ok(r)) { toast('保存失败：' + ((r.data || {}).message || '未知错误')); loadConfig(); return; }
      toast('知识库容量已保存，下一次扫描生效');
      loadConfig(); loadState();
    });
  }
  window.saveKnowledgeLimits = saveKnowledgeLimits;

  function saveStorage() {
    var st = { keep_body_days: parseInt($('f_keep_body_days').value, 10) || 0,
               keep_cache_days: parseInt($('f_keep_cache_days').value, 10) || 0,
               backup_keep: parseInt($('f_backup_keep') && $('f_backup_keep').value, 10) || 10 };
    api('/api/config', 'POST', { config: { storage: st }, summary: '存储清理设置' }).then(function (r) {
      if (!ok(r)) { toast('保存失败：' + ((r.data || {}).message || '未知错误')); return; }
      toast('清理设置已保存'); loadConfig();
    });
  }
  window.saveStorage = saveStorage;

  /* ---------------- 局域网同步与邮件防重 ---------------- */
  function fmtSyncTime(v) {
    if (!v) return '尚未同步';
    return String(v).replace('T', ' ').slice(5, 16);
  }
  function renderSync(st) {
    syncState = st || {};
    var onN = (st.online_count || 0) + 1;
    var tag = $('syncOnlineTag');
    if (!st.auto_sync) { tag.className = 'tag line'; tag.textContent = '本机未参与'; }
    else { tag.className = 'tag blue'; tag.textContent = onN + ' 台在线'; }
    $('syncIp').textContent = (st.local_ip || '127.0.0.1') + (st.auto_sync ? '' : ' · 未开启');
    $('syncMail').textContent = st.email_masked || '未配置邮箱';
    $('syncLast').textContent = fmtSyncTime(st.last_sync);
    $('syncFullLast').textContent = fmtSyncTime(st.last_full_sync);
    var fs = st.full_sync || {};
    var fullBtn = $('syncFullBtn');
    if (fullBtn) fullBtn.disabled = !st.auto_sync || !!fs.running;
    var ft = '';
    if (fs.running) ft = '全量同步：' + (fs.message || '处理中…') + '（' + (fs.percent || 0) + '%）';
    else if (fs.finished_at) ft = '最近全量同步：' + (fs.message || '已完成');
    else if (fs.error) ft = '最近全量同步失败：' + fs.error;
    else if (!st.auto_sync) ft = '打开自动同步后，可从在线设备拉取新闻、文档、任务等全量数据。';
    $('syncFullTip').textContent = ft;
    var rows = st.rows || [];
    $('syncList').innerHTML = rows.map(function (r) {
      var self = !!r.self;
      var dot = r.online || self ? ' on' : '';
      var autoOn = !!r.auto_sync;
      var mailOn = !!r.mail_dedupe;
      var autoDis = self ? '' : ' disabled title="请在对方设备上修改"';
      var mailDis = (!self || !st.auto_sync || !st.smtp_configured) ? ' disabled' : '';
      var mailTitle = (!self) ? ' title="请在对方设备上修改"' : (!st.auto_sync ? ' title="请先打开自动同步"' : (!st.smtp_configured ? ' title="请先在上方配置 SMTP 发件邮箱"' : ''));
      return '<tr data-id="' + esc(r.id) + '">' +
        '<td><div class="dev"><span class="dot' + dot + '"></span><b>' + esc(r.name || '未命名设备') + '</b>' +
        (self ? '<span class="tag line">本机</span>' : '') + '</div></td>' +
        '<td>' + esc(r.ip || '—') + '</td>' +
        '<td>' + esc(r.email_masked || '未配置邮箱') + '</td>' +
        '<td class="ctr"><button class="sw' + (autoOn ? ' on' : '') + '"' + autoDis +
        (self ? ' onclick="toggleSyncSelf(\'auto_sync\',this)"' : '') + '><i></i></button></td>' +
        '<td class="ctr"><button class="sw' + (mailOn ? ' on' : '') + '"' + mailDis + mailTitle +
        (self ? ' onclick="toggleSyncSelf(\'mail_dedupe\',this)"' : '') + '><i></i></button></td>' +
        '<td class="ctr">' + (self ? '<span class="hint">—</span>' :
          (r.online ? '<button class="btn sm" data-peer="' + esc(r.id) + '" data-name="' +
            esc(r.name || '未命名设备') + '" onclick="openPlatformSync(this)">同步平台</button>' :
            '<span class="hint" title="' + esc((r.last_error ? '连接失败：' + r.last_error + '；' : '') +
              '最后在线：' + (r.last_seen || '未知')) + '">离线</span>')) + '</td>' +
        '</tr>';
    }).join('') || '<tr><td colspan="6" class="empty">还没有设备，点「添加设备」开始</td></tr>';
    var tip = '自动同步关闭时，本机不参与局域网账本；邮件防重仅在「自动同步开 + 本机 SMTP 已配置」时生效。对方的开关需要在对方电脑上修改。';
    if (!st.smtp_configured) tip = '还没有配置 SMTP 发件邮箱：自动同步可以开，但邮件防重不会生效。请先在上方「邮箱配置」里填写发件邮箱与授权码。';
    if (st.last_error) tip += ' 最近错误：' + st.last_error;
    $('syncTip').textContent = tip;
    renderSyncDiscovered(st.discovered || []);
  }
  function loadSyncStatus(silent) {
    api('/api/sync/status').then(function (r) {
      if (r.status === 200 && r.data && r.data.ok) renderSync(r.data);
      else if (!silent) toast('同步状态读取失败：' + ((r.data || {}).message || '未知错误'));
    }).catch(function (e) { if (!silent) toast('同步状态读取失败：' + e); });
  }
  window.loadSyncStatus = loadSyncStatus;
  function startSyncPoll() {
    stopSyncPoll();
    loadSyncStatus(true);
    syncTimer = setInterval(function () { loadSyncStatus(true); }, 5000);
  }
  function stopSyncPoll() {
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  }
  window.startSyncPoll = startSyncPoll;
  window.stopSyncPoll = stopSyncPoll;
  function toggleSyncSelf(kind, el) {
    if (!syncState) return;
    var auto = kind === 'auto_sync' ? !syncState.auto_sync : syncState.auto_sync;
    var mail = kind === 'mail_dedupe' ? !syncState.mail_dedupe : syncState.mail_dedupe;
    el.disabled = true;
    api('/api/sync/settings', 'POST', { auto_sync: auto, mail_dedupe: mail }).then(function (r) {
      if (!ok(r)) { toast('保存失败：' + ((r.data || {}).message || '未知错误')); el.disabled = false; return; }
      if (auto && !syncState.smtp_configured) toast('自动同步已开；邮件防重要等 SMTP 配置完成后再生效');
      else toast(auto ? '本机已加入局域网同步' : '本机已退出局域网同步');
      renderSync((r.data || {}).status || {});
      loadConfig();
    }).catch(function (e) { el.disabled = false; toast('保存失败：' + e); });
  }
  window.toggleSyncSelf = toggleSyncSelf;
  function saveSyncSettings() {
    if (!syncState) { toast('同步状态还没读取完'); return; }
    api('/api/sync/settings', 'POST', {
      auto_sync: !!syncState.auto_sync, mail_dedupe: !!syncState.mail_dedupe
    }).then(function (r) {
      if (!ok(r)) { toast('保存失败：' + ((r.data || {}).message || '未知错误')); return; }
      renderSync((r.data || {}).status || {}); toast('同步设置已保存');
    }).catch(function (e) { toast('保存失败：' + e); });
  }
  window.saveSyncSettings = saveSyncSettings;
  function syncNow() {
    api('/api/sync/now', 'POST', {}).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { toast('同步失败：' + (d.message || '未知错误')); return; }
      toast('已与 ' + (d.peers || 0) + ' 台设备同步，合并 ' + (d.merged || 0) + ' 条记录');
      loadSyncStatus(true);
    }).catch(function (e) { toast('同步失败：' + e); });
  }
  window.syncNow = syncNow;
  function syncFull() {
    if (!confirm('全量同步会从所有在线已配对设备拉取新闻、文档、任务、研判、报告、历史等数据，按「合并导入」规则补缺：不覆盖本机，同名不同内容的文档另存副本。同步前会自动备份本机。是否继续？')) return;
    api('/api/sync/full', 'POST', {}).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { toast('全量同步未开始：' + (d.message || '未知错误')); return; }
      toast('已开始全量同步，正在检查在线设备');
      loadSyncStatus(true);
    }).catch(function (e) { toast('全量同步失败：' + e); });
  }
  window.syncFull = syncFull;
  var platformSyncPeer = null;
  function openPlatformSync(el) {
    if (!el) return;
    platformSyncPeer = { id: el.getAttribute('data-peer') || '', name: el.getAttribute('data-name') || '对方设备' };
    $('platformSyncPeer').textContent = platformSyncPeer.name;
    $('platformSyncMsg').textContent = '';
    $('platformSyncList').innerHTML = '<div class="hint">正在读取本机平台登录状态…</div>';
    $('platformSyncModal').className = 'modal-mask show';
    api('/api/platforms/status').then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { $('platformSyncList').innerHTML = '<div class="hint">读取失败：' + esc(d.message || '未知错误') + '</div>'; return; }
      var list = (d.platforms || []).filter(function (p) { return !!p.logged_in; });
      if (!list.length) {
        $('platformSyncList').innerHTML = '<div class="hint">本机还没有已登录的平台。请先在「平台登录」里登录，再回来同步。</div>';
        updatePlatformSyncCount(); return;
      }
      $('platformSyncList').innerHTML = list.map(function (p) {
        return '<label><input type="checkbox" data-key="' + esc(p.key) + '" onchange="updatePlatformSyncCount()">' +
          '<b>' + esc(p.name || p.key) + '</b><span>已登录</span></label>';
      }).join('');
      updatePlatformSyncCount();
    }).catch(function (e) {
      $('platformSyncList').innerHTML = '<div class="hint">读取失败：' + esc(e) + '</div>';
    });
  }
  window.openPlatformSync = openPlatformSync;
  function closePlatformSync() { $('platformSyncModal').className = 'modal-mask'; platformSyncPeer = null; }
  window.closePlatformSync = closePlatformSync;
  function platformSyncChecks() {
    return Array.prototype.slice.call($('platformSyncList').querySelectorAll('input[type=checkbox]'));
  }
  function updatePlatformSyncCount() {
    var n = platformSyncChecks().filter(function (x) { return x.checked; }).length;
    var btn = $('platformSyncBtn');
    if ($('platformSyncCount')) $('platformSyncCount').textContent = '已选 ' + n + ' 个';
    if (btn) { btn.disabled = (n === 0); btn.textContent = '开始同步'; }
  }
  window.updatePlatformSyncCount = updatePlatformSyncCount;
  function selectAllPlatformSync() {
    platformSyncChecks().forEach(function (x) { x.checked = true; });
    updatePlatformSyncCount();
  }
  window.selectAllPlatformSync = selectAllPlatformSync;
  function clearAllPlatformSync() {
    platformSyncChecks().forEach(function (x) { x.checked = false; });
    updatePlatformSyncCount();
  }
  window.clearAllPlatformSync = clearAllPlatformSync;
  function runPlatformSync() {
    if (!platformSyncPeer) { toast('请先选择要同步到的设备'); return; }
    var keys = platformSyncChecks().filter(function (x) { return x.checked; })
      .map(function (x) { return x.getAttribute('data-key'); }).filter(Boolean);
    if (!keys.length) { toast('请至少勾选一个平台'); return; }
    if (!confirm('将把本机 ' + keys.length + ' 个平台的登录 Cookie 加密发送到「' + platformSyncPeer.name +
      '」，对方同平台原有登录会被覆盖。只应同步给你信任的电脑。是否继续？')) return;
    var btn = $('platformSyncBtn');
    btn.disabled = true; btn.textContent = '同步中…';
    $('platformSyncMsg').textContent = '正在读取本机 Cookie 并发送，请稍候…';
    api('/api/sync/platforms', 'POST', { peer_id: platformSyncPeer.id, platforms: keys }).then(function (r) {
      var d = r.data || {};
      btn.disabled = false; btn.textContent = '开始同步';
      if (!ok(r)) {
        var parts = [d.message || '同步失败'];
        (d.skipped || []).forEach(function (x) { parts.push((x.name || x.platform || '') + '：' + (x.reason || '跳过')); });
        $('platformSyncMsg').textContent = parts.join('；');
        toast('平台同步失败：' + (d.message || '未知错误'));
        return;
      }
      var bad = (d.results || []).filter(function (x) { return !x.ok; });
      var skipped = d.skipped || [];
      var text = d.message || '平台登录态已同步';
      if (bad.length) text += '；失败：' + bad.map(function (x) { return (x.name || x.key) + ' ' + (x.message || ''); }).join('、');
      if (skipped.length) text += '；跳过：' + skipped.map(function (x) { return (x.name || x.platform) + ' ' + (x.reason || ''); }).join('、');
      $('platformSyncMsg').textContent = text;
      toast('已同步到「' + (d.peer || platformSyncPeer.name) + '」：' + (d.message || '完成'));
      if (!bad.length) setTimeout(closePlatformSync, 1200);
    }).catch(function (e) {
      btn.disabled = false; btn.textContent = '开始同步';
      $('platformSyncMsg').textContent = '同步失败：' + e;
      toast('平台同步失败：' + e);
    });
  }
  window.runPlatformSync = runPlatformSync;
  function renderSyncDiscovered(list) {
    var box = $('syncDiscoverList');
    if (!box) return;
    list = list || [];
    box.innerHTML = list.length ? list.map(function (d) {
      return '<div class="sd"><span class="dot on" style="width:7px;height:7px;border-radius:50%;background:#16A36A"></span>' +
        '<b>' + esc(d.name || '未命名设备') + '</b><span class="mono">' + esc(d.ip || '') + '</span>' +
        '<span class="tag line">' + esc(d.email_masked || '未配置邮箱') + '</span>' +
        '<button class="btn sm" onclick="useSyncDevice(\'' + esc(d.ip || '') + '\',' + (d.p2p_port || 45871) + ')">填入</button></div>';
    }).join('') : '<div class="hint">还没有发现未配对设备。确认两台电脑在同一局域网、都打开了自动同步，再点「搜索局域网设备」。</div>';
  }
  function openSyncAdd() {
    $('syncModal').className = 'modal-mask show';
    $('syncPairCode').textContent = (syncState && syncState.pair_code) || '—';
    renderSyncDiscovered((syncState && syncState.discovered) || []);
    loadSyncStatus(true);
    setTimeout(function () { $('syncHost').focus(); }, 80);
  }
  window.openSyncAdd = openSyncAdd;
  function closeSyncAdd() { $('syncModal').className = 'modal-mask'; }
  window.closeSyncAdd = closeSyncAdd;
  function useSyncDevice(ip, port) {
    $('syncHost').value = ip || '';
    $('syncPort').value = port || 45871;
    $('syncCode').focus();
  }
  window.useSyncDevice = useSyncDevice;
  function makePairCode() {
    api('/api/sync/pair/start', 'POST', {}).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { toast('生成失败：' + (d.message || '未知错误')); return; }
      $('syncPairCode').textContent = d.code || '—';
      $('syncPairHint').textContent = '配对码 ' + (d.code || '') + '，5 分钟内有效；请到对方电脑的「添加设备」里填写本机 IP ' +
        (d.ip || '') + ' 与端口 ' + (d.p2p_port || 45871) + '。';
    }).catch(function (e) { toast('生成失败：' + e); });
  }
  window.makePairCode = makePairCode;
  function discoverSync() {
    var btn = document.querySelector('#syncModal button[onclick="discoverSync()"]');
    var old = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '搜索中…'; }
    var subnets = (($('syncScanSubnets') && $('syncScanSubnets').value) || '').trim();
    api('/api/sync/discover', 'POST', { subnets: subnets }).then(function (r) {
      var d = r.data || {};
      if (btn) { btn.disabled = false; btn.textContent = old || '搜索局域网 / 蒲公英'; }
      if (!ok(r)) { toast('搜索失败：' + (d.message || '未知错误')); return; }
      renderSyncDiscovered(d.discovered || []);
      var scan = d.scan || {};
      toast('已扫描 ' + (scan.hosts || 0) + ' 个地址，发现 ' + ((d.discovered || []).length) +
        ' 台未配对设备' + (scan.truncated ? '（网段过大，已截断）' : ''));
      loadSyncStatus(true);
    }).catch(function (e) {
      if (btn) { btn.disabled = false; btn.textContent = old || '搜索局域网 / 蒲公英'; }
      toast('搜索失败：' + e);
    });
  }
  window.discoverSync = discoverSync;
  function pairSyncDevice() {
    var host = ($('syncHost').value || '').trim();
    var port = parseInt($('syncPort').value, 10) || 45871;
    var code = ($('syncCode').value || '').trim();
    if (!host) { toast('请填写对方 IP'); return; }
    if (!/^\d{6}$/.test(code)) { toast('配对码是 6 位数字'); return; }
    api('/api/sync/pair', 'POST', { host: host, port: port, code: code }).then(function (r) {
      var d = r.data || {};
      if (!ok(r)) { toast('配对失败：' + (d.message || '未知错误')); return; }
      toast('已配对：' + ((d.peer || {}).name || host));
      closeSyncAdd(); loadSyncStatus(true);
    }).catch(function (e) { toast('配对失败：' + e); });
  }
  window.pairSyncDevice = pairSyncDevice;

  function openSetup() {
    var s = (C && C.smtp) || {}, d = (C && C.deepseek) || {};
    $('wz_user').value = s.user || ''; $('wz_host').value = s.host || 'smtp.qq.com';
    $('wz_port').value = s.port || 465; $('wz_security').value = s.security || 'ssl_tls';
    $('wz_cred').value = ''; $('wz_to').value = (s.to || []).join(', ') || (s.user || '');
    $('wz_ds').value = ''; $('wz_time').value = ((C && C.daily_all) || {}).time || '20:30';
    $('setupTip').textContent = '';
    $('setupModal').className = 'modal-mask show';
  }
  window.openSetup = openSetup;
  function closeSetup(done) {
    $('setupModal').className = 'modal-mask';
    if (done) api('/api/config', 'POST', { config: { setup: { done: true } }, summary: '配置向导已跳过' });
  }
  window.closeSetup = closeSetup;
  function setupConfig(markDone) {
    var user = $('wz_user').value.trim(), to = ($('wz_to').value.trim() || user);
    var cfg = {
      smtp: { enabled: !!user, host: $('wz_host').value.trim(), port: parseInt($('wz_port').value, 10) || 465,
              security: $('wz_security').value, user: user,
              to: to.split(/[,，;]/).map(function (x) { return x.trim(); }).filter(Boolean),
              credential: $('wz_cred').value || '__KEEP_EXISTING__' },
      deepseek: { api_key: $('wz_ds').value || '__KEEP_EXISTING__' },
      daily_all: { time: $('wz_time').value || '20:30', send_mail: true },
      setup: { done: markDone === true }
    };
    return cfg;
  }
  function testSetupMail() {
    api('/api/config', 'POST', { config: setupConfig(false), summary: '配置向导保存并测试' }).then(function (r) {
      if (!ok(r)) { $('setupTip').textContent = '保存失败：' + ((r.data || {}).message || '未知错误'); return; }
      api('/api/test/mail', 'POST', {}).then(function (r2) {
        var d = r2.data || {};
        $('setupTip').textContent = d.ok ? '测试邮件已发出，请查收（含垃圾箱）' : ('测试失败：' + (d.message || '未知错误'));
      });
    });
  }
  window.testSetupMail = testSetupMail;
  function finishSetup() {
    api('/api/config', 'POST', { config: setupConfig(true), summary: '配置向导完成' }).then(function (r) {
      if (!ok(r)) { $('setupTip').textContent = '保存失败：' + ((r.data || {}).message || '未知错误'); return; }
      closeSetup(); toast('配置已保存，每日内容会按新时间生成'); loadConfig();
    });
  }
  window.finishSetup = finishSetup;

  /* ---------------- 启动 ---------------- */
  function clock() {
    var d = new Date();
    $('clock').textContent = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
  }
  clock(); setInterval(clock, 1000);
  setHistoryPreset('6m', true);
  initWindowControls();
  document.body.classList.add('is-cockpit');
  loadState();
  loadCockpit(false);
  loadHistoryRuns();
  setTimeout(loadConfig, 300);
  setInterval(function () { if (document.visibilityState === 'visible') loadState(); }, 30000);
  setInterval(function () { if (document.visibilityState === 'visible') loadScheduler(); }, 60000);
  // 支持 ?page=xxx 直接打开指定模块（便于快捷方式与分享链接）
  var pm = /[?&]page=([a-z0-9-]+)/i.exec(location.search);
  if (pm) go(pm[1].toLowerCase());
  // 支持 ?page=daily&kind=mil 直达某个每日模块页签
  var km = /[?&]kind=(news|brief|stock|mil)/i.exec(location.search);
  if (km) setDailyKind(km[1].toLowerCase());
  // 支持 ?page=multisite&ms=bilibili 直达某个平台官方页面（嵌入当前窗口，不新建窗口）
  var mm = /[?&]ms=(bilibili|tieba|weibo|zhihu|douyin|taobao|pinduoduo|xiaohongshu|kuaishou|toutiao|netease_music)/i.exec(location.search);
  if (mm) {
    var msKey = mm[1].toLowerCase();
    go('multisite');
    setTimeout(function () { openMultiSite(msKey); }, 250);
  }
})();
