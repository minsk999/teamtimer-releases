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
  // 서버 응답을 그대로 돌려준다. 로그인이 풀리면 구글 로그인 화면(HTML)이 오거나 요청이 막힌다.
  // 쓰기(POST)는 보낸 뒤 끊기거나 프록시가 5xx 를 주면 「쓰였는지 모름」이다 — PC 앱처럼 timeout:true 로 알려 화면이 되돌리지 않게 한다.
  async function call(url, opt) {
    var unsure = opt ? { timeout: true } : {};
    try {
      var sig = window.AbortSignal && AbortSignal.timeout ? { signal: AbortSignal.timeout(opt ? 80000 : 40000) } : {};
      var r = await fetch(url, Object.assign({ credentials: "same-origin", cache: "no-store" }, sig, opt));
      if (/json/.test(r.headers.get("content-type") || "")) return await r.json();
      if (r.status === 404 || r.redirected || r.status === 401 || r.status === 403) return { ok: false, error: "로그인이 풀렸어요 — 새로고침해 주세요" };
      return Object.assign({ ok: false, error: "HTTP " + r.status }, r.status >= 500 ? unsure : {});
    } catch (e) {
      if (e && (e.name === "TimeoutError" || e.name === "AbortError")) return { ok: false, timeout: true, error: "응답 지연(타임아웃)" };
      return Object.assign({ ok: false, error: navigator.onLine === false ? "인터넷 연결을 확인해 주세요" : "서버에 닿지 못했어요 — 새로고침해 주세요" }, unsure);
    }
  }
  var safe = function (u) { return /^(https?:|mailto:)/i.test(String(u || "")); };
  var yes = function () { return Promise.resolve({ ok: true }); };
  var api = {
    syncSheet: function () { return call("/api/tt/read"); },
    fetchMembers: function () { return call("/api/tt/members"); },
    // PC 앱은 작업 추가를 action 없이 보낸다(서버 기본값) — 여기서는 서버 관문이 action 을 꼭 요구한다.
    postSheet: function (p) { return call("/api/tt/write", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p && p.action ? p : Object.assign({}, p, { action: "insert" })) }); },
    openExternal: function (u) { if (!safe(u)) return Promise.resolve({ ok: false, error: "unsafe-url" }); window.open(u, "_blank", "noopener"); return yes(); },
    appVersion: function () { return Promise.resolve(TT.v || "web"); },
    checkUpdate: function () { return Promise.resolve({ ok: true, hasUpdate: false }); },
    updaterMode: function () { return Promise.resolve("none"); },
    // 메일·알림은 다음 단계(서버가 대신 받아 푸시) — 지금은 「연결 안 됨」으로만 답한다.
    gmailStatus: function () { return Promise.resolve({ connected: false }); },
    fetchHolidays: function () { return Promise.resolve({ ok: false, reason: "no-key" }); },   // 앱에 든 공휴일 표를 쓴다
    listChromeProfiles: function () { return Promise.resolve({ ok: true, profiles: [] }); },
    notify: yes, updateMailUnread: yes, setLinkProfile: yes, setAutostart: yes, setAutostartMinimized: yes,
    logError: function (m) { try { console.warn("[tt]", m); } catch (e) {} },
    setThemeBg: function (dark) { var m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = dark ? "#0a0a0a" : "#ffffff"; },
    platform: "web",
  };
  // 창 조작·업데이터·이벤트 구독처럼 폰에 없는 것은 아무 일도 하지 않는 함수로 답한다.
  window.timerAPI = new Proxy(api, { get: function (t, k) { return k in t ? t[k] : function () { return Promise.resolve({ ok: false, error: "not-on-web" }); }; } });
})();
