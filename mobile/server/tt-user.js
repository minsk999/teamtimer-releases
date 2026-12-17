// 작업타이머 모바일 — 사람별 저장(설정·마감 시간·알람) · 폰 푸시 · 메일. tt.js 가 deps.dataDir 이 있을 때 부른다.
//   data/tt-state.json   { 메일: { keys:{이름:문자열}, fired:{작업키:알람시각}, mailSeen:[id] } }
//   data/tt-push.json    { vapid:{x,y,d}, subs:{ 메일:[{endpoint,keys,at}] } }
//   data/tt-gmail.json   { 메일: "암호문" }   — 구글 메일 토큰(AES-256-GCM, 키는 deps.secret 에서)
//   data/tt-gmail-client.json  { clientId, clientSecret }  — 손으로 넣는 파일(웹 OAuth 클라이언트). 없으면 메일 기능은 「준비 안 됨」.
'use strict';
const crypto = require('crypto'), path = require('path');
const push = require('./tt-push.js');

// PC 앱이 localStorage 에 두던 것 중 폰·서버가 같이 봐야 하는 것. 그 밖(테마·접힘 등)은 기기마다 따로.
const KEYS = ['taskTimes', 'taskAlarms', 'alarmSettings', 'workHours', 'mailSettings', 'presets', 'statusColors', 'ttDevice'];
const MAX_VALUE = 60000;
const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const KST = 9 * 3600000;
const json = s => { try { const v = JSON.parse(s); return Object.assign(Object.create(null), v && typeof v === 'object' ? v : {}); } catch (e) { return Object.create(null); } };   // 시트 값이 키로 쓰인다 — __proto__ 같은 키가 값으로 읽히면 안 된다
const WINDOW = 180000;   // 알람 시각이 지난 뒤 이만큼까지만 보낸다(점검 간격 1분 + PC 앱의 90초). 길면 「방금 건, 이미 지난 알람」이 울린다

