// 모바일 웹용 window.timerAPI — PC 앱에서 preload.js 가 하던 일을 서버 호출로 바꾼다. app.js 보다 먼저 읽힌다.
// 「나」는 /api/tt/boot.js 가 로그인 계정으로 이미 정해 두었다(window.__TT).
(function () {
  "use strict";
  var TT = window.__TT;
  if (!TT) { location.replace("/"); return; }   // boot.js 가 404(쓸 수 없는 계정) — 아무것도 그리지 않고 갤러리로
  if (TT.deny) {   // 명단에 없는 계정 — 화면을 띄우지 않고 안내만
    document.addEventListener("DOMContentLoaded", function () {
      document.body.insertAdjacentHTML("beforeend", '<div class="m-deny"><b>작업자 명단에 없는 계정이에요</b><span></span><p>나스갤러리 설정의 「작업자 이니셜」에 메일이 등록돼야 쓸 수 있어요.</p></div>');
      document.querySelector(".m-deny span").textContent = TT.email || "";
    });
  }

  // 쓰기(POST)는 보낸 뒤 끊기거나 프록시가 5xx 를 주면 「쓰였는지 모름」이다 — PC 앱처럼 timeout:true 로 알려 화면이 되돌리지 않게 한다.
  async function call(url, opt) {
    var unsure = opt ? { timeout: true } : {};
    try {
      var sig = window.AbortSignal && AbortSignal.timeout ? { signal: AbortSignal.timeout(opt ? 80000 : 40000) } : {};
      var r = await fetch(url, Object.assign({ credentials: "same-origin", cache: "no-store" }, sig, opt));
      if (r.status === 413) return { ok: false, refused: true, error: "값이 너무 커요" };   // 서버의 본문 한도(바이트)가 글자 수 한도보다 먼저 걸린다
      if (/json/.test(r.headers.get("content-type") || "")) return await r.json();
      if (r.status === 404 || r.redirected || r.status === 401 || r.status === 403) return { ok: false, error: "로그인이 풀렸어요 — 새로고침해 주세요" };
      return Object.assign({ ok: false, error: "HTTP " + r.status }, r.status >= 500 ? unsure : {});
    } catch (e) {
      if (e && (e.name === "TimeoutError" || e.name === "AbortError")) return { ok: false, timeout: true, error: "응답 지연(타임아웃)" };
      return Object.assign({ ok: false, error: navigator.onLine === false ? "인터넷 연결을 확인해 주세요" : "서버에 닿지 못했어요 — 새로고침해 주세요" }, unsure);
    }
  }
  var postJson = function (url, body) { return call(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }); };

  // ── 설정·마감 시간·알람은 서버가 정본 ── 시작할 때 서버 값으로 맞추고, 바뀌면 올린다(폰이 꺼져 있어도 서버가 알람을 보내야 해서).
  //   아직 못 올린 키(ttDirty)는 서버 값으로 덮지 않고 폰 값을 먼저 올린다 — 올리기 전에 화면을 닫았거나 전송이 실패한 경우.
  var SYNC = ["taskTimes", "taskAlarms", "alarmSettings", "workHours", "mailSettings", "presets", "statusColors", "ttDevice"];
  var LOCAL = ["customSoundData", "customSoundName", "soundType"];   // 직접 올린 알람 소리(수백 KB)와 그 선택은 기기마다 따로
  var rawSet = Storage.prototype.setItem, ls = window.localStorage;
  var parse = function (v) { try { var o = JSON.parse(v); return o && typeof o === "object" ? o : null; } catch (e) { return null; } };
  var slim = function (k, v) { var o = k === "alarmSettings" && parse(v); if (!o) return v; LOCAL.forEach(function (f) { delete o[f]; }); return JSON.stringify(o); };
  var fat = function (k, v) {   // 서버 값에 이 기기의 소리 선택을 다시 얹는다
    var o = k === "alarmSettings" && parse(v), mine = o && parse(ls.getItem(k)); if (!o) return v;
    if (mine) LOCAL.forEach(function (f) { if (f in mine) o[f] = mine[f]; });
    return JSON.stringify(o);
  };
  var dirty = {}; try { (JSON.parse(ls.getItem("ttDirty")) || []).forEach(function (k) { if (SYNC.indexOf(k) >= 0) dirty[k] = 1; }); } catch (e) {}
  var saveDirty = function () { try { rawSet.call(ls, "ttDirty", JSON.stringify(Object.keys(dirty))); } catch (e) {} };
  var known = {}, timers = {};   // known = 서버가 가진 값(마지막으로 받았거나 올린 것)
  function push(k, keepalive) {
    clearTimeout(timers[k]); delete timers[k];
    var v = ls.getItem(k); if (v == null || TT.deny) return;
    var body = slim(k, v);
    return call("/api/tt/state", { method: "POST", keepalive: !!keepalive, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: k, value: body }) }).then(function (r) {
      if (r && r.ok) { known[k] = body; if (slim(k, ls.getItem(k) || "") === body) { delete dirty[k]; saveDirty(); } }
      else if (r && r.refused) { delete dirty[k]; saveDirty(); }   // 서버가 분명히 거절한 값(너무 큼)을 붙들고 있으면 다른 키까지 영영 못 받는다
    });
  }
  function adopt(st) {   // 서버 값 → 이 기기. 바뀐 것이 있으면 true
    var changed = false;
    SYNC.forEach(function (k) {
      if (typeof st[k] !== "string") { if (ls.getItem(k) != null && !TT.deny) dirty[k] = 1; return; }   // 서버에 없고 폰에만 있다(1단계 때 저장한 것) → 올린다
      known[k] = st[k];
      if (dirty[k]) return;
      var v = fat(k, st[k]); if (ls.getItem(k) !== v) { rawSet.call(ls, k, v); changed = true; }
    });
    return changed;
  }
  try { adopt(TT.state || {}); saveDirty(); Object.keys(dirty).forEach(function (k) { push(k); }); } catch (e) {}
  Storage.prototype.setItem = function (k, v) {
    rawSet.call(this, k, v);
    if (this !== ls || SYNC.indexOf(k) < 0 || TT.deny) return;
    dirty[k] = 1; saveDirty();
    clearTimeout(timers[k]); timers[k] = setTimeout(function () { push(k); }, 600);
  };
  // 화면을 떠날 때: 기다리던 것을 바로 보낸다. 돌아올 때: 다른 기기에서 바뀐 값이 있으면 받아서 화면을 새로 연다
  //   (app.js 는 시작할 때 읽은 표를 통째로 다시 쓰므로, 옛 표를 든 채로 저장하면 다른 기기에서 건 알람이 지워진다).
  var flush = function () { Object.keys(dirty).forEach(function (k) { push(k, true); }); };
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) return flush();
    if (TT.deny) return;
    check();
  });
  // 창이 떠 있거나 글을 치는 중이면 받지도 새로 열지도 않고 미뤘다가(값을 먼저 받아 버리면 「바뀐 것 없음」이 돼 영영 안 연다) 한가해지면 다시 본다.
  var busy = function () { var a = document.activeElement; return !!document.querySelector(".overlay.show, #madd-input, #medit-input, .m-sheet-bg") || (a && /^(INPUT|TEXTAREA)$/.test(a.tagName)); };
  var later = 0;
  function check() {
    clearTimeout(later);
    call("/api/tt/state").then(function (r) {
      if (!r || !r.ok || !r.state) return;
      Object.keys(dirty).forEach(function (k) { push(k); });
      var moved = SYNC.some(function (k) { return !dirty[k] && typeof r.state[k] === "string" && r.state[k] !== known[k]; });
      if (!moved) return;
      if (busy()) { later = setTimeout(check, 5000); return; }
      if (adopt(r.state)) location.replace(location.pathname + (document.body.classList.contains("mail-mode") ? "?mail=open" : ""));   // 메일 화면이었으면 메일 화면으로
    });
  }

  // ── 폰 푸시(설정 화면이 쓴다) ──
  var b64 = function (s) { var p = (s + "===".slice((s.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/"), r = atob(p), a = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; };
  var reg = function () { return navigator.serviceWorker.register("sw.js", { scope: "./" }).then(function () { return navigator.serviceWorker.ready; }); };
  // 서버의 서명 키가 구독 때와 다르면(서버가 키 파일을 잃고 새로 만든 경우) 그 구독으로는 알림이 안 온다 — 풀고 없는 것으로 본다.
  var keyOf = function (sub) { try { var a = new Uint8Array(sub.options.applicationServerKey), s = ""; for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); } catch (e) { return TT.vapid; } };
  var fresh = async function (sub) { if (sub && keyOf(sub) !== TT.vapid) { try { await sub.unsubscribe(); } catch (e) {} return null; } return sub; };
  window.ttPush = {
    supported: function () { return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && !!TT.vapid; },
    // 아이폰은 「홈 화면에 추가」로 연 화면에서만 알림을 받을 수 있다
    needsInstall: function () { return /iP(hone|ad|od)/.test(navigator.userAgent) && !(navigator.standalone || matchMedia("(display-mode: standalone)").matches); },
    isOn: async function () { if (!this.supported() || Notification.permission !== "granted") return false; var r = await navigator.serviceWorker.getRegistration("./"); return !!(r && await r.pushManager.getSubscription()); },
    enable: async function () {
      if (!this.supported()) return { ok: false, error: this.needsInstall() ? "홈 화면에 추가한 뒤 그 아이콘으로 열어 주세요" : "이 브라우저는 알림을 받을 수 없어요" };
      if (await Notification.requestPermission() !== "granted") return { ok: false, error: "알림 권한이 꺼져 있어요 — 폰 설정에서 허용해 주세요" };
      try {
        var r = await reg(), sub = await fresh(await r.pushManager.getSubscription()) || await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(TT.vapid) });
        var res = await postJson("/api/tt/push/subscribe", { sub: sub.toJSON() });
        if (!res.ok) { try { await sub.unsubscribe(); } catch (e) {} }
        return res;
      } catch (e) { return { ok: false, error: "알림을 켜지 못했어요 — 다시 시도해 주세요" }; }
    },
    disable: async function () {
      try { var r = await navigator.serviceWorker.getRegistration("./"), sub = r && await r.pushManager.getSubscription(); if (sub) { await postJson("/api/tt/push/unsubscribe", { endpoint: sub.endpoint }); await sub.unsubscribe(); } } catch (e) {}
      return { ok: true };
    },
    test: function () { return postJson("/api/tt/push/test"); },
  };
  // 알림을 켠 적이 있으면 구독이 살아 있는지 조용히 맞춰 둔다(브라우저가 구독을 바꿨을 때). 서버가 거절하면(키가 바뀜) 구독을 풀어 화면이 「꺼짐」으로 보이게 한다.
  if (!TT.deny && window.ttPush.supported() && Notification.permission === "granted") navigator.serviceWorker.getRegistration("./").then(function (r) {
    return r && r.pushManager.getSubscription().then(function (s) { return s && keyOf(s) !== TT.vapid ? s.unsubscribe().then(function () { return r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(TT.vapid) }); }) : s; });
  }).then(function (s) { if (s) postJson("/api/tt/push/subscribe", { sub: s.toJSON() }).then(function (r) { if (r && r.ok === false && !r.timeout) s.unsubscribe(); }); }).catch(function () {});

  var safe = function (u) { return /^(https?:|mailto:)/i.test(String(u || "")); };
  var yes = function () { return Promise.resolve({ ok: true }); };
  var api = {
    syncSheet: function () { return call("/api/tt/read"); },
    fetchMembers: function () { return call("/api/tt/members"); },
    // PC 앱은 작업 추가를 action 없이 보낸다(서버 기본값) — 여기서는 서버 관문이 action 을 꼭 요구한다.
    postSheet: function (p) { return postJson("/api/tt/write", p && p.action ? p : Object.assign({}, p, { action: "insert" })); },
    // 기다린 뒤(메일 링크 조회 등)에 여는 새 창은 폰 브라우저가 막는다 — 막히면 이 탭에서 연다.
    openExternal: function (u) { if (!safe(u)) return Promise.resolve({ ok: false, error: "unsafe-url" }); var w = window.open(u, "_blank"); if (w) { try { w.opener = null; } catch (e) {} } else location.href = u; return yes(); },   // noopener 를 주면 열려도 null 이라 막혔는지 알 수 없다
    appVersion: function () { return Promise.resolve(TT.v || "web"); },
    checkUpdate: function () { return Promise.resolve({ ok: true, hasUpdate: false }); },
    updaterMode: function () { return Promise.resolve("none"); },
    // 메일 — 토큰은 서버에 있다(폰이 꺼져 있어도 새 메일을 알리려고). 연결은 구글 화면을 다녀오는 방식이라 이 화면을 떠난다.
    // 상태 조회가 실패했을 때 「연결 안 됨」으로 답하면 app.js 가 곧바로 구글 화면으로 보낸다 — 마지막으로 알던 상태로 답한다.
    gmailStatus: function () {
      if (!TT.mail) return Promise.resolve({ connected: false, noSecrets: true });
      return call("/api/tt/gmail/status").then(function (r) {
        if (r && typeof r.connected === "boolean") { rawSet.call(ls, "ttMailConn", r.connected ? "1" : ""); return r; }
        return { connected: ls.getItem("ttMailConn") === "1", email: TT.email };
      });
    },
    gmailLogin: function () {
      if (!TT.mail) return Promise.resolve({ ok: false, error: "no-secrets" });
      return call("/api/tt/gmail/status").then(function (r) {
        if (!r || typeof r.connected !== "boolean") return { ok: false, error: "서버에 닿지 못했어요 — 잠시 뒤 다시 시도해 주세요" };
        location.href = "/api/tt/gmail/login"; return new Promise(function () {});   // 구글 화면을 다녀온다
      });
    },
    // app.js 는 해제 결과를 보지 않고 「해제했어요」를 띄운다(PC 에서는 실패가 없었다) — 실패면 여기서 알리고 멈춘다.
    gmailLogout: function () { return postJson("/api/tt/gmail/logout").then(function (r) { if (r && r.ok) { rawSet.call(ls, "ttMailConn", ""); return r; } if (window.toast) toast("연결을 해제하지 못했어요 — 잠시 뒤 다시 시도해 주세요", "err"); throw new Error("gmail-logout-failed"); }); },
    gmailList: function () { return call("/api/tt/gmail/list"); },
    gmailMarkRead: function (id) { return postJson("/api/tt/gmail/read", { id: id }); },
    gmailTrash: function (id) { return postJson("/api/tt/gmail/trash", { id: id }); },
    gmailIntranetLink: function (id) { return call("/api/tt/gmail/link?id=" + encodeURIComponent(id)); },
    fetchHolidays: function () { return Promise.resolve({ ok: false, reason: "no-key" }); },   // 앱에 든 공휴일 표를 쓴다
    listChromeProfiles: function () { return Promise.resolve({ ok: true, profiles: [] }); },
    // 알림은 서버가 폰으로 보낸다 — 화면이 떠 있을 때 여기서 또 띄우면 두 번 온다.
    notify: yes, updateMailUnread: yes, setLinkProfile: yes, setAutostart: yes, setAutostartMinimized: yes,
    logError: function (m) { try { console.warn("[tt]", m); } catch (e) {} },
    setThemeBg: function (dark) { var m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = dark ? "#0a0a0a" : "#ffffff"; },
    platform: "web",
  };
  // 창 조작·업데이터·이벤트 구독처럼 폰에 없는 것은 아무 일도 하지 않는 함수로 답한다.
  window.timerAPI = new Proxy(api, { get: function (t, k) { return k in t ? t[k] : function () { return Promise.resolve({ ok: false, error: "not-on-web" }); }; } });
})();
