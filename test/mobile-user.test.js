// mobile-user.test.js — 모바일 2단계(mobile/server/tt-user.js · tt-push.js): 사람별 저장 · 폰 푸시 · 메일. 네트워크 없음(가짜 fetch).
//   푸시 암호문은 「받는 폰」 쪽 풀이(RFC 8291)를 여기서 따로 짜서 풀어 본다 — 보내는 코드와 같은 함수를 쓰지 않는다.
"use strict";
const crypto = require("crypto");
const register = require("../mobile/server/tt.js"), push = require("../mobile/server/tt-push.js");
const { makeGasServer, ME, OTHER } = require("./gas/gas-server.js");

let fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? "OK  " : "NG  ") + name + (cond ? "" : "  " + JSON.stringify(extra))); if (!cond) fail++; };
const ORIGIN = "https://nas.test:8444", KST = 9 * 3600000;
const ROSTER = { "me@adef.co.kr": { name: ME }, "other@adef.co.kr": { name: OTHER } };
const hmac = (k, d) => crypto.createHmac("sha256", k).update(d).digest();

// 받는 폰: 키 쌍 + auth 를 만들고, 받은 본문을 푼다
function phone(host) {
  const ecdh = crypto.createECDH("prime256v1"); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  const sub = { endpoint: "https://" + (host || "fcm.googleapis.com") + "/fcm/send/" + crypto.randomBytes(6).toString("hex"), keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } };
  const open = buf => {
    const salt = buf.subarray(0, 16), idlen = buf[20], as = buf.subarray(21, 21 + idlen), ct = buf.subarray(21 + idlen);
    const ikm = hmac(hmac(auth, ecdh.computeSecret(as)), Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), as, Buffer.from([1])]));
    const prk = hmac(salt, ikm);
    const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
    const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
    const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
    return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString());
  };
  return { sub, open };
}

function mk(opt) {
  opt = opt || {};
  const s = makeGasServer({ now: 1e12 }), files = opt.files || {}, routes = {}, pushed = [], google = [], clock = { now: opt.now || 1e12 };
  const mails = opt.mails || [];
  const J = (o, status) => ({ ok: !status || status < 300, status: status || 200, json: async () => o });
  const fetchX = async (url, o) => {
    const u = new URL(url);
    if (u.hostname === "oauth2.googleapis.com") { google.push(String(o.body)); return opt.tokenFail ? J({ error: opt.tokenFail }, 400) : J({ access_token: "AT", refresh_token: "RT-secret", expires_in: 3600 }); }
    if (u.hostname === "gmail.googleapis.com") {
      google.push(u.pathname + " " + (o.headers.Authorization || ""));
      const m = /messages\/(\w+)(\/\w+)?$/.exec(u.pathname), one = m && mails.find(x => x.id === m[1]);
      if (u.pathname.endsWith("/profile")) return opt.profileFail ? J({}, 503) : J({ emailAddress: opt.profile || "me@adef.co.kr" });
      if (u.pathname.endsWith("/messages")) return J({ messages: mails.filter(x => !x.trash && (!/is:unread/.test(u.searchParams.get("q")) || x.unread)).map(x => ({ id: x.id })) });
      if (one && m[2] === "/modify") { one.unread = false; return J({}); }
      if (one && m[2] === "/trash") { one.trash = true; return J({}); }
      if (one) return J({ internalDate: "1000", snippet: "김님의 업무 요청", payload: { mimeType: "text/html", body: { data: Buffer.from('<img src="https://intranet.adef.co.kr/img/logo.png"><a href="https://intranet.adef.co.kr/video/view?idx=77&amp;a=1">').toString("base64url") }, headers: [{ name: "Subject", value: one.subject }] } });
      return J({}, 404);
    }
    pushed.push({ url, headers: o.headers, body: o.body }); return J({}, opt.pushStatus || 201);
  };
  const app = { get: (p, h) => { routes["GET " + p] = h; }, post: (p, h) => { routes["POST " + p] = h; } };
  const api = register(app, { gas: async (m, p) => m === "GET" && p.action === "read" ? s.rawRead() : s.rawPost(p), origin: ORIGIN, version: "t", busyWaitMs: 0,
    userEmail: req => req.email || "", isWb: () => false, workerOfEmail: e => ROSTER[e] || null, unread: p => !!opt.stateOff && /tt-state/.test(p),
    dataDir: "D", loadJson: p => JSON.parse(files[p] || "{}"), writeJson: (p, o) => { files[p] = JSON.stringify(o); }, secret: "s3", fetch: fetchX, now: () => clock.now, tickMs: 0, googleAuthUrl: "https://g.test/auth" });
  const hit = async (key, email, body, extra) => {
    const out = { status: 200, body: undefined, headers: {}, redirect: null };
    const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; }, send(b) { out.body = b; return res; }, end() { return res; }, redirect(u) { out.redirect = u; return res; },
      set(k, v) { out.headers[k] = v; return res; }, type() { return res; } };
    await routes[key](Object.assign({ email, body, query: {}, headers: { "content-type": "application/json", origin: ORIGIN } }, extra || {}), res);
    return out;
  };
  const F = n => files[require("path").join("D", n)];
  return { s, hit, files, F, pushed, google, clock, tick: api.tick, mails };
}
const connect = async (t, email) => {
  const r = await t.hit("GET /api/tt/gmail/login", email);
  const st = new URL(r.redirect).searchParams.get("state");
  return t.hit("GET /api/tt/gmail/callback", email, undefined, { query: { state: st, code: "c1" } });
};

