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
      + (cur !== me ? '<span class="m-ro">읽기 전용</span>' : "");
    if (bar.dataset.h !== h) { bar.dataset.h = h; bar.innerHTML = h; var on = bar.querySelector(".on"); if (on) on.scrollIntoView({ block: "nearest", inline: "nearest" }); }
  }
  bar.addEventListener("click", function (e) { var c = e.target.closest(".m-chip"); if (c) { gotoView(c.dataset.n); chips(); } });
  new MutationObserver(chips).observe(list, { childList: true });
  var amn = window.applyMemberNames; window.applyMemberNames = function (n) { amn(n); chips(); };   // 명단은 목록을 그린 뒤에 도착한다
  chips();

  // ── 좌우로 밀어 보드 넘기기 ──
  var sx = 0, sy = 0;
  list.addEventListener("touchstart", function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  list.addEventListener("touchend", function (e) {
    var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 40) { var ns = order(), i = Math.max(0, ns.indexOf(viewName || getMyName())); gotoView(ns[(i + (dx < 0 ? 1 : -1) + ns.length) % ns.length]); chips(); }   // 칩 줄과 같은 순서로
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
  var fields = [].slice.call(document.querySelectorAll("#modal-settings .modal-body > .field"));
  var hide = function (el) { if (el) el.classList.add("m-hide"); };
  fields.forEach(function (f) {
    var t = ((f.querySelector("label") || {}).textContent || "").trim();
    if (t.indexOf("작업자") === 0) {
      hide(f.querySelector(".name-select")); hide(f.querySelector(".setting-desc"));
      f.insertAdjacentHTML("beforeend", '<div class="m-acct">' + esc(window.__TT.name) + "<small>" + esc(window.__TT.email) + "</small></div>");
    }
    if (t.indexOf("일반") === 0 || t.indexOf("메일") >= 0) { hide(f); if (f.previousElementSibling && f.previousElementSibling.classList.contains("settings-divider")) hide(f.previousElementSibling); }
  });
  var sl = document.querySelector("#modal-settings .set-links"); if (sl) [].slice.call(sl.children).slice(1).forEach(hide);   // 「단축키 보기」
})();
