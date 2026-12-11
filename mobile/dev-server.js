// 모바일 웹 개발 서버 — 실제 시트에는 닿지 않는다. 실제 GAS 코드를 vm 에 올린 가짜 시트(test/gas/gas-server.js)가 답한다.
//   node mobile/dev-server.js [포트=8791]    → http://localhost:8791/tt/      다른 사람으로: ?as=other 를 한 번 붙여 연다(쿠키로 기억)
"use strict";
const path = require("path");
const express = require(path.join(__dirname, "..", "..", "nas-gallery", "node_modules", "express"));   // 개발 때만 — 이 저장소에 의존성을 늘리지 않는다
const { makeGasServer, ME, OTHER } = require("../test/gas/gas-server.js");
require("./build.js");

const port = +process.argv[2] || 8791, origin = "http://localhost:" + port;
const s = makeGasServer({ now: Date.now() });
const gas = async (method, p) => { await new Promise(r => setTimeout(r, 250)); return method === "GET" && p.action === "read" ? s.rawRead() : s.rawPost(p); };
const WHO = { me: { email: "me@adef.co.kr", name: ME }, other: { email: "other@adef.co.kr", name: OTHER }, stranger: { email: "stranger@adef.co.kr" } };
const as = req => WHO[(/(?:^|; )tt_as=(\w+)/.exec(req.headers.cookie || "") || [])[1]] || WHO.me;

const app = express();
app.use((req, res, next) => { if (req.query.as) res.set("Set-Cookie", "tt_as=" + String(req.query.as).replace(/\W/g, "") + "; Path=/"); next(); });
require("./server/tt.js")(app, { gas, origin, version: "dev", isWb: () => false,
  userEmail: req => as(req).email, workerOfEmail: e => { const w = Object.values(WHO).find(x => x.email === e); return w && w.name ? { name: w.name } : null; } });
app.use("/tt", express.static(path.join(__dirname, "dist"), { setHeaders: res => res.set("Cache-Control", "no-cache") }));
app.listen(port, "127.0.0.1", () => console.log("작업타이머 모바일 개발 서버 " + origin + "/tt/"));
