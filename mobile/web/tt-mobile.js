// 작업타이머 모바일 — 터치용 손질. app.js 는 고치지 않고, 그 전역 함수(applyView·openEdit…)를 부르기만 한다.
(function () {
  "use strict";
  if ((window.__TT || {}).deny) return;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };

  // ── 팀원 칩 줄 ── 목록이 다시 그려질 때마다 맞춘다(보드 전환·명단 갱신 모두 목록을 다시 그린다).
  var list = $("list"), bar = document.createElement("div");
  bar.className = "m-members"; list.parentNode.insertBefore(bar, list);
  function order() { var me = getMyName(); return [me].concat(MEMBERS.filter(function (n) { return n !== me; })); }   // 내 보드를 맨 앞에
  function chips() {
    var me = getMyName(), cur = viewName || me, names = order();
    var h = names.map(function (n) { return '<button class="m-chip' + (n === cur ? " on" : "") + '" data-n="' + esc(n) + '">' + esc(n) + (n === me ? '<span class="me">나</span>' : "") + "</button>"; }).join("")
      + (cur !== me ? '<span class="m-ro">읽기 전용</span>' : '');
    if (bar.dataset.h !== h) { bar.dataset.h = h; bar.innerHTML = h; var on = bar.querySelector(".on"); if (on) on.scrollIntoView({ block: "nearest", inline: "nearest" }); }
  }
  bar.addEventListener("click", function (e) { var c = e.target.closest(".m-chip"); if (c) { gotoView(c.dataset.n); chips(); } });
  new MutationObserver(chips).observe(list, { childList: true });
  var amn = window.applyMemberNames; window.applyMemberNames = function (n) { amn(n); chips(); };   // 명단은 목록을 그린 뒤에 도착한다
  chips();

  // ── 좌우로 밀어 타이머 ↔ 메일 ── 화면이 둘뿐이라 어느 쪽으로 밀어도 다음 화면이다(같은 방향으로 계속 밀면 계속 돈다). 팀원 보드는 칩으로 넘긴다.
  var sx = 0, sy = 0, sok = false, vp = document.querySelector(".pane-viewport");
  vp.addEventListener("touchstart", function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; sok = !e.target.closest(".m-members"); }, { passive: true });   // 칩 줄은 제 가로 스크롤
  vp.addEventListener("touchend", function (e) {
    var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (sok && Math.abs(dx) > 70 && Math.abs(dy) < 40) openMail();   // openMail 은 메일 화면에서 부르면 타이머로 돌아간다
  }, { passive: true });

  // ── 카드 「⋯」 메뉴 ── 편집 버튼 자리를 가로채 아래 시트를 띄운다. 항목은 PC 의 같은 함수를 부른다.
  document.addEventListener("click", function (e) {
    var b = e.target.closest(".task .actions .act"); if (!b) return;
    e.stopPropagation(); e.preventDefault();
    var card = b.closest(".task"), id = +card.dataset.id, links = card.querySelectorAll("a.link-mini");
    // 카드 id = 시트 행 번호 — 메뉴가 떠 있는 사이 목록이 당겨지면 같은 id 가 옆 카드다. PC 팝업과 같은 규칙(findPinned)으로 다시 찾는다.
    var t0 = tasks.find(function (x) { return x.id === id; }), pin = t0 && pinOf(t0);
    var go = function (fn) { return function () { var cur = t0 ? findPinned(id, pin) : null; if (cur) fn(cur.id); else if (isReadonly()) fn(id); else toast(PIN_LOST, "err"); }; };
    var items = [["편집", go(openEdit)], ["마감 바꾸기", go(openTimeEdit)]];
    links.forEach(function (a) { items.push([a.title.replace(" 링크", "") + " 열기", function () { var u = webUrl(a.getAttribute("href")); if (u) window.timerAPI.openExternal(u); else toast("웹 주소가 아니라서 열 수 없어요", "err"); }]); });
    items.push(["삭제", go(askDelTask), "red"]);
    var bg = document.createElement("div"); bg.className = "m-sheet-bg";
    bg.innerHTML = '<div class="m-sheet"><h4>' + esc(card.querySelector(".task-title").textContent) + "</h4>"
      + items.map(function (it, i) { return '<button data-i="' + i + '"' + (it[2] ? ' class="' + it[2] + '"' : "") + ">" + it[0] + "</button>"; }).join("") + "</div>";
    bg.addEventListener("click", function (ev) { var t = ev.target.closest("button"); bg.remove(); if (t) items[+t.dataset.i][1](); });
    document.body.appendChild(bg);
  }, true);

  // ── 화면으로 돌아오면 PC 의 「창 포커스」와 같은 동기화가 돌게 ──
  document.addEventListener("visibilitychange", function () { if (!document.hidden) window.dispatchEvent(new Event("focus")); });

  // ── 색 직접 고르기: 마우스 끌기만 듣는 코드에 터치를 마우스 이벤트로 바꿔 넘긴다 ──
  var drag = false;
  var fire = function (type, target, t) { target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: t.clientX, clientY: t.clientY })); };
  ["cpick-sv", "cpick-hue"].forEach(function (id) {
    var el = $(id); if (!el) return;
    el.addEventListener("touchstart", function (e) { drag = true; e.preventDefault(); fire("mousedown", el, e.touches[0]); }, { passive: false });
  });
  document.addEventListener("touchmove", function (e) { if (drag) { e.preventDefault(); fire("mousemove", document, e.touches[0]); } }, { passive: false });
  document.addEventListener("touchend", function (e) { if (drag) { drag = false; fire("mouseup", document, e.changedTouches[0]); } });

  // ── 설정: 작업자는 로그인 계정으로 고정, PC 전용 묶음은 숨김(요소는 남긴다 — app.js 가 id 로 찾는다) ──
  var PUSH_HTML = '<div class="field"><label>폰 알림</label>'
    + '<div class="opt-row" role="button" tabindex="0" onclick="ttPushToggle()"><div class="opt-text"><span class="opt-title">이 폰에서 알림 받기</span><span class="opt-desc" id="m-push-note"></span></div><div class="mh-toggle" id="m-push-toggle"><div class="mh-switch"></div></div></div>'
    + '<button class="m-test" id="m-push-test" onclick="ttPushTest()" hidden>테스트 알림 보내기</button>'
    + '<p class="setting-desc" style="margin-top:14px;">알림 받을 기기</p><div class="seg" id="seg-tt-device"><button class="seg-btn" data-val="both">PC와 폰 둘 다</button><button class="seg-btn" data-val="pc">PC만</button><button class="seg-btn" data-val="phone">폰만</button></div>'
    + '<p class="setting-desc" style="margin-top:14px;">메일 알림을 누르면</p><div class="seg" id="seg-tt-pushopen"><button class="seg-btn" data-val="mail">그 메일 바로 열기</button><button class="seg-btn" data-val="app">작업 타이머 열기</button></div>'
    + '<p class="m-note">「그 메일 바로 열기」는 아래 「메일을 누르면」 설정대로 Gmail 앱이나 요청글을 열어요. 이 폰에만 적용돼요.</p>'
    + '<p class="m-note">PC 앱 설정의 「폰 연동」에서 연결하면 PC 에서 건 알람도 폰으로 오고, 「폰만」일 때 PC 알림이 꺼져요(PC 앱 1.0.49부터). 연결하지 않은 PC 는 이 설정과 상관없이 알림이 와요.</p>'
    + '<p class="m-note" id="m-pc-keys" hidden>연결된 PC <b id="m-pc-n"></b>대 · <a href="#" onclick="ttPcClear();return false">전부 끊기</a></p></div><div class="settings-divider"></div>';
  var fields = [].slice.call(document.querySelectorAll("#modal-settings .modal-body > .field"));
  var hide = function (el) { if (el) el.classList.add("m-hide"); };
  fields.forEach(function (f) {
    var t = ((f.querySelector("label") || {}).textContent || "").trim();
    if (t.indexOf("작업자") === 0) {
      hide(f.querySelector(".name-select")); hide(f.querySelector(".setting-desc"));
      f.insertAdjacentHTML("beforeend", '<div class="m-acct">' + esc(window.__TT.name) + "<small>" + esc(window.__TT.email) + "</small></div>");
    }
    if (t.indexOf("일반") === 0) { hide(f.querySelector(".setting-desc")); [].forEach.call(f.querySelectorAll(".opt-row"), function (r) { if (r.id !== "mgmt-open-row") hide(r); }); }   // 폰에 뜻이 있는 건 「관리 항목 펼쳐 두기」뿐
    if (t === "알람") f.insertAdjacentHTML("beforebegin", PUSH_HTML);
  });
  hide(($("msl-count") || {}).parentNode);   // 불러올 메일 수 — 폰은 서버가 100개로 고정
  // 「메일을 누르면」 — 폰에서는 둘 다 열기를 뺀다(창 두 개가 잇달아 뜨면 하나는 묻힌다). 「둘 다」로 저장돼 있었으면 요청글로.
  var both = document.querySelector('#seg-mail-open [data-val="both"]');
  if (both) { hide(both); var d = both.parentNode.parentNode.querySelector(".setting-desc"); if (d) d.textContent = "메일 카드를 누를 때 Gmail 앱 또는 메일에 담긴 인트라넷 요청글을 열어요."; }
  try { if (mailSettings.openMode === "both") onMailOpenMode("intranet"); } catch (e) {}
  // Gmail 은 웹 대신 앱으로 — 아이폰 Gmail 앱은 「그 메일」을 바로 여는 주소가 없어 앱만 연다. 앱이 없으면(1.5초 뒤에도 이 화면이면) 웹으로.
  //   ★알림을 눌러 들어온 길(pushAt)에서는 웹으로 넘기지 않는다 — 손댄 적 없는 화면이라 아이폰이 Gmail 앱으로 넘어가는 데 1.5초를 넘기고,
  //     그사이 웹 주소가 이 화면 자체를 구글 페이지로 바꿔 버렸다(2026-12-11 제보). 그 밖에도 화면을 한 번이라도 떠났으면 앱이 열린 것으로 본다.
  var openExt = window.timerAPI.openExternal, pushAt = 0;
  window.timerAPI.openExternal = function (u) {
    if (!/^https:\/\/mail\.google\.com\//.test(u) || !/iPhone|iPad|iPod/.test(navigator.userAgent)) return openExt(u);
    var push = Date.now() - pushAt < 10000, gone = false, left = function () { gone = true; };
    ["blur", "pagehide"].forEach(function (t) { window.addEventListener(t, left, { once: true }); });
    document.addEventListener("visibilitychange", left, { once: true });
    location.href = "googlegmail://";
    setTimeout(function () { if (!push && !gone && document.visibilityState === "visible") openExt(u); }, 1500);
    return Promise.resolve({ ok: true });
  };
  if (!window.__TT.mail) { var gb = $("gmail-conn-btn"); if (gb) { gb.disabled = true; gb.textContent = "준비 중"; } }

  // ── 설정: 폰 알림 ── 바꾸는 즉시 적용(권한 창이 떠야 해서 [저장]을 기다리지 않는다)
  var P = window.ttPush, sw = $("m-push-toggle"), note = $("m-push-note");
  var paint = function () { if (!sw) return; P.isOn().then(function (on) {
    sw.classList.toggle("on", on); $("m-push-test").hidden = !on;
    note.textContent = on ? "화면을 닫아 두어도 마감 알람과 새 메일 알림이 와요." : P.needsInstall() ? "아이폰은 공유 버튼 → 「홈 화면에 추가」로 만든 아이콘에서 열어야 알림을 켤 수 있어요." : !P.supported() ? "이 브라우저는 알림을 받을 수 없어요." : "켜면 화면을 닫아 두어도 알림이 와요.";
    var d = localStorage.getItem("ttDevice") || "both", po = localStorage.getItem("ttPushOpen") === "app" ? "app" : "mail";
    [].forEach.call(document.querySelectorAll("#seg-tt-pushopen .seg-btn"), function (b) { b.classList.toggle("on", b.dataset.val === po); });
    [].forEach.call(document.querySelectorAll("#seg-tt-device .seg-btn"), function (b) { b.classList.toggle("on", b.dataset.val === d); });
  }); };
  window.ttPushToggle = function () { P.isOn().then(function (on) { return on ? P.disable() : P.enable(); }).then(function (r) { if (r && r.ok === false) toast(r.error, "err"); paint(); }); };
  // 연결된 PC(기기 열쇠) 수 보기 · 전부 끊기 — PC 를 잃어버렸을 때 폰에서 끊는다
  var pcKeys = function (opt) { return fetch("/api/tt/pc-keys", Object.assign({ credentials: "same-origin", cache: "no-store" }, opt)).then(function (r) { return r.json(); }).catch(function () { return {}; }); };
  var pcShow = function () { pcKeys().then(function (r) { var el = $("m-pc-keys"); if (el) { el.hidden = !(r.count > 0); $("m-pc-n").textContent = r.count || 0; } }); };
  window.ttPcClear = function () { pcKeys({ method: "POST", headers: { "Content-Type": "application/json" }, body: '{"op":"clear"}' }).then(function (r) { toast(r.ok ? "연결된 PC 를 모두 끊었어요" : "끊지 못했어요", r.ok ? undefined : "err"); pcShow(); }); };
  pcShow();
  window.ttPushTest = function () { P.test().then(function (r) { toast(r.ok ? "테스트 알림을 보냈어요" : r.error || "보내지 못했어요", r.ok ? undefined : "err"); }); };
  var seg = $("seg-tt-device"); if (seg) seg.addEventListener("click", function (e) { var b = e.target.closest(".seg-btn"); if (b) { localStorage.setItem("ttDevice", b.dataset.val); paint(); } });
  var seg2 = $("seg-tt-pushopen"); if (seg2) seg2.addEventListener("click", function (e) { var b = e.target.closest(".seg-btn"); if (b) { localStorage.setItem("ttPushOpen", b.dataset.val); paint(); } });   // 이 폰만의 설정(서버로 올리지 않는다)
  var os = window.openSettings; window.openSettings = function () { os.apply(this, arguments); paint(); };

  // ── 메일 연결을 마치고 돌아왔을 때 · 알림을 눌러 들어왔을 때 ──
  // 메일 알림을 눌러 들어오면 메일 화면을 열고, 그 메일을 「메일을 누르면」 설정대로 바로 연다(카드를 누른 것과 같은 동작)
  var fromPush = function (id) { if (!mailMode) openMail(); if (localStorage.getItem("ttPushOpen") !== "app" && /^[0-9a-f]{6,32}$/.test(id || "")) { pushAt = Date.now(); openMailItem(id); } };
  var q = /[?&]mail=([a-z-]+)/.exec(location.search), qid = (/[?&]id=([0-9a-f]+)/.exec(location.search) || [])[1];
  if (q) {
    history.replaceState(null, "", location.pathname);
    if (q[1] === "ok") { toast("메일 연결 완료"); if (!mailMode) openMail(); }
    else if (q[1] === "open") fromPush(qid);
    else toast(q[1] === "no-secrets" ? "메일 기능이 아직 준비되지 않았어요" : q[1] === "other" ? "로그인한 회사 계정(" + window.__TT.email + ")의 메일만 연결할 수 있어요" : "메일 연결에 실패했어요 — 다시 시도해 주세요", "err");
  }
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", function (e) { if (e.data && e.data.mail) fromPush(e.data.id); });
  var sl = document.querySelector("#modal-settings .set-links"); if (sl) [].slice.call(sl.children).slice(1).forEach(hide);   // 「단축키 보기」
})();
