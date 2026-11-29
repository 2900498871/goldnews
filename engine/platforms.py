# -*- coding: utf-8 -*-
"""平台登录与登录态正文读取。

登录窗口使用程序内置 WebView2，所有窗口共享同一个 WebView2 用户目录：
用户在窗口里扫码/账号登录后，Cookie 留在本机浏览器配置里；程序只额外记录
“哪个平台已登录、上次登录时间”，不保存账号密码，也不把 Cookie 明文写进状态文件。

热搜链接大多是搜索页，普通 HTTP 请求拿不到 JS 渲染后的内容。这里用一个最小化后
隐藏的 WebView2 窗口加载链接，等页面渲染完再抽取正文；登录态由同一个浏览器配置共享。
"""
from __future__ import annotations

import json
import os
import re
import threading
import time

from .util import iso_bj

PLATFORMS = {
    "weibo": {
        "name": "微博",
        # 直接进 passport 登录页；weibo.com/login.php 会先跳访客页/首页，拿不到账号密码输入框
        "login_url": "https://passport.weibo.com/sso/signin?entry=miniblog&source=miniblog",
        "logout_url": "https://passport.weibo.com/sso/signout",
        "auth_cookies": ("SUB", "SUBP"),
        "hosts": ("weibo.com", "weibo.cn", "sina.com.cn", "login.sina.com.cn"),
        "selectors": ["#pl_feedlist_index", ".card-wrap", ".Feed_wrap", "article", "main"],
        # 微博未登录也会下发匿名 SUB/SUBP，不能只看 Cookie 名；用登录页/登录按钮判断
        "logged_js": r"""
(function(){
  function vis(e){if(!e) return false;var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var u=location.href;
  if(/newlogin|passport\.weibo\.com\/sso\/signin|login\.php|signin\.php/i.test(u)) return false;
  var texts=['登录/注册','登录微博','立即登录'];
  var nodes=document.querySelectorAll('a,button,div');
  for(var i=0;i<nodes.length;i++){
    var t=(nodes[i].innerText||'').replace(/\s+/g,'').trim();
    if(texts.indexOf(t)>=0 && vis(nodes[i])) return false;
  }
  var av=document.querySelector('.gn_avatar,.Avator,.avatar,[class*="avatar"]');
  if(av && vis(av)) return true;
  var name=document.querySelector('.gn_name');
  return !!(name && vis(name));
})()
""",
        "login_hint": "登录完成后关闭本窗口即可保存登录状态",
        "logout_hint": "退出微博账号后关闭本窗口",
    },
    "baidu": {
        "name": "百度",
        "login_url": "https://passport.baidu.com/v2/?login",
        "logout_url": "https://passport.baidu.com/?logout&u=https%3A%2F%2Fwww.baidu.com%2F",
        "auth_cookies": ("BDUSS",),
        "hosts": ("baidu.com",),
        "selectors": ["#content_left", "#results", ".result", "article", "main"],
        "login_hint": "登录完成后关闭本窗口即可保存登录状态",
        "logout_hint": "退出百度账号后关闭本窗口",
    },
    "douyin": {
        "name": "抖音",
        "login_url": "https://www.douyin.com/",
        "logout_url": "https://www.douyin.com/",
        "auth_cookies": ("sessionid", "sid_guard", "sid_tt"),
        "hosts": ("douyin.com", "iesdouyin.com"),
        "selectors": ["#search-result-container", "[data-e2e='search-result']", "main", "article"],
        "login_hint": "登录完成后关闭本窗口即可保存登录状态",
        "logout_hint": "请在网页右上角头像菜单里退出登录，检测到退出后会自动关闭",
    },
    "bilibili": {
        "name": "B站",
        "login_url": "https://passport.bilibili.com/login",
        "logout_url": "https://passport.bilibili.com/login?act=logout",
        "auth_cookies": ("SESSDATA",),
        "hosts": ("bilibili.com", "b23.tv"),
        "selectors": [".search-content", ".video-list", "#i_cecream", "main", "article"],
        "login_hint": "登录完成后关闭本窗口即可保存登录状态",
        "logout_hint": "退出 B 站账号后关闭本窗口",
    },
    "zhihu": {
        "name": "知乎",
        "login_url": "https://www.zhihu.com/signin",
        "logout_url": "https://www.zhihu.com/",
        "auth_cookies": ("z_c0",),
        "hosts": ("zhihu.com",),
        "selectors": [".QuestionAnswer-content", ".RichText", ".Question-main", "article", "main"],
        "login_hint": "登录完成后关闭本窗口即可保存登录状态",
        "logout_hint": "请在网页右上角头像菜单里退出登录，检测到退出后会自动关闭",
    },
    "taobao": {
        "name": "淘宝",
        "login_url": "https://login.taobao.com/member/login.jhtml",
        "logout_url": "https://www.taobao.com/",
        "auth_cookies": ("sgcookie", "_l_g_", "uc1"),
        "hosts": ("taobao.com", "tmall.com"),
        "selectors": [".tb-main", ".item-title", "#detail", "main", "article"],
        "login_hint": "登录完成后关闭本窗口即可保存登录状态",
        "logout_hint": "请在淘宝右上角头像菜单里退出登录，检测到退出后会自动关闭",
    },
    "pinduoduo": {
        "name": "拼多多",
        "login_url": "https://mobile.yangkeduo.com/login.html",
        "logout_url": "https://mobile.yangkeduo.com/",
        "auth_cookies": ("PDDAccessToken", "pdd_user_id"),
        "hosts": ("pinduoduo.com", "yangkeduo.com"),
        "selectors": [".goods-detail", ".goods", "main", "article"],
        "login_hint": "登录完成后关闭本窗口即可保存登录状态",
        "logout_hint": "请在拼多多「我的 → 设置」里退出登录，检测到退出后会自动关闭",
    },
    "xiaohongshu": {
        "name": "小红书",
        "login_url": "https://www.xiaohongshu.com/login",
        "logout_url": "https://www.xiaohongshu.com/explore",
        "auth_cookies": ("web_session",),
        "hosts": ("xiaohongshu.com",),
        # 游客页也会下发 web_session 会话 Cookie；必须同时确认侧栏“登录”按钮已消失
        "logged_js": r"""
(function(){
  function vis(e){if(!e) return false;var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  if(vis(document.querySelector('.login-container'))||vis(document.querySelector('.login-modal'))) return false;
  var e=document.querySelector('.side-bar-component.login-btn')||document.querySelector('.login-btn.large.primary');
  if(!e) return true;
  var r=e.getBoundingClientRect(),c=getComputedStyle(e);
  return !(r.width&&r.height)||c.display==='none'||c.visibility==='hidden';
})()
""",
        "selectors": [".note-content", ".note-detail", "main", "article"],
        "login_hint": "登录完成后关闭本窗口即可保存登录状态",
        "logout_hint": "请在网页右上角头像菜单里退出登录，检测到退出后会自动关闭",
    },
    "kuaishou": {
        "name": "快手",
        "login_url": "https://passport.kuaishou.com/pc/account/login",
        "logout_url": "https://www.kuaishou.com/",
        "auth_cookies": ("kuaishou.web.cp.api_st", "kuaishou.web.cp.api_ph",
                         "kuaishou.server.webday7_st", "kuaishou.server.webday7_ph",
                         "kuaishou.server.web_st", "kuaishou.server.web_ph",
                         "kuaishou.web.api_st", "kuaishou.web.api_ph"),
        "hosts": ("kuaishou.com", "gifshow.com"),
        "selectors": [".video-info", ".feed", "main", "article"],
        "login_hint": "登录完成后关闭本窗口即可保存登录状态",
        "logout_hint": "请在网页右上角头像菜单里退出登录，检测到退出后会自动关闭",
    },
    "toutiao": {
        "name": "今日头条",
        "login_url": "https://www.toutiao.com/",
        "logout_url": "https://www.toutiao.com/",
        "auth_cookies": ("sessionid", "sid_tt", "sid_guard"),
        "hosts": ("toutiao.com",),
        "selectors": [".article-content", ".topic-blocks-wrapper", ".detail-container",
                      ".article", "main", "article"],
        "article_link_selector": ".feed-card-article-wrapper a[href*='/article/']",
        "login_hint": "登录完成后关闭本窗口即可保存登录状态",
        "logout_hint": "请在网页右上角头像菜单里退出登录，检测到退出后会自动关闭",
    },
    "netease_music": {
        "name": "网易云音乐",
        "login_url": "https://music.163.com/",
        "logout_url": "https://music.163.com/",
        "auth_cookies": ("MUSIC_U",),
        "hosts": ("music.163.com",),
        "selectors": [".m-song", ".g-mn", "main", "article"],
        "login_hint": "登录完成后关闭本窗口即可保存登录状态",
        "logout_hint": "请在网页右上角头像菜单里退出登录，检测到退出后会自动关闭",
    },
}

