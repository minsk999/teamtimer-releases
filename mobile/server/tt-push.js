// 웹 푸시 보내기 — 패키지 없이 Node crypto 만(나스갤러리에 의존성을 늘리지 않는다).
//   VAPID(RFC 8292, ES256 JWT) + 본문 암호화(RFC 8291, aes128gcm). 시험: test/mobile-push.test.js 가 받는 쪽 풀이로 왕복 확인.
'use strict';
const crypto = require('crypto');
const b64u = b => Buffer.from(b).toString('base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// 구독 주소는 폰이 보내 주는 값이다 — 서버가 아무 주소나 부르지 않게 알려진 푸시 서비스만 받는다.
const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;
const onCurve = k => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); e.computeSecret(Buffer.from(k, 'base64url')); return true; };   // 곡선 밖 키는 여기서 던진다(보낼 때마다 실패만 하는 구독을 받지 않는다)
function validSub(s) {
  try {
    if (typeof s.endpoint !== 'string' || typeof s.keys.p256dh !== 'string' || typeof s.keys.auth !== 'string') return false;
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && !u.port && HOSTS.test(u.hostname) && s.endpoint.length < 2000
      && Buffer.from(s.keys.p256dh, 'base64url').length === 65 && Buffer.from(s.keys.auth, 'base64url').length === 16 && onCurve(s.keys.p256dh);
  } catch (e) { return false; }
}

function newVapid() {
  const jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
  return { x: jwk.x, y: jwk.y, d: jwk.d };
}
const vapidPublic = v => b64u(Buffer.concat([Buffer.from([4]), Buffer.from(v.x, 'base64url'), Buffer.from(v.y, 'base64url')]));
function vapidHeader(v, endpoint, subject, now) {
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x: v.x, y: v.y, d: v.d }, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + head + '.' + body + '.' + b64u(sig) + ', k=' + vapidPublic(v);
}

function encrypt(sub, plain) {
  const ua = Buffer.from(sub.keys.p256dh, 'base64url'), auth = Buffer.from(sub.keys.auth, 'base64url');
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const as = ecdh.getPublicKey(), salt = crypto.randomBytes(16);
  const ikm = hmac(hmac(auth, ecdh.computeSecret(ua)), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from(plain), Buffer.from([2])])), c.final(), c.getAuthTag()]);   // 0x02 = 마지막 레코드 표시
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, ct]);
}

// → { ok, status, gone }  gone = 구독이 없어졌다(404·410) — 지워야 한다.
async function send(vapid, sub, payload, opts) {
  opts = opts || {};
  if (!validSub(sub)) return { ok: false, status: 0, gone: true };
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await (opts.fetch || fetch)(sub.endpoint, { method: 'POST', signal: ctrl.signal, redirect: 'error', body: encrypt(sub, JSON.stringify(payload)),
      headers: { Authorization: vapidHeader(vapid, sub.endpoint, opts.subject || 'https://localhost', Date.now()), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(opts.ttl || 3600), Urgency: 'high' } });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, gone: r.status === 404 || r.status === 410 };   // 403(서명 키 불일치 등)은 지우지 않는다 — 폰이 열릴 때 키를 견줘 스스로 다시 구독한다(tt-shim.js)
  } catch (e) { return { ok: false, status: 0, gone: false, error: String(e && e.message || e) }; }
  finally { clearTimeout(timer); }
}

module.exports = { newVapid, vapidPublic, vapidHeader, encrypt, send, validSub };
