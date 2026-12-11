// 작업타이머 모바일 — 알림만 받는 서비스 워커. 화면·데이터는 캐시하지 않는다(늘 서버에서 새로 받는다).
"use strict";
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("push", function (e) {
  var d = {}; try { d = e.data.json(); } catch (err) {}
  e.waitUntil(self.registration.showNotification(d.title || "작업 타이머", { body: d.body || "", tag: d.tag, renotify: !!d.tag, icon: "/vendor/tt/icon-512.png", badge: "/vendor/tt/icon-512.png", data: { mail: !!d.mail, id: (/^tt-mail-([0-9a-f]{6,32})$/.exec(d.tag || "") || [])[1] || "" } }));   // 메일 알림의 tag = tt-mail-<메일 id> — 누르면 그 메일을 바로 연다
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var nd = e.notification.data || {};
  var url = self.registration.scope + (nd.mail ? "?mail=open" + (nd.id ? "&id=" + nd.id : "") : "");
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if (list[i].url.indexOf(self.registration.scope) === 0) { list[i].postMessage({ mail: !!nd.mail, id: nd.id || "" }); return list[i].focus(); }
    return self.clients.openWindow(url);
  }));
});