_STATUS_FILE = "platform_login.json"
_STATUS_VERSION = 1
_LOCK = threading.RLock()
_WINDOWS = {}          # platform -> {"window": win, "mode": login|logout|password}
_POLLS = {}
_JOBS = {}             # platform -> {"state": running|ok|fail, "message": str, "started": str}
_RENDER_LOCK = threading.Lock()
_LAST_ERROR = ""

# 应用内账号密码登录：先把平台页面切到账号/密码表单，再填入并提交。
# 页面本身不显示给用户，只作为后台 WebView2 会话；用户看到的是应用自己的登录弹窗。
_PREPARE_JS = {
    "weibo": r"""
(function(){
  function t(e){return (e.innerText||e.textContent||'').replace(/\s+/g,' ').trim()}
  function v(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var all=document.querySelectorAll('div,button,a');
  for(var i=0;i<all.length;i++){if(v(all[i])&&t(all[i])==='登录/注册'){all[i].click();return 'open'}}
  return 'no';
})()
""",
    "weibo_account": r"""
(function(){
  function t(e){return (e.innerText||e.textContent||'').replace(/\s+/g,' ').trim()}
  function v(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var all=document.querySelectorAll('a,div,button');
  for(var i=0;i<all.length;i++){if(v(all[i])&&t(all[i])==='账号登录'){all[i].click();return 'account'}}
  return 'no';
})()
""",
    "baidu": r"""
(function(){
  var b=document.getElementById('TANGRAM__PSP_3__footerULoginBtn');
  if(b){b.click();return 'account'}
  return 'no';
})()
""",
    "douyin": r"""
(function(){
  function t(e){return (e.innerText||e.textContent||'').replace(/\s+/g,' ').trim()}
  function v(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var all=document.querySelectorAll('button,div,span');
  for(var i=0;i<all.length;i++){if(v(all[i])&&t(all[i])==='登录'){all[i].click();return 'open'}}
  return 'no';
})()
""",
    "bilibili": r"(function(){return 'ready';})()",
    "zhihu": r"""
(function(){
  function t(e){return (e.innerText||e.textContent||'').replace(/\s+/g,' ').trim()}
  function v(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var all=document.querySelectorAll('div,button,a');
  for(var i=0;i<all.length;i++){if(v(all[i])&&t(all[i])==='密码登录'){all[i].click();return 'password-tab'}}
  return 'no';
})()
""",
    "taobao": r"""
(function(){
  function t(e){return (e.innerText||e.textContent||'').replace(/\s+/g,' ').trim()}
  function v(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var all=document.querySelectorAll('a,div,button,span');
  for(var i=0;i<all.length;i++){if(v(all[i])&&/^(密码登录|账号登录)$/.test(t(all[i]))){all[i].click();return 'password-tab'}}
  return 'no';
})()
""",
    "netease_music": r"""
(function(){
  function t(e){return (e.innerText||e.textContent||'').replace(/\s+/g,' ').trim()}
  function v(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var all=document.querySelectorAll('a,div,button,span');
  for(var i=0;i<all.length;i++){if(v(all[i])&&/^(登录|立即登录|密码登录)$/.test(t(all[i]))){all[i].click();return 'open'}}
  return 'no';
})()
""",
    "toutiao": r"""
(function(){
  function t(e){return (e.innerText||e.textContent||'').replace(/\s+/g,' ').trim()}
  function v(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var all=document.querySelectorAll('a,div,button,span');
  for(var i=0;i<all.length;i++){if(v(all[i])&&(t(all[i])==='登录'||t(all[i])==='登录/注册')){all[i].click();return 'open'}}
  return 'no';
})()
""",
}

_FILL_JS = r"""
(function(payload){
  function vis(e){
    if(!e) return false;
    var r=e.getBoundingClientRect(), c=getComputedStyle(e);
    return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'&&!e.disabled;
  }
  function first(sel, kind){
    for(var i=0;i<sel.length;i++){
      var nodes=[];
      try{nodes=document.querySelectorAll(sel[i])}catch(e){continue}
      for(var j=0;j<nodes.length;j++){
        var n=nodes[j];
        if(!vis(n)) continue;
        if(kind==='pass' && n.type!=='password') continue;
        if(kind==='user' && (n.type==='password'||n.type==='hidden'||n.type==='checkbox')) continue;
        var ph=(n.getAttribute('placeholder')||'');
        if(kind==='user' && /搜索|search/i.test(ph)) continue;
        return n;
      }
    }
    return null;
  }
  function setv(el, val){
    var proto=(el.tagName==='TEXTAREA'?HTMLTextAreaElement:HTMLInputElement).prototype;
    var desc=Object.getOwnPropertyDescriptor(proto,'value');
    try{desc.set.call(el,val)}catch(e){el.value=val}
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
    el.dispatchEvent(new KeyboardEvent('keyup',{bubbles:true,key:'a'}));
  }
  var u=first(payload.user||[],'user');
  var p=first(payload.pass||[],'pass');
  if(!u || !p) return {ok:false, reason:'没有找到账号/密码输入框'};
  setv(u,payload.username); setv(p,payload.password);
  var btn=null;
  var sels=payload.submit||[];
  for(var i=0;i<sels.length && !btn;i++){
    var nodes=[]; try{nodes=document.querySelectorAll(sels[i])}catch(e){continue}
    for(var j=0;j<nodes.length;j++){
      var n=nodes[j];
      if(!vis(n)) continue;
      var tx=(n.innerText||n.value||'').replace(/\s+/g,' ').trim();
      if(n.tagName==='BUTTON' && tx && !/登录|登 录/.test(tx)) continue;
      btn=n; break;
    }
  }
  if(!btn){
    var all=document.querySelectorAll('button,div,a,input[type=submit]');
    for(var k=0;k<all.length;k++){
      var txt=(all[k].innerText||all[k].value||'').replace(/\s+/g,' ').trim();
      if(vis(all[k])&&(txt==='登录'||txt==='登录/注册')){btn=all[k];break}
    }
  }
  if(btn){ btn.click(); return {ok:true, submit:'click'} }
  if(p.form && p.form.requestSubmit){ p.form.requestSubmit(); return {ok:true, submit:'form'} }
  return {ok:false, reason:'没有找到登录按钮'};
})(__PAYLOAD__)
"""

_PASSWORD_RULES = {
    "weibo": {
        "user": ["input[placeholder*='手机号或邮箱']", "input[placeholder*='手机号']", "input[placeholder*='账号']", "input[type='text']"],
        "pass": ["input[type='password']"],
        "submit": ["button"],
    },
    "baidu": {
        "user": ["#TANGRAM__PSP_3__userName", "input[name='userName']"],
        "pass": ["#TANGRAM__PSP_3__password", "input[name='password']"],
        "submit": ["#TANGRAM__PSP_3__submit", "input[type='submit']"],
    },
    "douyin": {
        "user": ["input[placeholder*='手机号']", "input[placeholder*='账号']", "input[type='text']"],
        "pass": ["input[type='password']"],
        "submit": ["button"],
    },
    "bilibili": {
        "user": ["input[placeholder*='账号']", "input[type='text']"],
        "pass": ["input[placeholder*='密码']", "input[type='password']"],
        "submit": [".btn_primary", "button"],
    },
    "zhihu": {
        "user": ["input[name='username']", "input[placeholder*='手机号或邮箱']"],
        "pass": ["input[name='password']", "input[placeholder*='密码']"],
        "submit": ["button.SignFlow-submitButton", "button"],
    },
    "taobao": {
        "user": ["#fm-login-id", "input[name='fm-login-id']", "input[placeholder*='账号']", "input[type='text']"],
        "pass": ["#fm-login-password", "input[name='fm-login-password']", "input[type='password']"],
        "submit": [".fm-button", "button[type='submit']", "button"],
    },
    "netease_music": {
        "user": ["input[name='email']", "input[placeholder*='手机号']", "input[placeholder*='邮箱']"],
        "pass": ["input[name='password']", "input[placeholder*='密码']", "input[type='password']"],
        "submit": [".login-btn", "button[type='submit']", "button"],
    },
}