(async () => {
  { // 푸시 암호화 · VAPID
    const v = push.newVapid(), p = phone();
    ok("push: 받는 쪽 풀이로 본문이 그대로 나온다", p.open(push.encrypt(p.sub, JSON.stringify({ title: "가", body: "나".repeat(300) }))).body === "나".repeat(300));
    const h = push.vapidHeader(v, p.sub.endpoint, ORIGIN, 1e12), [head, body, sig] = /t=([^,]+)/.exec(h)[1].split(".");
    const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: v.x, y: v.y }, format: "jwk" });
    ok("vapid: 서명이 공개 키로 검증된다", crypto.verify("sha256", Buffer.from(head + "." + body), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));
    const claims = JSON.parse(Buffer.from(body, "base64url"));
    ok("vapid: aud = 푸시 서비스 출처, 만료 24시간 안", claims.aud === "https://fcm.googleapis.com" && claims.exp - 1e9 <= 86400, claims);
    ok("vapid: k = 65바이트 공개 키", Buffer.from(/k=(.+)$/.exec(h)[1], "base64url").length === 65);
    const bad = u => !push.validSub({ endpoint: u, keys: p.sub.keys });
    ok("구독 주소: 알려진 푸시 서비스만", push.validSub(p.sub) && push.validSub(phone("web.push.apple.com").sub) && bad("https://evil.test/x") && bad("http://fcm.googleapis.com/x") && bad("https://fcm.googleapis.com.evil.test/x") && bad("https://127.0.0.1/x") && bad("https://fcm.googleapis.com:8443/x") && bad("https://x@evil.test/fcm.googleapis.com"));
    ok("구독 키: 길이가 틀리면 거절", !push.validSub({ endpoint: p.sub.endpoint, keys: { p256dh: "AAAA", auth: p.sub.keys.auth } }) && !push.validSub({ endpoint: p.sub.endpoint }) && !push.validSub(null));
  }
  { // 저장
    const t = mk();
    let r = await t.hit("POST /api/tt/state", "me@adef.co.kr", { key: "taskTimes", value: '{"a":"10:00"}' });
    ok("state: 저장", r.body.ok === true);
    r = await t.hit("POST /api/tt/state", "me@adef.co.kr", { key: "myName", value: "동료" });
    ok("state: 목록 밖 키 거절", r.body.ok === false);
    r = await t.hit("POST /api/tt/state", "me@adef.co.kr", { key: "__proto__", value: "x" });
    ok("state: __proto__ 거절", r.body.ok === false);
    r = await t.hit("POST /api/tt/state", "me@adef.co.kr", { key: "presets", value: { a: 1 } });
    ok("state: 문자열 아닌 값 거절", r.body.ok === false);
    r = await t.hit("POST /api/tt/state", "me@adef.co.kr", { key: "presets", value: "x".repeat(60001) });
    ok("state: 너무 큰 값 거절", r.body.ok === false);
    r = await t.hit("POST /api/tt/state", "me@adef.co.kr", { key: "presets", value: "1" }, { headers: { "content-type": "application/json", origin: "https://nas.test:8443" } });
    ok("state: 다른 출처 403", r.status === 403);
    r = await t.hit("POST /api/tt/state", "stranger@adef.co.kr", { key: "presets", value: "1" });
    ok("state: 명단 밖 403", r.status === 403, r);
    r = await t.hit("GET /api/tt/boot.js", "me@adef.co.kr", undefined, { headers: {} });
    ok("boot: 내 저장값·푸시 공개 키가 실린다", r.body.includes('\\"a\\":\\"10:00\\"') && /"vapid":"[\w-]{80,}"/.test(r.body), r.body);
    r = await t.hit("GET /api/tt/boot.js", "other@adef.co.kr", undefined, { headers: {} });
    ok("boot: 남의 저장값은 안 실린다", !r.body.includes("10:00"), r.body);
    ok("푸시 비밀 키는 boot 에 없다", !r.body.includes(JSON.parse(t.F("tt-push.json")).vapid.d));
  }
  { // 마감 알람 → 폰
    const t = mk(), p = phone(), me = "me@adef.co.kr";
    const v = t.s.video(ME).find(x => !x.done && /^\d{4}-\d\d-\d\d$/.test(x.dueISO));
    const [y, mo, d] = v.dueISO.split("-").map(Number), key = v.requestLink || "t:" + v.title;
    const dl = Date.UTC(y, mo - 1, d, 15, 30) - KST;   // 한국 시간 15:30
    await t.hit("POST /api/tt/state", me, { key: "taskTimes", value: JSON.stringify({ [key]: "15:30" }) });
    await t.hit("POST /api/tt/state", me, { key: "taskAlarms", value: JSON.stringify({ [key]: 60 }) });
    let r = await t.hit("POST /api/tt/push/subscribe", me, { sub: { endpoint: "https://evil.test/x", keys: p.sub.keys } });
    ok("구독: 모르는 주소 거절", r.body.ok === false);
    r = await t.hit("POST /api/tt/push/subscribe", me, { sub: p.sub });
    ok("구독: 등록", r.body.ok === true && JSON.parse(t.F("tt-push.json")).subs[me].length === 1);
    t.clock.now = dl - 61 * 60000; await t.tick();
    ok("알람: 시각 전에는 안 보낸다", t.pushed.length === 0);
    t.clock.now = dl - 60 * 60000 + 5000; await t.tick();
    const msg = t.pushed[0] && p.open(t.pushed[0].body);
    ok("알람: 한국 시간 기준 1시간 전에 폰으로", t.pushed.length === 1 && msg.title === "작업 마감 알림" && msg.body === v.title + " · 마감 1시간 전", msg);
    ok("알람: 암호화 헤더", t.pushed[0].headers["Content-Encoding"] === "aes128gcm" && /^vapid t=/.test(t.pushed[0].headers.Authorization));
    t.clock.now += 60000; await t.tick();
    ok("알람: 같은 알람을 두 번 보내지 않는다", t.pushed.length === 1);
    await t.hit("POST /api/tt/state", me, { key: "taskTimes", value: JSON.stringify({ [key]: "16:30" }) });
    t.clock.now = dl + 5000; await t.tick();
    ok("알람: 마감 시각을 바꾸면 새 시각에 다시", t.pushed.length === 2);

    const t2 = mk(), p2 = phone();
    await t2.hit("POST /api/tt/state", me, { key: "taskAlarms", value: JSON.stringify({ [key]: 0 }) });
    await t2.hit("POST /api/tt/push/subscribe", me, { sub: p2.sub });
    const dl18 = Date.UTC(y, mo - 1, d, 18, 0) - KST;
    t2.clock.now = dl18 + 3600000; await t2.tick();
    ok("알람: 한참 지난 것은 쏟아내지 않는다(서버 재시작)", t2.pushed.length === 0);
    const t3 = mk(), p3 = phone();
    await t3.hit("POST /api/tt/state", me, { key: "taskAlarms", value: JSON.stringify({ [key]: 0 }) });
    await t3.hit("POST /api/tt/state", me, { key: "ttDevice", value: "pc" });
    await t3.hit("POST /api/tt/push/subscribe", me, { sub: p3.sub });
    t3.clock.now = dl18 + 1000; await t3.tick();
    ok("기기 선택 「PC만」: 폰으로 안 보낸다", t3.pushed.length === 0);
    await t3.hit("POST /api/tt/state", me, { key: "ttDevice", value: "phone" });
    await t3.hit("POST /api/tt/state", me, { key: "alarmSettings", value: '{"notify":false}' });
    t3.clock.now += 1000; await t3.tick();
    ok("알림을 끈 사람에게는 안 보낸다", t3.pushed.length === 0);

    const t4 = mk({ pushStatus: 410 }), p4 = phone();
    await t4.hit("POST /api/tt/push/subscribe", me, { sub: p4.sub });
    r = await t4.hit("POST /api/tt/push/test", me, {});
    ok("없어진 구독(410)은 지운다", r.body.ok === false && JSON.parse(t4.F("tt-push.json")).subs[me].length === 0, r.body);
    const t5 = mk(), pa = phone(), pb = phone();
    await t5.hit("POST /api/tt/push/subscribe", me, { sub: pa.sub });
    await t5.hit("POST /api/tt/push/subscribe", "other@adef.co.kr", { sub: pb.sub });
    await t5.hit("POST /api/tt/push/test", me, {});
    ok("테스트 알림은 내 기기로만", t5.pushed.length === 1 && t5.pushed[0].url === pa.sub.endpoint);
    await t5.hit("POST /api/tt/push/unsubscribe", "other@adef.co.kr", { endpoint: pa.sub.endpoint });
    ok("남의 구독은 못 지운다", JSON.parse(t5.F("tt-push.json")).subs[me].length === 1);
  }
  { // 메일
    const mails = [{ id: "a1b2c3d4", subject: "[Intranet-영상] 업무 요청>[구달] 영상", unread: true }, { id: "a1b2c3d5", subject: "[Intranet-영상] 코멘트 알림>수정", unread: false }, { id: "a1b2c3d6", subject: "Intranet 광고 메일", unread: true }];
    const t = mk({ mails }), me = "me@adef.co.kr";
    let r = await t.hit("GET /api/tt/gmail/status", me);
    ok("메일: 클라이언트 파일이 없으면 준비 안 됨", r.body.connected === false && r.body.noSecrets === true);
    r = await t.hit("GET /api/tt/gmail/login", me);
    ok("메일: 준비 안 됐으면 구글로 보내지 않는다", r.redirect === "/tt/?mail=no-secrets");
    t.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ clientId: "CID", clientSecret: "CSECRET" });
    r = await t.hit("GET /api/tt/gmail/list", me);
    ok("메일: 연결 전 목록은 not-connected", r.body.ok === false && r.body.error === "not-connected");
    r = await t.hit("GET /api/tt/gmail/login", me);
    const q = new URL(r.redirect).searchParams;
    ok("메일: 로그인 주소(범위·PKCE·내 계정 힌트·돌아올 주소)", q.get("scope").endsWith("gmail.modify") && q.get("code_challenge_method") === "S256" && q.get("login_hint") === me && q.get("redirect_uri") === ORIGIN + "/api/tt/gmail/callback" && q.get("access_type") === "offline", r.redirect);
    let c = await t.hit("GET /api/tt/gmail/callback", "other@adef.co.kr", undefined, { query: { state: q.get("state"), code: "c" } });
    ok("메일: 남이 시작한 state 로는 연결 안 됨", c.redirect === "/tt/?mail=fail" && !t.F("tt-gmail.json"));
    c = await t.hit("GET /api/tt/gmail/callback", me, undefined, { query: { state: q.get("state"), code: "c" } });
    ok("메일: state 는 한 번만(남이 써 버린 뒤 재사용 불가)", c.redirect === "/tt/?mail=fail");
    c = await t.hit("GET /api/tt/gmail/callback", me, undefined, { query: { state: "nope", code: "c" } });
    ok("메일: 모르는 state 거절", c.redirect === "/tt/?mail=fail");
    c = await connect(t, me);
    ok("메일: 연결", c.redirect === "/tt/?mail=ok", c);
    ok("메일: 토큰 교환에 PKCE 검증값이 실린다", t.google.some(g => /code_verifier=/.test(g) && /grant_type=authorization_code/.test(g)));
    ok("메일: 디스크의 토큰은 암호문", t.F("tt-gmail.json") && !t.F("tt-gmail.json").includes("RT-secret") && !t.F("tt-gmail.json").includes("access_token"), t.F("tt-gmail.json"));
    r = await t.hit("GET /api/tt/gmail/status", me);
    ok("메일: 상태 = 연결됨", r.body.connected === true && r.body.email === me);
    r = await t.hit("GET /api/tt/gmail/status", "other@adef.co.kr");
    ok("메일: 남은 연결 안 됨", r.body.connected === false);
    r = await t.hit("GET /api/tt/gmail/list", "other@adef.co.kr");
    ok("메일: 남의 토큰으로 목록을 못 본다", r.body.ok === false && r.body.error === "not-connected");
    r = await t.hit("GET /api/tt/gmail/list", me);
    ok("메일: 목록(영상 메일만 · 말머리 뗌 · 안읽음 수)", r.body.ok && r.body.messages.length === 2 && r.body.unreadCount === 1 && r.body.messages.every(m => !/Intranet-영상/.test(m.subject)), r.body);
    r = await t.hit("GET /api/tt/gmail/link", me, undefined, { query: { id: "a1b2c3d4" } });
    ok("메일: 요청글 링크(로고 그림이 아니라 view)", r.body.url === "https://intranet.adef.co.kr/video/view?idx=77&a=1", r.body);
    r = await t.hit("GET /api/tt/gmail/link", me, undefined, { query: { id: "../../x" } });
    ok("메일: 이상한 id 거절", r.body.ok === false && r.body.error === "id");
    r = await t.hit("POST /api/tt/gmail/read", me, { id: "a1b2c3d4/../../labels" });
    ok("메일: 쓰기도 이상한 id 거절", r.body.ok === false);
    r = await t.hit("POST /api/tt/gmail/read", me, { id: "a1b2c3d4" });
    ok("메일: 읽음 처리", r.body.ok === true && mails[0].unread === false);
    r = await t.hit("GET /api/tt/gmail/list", me);
    ok("메일: 읽음 뒤 목록이 바로 새로(캐시 비움)", r.body.unreadCount === 0, r.body);
    r = await t.hit("POST /api/tt/gmail/trash", me, { id: "a1b2c3d5" }, { headers: { "content-type": "text/plain", origin: ORIGIN } });
    ok("메일: 휴지통 — JSON 아닌 요청 403", r.status === 403 && !mails[1].trash);
    r = await t.hit("POST /api/tt/gmail/trash", me, { id: "a1b2c3d5" });
    ok("메일: 휴지통", r.body.ok === true && mails[1].trash === true);

    // 새 메일 알림
    const p = phone(); await t.hit("POST /api/tt/push/subscribe", me, { sub: p.sub });
    t.clock.now += 60000; await t.tick(); await t.tick();
    ok("새 메일: 연결 직후 쌓여 있던 것은 알리지 않는다", t.pushed.length === 0, t.pushed.length);
    mails.push({ id: "a1b2c3d7", subject: "[Intranet-영상] 업무 전달>[라운드랩] 배너", unread: true });
    t.clock.now += 60000; await t.tick(); await t.tick();
    const m = t.pushed[0] && p.open(t.pushed[0].body);
    ok("새 메일: 폰으로(종류 이름 + 제목)", t.pushed.length === 1 && m.title === "담당자 배정" && m.body === "[라운드랩] 배너" && m.mail === 1, m);
    t.clock.now += 60000; await t.tick(); await t.tick();
    ok("새 메일: 같은 메일을 두 번 알리지 않는다", t.pushed.length === 1);
    await t.hit("POST /api/tt/state", me, { key: "alarmSettings", value: '{"mailKinds":{"req":false}}' });
    mails.push({ id: "a1b2c3d8", subject: "[Intranet-영상] 업무 요청>끈 종류", unread: true });
    t.clock.now += 60000; await t.tick(); await t.tick();
    ok("새 메일: 끈 종류는 안 알린다", t.pushed.length === 1);

    r = await t.hit("POST /api/tt/gmail/logout", me, {});
    ok("메일: 연결 해제 → 토큰 삭제", r.body.ok && !JSON.parse(t.F("tt-gmail.json"))[me]);
    const t2 = mk({ mails: [], tokenFail: "invalid_grant", files: {} });
    t2.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ clientId: "CID", clientSecret: "CSECRET" });
    c = await connect(t2, me);
    ok("메일: 구글이 거절하면 실패로 돌아온다(토큰 안 남김)", c.redirect === "/tt/?mail=fail" && !(t2.F("tt-gmail.json") || "").includes(me));
  }
  { // 반박 검수(2단계)에서 나온 것
    let threw = false; try { register({ get() {}, post() {} }, { gas: async () => ({}), origin: ORIGIN, userEmail: () => "", isWb: () => false, workerOfEmail: () => null, dataDir: "D", loadJson: () => ({}), writeJson() {}, tickMs: 0 }); } catch (e) { threw = true; }
    ok("secret 없이 붙이면 시작하지 않는다", threw);

    const me = "me@adef.co.kr", other = "other@adef.co.kr";
    // 같은 링크 두 줄(반복 요청) — 실제 시트 대신 읽기 결과를 직접 준다
    const twin = mk(), p = phone(), link = "https://intranet.adef.co.kr/video/view?idx=9";
    const day = n => new Date(1e12 + n * 86400000 + KST).toISOString().slice(0, 10), at18 = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10), 18) - KST;
    twin.s.rawRead = () => ({ ok: true, members: [{ name: ME, video: [{ title: "A 1차", requestLink: link, dueISO: day(1) }, { title: "A 2차", requestLink: link, dueISO: day(2) }, { title: "함정", requestLink: "__proto__", dueISO: day(2) }] }] });
    await twin.hit("POST /api/tt/state", me, { key: "taskAlarms", value: JSON.stringify({ [link]: 60 }) });
    await twin.hit("POST /api/tt/push/subscribe", me, { sub: p.sub });
    twin.clock.now = at18(day(2)) - 3600000 + 1000;
    for (let i = 0; i < 6; i++) { await twin.tick(); twin.clock.now += 61000; }
    ok("같은 링크 두 줄: 알람은 한 번만(서로 덮어써 매 분 가지 않는다) · __proto__ 링크는 알람 없음", twin.pushed.length === 1 && p.open(twin.pushed[0].body).body.startsWith("A 2차"), twin.pushed.length);
    const writes = Object.keys(twin.files).length; twin.clock.now += 5 * 86400000; const before = twin.F("tt-state.json"); await twin.tick(); await twin.tick();
    ok("한참 지난 알람은 상태 파일을 매번 다시 쓰지 않는다", twin.pushed.length === 1 && writes === Object.keys(twin.files).length);

    const late = mk(), pl = phone();
    late.s.rawRead = () => ({ ok: true, members: [{ name: ME, video: [{ title: "늦게 건 알람", requestLink: link, dueISO: day(2) }] }] });
    await late.hit("POST /api/tt/push/subscribe", me, { sub: pl.sub });
    late.clock.now = at18(day(2)) - 55 * 60000;
    await late.hit("POST /api/tt/state", me, { key: "taskAlarms", value: JSON.stringify({ [link]: 60 }) });
    await late.tick();
    ok("이미 5분 전에 지난 알람을 걸어도 울리지 않는다(PC 앱과 같게)", late.pushed.length === 0);

    const retry = mk({ pushStatus: 503 }), pr = phone();
    retry.s.rawRead = late.s.rawRead;
    await retry.hit("POST /api/tt/state", me, { key: "taskAlarms", value: JSON.stringify({ [link]: 0 }) });
    await retry.hit("POST /api/tt/push/subscribe", me, { sub: pr.sub });
    retry.clock.now = at18(day(2)) + 1000; await retry.tick(); retry.clock.now += 60000; await retry.tick();
    ok("전송이 잠깐 실패하면 다음 점검에 다시 보낸다", retry.pushed.length === 2, retry.pushed.length);

    // 명단에서 빠진 사람
    const mails = [{ id: "b1b2c3d4", subject: "[Intranet-영상] 업무 요청>가", unread: false }];
    const gone = mk({ mails }), pg = phone();
    gone.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ clientId: "CID", clientSecret: "CS" });
    await connect(gone, me); await gone.hit("POST /api/tt/push/subscribe", me, { sub: pg.sub });
    gone.clock.now += 60000; await gone.tick(); await gone.tick();
    const g0 = gone.google.length; ROSTER[me].left = true;
    mails.push({ id: "b1b2c3d5", subject: "[Intranet-영상] 업무 요청>나", unread: true });
    gone.clock.now += 60000; await gone.tick(); await gone.tick();
    ok("명단에서 빠진 사람: 메일을 읽지도 보내지도 않는다(권한 폐기 한 번만)", gone.google.slice(g0).every(g => /^token=/.test(g)) && gone.pushed.length === 0, [gone.google.slice(g0), gone.pushed.length]);
    delete ROSTER[me].left;

    // 꺼 둔 동안 온 메일
    const off = mk({ mails: [{ id: "c1b2c3d4", subject: "[Intranet-영상] 업무 요청>가", unread: false }] }), po = phone();
    off.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ clientId: "CID", clientSecret: "CS" });
    await connect(off, me); await off.hit("POST /api/tt/push/subscribe", me, { sub: po.sub });
    off.clock.now += 60000; await off.tick(); await off.tick();
    await off.hit("POST /api/tt/state", me, { key: "ttDevice", value: "pc" });
    off.mails.push({ id: "c1b2c3d5", subject: "[Intranet-영상] 업무 요청>꺼 둔 동안", unread: true });
    off.clock.now += 60000; await off.tick(); await off.tick();
    await off.hit("POST /api/tt/state", me, { key: "ttDevice", value: "both" });
    off.clock.now += 60000; await off.tick(); await off.tick();
    ok("알림을 꺼 둔 동안 온 메일은 다시 켜도 새 메일로 가지 않는다", off.pushed.length === 0, off.pushed.length);

    // 상태 파일만 못 읽는 동안 — 「PC만」으로 둔 사람에게도 기본값(받기)으로 가던 것
    const P = n => require("path").join("D", n), state0 = JSON.parse(off.F("tt-state.json")); state0[me].keys.ttDevice = "pc";
    for (const bad of [false, true]) {
      const d2 = mk({ stateOff: bad, now: off.clock.now, mails: off.mails.map(m => ({ ...m, unread: false })), files: { ...off.files, [P("tt-state.json")]: bad ? "{}" : JSON.stringify(state0) } });
      if (!bad) await d2.hit("POST /api/tt/state", me, { key: "ttDevice", value: "both" });
      await d2.tick(); d2.mails.push({ id: "c1b2c3d6", subject: "[Intranet-영상] 업무 요청>새로 온 것", unread: true }); d2.clock.now += 60000; await d2.tick(); await d2.tick();
      ok(bad ? "상태 파일을 못 읽는 동안에는 메일 푸시를 보류한다" : "상태 파일을 읽으면 새 메일 푸시가 간다", d2.pushed.length === (bad ? 0 : 1), d2.pushed.length);
    }

    // 다른 구글 계정을 고름 · 다른 사이트가 연결을 시작 · 한 폰 두 계정
    const acct = mk({ mails: [] });
    acct.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ clientId: "CID", clientSecret: "CS" });
    let c = await connect(acct, other);   // 가짜 구글은 늘 me@ 의 프로필을 준다
    ok("로그인한 계정과 다른 구글 계정은 연결되지 않는다(토큰도 안 남음)", c.redirect === "/tt/?mail=other" && !(acct.F("tt-gmail.json") || "").includes(other), c);
    let r = await acct.hit("GET /api/tt/gmail/login", me, undefined, { headers: { "sec-fetch-site": "cross-site" } });
    ok("다른 사이트에서 시작한 메일 연결은 거절", r.status === 403 && !r.redirect);
    const a = await acct.hit("GET /api/tt/gmail/login", me), b = await acct.hit("GET /api/tt/gmail/login", me);
    c = await acct.hit("GET /api/tt/gmail/callback", me, undefined, { query: { state: new URL(a.redirect).searchParams.get("state"), code: "c" } });
    ok("연결을 다시 시작하면 앞의 것은 못 쓴다(사람당 1건)", c.redirect === "/tt/?mail=fail" && !!b.redirect);
    const share = mk(), ps = phone();
    await share.hit("POST /api/tt/push/subscribe", me, { sub: ps.sub });
    await share.hit("POST /api/tt/push/subscribe", other, { sub: ps.sub });
    const subs = JSON.parse(share.F("tt-push.json")).subs;
    ok("한 폰은 마지막에 로그인한 사람 것만", subs[me].length === 0 && subs[other].length === 1);
    r = await share.hit("GET /api/tt/state", other, undefined, { headers: {} });
    ok("저장값 조회는 내 것만", r.body.ok && !("taskAlarms" in r.body.state));
    { // 2차 검수
      const m2 = [{ id: "d1b2c3d4", subject: "[Intranet-영상] 업무 요청>가", unread: false }];
      const t = mk({ mails: m2 }), ph = phone();
      t.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ clientId: "CID", clientSecret: "CS" });
      await connect(t, me); await t.hit("POST /api/tt/push/subscribe", me, { sub: ph.sub });
      t.clock.now += 2 * 3600000;   // 토큰 만료
      r = await t.hit("GET /api/tt/gmail/list", me);
      ok("토큰이 만료된 뒤 첫 목록 조회도 된다(갱신은 한 번)", r.body.ok === true && t.google.filter(g => /grant_type=refresh_token/.test(g)).length === 1, r.body);
      await t.tick(); await t.tick();
      m2.push({ id: "d1b2c3d5", subject: "[Intranet-영상] 업무 요청>앱을 여는 사이", unread: true });
      await t.hit("POST /api/tt/push/subscribe", me, { sub: ph.sub });   // 화면을 열 때마다 같은 구독이 다시 올라온다
      t.clock.now += 60000; await t.tick(); await t.tick();
      ok("앱을 다시 열어도(구독 재등록) 그 사이 온 메일 알림이 사라지지 않는다", t.pushed.length === 1, t.pushed.length);
      const o2 = { mails: [] }, t2 = mk(o2);
      t2.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ clientId: "CID", clientSecret: "CS" });
      await connect(t2, me);
      o2.profile = "someone@gmail.com"; c = await connect(t2, me);
      r = await t2.hit("GET /api/tt/gmail/status", me);
      ok("다시 연결하다 다른 계정을 골라도 원래 연결은 남는다", c.redirect === "/tt/?mail=other" && r.body.connected === true, [c.redirect, r.body]);
      o2.profile = ""; o2.profileFail = true; c = await connect(t2, me);
      r = await t2.hit("GET /api/tt/gmail/status", me);
      ok("계정 확인이 잠깐 실패하면 실패로 끝나고 원래 연결은 남는다", c.redirect === "/tt/?mail=fail" && r.body.connected === true, [c.redirect, r.body]);
    }
    ok("구독 키: 곡선 밖 65바이트 거절", !push.validSub({ endpoint: ps.sub.endpoint, keys: { p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url"), auth: ps.sub.keys.auth } }));
    { const o3 = { mails: [] }, t3 = mk(o3);
      t3.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ clientId: "CID", clientSecret: "CS" });
      await connect(t3, me); await t3.hit("POST /api/tt/gmail/logout", me, {}); await new Promise(r => setTimeout(r, 20));
      ok("연결 해제: 구글 쪽 권한도 거둔다", t3.google.some(g => g === "token=RT-secret"), t3.google.slice(-2));
      await connect(t3, me); const n3 = t3.google.filter(g => /^token=/.test(g)).length; await connect(t3, me); await new Promise(r => setTimeout(r, 20));
      ok("다시 연결: 옛 토큰을 폐기하지 않는다(새 토큰까지 죽는다)", t3.google.filter(g => /^token=/.test(g)).length === n3);
      await t3.hit("POST /api/tt/push/subscribe", me, { sub: phone().sub }); ROSTER[me].left = true; await t3.tick(); await t3.tick(); await new Promise(r => setTimeout(r, 20)); ROSTER[me].left = false;
      ok("퇴사 처리된 사람: 토큰을 지우고 폐기한다", !(t3.F("tt-gmail.json") || "").includes(me) && t3.google.filter(g => /^token=/.test(g)).length === n3 + 1, t3.F("tt-gmail.json")); }
    { const t4 = mk({ mails: [] });
      t4.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ web: { client_id: "CID", client_secret: "CS", redirect_uris: [] } });
      r = await t4.hit("GET /api/tt/gmail/status", me);
      ok("구글 콘솔에서 받은 JSON 그대로도 클라이언트로 읽는다", r.body.noSecrets === false, r.body); }
    { const m5 = [{ id: "e1b2c3d4", subject: "[Intranet-영상] 업무 요청>쌓여 있던 것", unread: true }], t5 = mk({ mails: m5 });
      t5.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ clientId: "CID", clientSecret: "CS" });
      await t5.hit("POST /api/tt/push/subscribe", me, { sub: phone().sub }); await connect(t5, me);
      m5.push({ id: "e1b2c3d5", subject: "[Intranet-영상] 업무 요청>연결 직후에 온 것", unread: true });   // 첫 점검 전에 도착
      t5.clock.now += 60000; await t5.tick(); await t5.tick();
      ok("연결 직후(첫 점검 전)에 온 메일도 알린다 · 쌓여 있던 것은 안 알린다", t5.pushed.length === 1, t5.pushed.length);
      const m6 = [{ id: "f1b2c3d4", subject: "[Intranet-영상] 업무 요청>쌓여 있던 것", unread: true }], t6 = mk({ mails: m6 });
      t6.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ clientId: "CID", clientSecret: "CS" });
      await connect(t6, me); await t6.hit("POST /api/tt/push/subscribe", me, { sub: phone().sub });
      m6.push({ id: "f1b2c3d5", subject: "[Intranet-영상] 업무 요청>알림을 켠 직후에 온 것", unread: true });
      t6.clock.now += 60000; await t6.tick(); await t6.tick();
      ok("알림을 처음 켠 직후에 온 메일도 알린다", t6.pushed.length === 1, t6.pushed.length); }
    { const m7 = [], t7 = mk({ mails: m7 });
      t7.files[require("path").join("D", "tt-gmail-client.json")] = JSON.stringify({ clientId: "CID", clientSecret: "CS" });
      await t7.hit("POST /api/tt/push/subscribe", me, { sub: phone().sub }); await connect(t7, me);
      t7.clock.now += 10000; await t7.tick();
      m7.push({ id: "a7b2c3d4", subject: "[Intranet-영상] 업무 요청>빨리", unread: true });
      t7.clock.now += 4000; await t7.tick();
      const early = t7.pushed.length; t7.clock.now += 6000; await t7.tick();
      ok("새 메일: 기본 10초 주기로 알린다(주기 전에는 구글을 안 부른다)", early === 0 && t7.pushed.length === 1, [early, t7.pushed.length]);
      await t7.hit("POST /api/tt/state", me, { key: "mailSettings", value: JSON.stringify({ pollSec: 60 }) });
      m7.push({ id: "a7b2c3d5", subject: "[Intranet-영상] 업무 요청>느리게", unread: true });
      t7.clock.now += 30000; await t7.tick(); const mid = t7.pushed.length; t7.clock.now += 30000; await t7.tick();
      ok("새 메일: 설정한 주기(60초)를 따른다", mid === 1 && t7.pushed.length === 2, [mid, t7.pushed.length]); }
    ok("구독: 문자열이 아닌 주소 거절", !push.validSub({ endpoint: [ps.sub.endpoint], keys: ps.sub.keys }));
  }
  { // PC 앱 연결(기기 열쇠)
    const t = mk(), me = "me@adef.co.kr", other = "other@adef.co.kr", PC = "POST /vendor/tt-pc.json";
    const b64 = n => crypto.randomBytes(n).toString("base64url"), chal = v => crypto.createHash("sha256").update(v).digest("base64url");
    const pc = (body, key, headers) => t.hit(PC, "", body, { headers: Object.assign({ "content-type": "application/json" }, key ? { "x-tt-key": key } : {}, headers || {}) });   // 로그인 메일도 Origin 도 없다
    const link = async (email, verifier, q) => t.hit("GET /api/tt/pc-link", email, undefined, { query: Object.assign({ port: "50123", state: "S".repeat(24), challenge: chal(verifier) }, q || {}) });
    const codeOf = r => new URL(r.redirect).searchParams.get("code");
    const pair = async email => { const v = b64(32); return (await pc({ op: "claim", code: codeOf(await link(email, v)), verifier: v })).body.key; };

    const v1 = b64(32); let r = await link(me, v1);
    const u = new URL(r.redirect), code = u.searchParams.get("code");
    ok("pc-link: 127.0.0.1 의 그 포트로 code·state 를 돌려보낸다", u.origin === "http://127.0.0.1:50123" && u.searchParams.get("state") === "S".repeat(24) && /^[\w-]{43}$/.test(code), r.redirect);
    for (const [name, q] of [["포트가 숫자가 아님", { port: "80a" }], ["포트 1024 미만", { port: "1023" }], ["포트 65535 초과", { port: "65536" }], ["포트 배열", { port: ["50123"] }], ["state 짧음", { state: "abc" }], ["state 에 허용 밖 글자", { state: "a".repeat(20) + "&x=1" }], ["challenge 없음", { challenge: undefined }]]) {
      r = await link(me, v1, q); ok("pc-link: " + name + " → 400", r.status === 400 && !r.redirect, r);
    }
    r = await link("stranger@adef.co.kr", v1); ok("pc-link: 명단 밖 403", r.status === 403 && !r.redirect, r);
    r = await pc({ op: "claim", code, verifier: v1 });
    const key = r.body.key;
    ok("claim: 열쇠·이름·메일을 준다", r.body.ok === true && /^[\w-]{43}$/.test(key) && r.body.email === me && r.body.name === ME, r.body);
    const saved = JSON.parse(t.F("tt-state.json"))[me].pcKeys;
    ok("claim: 서버에는 열쇠의 해시만 남는다", saved.length === 1 && saved[0].h === crypto.createHash("sha256").update(key).digest("hex") && !t.F("tt-state.json").includes(key), saved);
    r = await pc({ op: "claim", code, verifier: v1 }); ok("claim: 같은 code 두 번째는 404", r.status === 404 && r.body.ok === false && !r.body.key, r);
    { const v = b64(32), c = codeOf(await link(me, v));
      r = await pc({ op: "claim", code: c, verifier: b64(32) }); ok("claim: verifier 가 다르면 404", r.status === 404 && !r.body.key, r);
      r = await pc({ op: "claim", code: c, verifier: v }); ok("claim: 틀린 verifier 로 한 번 쓴 code 는 맞는 것으로도 404", r.status === 404, r); }
    { const v = b64(32), c = codeOf(await link(me, v)); t.clock.now += 120001;
      r = await pc({ op: "claim", code: c, verifier: v }); ok("claim: 2분이 지난 code 는 404", r.status === 404, r); }
    { const v = b64(32), c = codeOf(await link(me, v));
      r = await t.hit(PC, "", { op: "claim", code: c, verifier: v }, { headers: { "content-type": "text/plain" } }); ok("JSON 이 아닌 본문 형식은 404", r.status === 404, r); }

    await t.hit("POST /api/tt/state", me, { key: "taskTimes", value: '{"a":"10:00"}' });
    r = await pc({ op: "get" }, key);
    ok("get: 폰과 같은 저장값 · 이름 · 푸시 구독 수", r.body.ok === true && r.body.keys.taskTimes === '{"a":"10:00"}' && r.body.name === ME && r.body.email === me && r.body.push === 0 && r.headers["Cache-Control"] === "no-store", r);
    await t.hit("POST /api/tt/push/subscribe", me, { sub: phone().sub });
    ok("get: 폰 구독이 생기면 push 가 1", (await pc({ op: "get" }, key)).body.push === 1);
    r = await pc({ op: "set", key: "ttDevice", value: "phone" }, key); ok("set: 저장", r.body.ok === true, r);
    r = await t.hit("GET /api/tt/state", me); ok("set: 폰 쪽 state 에 반영된다", r.body.state.ttDevice === "phone", r.body);
    ok("pcKeys 는 state 응답에도 boot.js 에도 없다", !JSON.stringify(r.body).includes("pcKeys") && !(await t.hit("GET /api/tt/boot.js", me, undefined, { headers: {} })).body.includes("pcKeys") && !JSON.stringify((await pc({ op: "get" }, key)).body).includes("pcKeys"));
    r = await pc({ op: "set", key: "myName", value: "동료" }, key); ok("set: 목록 밖 키 거절(refused)", r.body.ok === false && r.body.refused === true, r);
    r = await pc({ op: "set", key: "pcKeys", value: "[]" }, key); ok("set: pcKeys 는 키로 못 쓴다", r.body.refused === true, r);
    r = await pc({ op: "set", key: "presets", value: "x".repeat(60001) }, key); ok("set: 너무 큰 값 거절", r.body.refused === true, r);
    r = await pc({ op: "set", key: "presets", value: { a: 1 } }, key); ok("set: 문자열 아닌 값 거절", r.body.refused === true, r);
    r = await pc({ op: "write", action: "deleteTask", row: 3 }, key); ok("모르는 op(시트 쓰기 등)는 404", r.status === 404, r);

    r = await pc({ op: "get" }); ok("열쇠 없음 404", r.status === 404 && r.body.ok === false && !r.body.keys, r);
    r = await pc({ op: "get" }, b64(32)); ok("틀린 열쇠 404", r.status === 404 && !r.body.keys, r);
    r = await pc({ op: "get", key, "x-tt-key": key }); ok("열쇠를 본문에 넣으면 404", r.status === 404 && !r.body.keys, r);
    r = await t.hit(PC, "", { op: "get" }, { headers: { "content-type": "application/json" }, query: { key, "x-tt-key": key } }); ok("열쇠를 주소에 넣으면 404", r.status === 404, r);
    r = await pc({ op: "get" }, saved[0].h); ok("저장된 해시를 열쇠로 내도 404", r.status === 404, r);

    const key2 = await pair(other);
    ok("남의 열쇠로는 그 사람 것만 보인다", (await pc({ op: "get" }, key2)).body.email === other && (await pc({ op: "get" }, key2)).body.keys.taskTimes === undefined);
    const was = ROSTER[other];
    delete ROSTER[other]; r = await pc({ op: "get" }, key2); ok("명단에서 빠진 사람의 열쇠 404", r.status === 404 && !r.body.keys, r);
    ROSTER[other] = was; ok("명단에 돌아오면 그 열쇠가 다시 통한다(명단을 못 읽은 것일 수 있어 지우지 않는다)", (await pc({ op: "get" }, key2)).body.ok === true);
    { const v = b64(32), c = codeOf(await link(other, v)); delete ROSTER[other];
      r = await pc({ op: "claim", code: c, verifier: v }); ok("claim: 그 사이 명단에서 빠졌으면 404", r.status === 404 && !r.body.key, r); ROSTER[other] = was; }
    ROSTER[other] = { name: OTHER, left: true }; r = await pc({ op: "get" }, key2); ROSTER[other] = was;
    ok("퇴사 처리된 사람의 열쇠 404 · 열쇠를 지운다", r.status === 404 && !JSON.parse(t.F("tt-state.json"))[other].pcKeys && (await pc({ op: "get" }, key2)).status === 404, r);

    r = await t.hit("GET /api/tt/pc-keys", me); ok("pc-keys: 연결된 PC 수", r.body.ok === true && r.body.count === 1, r.body);
    const keys = [key]; for (let i = 0; i < 5; i++) { t.clock.now += 1000; keys.push(await pair(me)); }
    ok("여섯 번째 열쇠가 첫 열쇠를 밀어낸다", (await pc({ op: "get" }, keys[0])).status === 404 && (await pc({ op: "get" }, keys[1])).body.ok === true && (await pc({ op: "get" }, keys[5])).body.ok === true && (await t.hit("GET /api/tt/pc-keys", me)).body.count === 5);
    r = await pc({ op: "unlink" }, keys[5]);
    ok("unlink: 그 열쇠만 지운다", r.body.ok === true && (await pc({ op: "get" }, keys[5])).status === 404 && (await pc({ op: "get" }, keys[4])).body.ok === true && (await t.hit("GET /api/tt/pc-keys", me)).body.count === 4);
    r = await t.hit("POST /api/tt/pc-keys", me, { op: "clear" }, { headers: { "content-type": "application/json", origin: "https://nas.test:8443" } }); ok("pc-keys clear: 다른 출처 403", r.status === 403, r);
    r = await t.hit("POST /api/tt/pc-keys", me, { op: "x" }); ok("pc-keys: 모르는 op 거절", r.body.ok === false && (await t.hit("GET /api/tt/pc-keys", me)).body.count === 4, r);
    r = await t.hit("POST /api/tt/pc-keys", me, { op: "clear" });
    ok("pc-keys clear: 전부 끊긴다", r.body.ok === true && (await t.hit("GET /api/tt/pc-keys", me)).body.count === 0 && (await pc({ op: "get" }, keys[4])).status === 404 && (await pc({ op: "get" }, keys[1])).status === 404);
    ok("메일 연결 끊기는 PC 열쇠를 건드리지 않는다", await (async () => { const k = await pair(me); await t.hit("POST /api/tt/gmail/logout", me, {}); return (await pc({ op: "get" }, k)).body.ok === true; })());
    { const v = b64(32), cs = []; for (let i = 0; i < 6; i++) cs.push(codeOf(await link(me, v)));
      ok("code 는 사람당 다섯 개까지 — 여섯 번째가 첫 번째를 버린다", (await pc({ op: "claim", code: cs[0], verifier: v })).status === 404 && (await pc({ op: "claim", code: cs[5], verifier: v })).body.ok === true); }
    { const g = await pc({ op: "get" }, await pair(me)); ok("get: 폰으로 알림이 가는지(push·mail)를 알려 준다", g.body.ok && g.body.mail === false && typeof g.body.push === "number", g.body); }
  }
  console.log(fail ? "\n실패 " + fail + "건" : "\n전부 통과");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
