// ttpc.test.js — 폰 연동(PC 앱)의 받기·올리기 규칙. renderer/app.js 의 「폰 연동」 코어 블록을 그대로 떼어 가짜 저장소·가짜 메인 위에서 돌린다.
//   규칙의 정본은 폰 쪽 mobile/web/tt-shim.js(adopt·dirty·slim·fat) — 여기 기대값은 그 규칙을 손으로 옮긴 것이다.
"use strict";
const vm = require("vm");
const lines = require("./renderer-src.js")().split(/\r?\n/);
const s = lines.findIndex(l => /^  const TTPC_SYNC = /.test(l)), e = lines.findIndex(l => /^  \/\/ ── 폰 연동: 화면 ──/.test(l));
if (s < 0 || e <= s) throw new Error("폰 연동 코어 블록을 못 찾았어요");
const core = lines.slice(s, e).join("\n");

let fail = 0, n = 0;
const eq = (name, got, want) => { n++; const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log((ok ? "OK    " : "FAIL  ") + name + (ok ? "" : "  got " + JSON.stringify(got) + " want " + JSON.stringify(want))); };
const tickAll = () => new Promise(r => setImmediate(r));

// 가짜 환경 하나. server = 서버가 가진 표, local = 이 PC 의 localStorage 초깃값
function world(o) {
  const w = { server: Object.assign({}, o.server), sets: [], gets: 0, reloads: [], toasts: [], timers: [], editing: false, setResult: null, getResult: null, push: o.push == null ? 1 : o.push };
  class Storage { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }
  const ls = new Storage(); Object.keys(o.local || {}).forEach(k => ls.m.set(k, o.local[k]));
  const api = o.web ? { platform: "web", ttPcGet() { w.gets++; return Promise.resolve({ ok: false }); } } : {
    platform: "win32",
    ttPcStatus: () => Promise.resolve({ enabled: o.enabled !== false, linked: o.linked !== false, name: "홍길동" }),
    ttPcGet() { w.gets++; return Promise.resolve(w.getResult || { ok: true, keys: Object.assign({}, w.server), push: w.push, name: "홍길동" }); },
    ttPcSet(k, v) { w.sets.push([k, v]); const r = w.setResult || { ok: true }; if (r.ok) w.server[k] = v; return Promise.resolve(r); },
  };
  const box = { window: { timerAPI: api }, Storage, localStorage: ls, console, Promise, JSON, Object, Number, String, Array,
    setTimeout(fn, ms) { w.timers.push({ fn, ms }); return w.timers.length; }, clearTimeout(id) { if (w.timers[id - 1]) w.timers[id - 1].fn = null; },
    isEditingNow: () => w.editing, renderTtPc() {}, toast(m) { w.toasts.push(m); }, logError(a, b) { console.log("logError", a, b); },
    ttPcReload(keys) { w.reloads.push(keys.slice()); } };
  vm.runInNewContext(core + "\n__t = { ttPc, ttPcStart, ttPcPull, ttPcQuiet, ttPcApi };", box, { filename: "app.js(ttpc)" });
  w.t = box.__t; w.ls = ls; w.runTimers = async () => { const t = w.timers.splice(0); t.forEach(x => x.fn && x.fn()); await tickAll(); await tickAll(); };
  return w;
}
const J = JSON.stringify;