# 应用内登录方式：密码 / 手机验证码 / 扫码；具体能力按平台实际页面提供。
LOGIN_METHODS = {
    "weibo": {"password": True, "sms": True, "qr": True},
    "baidu": {"password": True, "sms": False, "qr": True},
    "douyin": {"password": False, "sms": True, "qr": True},
    "bilibili": {"password": True, "sms": False, "qr": True},
    "zhihu": {"password": True, "sms": True, "qr": False},
    "taobao": {"password": True, "sms": True, "qr": True},
    "pinduoduo": {"password": False, "sms": True, "qr": True},
    "xiaohongshu": {"password": False, "sms": True, "qr": True},
    "kuaishou": {"password": False, "sms": True, "qr": True},
    "toutiao": {"password": False, "sms": True, "qr": True},
    "netease_music": {"password": True, "sms": False, "qr": True},
}
# 本轮新增平台：只在这些键上启用新的登录页准备/状态落盘，原 5 个平台路径保持不动
_NEW_PLATFORM_KEYS = ("taobao", "pinduoduo", "xiaohongshu", "kuaishou", "toutiao", "netease_music")

_SMS_RULES = {
    "weibo": {
        "phone": ["input[placeholder*='手机号']", "input[type='tel']"],
        "code": ["input[placeholder*='验证码']"],
        "send": ["获取验证码"],
        "submit": ["button"],
    },
    "zhihu": {
        "phone": ["input[name='username']", "input[placeholder*='手机号']"],
        "code": ["input[name='digits']", "input[placeholder*='验证码']"],
        "send": ["获取短信验证码", "获取验证码"],
        "submit": ["button.SignFlow-submitButton", "button"],
    },
    "douyin": {
        "phone": ["input[name='normal-input']", "input[placeholder*='手机号']"],
        "code": ["input[name='button-input']", "input[placeholder*='验证码']"],
        "send": ["获取验证码"],
        "submit": ["button"],
    },
    "taobao": {
        "phone": ["#fm-login-id", "input[placeholder*='手机号']", "input[type='tel']"],
        "code": ["#fm-login-checkcode", "input[placeholder*='验证码']"],
        "send": ["获取验证码", "发送验证码"],
        "submit": ["button"],
    },
    "pinduoduo": {
        "phone": ["input[placeholder*='手机号']", "input[type='tel']"],
        "code": ["input[placeholder*='验证码']"],
        "send": ["获取验证码", "发送验证码"],
        "submit": ["button"],
    },
    "xiaohongshu": {
        "phone": ["input[placeholder*='手机号']", "input[type='tel']"],
        "code": ["input[placeholder*='验证码']"],
        "send": ["获取验证码", "发送验证码"],
        "submit": ["button"],
    },
    "kuaishou": {
        "phone": ["input[placeholder*='手机号']", "input[type='tel']"],
        "code": ["input[placeholder*='验证码']"],
        "send": ["获取验证码", "发送验证码"],
        "submit": ["button"],
    },
    "toutiao": {
        "phone": ["input[placeholder*='手机号']", "input[type='tel']"],
        "code": ["input[placeholder*='验证码']"],
        "send": ["获取验证码", "发送验证码"],
        "submit": ["button"],
    },
}

# 新增平台的短信登录页准备：有些登录页默认二维码，需要先切到手机号/验证码表单。
_SMS_PREPARE_JS = {
    "taobao": r"""
(function(){
  function t(e){return (e.innerText||e.textContent||'').replace(/\s+/g,' ').trim()}
  function v(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var all=document.querySelectorAll('a,div,button,span');
  for(var i=0;i<all.length;i++){if(v(all[i])&&/^(短信登录|手机验证码登录)$/.test(t(all[i]))){all[i].click();return 'sms-tab'}}
  return 'ready';
})()
""",
    "xiaohongshu": r"""
(function(){
  function t(e){return (e.innerText||e.textContent||'').replace(/\s+/g,' ').trim()}
  function v(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var inputs=document.querySelectorAll('input');
  for(var j=0;j<inputs.length;j++){if(v(inputs[j])&&/手机|电话/.test(inputs[j].getAttribute('placeholder')||'')) return 'ready'}
  var all=document.querySelectorAll('a,div,button,span');
  for(var i=0;i<all.length;i++){if(v(all[i])&&/^(手机号登录|手机登录|验证码登录)$/.test(t(all[i]))){all[i].click();return 'sms-tab'}}
  for(var k=0;k<all.length;k++){if(v(all[k])&&(t(all[k])==='登录'||t(all[k])==='登录/注册')){all[k].click();return 'open'}}
  return 'ready';
})()
""",
    "kuaishou": r"""
(function(){
  function t(e){return (e.innerText||e.textContent||'').replace(/\s+/g,' ').trim()}
  function v(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var inputs=document.querySelectorAll('input');
  for(var j=0;j<inputs.length;j++){if(v(inputs[j])&&/手机|电话/.test(inputs[j].getAttribute('placeholder')||'')) return 'ready'}
  var all=document.querySelectorAll('a,div,button,span');
  for(var i=0;i<all.length;i++){if(v(all[i])&&/^(手机号登录|手机登录|验证码登录)$/.test(t(all[i]))){all[i].click();return 'sms-tab'}}
  for(var k=0;k<all.length;k++){if(v(all[k])&&(t(all[k])==='登录'||t(all[k])==='登录/注册')){all[k].click();return 'open'}}
  return 'ready';
})()
""",
    "toutiao": r"""
(function(){
  function t(e){return (e.innerText||e.textContent||'').replace(/\s+/g,' ').trim()}
  function v(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var inputs=document.querySelectorAll('input');
  for(var j=0;j<inputs.length;j++){if(v(inputs[j])&&/手机|电话/.test(inputs[j].getAttribute('placeholder')||'')) return 'ready'}
  var all=document.querySelectorAll('a,div,button,span');
  for(var i=0;i<all.length;i++){if(v(all[i])&&/^(手机号登录|手机登录|验证码登录)$/.test(t(all[i]))){all[i].click();return 'sms-tab'}}
  for(var k=0;k<all.length;k++){if(v(all[k])&&(t(all[k])==='登录'||t(all[k])==='登录/注册')){all[k].click();return 'open'}}
  return 'ready';
})()
""",
}

_PHONE_JS = r"""
(function(payload){
  function vis(e){
    if(!e) return false;
    var r=e.getBoundingClientRect(), c=getComputedStyle(e);
    return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'&&!e.disabled;
  }
  function setv(el,val){
    var proto=(el.tagName==='TEXTAREA'?HTMLTextAreaElement:HTMLInputElement).prototype;
    var desc=Object.getOwnPropertyDescriptor(proto,'value');
    try{desc.set.call(el,val)}catch(e){el.value=val}
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
    el.dispatchEvent(new KeyboardEvent('keyup',{bubbles:true,key:'a'}));
  }
  function first(sel){
    for(var i=0;i<sel.length;i++){
      var nodes=[]; try{nodes=document.querySelectorAll(sel[i])}catch(e){continue}
      for(var j=0;j<nodes.length;j++) if(vis(nodes[j])) return nodes[j];
    }
    return null;
  }
  function clickText(texts){
    var all=document.querySelectorAll('button,a,div,span');
    var best=null;
    for(var i=0;i<all.length;i++){
      var t=(all[i].innerText||all[i].textContent||'').replace(/\s+/g,' ').trim();
      if(!vis(all[i])) continue;
      for(var k=0;k<texts.length;k++){
        if(t===texts[k]){
          var r=all[i].getBoundingClientRect();
          if(!best||r.width*r.height<best.a) best={e:all[i],a:r.width*r.height};
        }
      }
    }
    if(best){best.e.click();return true}
    return false;
  }
  var p=first(payload.phone||[]);
  if(!p) return {ok:false,reason:'没有找到手机号输入框'};
  setv(p,payload.phone_number);
  if(!clickText(payload.send||[])) return {ok:false,reason:'没有找到获取验证码按钮'};
  return {ok:true};
})(__PAYLOAD__)
"""

