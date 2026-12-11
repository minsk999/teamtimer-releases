// mobile-tt.test.js — 모바일 서버 관문(mobile/server/tt.js)을 실제 GAS 코드(vm) 앞에 세워 확인한다. 네트워크 없음.
//   핵심 약속: 로그인한 사람은 「자기 행」만 고친다. 이름·행을 바꿔 보내도 남의 보드는 안 바뀐다.
"use strict";
const register = require("../mobile/server/tt.js");
const { makeGasServer, ME, OTHER } = require("./gas/gas-server.js");

let fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "OK  " : "NG  ") + name + (cond ? "" : "  " + JSON.stringify(extra))); if (!cond) fail++; };
const ORIGIN = "https://nas.test:8444";
const ROSTER = { "me@adef.co.kr": { name: "🎬 " + ME }, "other@adef.co.kr": { name: OTHER }, "gone@adef.co.kr": { name: "퇴사자", left: true } };

function mk() {
  const s = makeGasServer({ now: 1e12 });
  const routes = {}, calls = [], sent = [], hook = {};
  const app = { get: (p, h) => { routes["GET " + p] = h; }, post: (p, h) => { routes["POST " + p] = h; } };
  const gas = async (method, p) => { calls.push(p.action); sent.push(p); if (hook.fn) { const o = hook.fn(method, p); if (o) return o; } return method === "GET" && p.action === "read" ? s.rawRead() : s.rawPost(p); };
  register(app, { gas, origin: ORIGIN, version: "t", busyWaitMs: 0,
    userEmail: req => req.email || "", isWb: req => /@wisebirds\.com$/.test(req.email || ""), workerOfEmail: e => ROSTER[e] || null });
  const hit = async (key, email, body, headers) => {
    const out = { status: 200, body: undefined, headers: {} };
    const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; }, send(b) { out.body = b; return res; }, end() { return res; },
      set(k, v) { out.headers[k] = v; return res; }, type(t) { out.headers.type = t; return res; } };
    await routes[key]({ email, body, headers: Object.assign({ "content-type": "application/json", origin: ORIGIN }, headers || {}) }, res);
    return out;
  };
  const write = (email, body, headers) => hit("POST /api/tt/write", email, body, headers);
  return { s, calls, sent, hook, hit, write };
}
const doneOf = (s, title, name) => s.find(title, name).done;

