// 모바일 웹 묶음 만들기 — renderer/ 를 그대로 복사하고 index.html 에 폰용 연결만 끼운다. → mobile/dist/
//   node mobile/build.js   (나스갤러리의 public/tt/ 로 올릴 파일들이 mobile/dist 에 생긴다)
"use strict";
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, ".."), src = path.join(root, "renderer"), web = path.join(__dirname, "web"), out = path.join(__dirname, "dist");

let html = fs.readFileSync(path.join(src, "index.html"), "utf8");
// 끼울 자리가 하나라도 사라졌으면(renderer 가 바뀌었으면) 조용히 넘어가지 않고 멈춘다.
const swap = (from, to) => { if (html.split(from).length !== 2) throw new Error("끼울 자리를 못 찾았거나 여러 곳: " + from); html = html.replace(from, to); };
swap("connect-src 'none'", "connect-src 'self'");
swap('content="width=device-width, initial-scale=1.0"', 'content="width=device-width, initial-scale=1.0, viewport-fit=cover"');
swap("<title>작업 타이머</title>", '<title>작업 타이머</title>\n<meta name="theme-color" content="#ffffff">');
swap("</head>", '<link rel="stylesheet" href="tt-mobile.css">\n</head>');
swap('<script src="app.js"></script>', '<script src="/api/tt/boot.js"></script>\n<script src="tt-shim.js"></script>\n<script src="app.js"></script>');
swap('<script src="caret.js"></script>', '<script src="caret.js"></script>\n<script src="tt-mobile.js"></script>');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true });
fs.cpSync(web, out, { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), html);
console.log("mobile/dist: " + fs.readdirSync(out).join(", "));