_CODE_JS = r"""
(function(payload){
  function vis(e){
    if(!e) return false;
    var r=e.getBoundingClientRect(), c=getComputedStyle(e);
    return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'&&!e.disabled;
  }
  function first(sel){
    for(var i=0;i<sel.length;i++){
      var nodes=[]; try{nodes=document.querySelectorAll(sel[i])}catch(e){continue}
      for(var j=0;j<nodes.length;j++) if(vis(nodes[j])) return nodes[j];
    }
    return null;
  }
  function setv(el,val){
    var proto=(el.tagName==='TEXTAREA'?HTMLTextAreaElement:HTMLInputElement).prototype;
    var desc=Object.getOwnPropertyDescriptor(proto,'value');
    try{desc.set.call(el,val)}catch(e){el.value=val}
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
    el.dispatchEvent(new KeyboardEvent('keyup',{bubbles:true,key:'a'}));
  }
  function clickText(texts){
    var all=document.querySelectorAll('button,a,div,span');
    var best=null;
    for(var i=0;i<all.length;i++){
      var t=(all[i].innerText||all[i].textContent||'').replace(/\s+/g,' ').trim();
      if(!vis(all[i])) continue;
      for(var k=0;k<texts.length;k++){
        if(t===texts[k]){
          var r=all[i].getBoundingClientRect();
          if(!best||r.width*r.height<best.a) best={e:all[i],a:r.width*r.height};
        }
      }
    }
    if(best){best.e.click();return true}
    return false;
  }
  var c=first(payload.code||[]);
  if(!c) return {ok:false,reason:'没有找到短信验证码输入框'};
  setv(c,payload.code_value);
  if(clickText(payload.submit_text||['登录','登录/注册'])) return {ok:true};
  var btns=document.querySelectorAll('button');
  for(var i=0;i<btns.length;i++){
    if(vis(btns[i]) && /登录|登 录/.test((btns[i].innerText||'').replace(/\s+/g,' ').trim())){btns[i].click();return {ok:true}}
  }
  return {ok:false,reason:'没有找到登录按钮'};
})(__PAYLOAD__)
"""

_QR_EXTRACT_JS = r"""
(function(){
  function vis(e){
    var r=e.getBoundingClientRect(), c=getComputedStyle(e);
    return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden';
  }
  var best=null;
  document.querySelectorAll('img').forEach(function(i){
    if(!vis(i)) return;
    var r=i.getBoundingClientRect(), src=(i.src||'');
    if(!src || r.width<90 || r.height<90 || r.width>320 || r.height>320) return;
    if(Math.abs(r.width-r.height)>12) return;
    var score=0;
    if(/^data:image\//i.test(src)) score+=3;
    if(/qrcode|qr|scan|login/i.test(src)) score+=3;
    if(/扫码|二维码|scan/i.test(i.alt||'')) score+=2;
    if(!best || score>best.score) best={src:src,score:score,w:r.width,h:r.height};
  });
  if(best) return {ok:true,data:best.src,w:best.w,h:best.h};
  var cvs=document.querySelectorAll('canvas');
  for(var i=0;i<cvs.length;i++){
    var c=cvs[i]; if(!vis(c)) continue;
    var r=c.getBoundingClientRect();
    if(r.width<90||r.height<90||Math.abs(r.width-r.height)>12) continue;
    try{
      var d=c.toDataURL('image/png');
      if(d && d.length>60) return {ok:true,data:d,w:r.width,h:r.height};
    }catch(e){}
  }
  return {ok:false,reason:'没有找到二维码图片'};
})()
"""

_QR_PREPARE_JS = {
    "douyin": r"""
(function(){
  function vis(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var best=null;
  document.querySelectorAll('*').forEach(function(e){
    var t=(e.innerText||e.textContent||'').replace(/\s+/g,' ').trim();
    if(t!=='登录'||!vis(e)) return;
    var r=e.getBoundingClientRect();
    if(!best||r.width*r.height<best.a) best={e:e,a:r.width*r.height};
  });
  if(best){
    var r=best.e.getBoundingClientRect();
    ['pointerdown','mousedown','mouseup','click'].forEach(function(k){
      var ev=k==='pointerdown'?new PointerEvent(k,{bubbles:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2}):new MouseEvent(k,{bubbles:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2});
      best.e.dispatchEvent(ev);
    });
    return 'open';
  }
  return 'no';
})()
"""
}

_QR_TAB_JS = r"""
(function(){
  function vis(e){var r=e.getBoundingClientRect(),c=getComputedStyle(e);return !!(r.width&&r.height)&&c.display!=='none'&&c.visibility!=='hidden'}
  var all=document.querySelectorAll('button,a,div,span');
  for(var i=0;i<all.length;i++){
    var t=(all[i].innerText||all[i].textContent||'').replace(/\s+/g,' ').trim();
    if(t==='扫码登录'&&vis(all[i])){all[i].click();return 'qr'}
  }
  return 'no';
})()
"""


_JS_EXTRACT = r"""
(function(){
  var sels = __SELECTORS__;
  var junk = 'script,style,noscript,svg,iframe,canvas,nav,footer,header,aside,form,button';
  function clean(s){
    return String(s || '').replace(/\u00a0/g,' ').replace(/[ \t]+\n/g,'\n')
      .replace(/\n{3,}/g,'\n\n').replace(/[ \t]{2,}/g,' ').trim();
  }
  var nodes = [];
  for (var i=0; i<sels.length; i++) {
    try {
      var found = document.querySelectorAll(sels[i]);
      if (found && found.length) { nodes = Array.prototype.slice.call(found); break; }
    } catch(e) {}
  }
  var text = '';
  if (nodes.length) {
    var parts = [], seen = {};
    nodes.forEach(function(n){
      var t = clean(n.innerText || n.textContent || '');
      if (t && !seen[t]) { seen[t] = 1; parts.push(t); }
    });
    text = parts.join('\n\n');
  }
  if (!text || text.length < 30) {
    var root = document.querySelector('article, main, [role="main"]') || document.body;
    if (!root) return {title: document.title || '', url: location.href, text: ''};
    var clone = root.cloneNode(true);
    var bad = clone.querySelectorAll(junk);
    for (var j=0; j<bad.length; j++) bad[j].remove();
    text = clean(clone.innerText || clone.textContent || '');
  }
  return {title: (document.title || '').slice(0,240), url: location.href, text: text.slice(0,8000)};
})()
"""


def _data_file(data_dir: str) -> str:
    return os.path.join(data_dir, _STATUS_FILE)


def _load(data_dir: str) -> dict:
    path = _data_file(data_dir)
    try:
        with open(path, "r", encoding="utf-8") as f:
            d = json.load(f)
        if isinstance(d, dict) and isinstance(d.get("platforms"), dict):
            return d
    except Exception:
        pass
    return {"version": _STATUS_VERSION, "platforms": {}}


def _save(data_dir: str, d: dict) -> None:
    path = _data_file(data_dir)
    tmp = path + ".tmp"
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
    except OSError:
        pass


def _platform_row(data_dir: str, key: str, enabled: bool = True) -> dict:
    conf = PLATFORMS[key]
    saved = (_load(data_dir).get("platforms") or {}).get(key) or {}
    active = _WINDOWS.get(key)
    job = _JOBS.get(key) or {}
    public_job = {}
    for k in ("state", "message", "kind", "qr"):
        if job.get(k):
            public_job[k] = job.get(k)
    return {
        "key": key,
        "name": conf["name"],
        "logged_in": bool(saved.get("logged_in")),
        "last_login": saved.get("last_login") or "",
        "last_logout": saved.get("last_logout") or "",
        "last_check": saved.get("last_check") or "",
        "active": bool(active),
        "mode": (active or {}).get("mode") or "",
        "enabled": bool(enabled),
        "methods": LOGIN_METHODS.get(key, {}),
        "job": public_job,
    }


def _webview_ready() -> bool:
    if os.name != "nt":
        return False
    try:
        import webview  # noqa: F401
        from webview import guilib
        return guilib is not None
    except Exception:
        return False


def status(data_dir: str, cfg=None) -> dict:
    try:
        from .multisite import login_enabled_map
        enabled = login_enabled_map(cfg)
    except Exception:
        enabled = {k: True for k in PLATFORMS}
    return {
        "ok": True,
        "supported": _webview_ready(),
        "platforms": [_platform_row(data_dir, k, enabled.get(k, True)) for k in PLATFORMS],
        "error": _LAST_ERROR,
    }