(async () => {
  { // 신원
    const { hit } = mk();
    let r = await hit("GET /api/tt/boot.js", "me@adef.co.kr");
    ok("boot: 로그인 메일 → 이름(이모지 뗌)", r.body.includes(JSON.stringify(ME)) && r.body.includes("myName"), r.body);
    r = await hit("GET /api/tt/boot.js", "stranger@adef.co.kr");
    ok("boot: 명단 밖은 deny, 이름을 심지 않음", r.body.includes('"deny":true') && !r.body.includes("myName"), r.body);
    r = await hit("GET /api/tt/boot.js", "gone@adef.co.kr");
    ok("boot: 퇴사자는 deny", r.body.includes('"deny":true'), r.body);
    r = await hit("GET /api/tt/read", "");
    ok("읽기: 비로그인 404", r.status === 404 && r.body === undefined, r);
    r = await hit("GET /api/tt/boot.js", "x@wisebirds.com");
    ok("boot: 와이즈버즈 404(본문 없음)", r.status === 404 && r.body === undefined, r);
    r = await hit("GET /api/tt/boot.js", "me@adef.co.kr", undefined, { "sec-fetch-site": "same-site" });
    ok("boot: 다른 앱이 스크립트로 넣으면(same-site) 404", r.status === 404 && r.body === undefined, r);
    r = await hit("GET /api/tt/boot.js", "me@adef.co.kr", undefined, { "sec-fetch-site": "same-origin" });
    ok("boot: 같은 출처는 그대로", r.status === 200 && r.body.includes("myName"), r);
    r = await hit("GET /api/tt/boot.js", "");
    ok("boot: 비로그인 404", r.status === 404 && r.body === undefined, r);
    r = await hit("POST /api/tt/write", "x@wisebirds.com", { action: "addMemo", text: "x" });
    ok("쓰기: 와이즈버즈 404", r.status === 404, r);
    r = await hit("GET /api/tt/read", "x@wisebirds.com");
    ok("읽기: 와이즈버즈 404", r.status === 404, r);
    r = await hit("GET /api/tt/read", "stranger@adef.co.kr");
    ok("읽기: 명단 밖 403", r.status === 403, r);
    r = await hit("GET /api/tt/read", "me@adef.co.kr");
    ok("읽기: 팀 전체가 온다", r.body.ok === true && r.body.members.length >= 2, r.body && r.body.error);
  }
  { // 내 행 쓰기
    const { s, write } = mk();
    const v = s.find("B 기획전 영상");
    const r = await write("me@adef.co.kr", { action: "toggleDone", row: v.row, done: "1", status: "전달 완료" });
    ok("내 행 완료 — 지문을 안 보내도 서버가 채워 통과", r.body.ok === true && doneOf(s, "B 기획전 영상") === true, r.body);
  }
  { // 남의 행
    const { s, write, calls } = mk();
    const theirs = s.video(OTHER)[0];
    let r = await write("me@adef.co.kr", { action: "toggleDone", member: OTHER, targetMember: OTHER, row: theirs.row, done: "1", status: "x",
      expectTitle: theirs.title, expectIdx: (/idx=(\d+)/.exec(theirs.requestLink) || [])[1] });
    ok("남의 이름·남의 행·맞는 지문으로 보내도 거부(stale)", r.body.ok === false && r.body.stale === true && s.video(OTHER)[0].done === false, r.body);
    ok("거부는 GAS 쓰기 없이 끝난다", !calls.includes("toggleDone"), calls);
    const n0 = s.video(OTHER).length;
    r = await write("me@adef.co.kr", { action: "deleteTask", member: OTHER, row: theirs.row });   // 행 번호는 양쪽 단이 겹친다 — 같은 번호의 「내」 줄이 지워질 뿐
    ok("남의 이름으로 삭제를 보내도 남의 보드는 그대로", s.video(OTHER).length === n0 && s.video(OTHER)[0].title === theirs.title, r.body);
    const m0 = s.video(ME).length;
    r = await write("me@adef.co.kr", { action: "insert", targetMember: OTHER, member: OTHER, title: "끼워 넣기", url: "https://intranet.adef.co.kr/creative/video/view?idx=9001", dueDate: "2030-03-01" });
    ok("추가는 이름을 바꿔 보내도 내 보드에 들어간다", r.body.ok === true && s.video(OTHER).length === n0 && s.video(ME).length === m0 + 1, r.body);
  }
  { // 행이 밀림 — 서버 캐시는 낡았고, GAS 지문이 마지막으로 막는다
    const { s, hit, write } = mk();
    await hit("GET /api/tt/read", "me@adef.co.kr");                 // 서버가 캐시를 가짐
    const v = s.find("B 기획전 영상"), before = s.video(ME).filter(x => x.done).map(x => x.title);
    s.otherPcDelete("A 런칭 배너");                                  // 다른 PC 가 위 줄을 지움 → 내 줄이 한 칸 당겨짐
    const r = await write("me@adef.co.kr", { action: "toggleDone", row: v.row, done: "1", status: "x", expectTitle: v.title });
    const wrong = s.video(ME).filter(x => x.done).map(x => x.title).filter(t => !before.includes(t));
    ok("밀린 행 번호로는 엉뚱한 카드가 완료되지 않는다", r.body.ok === false && wrong.length === 0, { r: r.body, wrong });
  }
  { // 클라이언트가 본 것과 서버가 아는 것이 다름
    const { s, write, calls } = mk();
    const v = s.find("B 기획전 영상");
    const r = await write("me@adef.co.kr", { action: "toggleDone", row: v.row, done: "1", status: "x", expectTitle: "다른 제목" });
    ok("보낸 지문이 그 행과 다르면 stale", r.body.stale === true && !calls.includes("toggleDone") && doneOf(s, "B 기획전 영상") === false, r.body);
  }
  { // 관리 항목
    const { s, write } = mk();
    const m = s.rawRead(ME).members[0].mgmt[0];
    let r = await write("me@adef.co.kr", { action: "updateMemo", row: m.row, memoB: "새 보고", expectB: m.b });
    ok("내 관리 항목 수정", r.body.ok === true && s.main.cell(m.row, 2).v === "새 보고", r.body);
    r = await write("me@adef.co.kr", { action: "updateMemo", row: m.row, memoB: "또 수정", expectB: "옛 값" });
    ok("고치기 전 값이 다르면 stale", r.body.stale === true && s.main.cell(m.row, 2).v === "새 보고", r.body);
    r = await write("me@adef.co.kr", { action: "updateMemo", row: 2, memoB: "" });
    ok("이름 행(내 관리 항목이 아님)은 거부", r.body.ok === false && s.main.cell(2, 2).v === ME, r.body);
    r = await write("me@adef.co.kr", { action: "addMemo", targetMember: OTHER, text: "메모 추가" });
    ok("관리 항목 추가는 내 보드에", r.body.ok === true && s.rawRead(ME).members[0].mgmt.some(x => x.b === "메모 추가" || x.c === "메모 추가"), r.body);
  }
  { // 허용 목록·요청 모양
    const { s, write, calls } = mk();
    let r = await write("me@adef.co.kr", { action: "rosterChanged" });
    ok("목록 밖 action 거부", r.body.ok === false && !calls.includes("rosterChanged"), r.body);
    const n0 = s.video(ME).length;
    r = await write("me@adef.co.kr", { title: "action 없음", url: "https://intranet.adef.co.kr/creative/video/view?idx=9002" });
    ok("action 없는 요청은 추가로 처리하지 않는다", r.body.ok === false && s.video(ME).length === n0, r.body);
    r = await write("me@adef.co.kr", { action: "toggleDone", row: 5, done: "1" }, { origin: "https://nas.test:8443" });
    ok("다른 출처 거부", r.status === 403, r);
    r = await write("me@adef.co.kr", { action: "toggleDone", row: 5, done: "1" }, { "content-type": "application/x-www-form-urlencoded" });
    ok("JSON 이 아니면 거부", r.status === 403, r);
    r = await write("stranger@adef.co.kr", { action: "toggleDone", row: 5, done: "1" });
    ok("명단 밖 쓰기 403", r.status === 403, r);
    r = await write("me@adef.co.kr", { action: "toggleDone", row: "5; DROP", done: "1" });
    ok("행 번호가 숫자가 아니면 거부", r.body.ok === false, r.body);
    // "5e1": 관문은 50, GAS(parseInt)는 5 로 읽는다 — 내 행을 확인하고 남의 행에 쓰던 길(검수에서 재현)
    for (const row of ["5e1", "0x6", "6.0", " 6", "06", 6.5, [6], { toString: null }]) {
      const n = calls.length; r = await write("me@adef.co.kr", { action: "deleteTask", row });
      ok("행 번호 표기 " + JSON.stringify(row) + " 거부, GAS 호출 없음", r.body.ok === false && calls.length === n, r.body);
    }
    for (const action of ["constructor", "__proto__", "toString", ["insert"], {}]) {
      r = await write("me@adef.co.kr", { action });
      ok("action " + JSON.stringify(action) + " 거부(예외 없이)", r.status === 200 && r.body.ok === false, r);
    }
    r = await write("me@adef.co.kr", { action: "insert", title: { toString: null, valueOf: null }, url: "https://intranet.adef.co.kr/creative/video/view?idx=9100", dueDate: "2030-03-01" });
    ok("문자열로 못 바꾸는 값은 버리고 예외 없이 답한다", r.status === 200 && r.body && typeof r.body.ok === "boolean", r);
    let threw = false; try { register({ get() {}, post() {} }, { gas: async () => ({}) }); } catch (e) { threw = true; }
    ok("origin 없이 등록하면 시작에서 멈춘다", threw);
  }
  { // 보내는 값·응답 키
    const { s, write, sent, hook } = mk();
    const v = s.find("B 기획전 영상");
    await write("me@adef.co.kr", { action: "toggleDone", row: String(v.row), done: "1", status: "x" });
    const p = sent.filter(x => x.action === "toggleDone").pop();
    ok("GAS 로 가는 row 는 확인한 정수 그대로", p.row === String(v.row) && p.member === ME && p.targetMember === ME, p);
    const m = s.rawRead(ME).members[0].mgmt[0];
    await write("me@adef.co.kr", { action: "updateMemo", row: m.row, memoC: "c" });
    const q = sent.filter(x => x.action === "updateMemo").pop();
    ok("관리 항목 지문은 두 칸 다 보낸다", "expectB" in q && "expectC" in q && q.expectB === m.b, q);
    for (const key of ["timeout", "busy", "duplicate", "partial", "stale"]) {
      hook.fn = (method) => method === "POST" ? { ok: key === "partial", [key]: true, extra: 1 } : null;
      const w = s.find("C 숏폼 3종");
      const r = await write("me@adef.co.kr", { action: "updateDue", row: w.row, dueDate: "2030-04-01" });
      ok("응답 키 " + key + " 가 그대로 온다", r.body[key] === true && r.body.extra === 1, r.body);
    }
    hook.fn = (method) => method === "GET" ? { ok: false, timeout: true, error: "응답 지연(타임아웃)" } : null;
    const w = s.find("C 숏폼 3종");
    const r = await write("me@adef.co.kr", { action: "updateDue", row: w.row, dueDate: "2030-04-01" });
    ok("소유 확인용 읽기가 실패하면 stale 도 timeout 도 아닌 일반 실패", r.body.ok === false && !r.body.stale && !r.body.timeout && /지연/.test(r.body.error), r.body);
    hook.fn = () => { throw new Error("boom"); };
    const r2 = await write("me@adef.co.kr", { action: "addMemo", text: "x" });
    ok("gas 가 던져도 500 JSON 으로 답한다", r2.status === 500 && r2.body.ok === false, r2);
  }
  { // busy 재시도
    const { s, write } = mk();
    const v = s.find("C 숏폼 3종");
    s.lockBusy = 1;
    const r = await write("me@adef.co.kr", { action: "toggleDone", row: v.row, done: "1", status: "전달 완료" });
    ok("busy 는 한 번 다시 보내 성공", r.body.ok === true && doneOf(s, "C 숏폼 3종") === true, r.body);
  }
  console.log(fail ? `\n실패 ${fail}건` : "\n전부 통과");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
