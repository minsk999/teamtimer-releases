// 모바일 웹 개발 서버 — 실제 시트·구글·푸시 서비스에는 닿지 않는다. 실제 GAS 코드를 vm 에 올린 가짜 시트(test/gas/gas-server.js)가 답한다.
//   node mobile/dev-server.js [포트=8791]    → http://localhost:8791/tt/      다른 사람으로: ?as=other 를 한 번 붙여 연다(쿠키로 기억)
"use strict";
const path = require("path"), fs = require("fs"), os = require("os");
const express = require(path.join(__dirname, "..", "..", "nas-gallery", "node_modules", "express"));   // 개발 때만 — 이 저장소에 의존성을 늘리지 않는다
const { makeGasServer, ME, OTHER } = require("../test/gas/gas-server.js");
require("./build.js");

const port = +process.argv[2] || 8791, origin = "http://localhost:" + port;
const s = makeGasServer({ now: Date.now() });
const gas = async (method, p) => { await new Promise(r => setTimeout(r, 250)); return method === "GET" && p.action === "read" ? s.rawRead() : s.rawPost(p); };
const WHO = { me: { email: "me@adef.co.kr", name: ME }, other: { email: "other@adef.co.kr", name: OTHER }, stranger: { email: "stranger@adef.co.kr" } };
const as = req => WHO[(/(?:^|; )tt_as=(\w+)/.exec(req.headers.cookie || "") || [])[1]] || WHO.me;

// 가짜 구글 메일 — 메일 화면을 실제 계정 없이 본다. 읽음·휴지통은 이 목록만 바꾼다.
const mails = ["업무 요청>ASAP [구달] 12월 프로모션 영상 요청의 건", "코멘트 알림>[닥터지] 숏폼 3종 수정 요청", "업무 전달>[라운드랩] 연말 배너 영상", "업무 요청>[토리든] 1월 캠페인 티저"]
  .map((t, i) => ({ id: "aa00" + i + "f", subject: "[Intranet-영상] " + t, unread: i < 2, trash: false, ts: Date.now() - i * 3600000 }));
const J = o => new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } });
const fakeFetch = async (url, opt) => {
  const u = new URL(url), m = /messages\/(\w+)(\/\w+)?$/.exec(u.pathname), one = m && mails.find(x => x.id === m[1]);
  if (u.hostname === "oauth2.googleapis.com") return J({ access_token: "dev", refresh_token: "dev", expires_in: 3600 });
  if (u.pathname.endsWith("/profile")) return J({ emailAddress: "me@adef.co.kr" });
  if (u.pathname.endsWith("/messages")) return J({ messages: mails.filter(x => !x.trash && (!/is:unread/.test(u.searchParams.get("q")) || x.unread)).map(x => ({ id: x.id })) });
  if (one && m[2] === "/modify") { one.unread = false; return J({}); }
  if (one && m[2] === "/trash") { one.trash = true; return J({}); }
  if (one) return J({ id: one.id, internalDate: String(one.ts), snippet: "김요청님의 업무 요청 https://intranet.adef.co.kr/video/view?idx=12" + one.id.length, payload: { headers: [{ name: "Subject", value: one.subject }, { name: "From", value: "intranet@adef.co.kr" }] } });
  return new Response("", { status: 201 });   // 푸시 서비스
};
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tt-dev-"));
fs.writeFileSync(path.join(dataDir, "tt-gmail-client.json"), JSON.stringify({ clientId: "dev", clientSecret: "dev" }));
const loadJson = p => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return {}; } };

const app = express();
app.use(express.json());
app.use((req, res, next) => { if (req.query.as) res.set("Set-Cookie", "tt_as=" + String(req.query.as).replace(/\W/g, "") + "; Path=/"); next(); });
app.get("/dev/google", (req, res) => res.redirect(req.query.redirect_uri + "?code=dev&state=" + encodeURIComponent(req.query.state)));
require("./server/tt.js")(app, { gas, origin, version: "dev", isWb: () => false,
  dataDir, loadJson, writeJson: (p, o) => fs.writeFileSync(p, JSON.stringify(o)), secret: "dev", fetch: fakeFetch, googleAuthUrl: origin + "/dev/google",
  userEmail: req => as(req).email, workerOfEmail: e => { const w = Object.values(WHO).find(x => x.email === e); return w && w.name ? { name: w.name } : null; } });
app.use("/tt", express.static(path.join(__dirname, "dist"), { setHeaders: res => res.set("Cache-Control", "no-cache") }));
app.use("/vendor/tt", express.static(path.join(__dirname, "dist-vendor")));
app.listen(port, "127.0.0.1", () => console.log("작업타이머 모바일 개발 서버 " + origin + "/tt/"));