def sync_live_state(data_dir: str, platform: str, cookie_names, logged=None) -> dict:
    """把内嵌官方页的实时 Cookie 状态同步到本机平台状态。

    multisite 的官方页由另一个 WebView2 窗口承载，不走 login/logout 窗口的
    Cookie 轮询，所以用户在官方页里退出后，设置页此前会继续显示旧状态。
    只同步 Cookie 名称，不接触 Cookie 值；logged=None 时按平台 auth_cookies 判断。
    """
    platform = str(platform or "").strip().lower()
    if platform not in PLATFORMS:
        return {"ok": False, "platform": platform, "message": "未知平台"}
    names = []
    for name in cookie_names or []:
        try:
            n = str(name or "")
        except Exception:
            continue
        if n and n not in names:
            names.append(n)
    if logged is None:
        auth = set(PLATFORMS[platform].get("auth_cookies") or ())
        logged = bool(auth.intersection(names))
    with _LOCK:
        before = bool(((_load(data_dir).get("platforms") or {}).get(platform, {}) or {}).get("logged_in"))
    _set_state(data_dir, platform, bool(logged), names, "site")
    return {"ok": True, "platform": platform, "logged_in": bool(logged),
            "changed": before != bool(logged), "cookie_names": names[:80]}



def _cookie_names(cookies) -> list:
    names = []
    for c in cookies or []:
        try:
            for name in c.keys():
                if name and name not in names:
                    names.append(name)
        except Exception:
            pass
    return names


def _logged(cookies, key: str) -> bool:
    auth = set(PLATFORMS[key]["auth_cookies"])
    return bool(auth.intersection(_cookie_names(cookies)))


def _logged_window(window, key: str) -> bool:
    """Cookie 命中后，新增平台可再用页面标记排除游客态。"""
    if not _logged(window.get_cookies(), key):
        return False
    js = PLATFORMS[key].get("logged_js")
    if not js:
        return True
    try:
        return bool(window.evaluate_js(js))
    except Exception:
        return True


def _set_state(data_dir: str, key: str, logged: bool, names: list, mode: str) -> None:
    with _LOCK:
        d = _load(data_dir)
        platforms = d.setdefault("platforms", {})
        row = platforms.setdefault(key, {})
        was = bool(row.get("logged_in"))
        row["logged_in"] = bool(logged)
        row["cookie_names"] = names[:80]
        row["last_check"] = iso_bj()
        if logged and not was:
            row["last_login"] = iso_bj()
        if not logged and was:
            row["last_logout"] = iso_bj()
        _save(data_dir, d)


def _apply_cookies(data_dir: str, platform: str, window, mode: str) -> tuple[bool, bool]:
    """读一次窗口 Cookie 并写入本机状态；返回 (现在是否已登录, 之前是否已登录)。"""
    cookies = window.get_cookies()
    names = _cookie_names(cookies)
    logged = _logged_window(window, platform)
    was = bool((_load(data_dir).get("platforms") or {}).get(platform, {}).get("logged_in"))
    _set_state(data_dir, platform, logged, names, mode)
    return logged, was


def _probe_after_login_close(platform: str, data_dir: str) -> None:
    """登录窗关闭后再读一次平台域名 Cookie，补上最后一次登录状态。

    窗口销毁后 pywebview 的 get_cookies() 会返回空列表，不能拿它写“未登录”，
    否则刚登录成功、用户马上关窗时，状态会被最后一次空读覆盖。这里改用
    CookieManager 跨平台域名读取；读不到就保持上一次状态不变。
    """
    try:
        from launcher import export_platform_cookies
    except Exception:
        return
    try:
        exp = export_platform_cookies(platform)
    except Exception:
        return
    if not exp.get("ok"):
        return
    names = []
    for c in exp.get("cookies") or []:
        try:
            n = str(c.get("name") or "")
            if n and n not in names:
                names.append(n)
        except Exception:
            pass
    if not names:
        return
    auth = set(PLATFORMS[platform].get("auth_cookies") or ())
    if platform == "weibo":
        # 微博未登录也会下发匿名 SUB/SUBP，登录态必须看 SSOLoginState。
        logged = "SSOLoginState" in names
    elif PLATFORMS[platform].get("logged_js"):
        # 其它需要页面标记的平台不在关闭后猜登录态，避免匿名 Cookie 误报。
        return
    else:
        logged = bool(auth.intersection(names))
    if logged:
        _set_state(data_dir, platform, True, names, "login")


def _poll(platform: str, data_dir: str, window, mode: str) -> None:
    """轮询登录窗口 Cookie；登录成功或退出成功时更新本机状态。"""
    try:
        while True:
            # 窗口已关闭时 get_cookies() 往往返回空列表；必须先判断关闭，
            # 不能把空读当成“退出登录”，否则会覆盖刚登录成功的状态。
            closed = False
            try:
                closed = bool(window.events.closed.is_set())
            except Exception:
                pass
            if closed:
                break
            try:
                logged, was = _apply_cookies(data_dir, platform, window, mode)
            except Exception:
                break
            if logged and mode == "login":
                try:
                    window.set_title("已检测到%s登录 · 关闭窗口即可" % PLATFORMS[platform]["name"])
                except Exception:
                    pass
            elif mode == "logout" and was:
                # 退出页已把登录 Cookie 清掉：自动关掉退出窗口，避免用户再手动关
                time.sleep(0.8)
                try:
                    window.destroy()
                except Exception:
                    pass
                break
            time.sleep(0.6 if mode == "login" else 1.2)
    finally:
        with _LOCK:
            cur = _WINDOWS.get(platform)
            if cur and cur.get("window") is window:
                _WINDOWS.pop(platform, None)
        if mode == "login":
            # 给设置页一个不依赖窗口是否还活着的最终状态
            _probe_after_login_close(platform, data_dir)


def start_login(data_dir: str, platform: str) -> dict:
    global _LAST_ERROR
    if platform not in PLATFORMS:
        return {"ok": False, "message": "未知平台"}
    with _LOCK:
        if _WINDOWS.get(platform):
            return {"ok": True, "active": True, "message": "登录窗口已经打开，请完成登录后关闭窗口"}
    if not _webview_ready():
        return {"ok": False, "message": "当前版本无法创建内置登录窗口，请确认 WebView2 运行库已安装"}
    conf = PLATFORMS[platform]
    try:
        import webview
        window = webview.create_window(
            "登录%s · %s" % (conf["name"], conf["login_hint"] if "login_hint" in conf else conf["logout_hint"]),
            conf["login_url"], width=620, height=820, min_size=(420, 600), on_top=True, text_select=True)
        if window is None:
            raise RuntimeError("窗口创建被取消")
        with _LOCK:
            _WINDOWS[platform] = {"window": window, "mode": "login"}
        _POLLS[platform] = threading.Thread(target=_poll, args=(platform, data_dir, window, "login"),
                                           daemon=True, name="platform-login-" + platform)
        _POLLS[platform].start()
        _LAST_ERROR = ""
        return {"ok": True, "active": True, "message": "已打开%s登录窗口；完成登录后关闭窗口即可保存" % conf["name"]}
    except Exception as e:
        _LAST_ERROR = "%s: %s" % (type(e).__name__, str(e)[:120])
        return {"ok": False, "message": "打开登录窗口失败：%s" % _LAST_ERROR}


def start_logout(data_dir: str, platform: str) -> dict:
    global _LAST_ERROR
    if platform not in PLATFORMS:
        return {"ok": False, "message": "未知平台"}
    with _LOCK:
        if _WINDOWS.get(platform):
            return {"ok": True, "active": True, "message": "该平台的登录/退出窗口已经打开"}
    if not _webview_ready():
        return {"ok": False, "message": "当前版本无法创建内置退出窗口"}
    conf = PLATFORMS[platform]
    try:
        import webview
        window = webview.create_window(
            "退出%s账号 · %s" % (conf["name"], conf["logout_hint"]),
            conf["logout_url"], width=620, height=820, min_size=(420, 600), on_top=True, text_select=True)
        if window is None:
            raise RuntimeError("窗口创建被取消")
        with _LOCK:
            _WINDOWS[platform] = {"window": window, "mode": "logout"}
        _POLLS[platform] = threading.Thread(target=_poll, args=(platform, data_dir, window, "logout"),
                                           daemon=True, name="platform-logout-" + platform)
        _POLLS[platform].start()
        _LAST_ERROR = ""
        return {"ok": True, "active": True, "message": "已打开%s退出窗口；退出后会自动检测" % conf["name"]}
    except Exception as e:
        _LAST_ERROR = "%s: %s" % (type(e).__name__, str(e)[:120])
        return {"ok": False, "message": "打开退出窗口失败：%s" % _LAST_ERROR}


