/* 外观主题：设置页渲染、即时换肤、自定义壁纸 */
(function () {
  var THEME_KEY = 'gd.ui.theme.v1';
  var WALL_KEY = 'gd.ui.wall.v1';
  var DIM_KEY = 'gd.ui.wallDim.v1';
  var THEMES = [
    { key: 'light', name: '标准浅色', desc: '经典浅灰蓝，白卡片' },
    { key: 'dark', name: '深色', desc: '深蓝黑底，适合夜间' },
    { key: 'warm', name: '暖色护眼', desc: '米白低蓝光，柔和耐看' },
    { key: 'system', name: '跟随系统', desc: '自动跟随 Windows 深浅色' },
    { key: 'ds-day', name: 'DeepSeek 娘 · 白昼', desc: '鲸鱼少女，冰蓝晨光' },
    { key: 'ds-night', name: 'DeepSeek 娘 · 深夜', desc: '霓虹鲸群，深蓝夜色' }
    ,
  ];
  var VALID = THEMES.map(function (t) { return t.key; });
  var current = '';

  function $(id) { return document.getElementById(id); }
  function say(msg) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'toast show';
    clearTimeout(say._t);
    say._t = setTimeout(function () { t.className = 'toast'; }, 2600);
  }
  function systemDark() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); }
    catch (e) { return false; }
  }
  function label(key) {
    if (key === 'system') return '跟随系统 · ' + (systemDark() ? '深色' : '浅色');
    for (var i = 0; i < THEMES.length; i++) if (THEMES[i].key === key) return THEMES[i].name;
    return '标准浅色';
  }

  function previewHtml(t) {
    if (t.key === 'ds-day' || t.key === 'ds-night') {
      var night = t.key === 'ds-night';
      var img = night ? '/ui/assets/deepseek-night.webp' : '/ui/assets/deepseek-day.webp';
      return '<span class="ap-prev ds" style="background-image:url(\'' + img + '\')">' +
        '<span class="ap-top" style="background:' + (night ? 'rgba(10,18,34,.82)' : 'rgba(255,255,255,.80)') + ';border-color:rgba(120,150,210,.22)"></span>' +
        '<span class="ap-side" style="background:' + (night ? 'rgba(11,20,38,.76)' : 'rgba(255,255,255,.72)') + ';border-color:rgba(120,150,210,.18)"></span>' +
        '<span class="ap-card a" style="background:' + (night ? 'rgba(18,30,54,.72)' : 'rgba(255,255,255,.70)') + ';border-color:rgba(120,150,210,.25)"></span>' +
        '<span class="ap-card b" style="background:' + (night ? 'rgba(18,30,54,.72)' : 'rgba(255,255,255,.70)') + ';border-color:rgba(120,150,210,.25)"></span>' +
        '<span class="ap-card c" style="background:' + (night ? 'rgba(18,30,54,.62)' : 'rgba(255,255,255,.62)') + ';border-color:rgba(120,150,210,.20)"></span>' +
        '<span class="ap-dot" style="background:' + (night ? '#7C9BFF' : '#4D6BFE') + '"></span></span>';
    }
    if (t.key === 'system') {
      return '<span class="ap-prev system">' +
        '<span class="ap-top" style="background:linear-gradient(90deg,#fff 50%,#1A2233 50%);border-color:rgba(110,130,170,.28)"></span>' +
        '<span class="ap-side" style="background:linear-gradient(180deg,#fff 50%,#1A2233 50%);border-color:rgba(110,130,170,.24)"></span>' +
        '<span class="ap-card a" style="background:#fff;border-color:#E3EAF4"></span>' +
        '<span class="ap-card b" style="background:#1A2233;border-color:#303C52"></span>' +
        '<span class="ap-card c" style="background:linear-gradient(90deg,#F7F9FD 50%,#222C40 50%);border-color:#303C52"></span>' +
        '<span class="ap-dot" style="background:#4B7BE8"></span></span>';
    }
    var bg, card, line, top, side, brand, text;
    if (t.key === 'dark') { bg = '#111726'; top = '#1A2233'; side = '#1A2233'; card = '#222C40'; line = '#303C52'; brand = '#6E9BFF'; }
    else if (t.key === 'warm') { bg = '#F3EEE2'; top = '#FFFCF4'; side = '#FFFCF4'; card = '#FFFCF4'; line = '#E2D8C3'; brand = '#2F5E8C'; }
    else { bg = '#F2F5FA'; top = '#fff'; side = '#fff'; card = '#fff'; line = '#E3EAF4'; brand = '#2456C4'; }
    return '<span class="ap-prev" style="background:' + bg + '">' +
      '<span class="ap-top" style="background:' + top + ';border-color:' + line + '"></span>' +
      '<span class="ap-side" style="background:' + side + ';border-color:' + line + '"></span>' +
      '<span class="ap-card a" style="background:' + card + ';border-color:' + line + '"></span>' +
      '<span class="ap-card b" style="background:' + card + ';border-color:' + line + '"></span>' +
      '<span class="ap-card c" style="background:' + card + ';border-color:' + line + '"></span>' +
      '<span class="ap-dot" style="background:' + brand + '"></span></span>';
  }

  function render() {
    var grid = $('apGrid');
    if (!grid) return;
    grid.innerHTML = THEMES.map(function (t) {
      return '<button type="button" class="ap-opt' + (current === t.key ? ' on' : '') + '" data-theme-key="' + t.key + '" onclick="AppTheme.apply(\'' + t.key + '\')">' +
        '<span class="ap-tick">✓</span>' + previewHtml(t) +
        '<span class="ap-name">' + t.name + '</span>' +
        '<span class="ap-desc">' + t.desc + '</span></button>';
    }).join('');
    updateBadge();
    updateWallUI();
  }

  function updateBadge() {
    var b = $('apCurrent');
    if (b) b.textContent = '当前：' + label(current);
  }

  function readWall() {
    try { return localStorage.getItem(WALL_KEY) || ''; } catch (e) { return ''; }
  }
  function readDim() {
    var d = 60;
    try { d = parseInt(localStorage.getItem(DIM_KEY), 10); } catch (e) {}
    if (isNaN(d)) d = 60;
    return Math.max(0, Math.min(100, d));
  }
  function applyWall(data, dim) {
    if (data) {
      document.documentElement.setAttribute('data-wall', 'on');
      document.documentElement.style.setProperty('--wall-image', 'url("' + data + '")');
    } else {
      document.documentElement.removeAttribute('data-wall');
      document.documentElement.style.removeProperty('--wall-image');
    }
    var d = dim === undefined ? readDim() : dim;
    document.documentElement.style.setProperty('--wall-veil-alpha', (0.10 + d / 100 * 0.82).toFixed(2));
    updateWallUI();
  }

  function updateWallUI() {
    var thumb = $('apWallThumb'), state = $('apWallState'), dim = $('apWallDim'), dimVal = $('apWallDimVal');
    var data = readWall();
    if (thumb) {
      if (data) {
        thumb.style.backgroundImage = 'url("' + data + '")';
        thumb.textContent = '';
      } else if (current === 'ds-day' || current === 'ds-night') {
        thumb.style.backgroundImage = 'url("/ui/assets/' + (current === 'ds-night' ? 'deepseek-night' : 'deepseek-day') + '.webp")';
        thumb.textContent = '';
      } else {
        thumb.style.backgroundImage = 'none';
        thumb.textContent = '未设置壁纸';
      }
    }
    if (state) {
      state.textContent = data ? '已设置自定义壁纸，铺满整个程序背景；只保存在本机。'
        : (current === 'ds-day' || current === 'ds-night' ? '当前使用 DeepSeek 娘内置壁纸；也可以换成本地图片。' : '选择一张本地图片铺满整个程序背景；只存本机，不上传。');
    }
    var d = readDim();
    if (dim) { dim.value = String(d); dim.disabled = !data; }
    if (dimVal) dimVal.textContent = d + '%';
  }

  function apply(key, silent) {
    if (VALID.indexOf(key) < 0) key = 'light';
    current = key;
    document.documentElement.setAttribute('data-theme', key);
    try { localStorage.setItem(THEME_KEY, key); } catch (e) {}
    var opts = $('apGrid') ? $('apGrid').querySelectorAll('.ap-opt') : [];
    for (var i = 0; i < opts.length; i++) {
      opts[i].className = 'ap-opt' + (opts[i].getAttribute('data-theme-key') === key ? ' on' : '');
    }
    updateBadge();
    updateWallUI();
    if (!silent) say('已切换：' + label(key));
  }

  function init() {
    var t = 'light';
    try { t = localStorage.getItem(THEME_KEY) || 'light'; } catch (e) {}
    current = VALID.indexOf(t) >= 0 ? t : 'light';
    document.documentElement.setAttribute('data-theme', current);
    var data = readWall();
    if (data) applyWall(data, readDim());
    render();
    try {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) mq.addEventListener('change', updateBadge);
      else if (mq.addListener) mq.addListener(updateBadge);
    } catch (e) {}
  }

  function openWallPicker() {
    var f = $('apWallFile');
    if (f) f.click();
  }

  function pickWall(input) {
    var file = input && input.files && input.files[0];
    if (!file) return;
    if (!/^image\//.test(file.type)) { say('请选择图片文件'); return; }
    if (file.size > 12 * 1024 * 1024) { say('图片超过 12MB，请先压缩'); return; }
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      try {
        var max = 1920;
        var scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var w = Math.max(1, Math.round(img.naturalWidth * scale));
        var h = Math.max(1, Math.round(img.naturalHeight * scale));
        var cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        var cx = cv.getContext('2d');
        cx.drawImage(img, 0, 0, w, h);
        var data = cv.toDataURL('image/webp', 0.82);
        if (!/^data:image\/webp/.test(data)) data = cv.toDataURL('image/jpeg', 0.86);
        if (data.length > 4500000) { say('图片太大，请换一张小一点的'); return; }
        localStorage.setItem(WALL_KEY, data);
        var d = readDim();
        applyWall(data, d);
        say('壁纸已应用（' + w + '×' + h + '）');
      } catch (e) {
        say('壁纸处理失败：' + (e.message || e));
      } finally {
        URL.revokeObjectURL(url);
        try { input.value = ''; } catch (e2) {}
      }
    };
    img.onerror = function () { URL.revokeObjectURL(url); say('图片读取失败'); };
    img.src = url;
  }

  function clearWall() {
    try { localStorage.removeItem(WALL_KEY); } catch (e) {}
    applyWall('', readDim());
    say('已清除自定义壁纸');
  }

  function setWallDim(v) {
    var d = Math.max(0, Math.min(100, parseInt(v, 10) || 0));
    try { localStorage.setItem(DIM_KEY, String(d)); } catch (e) {}
    document.documentElement.style.setProperty('--wall-veil-alpha', (0.10 + d / 100 * 0.82).toFixed(2));
    var el = $('apWallDimVal');
    if (el) el.textContent = d + '%';
  }

  window.AppTheme = {
    apply: apply, init: init, openWallPicker: openWallPicker, pickWall: pickWall,
    clearWall: clearWall, setWallDim: setWallDim, current: function () { return current; }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