(async () => {
  // 1) 받기: 서버 값으로 맞추고 바뀐 키만 알린다
  let w = world({ server: { workHours: '{"on":true}', ttDevice: "both" }, local: { workHours: '{"on":false}', ttDevice: "both" } });
  await w.t.ttPcStart(); await tickAll();
  eq("받기: 서버 값으로 바뀜", w.ls.getItem("workHours"), '{"on":true}');
  eq("받기: 바뀐 키만 다시 그림", w.reloads, [["workHours"]]);
  eq("받기: 올린 것 없음", w.sets, []);

  // 2) 못 올린 키(dirty)는 덮지 않고 올린다
  w = world({ server: { presets: "[1]", workHours: "A" }, local: { presets: "[2]", workHours: "B", ttDirty: '["presets"]' } });
  await w.t.ttPcStart(); await tickAll();
  eq("dirty: PC 값 유지", w.ls.getItem("presets"), "[2]");
  eq("dirty: PC 값을 올림", w.sets, [["presets", "[2]"]]);
  eq("dirty: 다른 키는 받음", w.ls.getItem("workHours"), "A");
  eq("dirty: 올린 뒤 비움", w.ls.getItem("ttDirty"), "[]");

  // 3) 서버에 없고 PC 에만 있는 키는 올린다
  w = world({ server: {}, local: { statusColors: '{"urgent":"#111111"}' } });
  await w.t.ttPcStart(); await tickAll();
  eq("PC 에만 있는 키 올림", w.sets, [["statusColors", '{"urgent":"#111111"}']]);

  // 4) alarmSettings: 올릴 때 소리 파일·선택을 떼고, 받을 때 이 PC 의 값을 다시 얹는다
  const mine = J({ notify: true, soundType: "custom", customSoundData: "data:AAAA", customSoundName: "a.mp3" });
  w = world({ server: { alarmSettings: J({ notify: false, repeat: "3" }) }, local: { alarmSettings: mine } });
  await w.t.ttPcStart(); await tickAll();
  eq("fat: 서버 값 + 이 PC 의 소리", JSON.parse(w.ls.getItem("alarmSettings")), { notify: false, repeat: "3", customSoundData: "data:AAAA", customSoundName: "a.mp3", soundType: "custom" });
  w.ls.setItem("alarmSettings", J({ notify: true, repeat: "3", soundType: "custom", customSoundData: "data:BBBB", customSoundName: "b.mp3" }));
  eq("쓰기 감지: 600ms 타이머", w.timers.filter(x => x.fn).map(x => x.ms), [600]);
  await w.runTimers();
  eq("slim: 소리 파일·선택은 안 올라감", w.sets, [["alarmSettings", J({ notify: true, repeat: "3" })]]);
  // 소리만 바꾼 저장은 서버 값과 같으므로 올리지 않는다
  w.ls.setItem("alarmSettings", J({ notify: true, repeat: "3", soundType: "ding" }));
  eq("소리만 바꾸면 올리지 않음", w.timers.filter(x => x.fn).length, 0);

  // 5) 편집 중이면 받지 않고 미룬다(올리기는 한다) → 끝나면 받는다
  w = world({ server: { workHours: "A" }, local: { workHours: "B", presets: "[9]", ttDirty: '["presets"]' } }); w.editing = true;
  await w.t.ttPcStart(); await tickAll();
  eq("편집 중: 안 받음", w.ls.getItem("workHours"), "B");
  eq("편집 중: 올리기는 함", w.sets, [["presets", "[9]"]]);
  eq("편집 중: 5초 뒤 다시", w.timers.filter(x => x.fn).map(x => x.ms), [5000]);
  w.editing = false; await w.runTimers(); await w.runTimers();
  eq("편집 끝: 받음", w.ls.getItem("workHours"), "A");

  // 6) 서버가 거절(refused)하면 dirty 를 버리고, 실패면 남겨 다음 받기 때 다시 올린다
  w = world({ server: { presets: "[1]" }, local: { presets: "[1]" } });
  await w.t.ttPcStart(); await tickAll();
  w.setResult = { ok: false, refused: true }; w.ls.setItem("presets", "[2]"); await w.runTimers();
  eq("refused: dirty 버림", w.ls.getItem("ttDirty"), "[]");
  w.setResult = { ok: false, error: "HTTP 502" }; w.ls.setItem("presets", "[3]"); await w.runTimers();
  eq("실패: dirty 유지", w.ls.getItem("ttDirty"), '["presets"]');
  w.setResult = null; await w.t.ttPcPull(); await tickAll();
  eq("실패 뒤 다음 받기: 다시 올림·PC 값 유지", [w.server.presets, w.ls.getItem("presets"), w.ls.getItem("ttDirty")], ["[3]", "[3]", "[]"]);

  // 7) 「폰만」 관문: 연결됨 + 폰 구독 있음일 때만 PC 가 조용하다
  w = world({ server: { ttDevice: "phone" }, local: {}, push: 2 });
  await w.t.ttPcStart(); await tickAll();
  eq("폰만 + 구독 2: 조용", w.t.ttPcQuiet(), true);
  w.push = 0; await w.t.ttPcPull();
  eq("폰만 + 구독 0: 울림", w.t.ttPcQuiet(), false);
  w.push = 1; w.server.ttDevice = "pc"; await w.t.ttPcPull();
  eq("PC만: 울림", w.t.ttPcQuiet(), false);
  w = world({ server: {}, local: { ttDevice: "phone" }, linked: false });
  await w.t.ttPcStart(); await tickAll();
  eq("연결 안 됨: ttDevice 무시", [w.t.ttPcQuiet(), w.gets], [false, 0]);
  w.ls.setItem("ttDevice", "both");
  eq("연결 안 됨: 쓰기를 올리지 않음", [w.timers.length, w.ls.getItem("ttDirty")], [0, "[]"]);

  // 8) 열쇠가 폐기됨(gone): 연결을 풀고 다시 울린다. 네트워크 실패는 연결을 풀지 않는다
  w = world({ server: { ttDevice: "phone" }, local: {}, push: 1 });
  await w.t.ttPcStart(); await tickAll();
  w.getResult = { ok: false, timeout: true, error: "x" }; await w.t.ttPcPull();
  eq("받기 실패: 연결 유지", [w.t.ttPc.linked, w.t.ttPcQuiet()], [true, true]);
  w.getResult = { ok: false, gone: true }; await w.t.ttPcPull();
  eq("gone: 연결 풀림·다시 울림", [w.t.ttPc.linked, w.t.ttPcQuiet(), w.toasts.length], [false, false, 1]);

  // 9) 방금 연결한 PC: 마감 시간·알람 표는 합친다(같은 작업은 서버 값), 그 밖의 키는 서버 값
  w = world({ server: { taskTimes: J({ a: "10:00", b: "11:00" }), presets: "[1]" }, local: { taskTimes: J({ b: "12:00", c: "13:00" }), presets: "[2]", ttPcFresh: "1" } });
  await w.t.ttPcStart(); await tickAll();
  eq("첫 연결: 표를 합침", JSON.parse(w.ls.getItem("taskTimes")), { a: "10:00", b: "11:00", c: "13:00" });
  eq("첫 연결: 합친 표를 올림", JSON.parse(w.server.taskTimes), { a: "10:00", b: "11:00", c: "13:00" });
  eq("첫 연결: 다른 키는 서버 값", [w.ls.getItem("presets"), w.ls.getItem("ttPcFresh")], ["[1]", null]);

  // 10) 받는 사이 끝난 올리기가 있으면 그 응답(옛 값일 수 있다)은 버리고 다시 받는다
  w = world({ server: { presets: "[1]" }, local: { presets: "[1]" } });
  await w.t.ttPcStart(); await tickAll();
  w.ls.setItem("presets", "[2]");
  const stale = { ok: true, keys: { presets: "[1]" }, push: 1 }; w.getResult = stale;
  const p = w.t.ttPcPull(); await w.runTimers(); await p;   // 받기가 떠 있는 동안 올리기가 끝남
  eq("겹친 받기: 옛 값으로 되돌리지 않음", [w.ls.getItem("presets"), w.server.presets], ["[2]", "[2]"]);

  // 11) 폰 웹판(platform web): 아무 일도 하지 않는다 — Storage 를 감싸지도, 서버를 부르지도 않는다
  w = world({ web: true, server: {}, local: { ttDevice: "phone" } });
  const before = Object.getPrototypeOf(w.ls).setItem;
  eq("폰: 시작해도 아무 일 없음", [w.t.ttPcApi, w.t.ttPcStart(), await w.t.ttPcPull(), w.gets, Object.getPrototypeOf(w.ls).setItem === before, w.t.ttPcQuiet()], [null, undefined, undefined, 0, true, false]);

  // 12) 낡은 표로 저장: 폰이 그사이 건 알람(A)을 지우지 않고, 내가 바꾼 것(B)·지운 것(x)만 반영한다
  w = world({ server: { taskAlarms: J({ x: 10, y: 5 }) }, local: { taskAlarms: J({ x: 10, y: 5 }) } });
  await w.t.ttPcStart(); await tickAll();
  w.server.taskAlarms = J({ x: 10, y: 5, A: 60 });                 // 폰에서 A 를 걸었다(PC 는 아직 못 받음)
  w.ls.setItem("taskAlarms", J({ y: 5, B: 30 })); await w.runTimers();   // PC 가 낡은 표에서 x 를 지우고 B 를 걸어 저장
  eq("낡은 표 저장: 서버에 폰의 A 가 남고 내 변경만 반영", JSON.parse(w.server.taskAlarms), { y: 5, A: 60, B: 30 });
  eq("낡은 표 저장: PC 도 합친 표가 됨", [JSON.parse(w.ls.getItem("taskAlarms")), w.reloads.pop()], [{ y: 5, A: 60, B: 30 }, ["taskAlarms"]]);
  w.getResult = { ok: false, timeout: true }; w.ls.setItem("taskAlarms", J({ y: 5 })); await w.runTimers();
  eq("합치려는 받기가 실패하면 올리지 않고 남겨 둔다", [w.sets.length, !!w.t.ttPc.dirty.taskAlarms], [1, true]);

  // 13) 연결 직후 설정 창에서 [저장]: 첫 받기 전에 쓴 값은 올리지 않는다(폰의 값이 이긴다) — 기기 선택만 예외
  w = world({ server: { presets: "[1]" }, local: { presets: "[2]", ttPcFresh: "1" } });
  w.t.ttPc.linked = true; w.t.ttPcStart(); w.ls.setItem("presets", "[2]"); w.ls.setItem("ttDevice", "pc");
  eq("연결 직후 저장: 프리셋은 올릴 것으로 표시 안 함", Object.keys(w.t.ttPc.dirty), ["ttDevice"]);
  w.editing = true; await tickAll(); await w.t.ttPcPull();
  eq("연결 직후: 편집 중이어도 미루지 않고 서버 값을 받는다", [w.ls.getItem("presets"), w.ls.getItem("ttPcFresh")], ["[1]", null]);

  // 14) 「폰만」이어도 폰으로 안 가는 경우엔 PC 가 울린다: 알람 방식의 「알림」이 꺼짐 / 거절된 표는 서버 값으로 덮이지 않는다
  w = world({ server: { ttDevice: "phone", alarmSettings: J({ notify: false, sound: true }) }, local: { ttDevice: "phone" } });
  await w.t.ttPcStart(); await tickAll();
  eq("폰만 + 알림 꺼짐: PC 는 울린다", [w.t.ttPcQuiet(), w.t.ttPc.mail], [false, false]);
  w = world({ server: { workHours: "1", ttDevice: "both" }, local: { workHours: "1", ttDevice: "both" } });
  await w.t.ttPcStart(); await tickAll();
  w.setResult = { ok: false, refused: true }; w.ls.setItem("workHours", "BIG"); await w.runTimers();
  w.setResult = null; w.server.ttDevice = "pc"; await w.t.ttPcPull();
  eq("거절된 값: 알리고, 다음 받기에 서버 값으로 덮이지 않는다", [w.ls.getItem("workHours"), w.ls.getItem("ttDevice"), w.toasts.length], ["BIG", "pc", 1]);

  console.log(`${n - fail} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