def logout_local(data_dir: str, platform: str) -> dict:
    """直接退出本机平台：清掉该平台域名下的 Cookie，关闭登录窗，状态写回未登录。

    不依赖平台官方退出页，避免官方页需要二次确认、或只关窗但 Cookie 未清导致
    “退出没有用”。只清平台自己的域名，不影响其它平台；微博等未登录也会下发
    匿名 Cookie 的平台靠 logged_js 判断真实登录态。
    """
    if platform not in PLATFORMS:
        return {"ok": False, "message": "未知平台"}
    conf = PLATFORMS[platform]
    try:
        from launcher import clear_platform_cookies
        cleared = clear_platform_cookies(platform)
    except Exception as e:
        cleared = {"ok": False, "message": "%s: %s" % (type(e).__name__, str(e)[:120])}
    if not cleared.get("ok"):
        # 内置窗口不可用时保留官方退出页兜底
        r = start_logout(data_dir, platform)
        r["clear_error"] = cleared.get("message") or "Cookie 清除失败"
        return r
    try:
        cancel_login(data_dir, platform)
    except Exception:
        pass
    _set_state(data_dir, platform, False, [], "logout")
    return {"ok": True, "active": False,
            "message": "已退出%s，本机登录 Cookie 已清除" % conf["name"],
            "clear": cleared}


def _set_job(platform: str, state: str, message: str, kind: str = "", qr: str = "") -> None:
    with _LOCK:
        job = {"state": state, "message": message, "started": iso_bj()}
        if kind:
            job["kind"] = kind
        if qr:
            job["qr"] = qr
        _JOBS[platform] = job


def _password_worker(platform: str, data_dir: str, window, username: str, password: str) -> None:
    """后台 WebView2 里把账号密码填进平台表单；页面不显示给用户。"""
    try:
        if not window.events.shown.wait(12):
            _set_job(platform, "fail", "登录窗口没有就绪")
            return
        try:
            window.hide()
        except Exception:
            pass
        window.events.loaded.clear()
        window.load_url(PLATFORMS[platform]["login_url"])
        if not window.events.loaded.wait(22):
            _set_job(platform, "fail", "平台登录页加载超时")
            return
        time.sleep(2.2)
        # 已经有该平台登录 Cookie 时不再提交账号密码：否则旧会话会让任何假密码都显示“登录成功”。
        try:
            if _logged_now(window, platform):
                if platform in _NEW_PLATFORM_KEYS:
                    _apply_cookies(data_dir, platform, window, "login")
                _set_job(platform, "ok", "当前已是登录状态，无需再次登录")
                return
        except Exception:
            pass
        try:
            window.evaluate_js(_PREPARE_JS.get(platform, "(function(){return 'ready'})()"))
            if platform == "weibo":
                time.sleep(2.5)
                window.evaluate_js(_PREPARE_JS["weibo_account"])
                time.sleep(2.2)
            else:
                time.sleep(1.5)
        except Exception:
            pass

        payload = {
            "username": username,
            "password": password,
            "user": _PASSWORD_RULES[platform]["user"],
            "pass": _PASSWORD_RULES[platform]["pass"],
            "submit": _PASSWORD_RULES[platform]["submit"],
        }
        try:
            res = window.evaluate_js(_FILL_JS.replace("__PAYLOAD__", json.dumps(payload, ensure_ascii=False)))
        except Exception as e:
            _set_job(platform, "fail", "提交登录表单失败：%s" % type(e).__name__)
            return
        if not isinstance(res, dict) or not res.get("ok"):
            reason = (res or {}).get("reason") if isinstance(res, dict) else ""
            _set_job(platform, "fail", reason or "没有找到该平台的账号密码表单")
            return

        _set_job(platform, "running", "已提交登录，正在等待平台返回…")
        deadline = time.time() + 32
        while time.time() < deadline:
            try:
                if window.events.closed.is_set():
                    break
            except Exception:
                pass
            try:
                logged, _ = _apply_cookies(data_dir, platform, window, "password")
            except Exception:
                break
            if logged:
                _set_job(platform, "ok", "登录成功")
                return
            time.sleep(1.2)
        _set_job(platform, "fail", "登录未完成：可能需要验证码/短信验证，或账号密码不正确")
    finally:
        with _LOCK:
            cur = _WINDOWS.get(platform)
            if cur and cur.get("window") is window:
                _WINDOWS.pop(platform, None)
        try:
            window.destroy()
        except Exception:
            pass


def _prepare_hidden_login(window, platform: str, settle: float = 2.3) -> str:
    """等窗口就绪、隐藏、加载登录页；成功返回空字符串，失败返回原因。"""
    if not window.events.shown.wait(12):
        return "登录窗口没有就绪"
    try:
        window.hide()
    except Exception:
        pass
    window.events.loaded.clear()
    window.load_url(PLATFORMS[platform]["login_url"])
    if not window.events.loaded.wait(22):
        return "平台登录页加载超时"
    time.sleep(settle)
    return ""


def _logged_now(window, platform: str) -> bool:
    try:
        return _logged_window(window, platform)
    except Exception:
        return False


def _sms_worker(platform: str, data_dir: str, window, phone: str) -> None:
    """手机验证码登录：后台填手机号并触发发送，等待前端提交短信验证码。"""
    try:
        reason = _prepare_hidden_login(window, platform)
        if reason:
            _set_job(platform, "fail", reason, kind="sms")
            return
        if _logged_now(window, platform):
            if platform in _NEW_PLATFORM_KEYS:
                _apply_cookies(data_dir, platform, window, "login")
            _set_job(platform, "ok", "当前已是登录状态，无需再次登录")
            return
        if platform == "douyin":
            # 抖音登录是首页弹层：点击登录按钮后再等弹层出现
            for _ in range(10):
                try:
                    window.evaluate_js(_QR_PREPARE_JS["douyin"])
                except Exception:
                    pass
                time.sleep(1.4)
        elif platform in _SMS_PREPARE_JS:
            # 新增平台的登录页默认可能是二维码，先切到手机号/验证码表单
            for _ in range(10):
                try:
                    res = window.evaluate_js(_SMS_PREPARE_JS[platform])
                except Exception:
                    res = None
                time.sleep(1.3)
                if res == "ready":
                    break
        payload = {
            "phone": _SMS_RULES[platform]["phone"],
            "send": _SMS_RULES[platform]["send"],
            "phone_number": phone,
        }
        sent = None
        for _ in range(12):
            try:
                sent = window.evaluate_js(_PHONE_JS.replace("__PAYLOAD__", json.dumps(payload, ensure_ascii=False)))
            except Exception as e:
                sent = {"ok": False, "reason": "填写手机号失败：%s" % type(e).__name__}
            if isinstance(sent, dict) and sent.get("ok"):
                break
            time.sleep(1.2)
        if not isinstance(sent, dict) or not sent.get("ok"):
            _set_job(platform, "fail", (sent or {}).get("reason") or "没有找到手机号登录表单", kind="sms")
            return
        _set_job(platform, "need_code", "验证码已发送，请输入手机收到的短信验证码", kind="sms")
        deadline = time.time() + 120
        code = ""
        while time.time() < deadline:
            try:
                if window.events.closed.is_set():
                    return
            except Exception:
                pass
            with _LOCK:
                job = _JOBS.get(platform) or {}
                code = str(job.pop("code", "") or "")
            if code:
                break
            time.sleep(0.4)
        if not code:
            _set_job(platform, "fail", "验证码登录超时，请重新获取验证码", kind="sms")
            return
        _set_job(platform, "running", "正在提交短信验证码…", kind="sms")
        code_payload = {
            "code": _SMS_RULES[platform]["code"],
            "submit_text": ["登录/注册", "登录", "确定"],
            "code_value": code,
        }
        try:
            res = window.evaluate_js(_CODE_JS.replace("__PAYLOAD__", json.dumps(code_payload, ensure_ascii=False)))
        except Exception as e:
            _set_job(platform, "fail", "提交验证码失败：%s" % type(e).__name__, kind="sms")
            return
        if not isinstance(res, dict) or not res.get("ok"):
            _set_job(platform, "fail", (res or {}).get("reason") or "没有找到验证码输入框", kind="sms")
            return
        deadline = time.time() + 32
        while time.time() < deadline:
            if _logged_now(window, platform):
                _apply_cookies(data_dir, platform, window, "sms")
                _set_job(platform, "ok", "登录成功")
                return
            try:
                if window.events.closed.is_set():
                    return
            except Exception:
                pass
            time.sleep(1.2)
        _set_job(platform, "fail", "验证码登录未完成：验证码可能不正确或已过期", kind="sms")
    finally:
        with _LOCK:
            cur = _WINDOWS.get(platform)
            if cur and cur.get("window") is window:
                _WINDOWS.pop(platform, None)
        try:
            window.destroy()
        except Exception:
            pass