// ── renderer/app.js 와 같은 규칙(고치면 같이 고칠 것) ──
const timeKey = (link, title) => (link || '') || ('t:' + (title || ''));
// 시트 날짜(dueISO) + 개인 시각(taskTimes, 없으면 18:00) → 마감 시각. 서버 시간대와 무관하게 한국 시간으로 센다.
function deadlineOf(iso, hm) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); if (!d) return null;
  const t = /^(\d{1,2}):(\d{2})$/.exec(hm || '') || [0, 18, 0];
  return Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]) - KST;
}
const MAIL_KINDS = [{ key: 'comment', re: /코멘트\s*알림/, label: '코멘트 알림' }, { key: 'assign', re: /업무\s*전달/, label: '담당자 배정' }, { key: 'req', re: /업무\s*요청/, label: '업무 요청' }];
const mailKind = s => MAIL_KINDS.find(k => k.re.test(String(s || ''))) || null;
function mailBody(m) {
  const subj = String(m.subject || '').trim(), k = mailKind(subj);
  const rest = k ? subj.replace(k.re, '').replace(/^[\s\-–—:·|>\])]+/, '').trim() : subj;
  return rest || (m.requester ? m.requester + '님의 업무요청' : String(m.snippet || '').trim().slice(0, 80));
}
// 본문에서 인트라넷 요청글 주소 찾기 — main.js extractIntranetUrl 과 같다
function intranetUrl(text) {
  const all = (String(text || '').replace(/&amp;/gi, '&').match(/https?:\/\/intranet\.adef\.co\.kr\/[^\s)"'<>\\]+/ig) || []).map(u => u.replace(/[.,;:)\]}>"']+$/, ''));
  const asset = u => /\.(png|jpe?g|gif|webp|svg|bmp|ico|tiff?|css|js)(\?|#|$)/i.test(u) || /\/(img|images?|uploads?|data|assets?|editor|se2|thumbs?|icons?|logo|files?|download|attach|resources?)\//i.test(u);
  return all.find(u => /\/video\/view\b/i.test(u)) || all.find(u => !asset(u)) || '';
}
function bodyText(part) {
  if (!part) return '';
  const mime = String(part.mimeType || '').toLowerCase();
  let out = part.body && part.body.data && (mime === 'text/plain' || mime === 'text/html' || mime === '') ? '\n' + Buffer.from(part.body.data, 'base64url').toString('utf8') : '';
  for (const p of part.parts || []) out += bodyText(p);
  return out;
}

module.exports = function registerUser(app, deps, ctx) {
  const { who, safe, origin, sameOrigin } = ctx;
  if (!deps.secret || !String(deps.secret).length) throw new Error('tt-user: secret 이 필요합니다(메일 토큰 암호화 키)');   // 비면 누구나 아는 키로 잠그게 된다
  const F = n => path.join(deps.dataDir, n);
  const fetchX = deps.fetch || fetch, now = deps.now || Date.now;
  const state = deps.loadJson(F('tt-state.json')), pushDb = deps.loadJson(F('tt-push.json')), gmailDb = deps.loadJson(F('tt-gmail.json'));
  // 못 읽은 동안 「빈 상태」로 답하면 폰이 옛 값을 올릴 것으로 표시했다가 복구 뒤 PC 최신값을 덮고, PC 앱은 연결을 푼다
  const stateOff = !!deps.unread && deps.unread(F('tt-state.json'));
  // 새 키를 못 남겼으면(파일을 못 읽어 봉인됨 · 디스크 풀) 폰에 주지 않는다 — 임시 키를 받은 폰은 멀쩡한 구독을 풀어 버린다
  let pushOff = false;
  if (!pushDb.vapid) { pushDb.vapid = push.newVapid(); pushDb.subs = {}; pushOff = deps.writeJson(F('tt-push.json'), pushDb) === false; }
  pushDb.subs = pushDb.subs || {};
  const saveState = () => deps.writeJson(F('tt-state.json'), state), savePush = () => deps.writeJson(F('tt-push.json'), pushDb);
  const U = email => state[email] || (state[email] = { keys: {}, fired: {} });
  const NOSAVE = { ok: false, error: '서버에 저장하지 못했어요' };   // writeJson 이 false = 디스크에 안 남음(refused 가 없어 폰이 나중에 다시 보낸다)
  const noStore = res => res.set('Cache-Control', 'no-store');
  const post = (route, h) => app.post(route, safe(async (req, res) => {
    const me = who(req, res); if (!me) return;
    if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: '허용되지 않은 요청' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    noStore(res).json(await h(me, body, req));
  }));
  const get = (route, h) => app.get(route, safe(async (req, res) => { const me = who(req, res); if (me) noStore(res).json(await h(me, req)); }));

  // ── 저장 ──
  get('/api/tt/state', me => stateOff ? { ok: false, error: '저장된 값을 읽지 못했어요' } : { ok: true, state: U(me.email).keys });
  const setKey = (email, b) => {   // 폰(/api/tt/state)과 PC 앱(/vendor/tt-pc.json)이 같은 검사를 쓴다
    if (!KEYS.includes(b.key) || typeof b.value !== 'string' || b.value.length > MAX_VALUE) return { ok: false, refused: true, error: '저장할 수 없는 값' };
    U(email).keys[b.key] = b.value;
    return saveState() === false ? NOSAVE : { ok: true };
  };
  post('/api/tt/state', (me, b) => setKey(me.email, b));

  // ── 폰 푸시 ──
  const subsOf = email => pushDb.subs[email] || [];
  async function pushTo(email, payload) {
    let sent = 0, gone = false;
    for (const s of subsOf(email).slice()) {
      const r = await push.send(pushDb.vapid, s, payload, { subject: origin, fetch: deps.fetch });
      if (r.ok) sent++;
      else if (r.gone) { pushDb.subs[email] = subsOf(email).filter(x => x.endpoint !== s.endpoint); gone = true; }
      else console.error('[tt] 푸시 실패', r.status, r.error || '');
    }
    if (gone) savePush();
    return sent;
  }
  post('/api/tt/push/subscribe', async (me, b) => {
    const s = b.sub;
    if (!s || !push.validSub(s)) return { ok: false, error: '구독 정보 오류' };
    const before = { ...pushDb.subs }, had = subsOf(me.email).length, old = subsOf(me.email).find(x => x.endpoint === s.endpoint);   // 화면을 열 때마다 같은 구독이 다시 올라온다
    for (const e of Object.keys(pushDb.subs)) pushDb.subs[e] = pushDb.subs[e].filter(x => x.endpoint !== s.endpoint);   // 같은 폰을 다른 계정으로 쓰면 앞 사람 알림이 그 폰으로 가지 않게
    const list = subsOf(me.email);
    list.push({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, at: old ? old.at : now() });
    pushDb.subs[me.email] = list.slice(-5); const saved = savePush();   // 한 사람 5대까지(오래된 것부터 밀려난다)
    if (saved === false && !old) pushDb.subs = before;
    if (!had && saved !== false) await baseline(me.email);   // 알림을 처음 켬 — 쌓여 있던 메일은 알리지 않고 기준으로만(구독을 다 적은 뒤에 기다린다)
    return saved === false && !old ? NOSAVE : { ok: true };   // 이미 있던 구독이면 파일에 남아 있다 — 실패라고 하면 폰이 구독을 푼다
  });
  post('/api/tt/push/unsubscribe', (me, b) => { pushDb.subs[me.email] = subsOf(me.email).filter(x => x.endpoint !== b.endpoint); return savePush() === false ? NOSAVE : { ok: true }; });
  post('/api/tt/push/test', async me => { const n = await pushTo(me.email, { title: '작업 타이머', body: '이 폰으로 알림이 와요', tag: 'tt-test' }); return { ok: n > 0, sent: n, error: n ? undefined : '보낼 기기가 없거나 전송에 실패했어요' }; });

  // ── PC 앱 연결(기기 열쇠) ── PC 앱에는 로그인 프록시 쿠키가 없다. 로그인된 브라우저가 한 번짜리 code 를 PC 의 127.0.0.1 로 넘기고, PC 앱이 그것을 열쇠로 바꾼다(PKCE).
  //   열쇠는 해시만 state[메일].pcKeys 에 둔다(keys 밖이라 /api/tt/state·boot.js 에 안 실린다). 이 길로는 설정 8종만 — 시트 쓰기·메일은 열지 않는다.
  //   /vendor/ 는 로그인 예외 경로라 who() 를 못 쓴다 — 요청마다 열쇠 → 메일 → 재직을 본다. 쿠키 인증이 아니라 Origin 은 보지 않는다.
  //   pc-link 에 sec-fetch-site 검사를 두지 않는다 — 로그인 전이면 구글 로그인을 거쳐 돌아오므로 cross-site 로 온다. code 는 그 PC 의 127.0.0.1 로만 간다.
  const sha = (s, enc) => crypto.createHash('sha256').update(String(s)).digest(enc);
  const eq = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));   // 길이가 달라도 던지지 않게 한 번 더 해시해 견준다
  const TOKEN = /^[A-Za-z0-9_-]{16,128}$/, CODE_TTL = 120000, codes = new Map();   // code → { email, challenge, at } — 메모리에만
  // shortcut: 확인 화면 없는 GET 이라 남의 사이트가 로그인된 사람을 이 주소로 보내 code 를 만들게 할 수 있다(그 code 는 그 사람 PC 의 127.0.0.1 로만 가고 verifier 없이는 못 쓴다 — 진행 중인 연결을 밀어내는 방해까지). 문제가 되면 「이 PC 를 연결할까요?」 확인 화면(같은 출처 POST)을 둔다.
  app.get('/api/tt/pc-link', (req, res) => {
    const me = who(req, res); if (!me) return;
    const q = req.query, port = typeof q.port === 'string' && /^\d{4,5}$/.test(q.port) ? Number(q.port) : 0;
    if (port < 1024 || port > 65535 || typeof q.state !== 'string' || !TOKEN.test(q.state) || typeof q.challenge !== 'string' || !TOKEN.test(q.challenge)) return res.status(400).json({ ok: false, error: '연결 요청이 올바르지 않아요' });
    for (const [k, v] of codes) if (now() - v.at > CODE_TTL) codes.delete(k);
    const mine = [...codes].filter(([, v]) => v.email === me.email);
    if (mine.length >= 5) codes.delete(mine[0][0]);   // Map 은 넣은 순서 — 맨 앞이 가장 오래된 것
    const code = crypto.randomBytes(32).toString('base64url');
    codes.set(code, { email: me.email, challenge: q.challenge, at: now() });
    noStore(res).redirect('http://127.0.0.1:' + port + '/?code=' + code + '&state=' + q.state);
  });
  app.post('/vendor/tt-pc.json', safe(async (req, res) => {
    const no = () => noStore(res).status(404).json({ ok: false });   // 왜 안 되는지는 알려 주지 않는다
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return no();
    if (stateOff) return noStore(res).status(503).json({ ok: false });
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    if (b.op === 'claim') {
      const c = typeof b.code === 'string' ? codes.get(b.code) : null; if (c) codes.delete(b.code);   // 맞든 틀리든 한 번 쓰면 끝
      if (!c || now() - c.at > CODE_TTL || typeof b.verifier !== 'string' || !eq(sha(b.verifier, 'base64url'), c.challenge)) return no();
      const w = active(c.email); if (!w) return no();
      const k = crypto.randomBytes(32).toString('base64url'), u = U(c.email);
      const had = u.pcKeys; u.pcKeys = (had || []).concat({ h: sha(k, 'hex'), at: now() }).slice(-5); if (saveState() === false) { u.pcKeys = had; return no(); }   // 한 사람 5대까지(오래된 것부터 밀려난다)
      return noStore(res).json({ ok: true, key: k, email: c.email, name: ctx.hangul(w.name) });
    }
    const k = req.headers['x-tt-key'], h = typeof k === 'string' && k ? sha(k, 'hex') : '';   // 열쇠는 머리글로만(주소·본문은 로그에 남는다)
    const email = h && Object.keys(state).find(e => (state[e].pcKeys || []).some(x => eq(x.h, h)));
    if (!email) return no();
    const w = deps.workerOfEmail(email), u = state[email];
    if (w && w.left) { delete u.pcKeys; saveState(); }   // 퇴사 처리된 사람의 열쇠는 지운다(메일 토큰과 같은 규칙 — 명단에 아예 없으면 명단을 못 읽은 것일 수 있어 막기만 한다)
    if (!w || w.left) return no();
    if (b.op === 'get') return noStore(res).json({ ok: true, keys: u.keys, name: ctx.hangul(w.name), email, push: subsOf(email).length, mail: !!tokOf(email) });   // push·mail = 폰으로 실제 알림이 가는가(PC 가 「폰만」일 때 조용해도 되는지)
    if (b.op === 'set') return noStore(res).json(setKey(email, { key: b.key, value: b.value }));
    if (b.op === 'unlink') { const had = u.pcKeys; u.pcKeys = had.filter(x => !eq(x.h, h)); if (saveState() === false) { u.pcKeys = had; return noStore(res).json(NOSAVE); } return noStore(res).json({ ok: true }); }
    no();
  }));
  // 폰 쪽 관리 — 연결된 PC 수 보기 · 전부 끊기. 메일 연결 끊기(gmail/logout)와는 별개라 거기서는 PC 열쇠를 건드리지 않는다.
  get('/api/tt/pc-keys', me => ({ ok: true, count: (U(me.email).pcKeys || []).length }));
  post('/api/tt/pc-keys', (me, b) => { if (b.op !== 'clear') return { ok: false, error: '허용되지 않은 요청' }; const u = U(me.email), had = u.pcKeys; delete u.pcKeys; if (saveState() === false) { u.pcKeys = had; return NOSAVE; } return { ok: true }; });

  // ── 메일(구글) ──
  const key =crypto.createHash('sha256').update(Buffer.isBuffer(deps.secret) ? deps.secret : String(deps.secret || '')).update('tt-gmail').digest();
  const seal = obj => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv); const ct = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); };
  const open = s => { try { const b = Buffer.from(s, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString()); } catch (e) { if (!open.warned) { open.warned = true; console.error('[tt] 메일 토큰을 풀지 못했어요 — secret(SHARE_SECRET)이 바뀌었으면 전원이 메일을 다시 연결해야 합니다'); } return null; } };
  // 구글 콘솔의 「JSON 다운로드」 파일({web:{client_id,client_secret}})을 이름만 바꿔 그대로 넣어도 된다(비밀 값을 손으로 옮겨 적지 않게).
  const client = () => { const f = deps.loadJson(F('tt-gmail-client.json')), w = f.web || {}, c = { clientId: f.clientId || w.client_id, clientSecret: f.clientSecret || w.client_secret }; return c.clientId && c.clientSecret ? c : null; };
  const tokOf = email => gmailDb[email] ? open(gmailDb[email]) : null;
  const putTok = (email, t) => { if (t) gmailDb[email] = seal(t); else delete gmailDb[email]; return deps.writeJson(F('tt-gmail.json'), gmailDb); };
  // 구글 쪽 권한도 거둔다(서버 사본만 지우면 토큰은 구글에 살아 있다). 실패해도 서버 사본은 지운다.
  //   ★다시 연결할 때 옛 토큰에는 부르지 않는다 — 구글은 토큰 하나를 폐기하면 그 사람·그 클라이언트의 권한을 통째로 거둬, 방금 받은 새 토큰까지 죽는다.
  const revoke = rt => { if (rt) Promise.resolve().then(() => fetchX('https://oauth2.googleapis.com/revoke', { method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=' + encodeURIComponent(rt) })).catch(e => console.error('[tt] 토큰 폐기 실패', e.message)); };
  const drop = email => { const t = tokOf(email), saved = putTok(email, null); listCache.delete(email); revoke(t && t.refresh_token); return saved; };
  const redirectUri = origin + '/api/tt/gmail/callback';
  async function tokenCall(params) {
    const c = client(); if (!c) throw new Error('no-secrets');
    const r = await fetchX('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...params }).toString() });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
    return d;
  }
  const refreshing = new Map();   // 메일주소 → 진행 중인 갱신(목록 조회는 구글을 둘씩 부른다 — 각자 갱신하면 서로를 「끊김」으로 본다)
  function accessOf(email) {
    const t = tokOf(email); if (!t || !t.refresh_token) return Promise.reject(new Error('not-connected'));
    if (t.access_token && now() < t.expiry_date) return Promise.resolve(t.access_token);
    if (refreshing.has(email)) return refreshing.get(email);
    const p = (async () => {
      let r;
      try { r = await tokenCall({ refresh_token: t.refresh_token, grant_type: 'refresh_token' }); }
      catch (e) { if (/invalid_grant/.test(e.message)) { putTok(email, null); throw new Error('not-connected'); } throw e; }   // 권한을 거둔 경우만 지운다(PC 앱과 같은 규칙)
      const cur = tokOf(email); if (!cur || cur.refresh_token !== t.refresh_token) throw new Error('not-connected');   // 갱신을 기다리는 사이 연결을 끊었거나 다시 연결했다 — 옛 토큰을 되살리지 않는다
      t.access_token = r.access_token; t.expiry_date = now() + (r.expires_in || 3600) * 1000 - 60000; putTok(email, t);
      return t.access_token;
    })().finally(() => refreshing.delete(email));
    refreshing.set(email, p);
    return p;
  }
  async function gapi(email, url, opt) {
    const tok = await accessOf(email);
    for (let i = 0; i < 3; i++) {
      const r = await fetchX('https://gmail.googleapis.com/gmail/v1/users/me/' + url, Object.assign({ signal: AbortSignal.timeout(15000), headers: Object.assign({ Authorization: 'Bearer ' + tok }, opt && opt.body ? { 'Content-Type': 'application/json' } : {}) }, opt));
      if (r.ok) return r.json();
      if (r.status !== 429 && r.status < 500) return null;
      await new Promise(z => setTimeout(z, 400 * (i + 1)));
    }
    return null;
  }
  // 목록: PC 앱(main.js gmailListMessages)과 같은 검색·같은 항목 모양. 제목 등은 안 바뀌니 id 별로 기억해 새 메일만 자세히 받는다.
  const meta = new Map(), listCache = new Map();   // 메일주소 → Map(id → 항목|'SKIP') / 메일주소 → { at, value }
  async function listMail(email) {
    const hit = listCache.get(email); if (hit && now() - hit.at < 8000) return hit.value;   // 폰 여러 대·서버 점검이 겹쳐도 구글엔 8초에 한 번
    const q = 'subject:Intranet -in:trash', mc = meta.get(email) || meta.set(email, new Map()).get(email);
    const [all, unread] = await Promise.all([gapi(email, 'messages?maxResults=100&q=' + encodeURIComponent(q)), gapi(email, 'messages?maxResults=100&q=' + encodeURIComponent(q + ' is:unread'))]);
    if (!all || !unread) throw new Error('목록 조회 실패');   // 「안읽음 없음」과 「조회 실패」는 다르다
    const ids = (all.messages || []).map(m => m.id), un = new Set((unread.messages || []).map(m => m.id));
    const fresh = ids.filter(id => !mc.has(id));
    for (let i = 0; i < fresh.length; i += 8) await Promise.all(fresh.slice(i, i + 8).map(async id => {
      const d = await gapi(email, 'messages/' + id + '?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date'); if (!d) return;
      const h = {}; for (const x of (d.payload && d.payload.headers) || []) h[x.name.toLowerCase()] = x.value;
      const subject = h.subject || '';
      if (!subject.includes('[Intranet-영상]')) return void mc.set(id, 'SKIP');
      const req = /(\S+?)님의\s*업무\s*요청/.exec(d.snippet || '');
      mc.set(id, { id, subject: subject.replace(/^\s*\[Intranet-영상\]\s*/i, '').trim() || subject, fullSubject: subject, from: h.from || '', date: h.date || '',
        ts: d.internalDate ? Number(d.internalDate) : (Date.parse(h.date) || 0), requester: req ? req[1] : '', snippet: d.snippet || '', link: 'https://mail.google.com/mail/u/0/#all/' + id });
    }));
    for (const id of mc.keys()) if (!ids.includes(id)) mc.delete(id);
    const messages = ids.map(id => mc.get(id)).filter(v => v && v !== 'SKIP').map(m => Object.assign({}, m, { unread: un.has(m.id) })).sort((a, b) => b.ts - a.ts);
    const value = { ok: true, messages, unreadCount: messages.filter(m => m.unread).length };
    listCache.set(email, { at: now(), value });
    return value;
  }
  const mailErr = e => ({ ok: false, error: /not-connected|no-secrets/.test(e.message) ? e.message : String(e.message || e) });
  const okId = id => typeof id === 'string' && /^[0-9a-f]{6,32}$/i.test(id);

  // 로그인: 구글로 보냈다가 /callback 으로 돌아온다. state 는 서버가 기억한 한 번짜리 값(로그인한 사람에 묶임) + PKCE.
  const pending = new Map();
  app.get('/api/tt/gmail/login', (req, res) => {
    const me = who(req, res); if (!me) return;
    const sfs = req.headers && req.headers['sec-fetch-site']; if (sfs && sfs !== 'same-origin' && sfs !== 'none') return res.status(403).end();   // 다른 앱·사이트가 연결을 시작시키지 못하게
    const c = client(); if (!c) return res.redirect('/tt/?mail=no-secrets');
    for (const [k, v] of pending) if (now() - v.at > 600000 || v.email === me.email) pending.delete(k);
    const st = crypto.randomBytes(24).toString('base64url'), verifier = crypto.randomBytes(48).toString('base64url');
    pending.set(st, { email: me.email, verifier, at: now() });
    noStore(res).redirect((deps.googleAuthUrl || 'https://accounts.google.com/o/oauth2/v2/auth') + '?' + new URLSearchParams({ client_id: c.clientId, redirect_uri: redirectUri, response_type: 'code', scope: GMAIL_SCOPE,
      access_type: 'offline', prompt: 'consent', login_hint: me.email, state: st, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }));
  });
  app.get('/api/tt/gmail/callback', safe(async (req, res) => {
    const me = who(req, res); if (!me) return;
    const p = pending.get(String(req.query.state || '')); pending.delete(String(req.query.state || ''));
    if (!p || p.email !== me.email || now() - p.at > 600000 || typeof req.query.code !== 'string') return noStore(res).redirect('/tt/?mail=fail');
    try {
      const d = await tokenCall({ code: req.query.code, code_verifier: p.verifier, redirect_uri: redirectUri, grant_type: 'authorization_code' });
      if (!d.refresh_token) throw new Error('no-refresh-token');
      // 저장하기 전에 어느 계정인지 본다 — 구글 화면에서 다른 계정을 골랐으면 버린다(회사 서버가 남의 메일함 토큰을 쥐면 안 된다). 이미 있던 연결은 건드리지 않는다.
      const pr = await fetchX('https://gmail.googleapis.com/gmail/v1/users/me/profile', { signal: AbortSignal.timeout(15000), headers: { Authorization: 'Bearer ' + d.access_token } });
      if (!pr.ok) throw new Error('profile ' + pr.status);
      const prof = await pr.json();
      if (String(prof.emailAddress).toLowerCase() !== me.email.toLowerCase()) { revoke(d.refresh_token); return noStore(res).redirect('/tt/?mail=other'); }
      const had = gmailDb[me.email], saved = putTok(me.email, { refresh_token: d.refresh_token, access_token: d.access_token, expiry_date: now() + (d.expires_in || 3600) * 1000 - 60000, email: me.email });
      if (saved === false) { if (had) gmailDb[me.email] = had; else delete gmailDb[me.email]; throw new Error('저장 실패'); }   // 폐기(revoke)는 하지 않는다 — 구글이 파일에 남은 옛 연결까지 거둔다
      listCache.delete(me.email);
      await baseline(me.email);   // 처음 연결 — 지금 쌓여 있는 안읽음은 알리지 않고 기준으로만 삼는다
      noStore(res).redirect('/tt/?mail=ok');
    } catch (e) { console.error('[tt] 메일 연결 실패', e.message); noStore(res).redirect('/tt/?mail=fail'); }
  }));
  get('/api/tt/gmail/status', me => { const t = client() && tokOf(me.email); return t ? { connected: true, email: t.email || me.email } : { connected: false, email: null, noSecrets: !client() }; });
  get('/api/tt/gmail/list', me => listMail(me.email).catch(mailErr));
  get('/api/tt/gmail/link', async (me, req) => {
    if (!okId(req.query.id)) return { ok: false, error: 'id' };
    try { const d = await gapi(me.email, 'messages/' + req.query.id + '?format=full'); if (!d) return { ok: false, error: '본문 조회 실패' };
      const url = intranetUrl(bodyText(d.payload)) || intranetUrl(d.snippet); return url ? { ok: true, url } : { ok: false, error: 'no-link' }; } catch (e) { return mailErr(e); }
  });
  const act = (route, url, body) => post(route, async (me, b) => {
    if (!okId(b.id)) return { ok: false, error: 'id' };
    try { const r = await gapi(me.email, 'messages/' + b.id + url, { method: 'POST', body: body && JSON.stringify(body) }); listCache.delete(me.email); return r ? { ok: true } : { ok: false, error: '요청 실패' }; } catch (e) { return mailErr(e); }
  });
  act('/api/tt/gmail/read', '/modify', { removeLabelIds: ['UNREAD'] });
  act('/api/tt/gmail/trash', '/trash');
  post('/api/tt/gmail/logout', me => drop(me.email) === false ? NOSAVE : { ok: true });

  // 「지금 쌓여 있는 안읽음」을 그 자리에서 기준으로 적는다 — 다음 점검(최대 2분)까지 미루면 그 사이에 온 새 메일이 기준에 섞여 알림 없이 넘어간다(실제 제보: 연결 57초 뒤에 온 메일).
  async function baseline(email) {
    const u = U(email); u.mailSeen = null;
    try { if (client() && tokOf(email)) u.mailSeen = (await listMail(email)).messages.filter(m => m.unread).map(m => m.id); } catch (e) {}   // 못 읽으면 예전처럼 첫 점검이 기준을 잡는다
    saveState();
  }
  // ── 폰으로 알리기: 마감 알람 · 새 메일 ── 폰이 꺼져 있어도 서버가 1분마다 본다.
  const deviceOf = u => { const d = u.keys.ttDevice; return d === 'pc' || d === 'phone' ? d : 'both'; };
  const wants = email => subsOf(email).length > 0 && deviceOf(U(email)) !== 'pc' && json(U(email).keys.alarmSettings).notify !== false;
  const active = email => { const w = deps.workerOfEmail(email); return w && !w.left ? w : null; };   // 명단에서 빠진 사람 것은 읽지도 보내지도 않는다
  const tagOf = s => crypto.createHash('sha1').update(s).digest('base64url').slice(0, 16);
  const cut = s => { s = String(s); return s.length > 180 ? s.slice(0, 180) + '…' : s; };   // 푸시 본문 한도(4096바이트) 안쪽으로
  // 알람과 메일은 따로 잠근다 — 메일(구글을 사람마다 차례로 부른다)이 길어져도 알람 점검은 제때 돈다.
  const lock = fn => { let busy = false; return async () => { if (busy) return; busy = true; try { await fn(); } catch (e) { console.error('[tt] 알림 점검 실패', e); } finally { busy = false; } }; };
  const alarmTick = lock(async () => {
    {
      const emails = Object.keys(pushDb.subs).filter(e => wants(e) && active(e));
      // 마감 알람: 알람을 건 사람이 있을 때만 시트를 읽는다(전원이 한 번의 읽기를 같이 쓴다)
      const withAlarm = emails.filter(e => Object.keys(json(U(e).keys.taskAlarms)).length);
      if (withAlarm.length) {
        const read = await ctx.readRecent(60000), t = now(); let dirty = false;
        if (read && read.ok) for (const email of withAlarm) {
          const w = active(email); if (!w) continue;   // 시트를 읽는 사이 명단이 바뀔 수 있다
          const name = ctx.hangul(w.name), u = U(email);
          const mine = (read.members || []).find(m => m.name === name); if (!mine) continue;
          const alarms = json(u.keys.taskAlarms), times = json(u.keys.taskTimes);
          for (const v of mine.video || []) {
            const k = timeKey(v.requestLink, v.title), off = alarms[k];
            if (v.done || off == null || off === '') continue;
            const dl = deadlineOf(v.dueISO, times[k]); if (dl == null) continue;
            const at = dl - (Number(off) || 0) * 60000;
            const fk = k + '|' + at;   // 같은 링크가 두 줄(반복 요청)이면 알람 시각이 둘 — 키만으로 적으면 서로 덮어써 매 분 다시 간다
            if (t < at || t - at >= WINDOW || fk in u.fired) continue;   // 방금 지난 것만(서버가 꺼졌다 켜져도 옛 알람을 쏟아내지 않는다)
            const o = Number(off) || 0;
            const sent = await pushTo(email, { title: '작업 마감 알림', body: cut(v.title) + ' · 마감 ' + (o >= 60 ? (o / 60) + '시간 전' : o > 0 ? o + '분 전' : '지금'), tag: 'tt-alarm-' + tagOf(fk) });
            if (sent || !subsOf(email).length) { u.fired[fk] = at; dirty = true; }   // 전송이 잠깐 실패했으면 적지 않는다 → 다음 점검에 다시(WINDOW 가 상한)
          }
          for (const k of Object.keys(u.fired)) if (t - u.fired[k] > 86400000) { delete u.fired[k]; dirty = true; }
        }
        if (dirty) saveState();
      }
    }
  });
  const mailAt = new Map();   // 메일주소 → 마지막 메일 점검 시각
  const mailTick = lock(async () => {
    {
      // 새 메일. 규칙은 app.js maybeNotifyNewMail 과 같다(알린 id 는 읽음이 돼도 지우지 않고, 목록에서 사라진 것만 정리).
      // 알림을 꺼 둔 사람도 「본 메일」 기록은 따라간다(PC 앱과 같음) — 안 그러면 다시 켜는 순간 그동안 쌓인 메일이 새 메일로 간다.
      // 주기는 그 사람의 「메일 새로고침 주기」(기본 10초 · 5초~10분) — 예전엔 2분 고정이라 PC 앱보다 한참 늦게 울렸다.
      if (client()) for (const email of Object.keys(gmailDb)) {
        const every = Math.min(600, Math.max(5, Number(json(U(email).keys.mailSettings).pollSec) || 10)) * 1000;
        if (now() - (mailAt.get(email) || 0) < every - 1000) continue;
        mailAt.set(email, now());
        const w = deps.workerOfEmail(email);
        if (w && w.left) { drop(email); continue; }   // 퇴사 처리된 사람 — 본인은 들어와 끊을 수도 없다. 명단에 아예 없는 경우는 지우지 않는다(명단을 못 읽은 것일 수 있다)
        if (stateOff || !subsOf(email).length || !active(email)) continue;   // 상태 파일을 못 읽은 동안은 누가 알림을 껐는지 모른다 — 모두 보류
        let r; try { r = await listMail(email); } catch (e) { mailAt.set(email, now() + 50000); continue; }   // 실패하면 1분쯤 물러난다(구글 장애·끊긴 토큰을 10초마다 두드리지 않게)
        const u = U(email), mk = json(u.keys.alarmSettings).mailKinds || {};
        const allowed = r.messages.filter(m => m.unread && ((mailKind(m.subject) || {}).key ? mk[mailKind(m.subject).key] !== false : true));
        const seen = new Set(u.mailSeen || []), fresh = u.mailSeen ? allowed.filter(m => !seen.has(m.id)) : [];
        const present = new Set(r.messages.map(m => m.id));
        let told = true;
        if (fresh.length && wants(email)) {
          const top = fresh[0];
          const sent = await pushTo(email, { title: (mailKind(top.subject) || {}).label || '새 업무요청 메일', body: cut(mailBody(top)) || (fresh.length > 1 ? '안읽은 메일 ' + fresh.length + '건' : '새 업무요청 메일이 도착했어요'), tag: 'tt-mail-' + top.id, mail: 1 });
          told = sent > 0 || !subsOf(email).length;   // 전송이 잠깐 실패했으면 「알린 것」으로 적지 않는다 → 다음 점검에 다시
        }
        const freshIds = new Set(fresh.map(m => m.id));
        const next = [...seen].filter(id => present.has(id)).concat(allowed.map(m => m.id).filter(id => !seen.has(id) && (told || !freshIds.has(id))));
        if (!u.mailSeen || next.length !== seen.size || next.some(id => !seen.has(id))) { u.mailSeen = next; saveState(); }
      }
    }
  });
  const tick = () => Promise.all([alarmTick(), mailTick()]);
  if (deps.tickMs !== 0) { setInterval(tick, deps.tickMs || 60000).unref(); setInterval(mailTick, 5000).unref(); }   // 메일은 5초마다 깨어 각자 주기가 된 사람만 본다

  // boot.js 에 실어 보낼 것 — 저장된 값과 푸시 공개 키
  return { tick, bootOf: email => ({ state: U(email).keys, unread: stateOff || undefined, vapid: pushOff ? '' : push.vapidPublic(pushDb.vapid), mail: !!client() }) };
};