def start_sms_login(data_dir: str, platform: str, phone: str) -> dict:
    global _LAST_ERROR
    if platform not in PLATFORMS:
        return {"ok": False, "message": "未知平台"}
    if not LOGIN_METHODS.get(platform, {}).get("sms"):
        return {"ok": False, "message": "该平台暂不支持应用内短信验证码登录"}
    phone = (phone or "").strip()
    if not phone:
        return {"ok": False, "message": "请填写手机号"}
    with _LOCK:
        if _WINDOWS.get(platform):
            return {"ok": True, "active": True, "message": "该平台已有登录任务在运行，请稍候"}
        _JOBS[platform] = {"state": "running", "message": "正在准备短信登录…", "kind": "sms", "started": iso_bj()}
    if not _webview_ready():
        _set_job(platform, "fail", "当前版本无法创建内置登录窗口", kind="sms")
        return {"ok": False, "message": "当前版本无法创建内置登录窗口"}
    conf = PLATFORMS[platform]
    try:
        import webview
        window = webview.create_window(
            "日常小助手 · 正在登录%s" % conf["name"], "about:blank",
            width=1000, height=760, minimized=True, min_size=(800, 500), text_select=True)
        if window is None:
            raise RuntimeError("窗口创建被取消")
        with _LOCK:
            _WINDOWS[platform] = {"window": window, "mode": "sms"}
        threading.Thread(target=_sms_worker, args=(platform, data_dir, window, phone),
                         daemon=True, name="platform-sms-" + platform).start()
        _LAST_ERROR = ""
        return {"ok": True, "active": True, "message": "正在发送%s短信验证码…" % conf["name"]}
    except Exception as e:
        _LAST_ERROR = "%s: %s" % (type(e).__name__, str(e)[:120])
        _set_job(platform, "fail", "打开登录窗口失败：%s" % _LAST_ERROR, kind="sms")
        return {"ok": False, "message": "打开登录窗口失败：%s" % _LAST_ERROR}


def submit_login_code(data_dir: str, platform: str, code: str) -> dict:
    if platform not in PLATFORMS:
        return {"ok": False, "message": "未知平台"}
    code = (code or "").strip()
    if not code:
        return {"ok": False, "message": "请填写验证码"}
    with _LOCK:
        job = _JOBS.get(platform) or {}
        if job.get("state") != "need_code":
            return {"ok": False, "message": "当前没有等待验证码的登录任务"}
        job["code"] = code
        job["state"] = "running"
        job["message"] = "正在提交验证码…"
        job["kind"] = job.get("kind") or "sms"
    return {"ok": True, "message": "正在提交验证码…"}


def _qr_worker(platform: str, data_dir: str, window) -> None:
    try:
        reason = _prepare_hidden_login(window, platform, settle=3.0)
        if reason:
            _set_job(platform, "fail", reason, kind="qr")
            return
        if _logged_now(window, platform):
            if platform in _NEW_PLATFORM_KEYS:
                _apply_cookies(data_dir, platform, window, "login")
            _set_job(platform, "ok", "当前已是登录状态，无需再次登录")
            return
        if platform == "douyin":
            for _ in range(10):
                try:
                    window.evaluate_js(_QR_PREPARE_JS["douyin"])
                except Exception:
                    pass
                time.sleep(1.6)
            try:
                window.evaluate_js(_QR_TAB_JS)
            except Exception:
                pass
            time.sleep(3.0)
        elif platform in _QR_PREPARE_JS:
            # 今日头条/网易云音乐等首页弹层：先打开登录弹层，再切扫码页
            for _ in range(6):
                try:
                    window.evaluate_js(_QR_PREPARE_JS[platform])
                except Exception:
                    pass
                time.sleep(1.4)
            try:
                window.evaluate_js(_QR_TAB_JS)
            except Exception:
                pass
            time.sleep(2.6)
        qr = None
        for _ in range(15):
            try:
                qr = window.evaluate_js(_QR_EXTRACT_JS)
            except Exception:
                qr = None
            if isinstance(qr, dict) and qr.get("ok") and qr.get("data"):
                break
            time.sleep(1.0)
        if not isinstance(qr, dict) or not qr.get("ok") or not qr.get("data"):
            _set_job(platform, "fail", "没有取到平台二维码；可改用下方「官方页面登录」", kind="qr")
            return
        _set_job(platform, "qr", "请用%s App 扫描二维码，扫码后这里会自动检测" % PLATFORMS[platform]["name"],
                 kind="qr", qr=qr.get("data"))
        deadline = time.time() + 150
        while time.time() < deadline:
            if _logged_now(window, platform):
                _apply_cookies(data_dir, platform, window, "qr")
                _set_job(platform, "ok", "登录成功")
                return
            try:
                if window.events.closed.is_set():
                    return
            except Exception:
                pass
            time.sleep(1.2)
        _set_job(platform, "fail", "扫码登录未完成：二维码可能已过期，请刷新", kind="qr")
    finally:
        with _LOCK:
            cur = _WINDOWS.get(platform)
            if cur and cur.get("window") is window:
                _WINDOWS.pop(platform, None)
        try:
            window.destroy()
        except Exception:
            pass


def start_qr_login(data_dir: str, platform: str) -> dict:
    global _LAST_ERROR
    if platform not in PLATFORMS:
        return {"ok": False, "message": "未知平台"}
    if not LOGIN_METHODS.get(platform, {}).get("qr"):
        return {"ok": False, "message": "该平台暂不支持应用内二维码登录，请改用官方页面"}
    with _LOCK:
        if _WINDOWS.get(platform):
            return {"ok": True, "active": True, "message": "该平台已有登录任务在运行，请稍候"}
        _JOBS[platform] = {"state": "running", "message": "正在生成二维码…", "kind": "qr", "started": iso_bj()}
    if not _webview_ready():
        _set_job(platform, "fail", "当前版本无法创建内置登录窗口", kind="qr")
        return {"ok": False, "message": "当前版本无法创建内置登录窗口"}
    conf = PLATFORMS[platform]
    try:
        import webview
        window = webview.create_window(
            "日常小助手 · 正在登录%s" % conf["name"], "about:blank",
            width=1000, height=760, minimized=True, min_size=(800, 500), text_select=True)
        if window is None:
            raise RuntimeError("窗口创建被取消")
        with _LOCK:
            _WINDOWS[platform] = {"window": window, "mode": "qr"}
        threading.Thread(target=_qr_worker, args=(platform, data_dir, window),
                         daemon=True, name="platform-qr-" + platform).start()
        _LAST_ERROR = ""
        return {"ok": True, "active": True, "message": "正在准备%s二维码…" % conf["name"]}
    except Exception as e:
        _LAST_ERROR = "%s: %s" % (type(e).__name__, str(e)[:120])
        _set_job(platform, "fail", "打开登录窗口失败：%s" % _LAST_ERROR, kind="qr")
        return {"ok": False, "message": "打开登录窗口失败：%s" % _LAST_ERROR}


def cancel_login(data_dir: str, platform: str) -> dict:
    if platform not in PLATFORMS:
        return {"ok": False, "message": "未知平台"}
    with _LOCK:
        _JOBS.pop(platform, None)
        cur = _WINDOWS.pop(platform, None)
    window = (cur or {}).get("window")
    if window is not None:
        try:
            window.destroy()
        except Exception:
            pass
    return {"ok": True, "cancelled": bool(window is not None), "message": "已取消本次登录"}


def start_password_login(data_dir: str, platform: str, username: str, password: str) -> dict:
    """应用内账号密码登录：校验参数后开一个隐藏 WebView2 后台提交，不把页面给用户看。"""
    global _LAST_ERROR
    if platform not in PLATFORMS:
        return {"ok": False, "message": "未知平台"}
    if not LOGIN_METHODS.get(platform, {}).get("password"):
        return {"ok": False, "message": "该平台请使用短信验证码或扫码登录"}
    username = (username or "").strip()
    if not username or not password:
        return {"ok": False, "message": "请填写账号和密码"}
    with _LOCK:
        if _WINDOWS.get(platform):
            return {"ok": True, "active": True, "message": "该平台已有登录窗口在运行，请稍候"}
        _JOBS[platform] = {"state": "running", "message": "正在准备登录…", "kind": "password", "started": iso_bj()}
    if not _webview_ready():
        _set_job(platform, "fail", "当前版本无法创建内置登录窗口，请确认 WebView2 运行库已安装")
        return {"ok": False, "message": "当前版本无法创建内置登录窗口"}
    conf = PLATFORMS[platform]
    try:
        import webview
        window = webview.create_window(
            "日常小助手 · 正在登录%s" % conf["name"], "about:blank",
            width=1000, height=760, minimized=True, min_size=(800, 500), text_select=True)
        if window is None:
            raise RuntimeError("窗口创建被取消")
        with _LOCK:
            _WINDOWS[platform] = {"window": window, "mode": "password"}
        threading.Thread(target=_password_worker,
                         args=(platform, data_dir, window, username, password),
                         daemon=True, name="platform-password-" + platform).start()
        _LAST_ERROR = ""
        return {"ok": True, "active": True, "message": "正在应用内登录%s…" % conf["name"]}
    except Exception as e:
        _LAST_ERROR = "%s: %s" % (type(e).__name__, str(e)[:120])
        _set_job(platform, "fail", "打开登录窗口失败：%s" % _LAST_ERROR)
        return {"ok": False, "message": "打开登录窗口失败：%s" % _LAST_ERROR}


def clear_local(data_dir: str, platform: str) -> dict:
    if platform not in PLATFORMS:
        return {"ok": False, "message": "未知平台"}
    with _LOCK:
        _JOBS.pop(platform, None)
        d = _load(data_dir)
        row = (d.setdefault("platforms", {})).setdefault(platform, {})
        row["logged_in"] = False
        row["last_logout"] = iso_bj()
        row["cookie_names"] = []
        _save(data_dir, d)
    return {"ok": True, "message": "已清除本机登录记录；如需彻底退出，请再打开该平台退出账号"}


def platform_for_url(url: str) -> str:
    try:
        from urllib.parse import urlsplit
        host = (urlsplit(url or "").netloc or "").lower()
    except Exception:
        return ""
    for key, conf in PLATFORMS.items():
        if any(host == h or host.endswith("." + h) for h in conf["hosts"]):
            return key
    return ""


def is_logged_in(data_dir: str, platform: str) -> bool:
    return bool(((_load(data_dir).get("platforms") or {}).get(platform) or {}).get("logged_in"))


def mark_expired(data_dir: str, platform: str) -> None:
    if platform not in PLATFORMS:
        return
    with _LOCK:
        d = _load(data_dir)
        row = (d.setdefault("platforms", {})).setdefault(platform, {})
        if row.get("logged_in"):
            row["logged_in"] = False
            row["last_logout"] = iso_bj()
            row["last_check"] = iso_bj()
            _save(data_dir, d)


def _render_page(url: str, selectors: list, link_selector: str = "") -> dict:
    """用最小化后隐藏的 WebView2 加载页面并抽取文字。每次用完销毁，避免残留窗口。"""
    if not _webview_ready():
        return {"status": "fail", "content": "", "reason": "当前版本没有 WebView2"}
    with _RENDER_LOCK:
        import webview
        window = None
        try:
            window = webview.create_window("日常小助手 · 读取正文", "about:blank",
                                           width=1200, height=800, minimized=True,
                                           min_size=(800, 600), text_select=True)
            if window is None:
                return {"status": "fail", "content": "", "reason": "渲染窗口创建失败"}
            if not window.events.shown.wait(12):
                return {"status": "fail", "content": "", "reason": "渲染窗口没有就绪"}
            try:
                window.hide()
            except Exception:
                pass
            window.events.loaded.clear()
            window.load_url(url)
            if not window.events.loaded.wait(22):
                return {"status": "fail", "content": "", "reason": "页面加载超时"}
            # 等前端脚本把搜索结果/回答渲染出来
            res = None
            for _ in range(8):
                time.sleep(0.8)
                try:
                    script = _JS_EXTRACT.replace("__SELECTORS__", json.dumps(selectors, ensure_ascii=False))
                    res = window.evaluate_js(script)
                except Exception:
                    res = None
                txt = (res or {}).get("text") if isinstance(res, dict) else ""
                if txt and len(txt) >= 80:
                    break
            final_url = ""
            try:
                final_url = window.get_current_url() or ""
            except Exception:
                pass
            link = ""
            if link_selector:
                try:
                    link = window.evaluate_js(
                        "(function(){var a=document.querySelector(%s);"
                        "return a ? (a.href || '') : '';})()" % json.dumps(link_selector))
                except Exception:
                    link = ""
            txt = (res or {}).get("text") if isinstance(res, dict) else ""
            return {"status": "ok" if txt else "empty", "content": txt or "",
                    "chars": len(txt or ""), "title": (res or {}).get("title") if isinstance(res, dict) else "",
                    "final_url": final_url, "link": link or ""}
        except Exception as e:
            return {"status": "fail", "content": "", "reason": "%s: %s" % (type(e).__name__, str(e)[:120])}
        finally:
            if window is not None:
                try:
                    window.destroy()
                except Exception:
                    pass


def fetch_rendered(url: str, platform: str, data_dir: str, allow_guest: bool = False) -> dict:
    """带登录态读取一篇热搜相关内容；返回 daily.fetch_article 同结构。

    allow_guest=True 时，未登录也先用 WebView 渲染公开页；如果被踢到登录页，
    再返回 need_login，不把登录页文字当正文。
    """
    conf = PLATFORMS.get(platform)
    if not conf:
        return {"status": "skip", "content": "", "chars": 0, "reason": "未知平台"}
    logged = is_logged_in(data_dir, platform)
    if not logged and not allow_guest:
        return {"status": "need_login", "content": "", "chars": 0, "platform": platform,
                "reason": "需要先登录%s" % conf["name"]}
    res = _render_page(url, conf["selectors"], conf.get("article_link_selector") or "")
    final_url = (res.get("final_url") or "").strip()
    title = (res.get("title") or "").strip()
    content = res.get("content") or ""
    # 只看域名和路径判断是否被踢到登录页，避免搜索词/文章标题里带 login 被误判
    try:
        from urllib.parse import urlsplit
        parts = urlsplit(final_url)
        host = (parts.netloc or "").lower()
        path = (parts.path or "").lower()
        kicked = (host.startswith("passport.") or host.startswith("passport")
                  or path.startswith("/login") or path.startswith("/signin")
                  or path.startswith("/sign-up"))
    except Exception:
        kicked = False
    login_title = bool(re.search(r"(?i)登录|注册|验证码|安全验证|sign\s*in|log\s*in", title))
    if kicked or (not logged and login_title):
        if logged:
            mark_expired(data_dir, platform)
        return {"status": "need_login", "content": "", "chars": 0, "platform": platform,
                "final_url": final_url, "title": title,
                "reason": ("%s登录已失效，请重新登录" % conf["name"]) if logged
                else ("%s需要登录后才能读取" % conf["name"])}
    if res.get("status") == "ok" and (res.get("chars") or 0) >= 60:
        return {"status": "ok", "content": content,
                "chars": res.get("chars") or 0, "reason": "",
                "platform": platform, "final_url": final_url, "title": title,
                "article_link": res.get("link") or ""}
    return {"status": "fail", "content": "", "chars": 0, "platform": platform,
            "final_url": final_url, "title": title,
            "article_link": res.get("link") or "",
            "reason": res.get("reason") or "页面里没识别出正文，可能需要在平台里打开"}


def close_all() -> None:
    with _LOCK:
        items = list(_WINDOWS.values())
        _WINDOWS.clear()
    for it in items:
        try:
            it["window"].destroy()
        except Exception:
            pass
