// 작업타이머 모바일 — 나스갤러리 서버에 얹는 /api/tt/* .  등록: require('./lib/tt')(app, deps)
//   deps = { userEmail(req), isWb(req), workerOfEmail(email) → {name,left?}|null, origin, gasUrl | gas(method, params), version }
//
// 공유 GAS 는 호출자를 확인하지 않는다(이름은 보내는 쪽이 적는 값, 행이 그 사람 구역인지도 안 본다).
// 그래서 여기서 ① 이름을 로그인 메일에서 정하고 ② 고치려는 행이 본인 행인지 최근 읽기로 확인하고
// ③ 그 행의 지문을 서버가 직접 채워 보낸다 — 캐시가 낡아 행이 밀렸으면 GAS 의 지문 검사가 마지막으로 막는다.
'use strict';

const STALE = { ok: false, stale: true, error: '행이 밀렸어요 — 동기화 후 다시 시도해 주세요' };
// action → 클라이언트에서 받아 넘기는 키. 여기 없는 action·키는 버린다(rosterChanged·versions·member 지정 읽기 등).
const PASS = {
  toggleDone: ['row', 'done', 'status'], updateDue: ['row', 'dueDate'], updateTask: ['row', 'title', 'url', 'planLink', 'dueDate'],
  deleteTask: ['row'], updateMemo: ['row', 'memoB', 'memoC'], addMemo: ['text'], insert: ['title', 'url', 'planLink', 'dueDate', 'memo', 'dupCheck'],
};
const ROW_KIND = { toggleDone: 'video', updateDue: 'video', updateTask: 'video', deleteTask: 'video', updateMemo: 'mgmt' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hangul = s => String(s || '').replace(/[^가-힣]/g, '');   // GAS 가 이름을 찾는 방식과 같게
const idxOf = link => { const m = /idx=(\d+)/.exec(String(link || '')); return m ? m[1] : ''; };

// 실제 GAS 호출 — main.js 의 sync-sheet / post-sheet 와 같은 상한·같은 응답 모양(timeout:true 는 「쓰였는지 모름」).
function httpGas(url) {
  return async (method, params) => {
    const qs = Object.keys(params).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(params[k] == null ? '' : params[k])).join('&');
    const get = method === 'GET', ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), get ? 30000 : 20000);
    try {
      const res = await fetch(get ? url + '?' + qs : url, get ? { redirect: 'follow', signal: ctrl.signal }
        : { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: qs, redirect: 'follow', signal: ctrl.signal });
      const text = await res.text();
      if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
      try { return JSON.parse(text); } catch (e) { return { ok: false, error: '응답 파싱 실패' }; }
    } catch (e) {
      return e && e.name === 'AbortError' ? { ok: false, timeout: true, error: '응답 지연(타임아웃)' } : { ok: false, error: String(e && e.message || e) };
    } finally { clearTimeout(timer); }
  };
}

// 본인 행이면 서버가 아는 지문을 돌려준다. 본인 행이 아니거나, 클라이언트가 본 값과 다르면 null(= 밀림).
function fingerprint(read, name, kind, row, body) {
  const me = read && read.ok && (read.members || []).find(m => m.name === name);
  const it = me && (me[kind] || []).find(x => x.row === row);
  if (!it) return null;
  const same = (k, v) => body[k] == null || String(body[k]).trim() === String(v == null ? '' : v).trim();
  if (kind === 'mgmt') {
    if (!same('expectB', it.b) || !same('expectC', it.c)) return null;
    return { expectB: it.b || '', expectC: it.c || '' };   // 고치는 칸만이 아니라 두 칸 다 — 빈 칸 하나만 대조하면 아무 행이나 맞는다
  }
  const idx = idxOf(it.requestLink);
  if (!same('expectTitle', it.title) || !same('expectIdx', idx) || !same('expectLink', it.requestLink)) return null;
  const fp = { expectTitle: String(it.title || '').trim() };
  if (idx) fp.expectIdx = idx; else if (it.requestLink) fp.expectLink = it.requestLink;
  // GAS 는 빈 지문을 건너뛴다 — 지문이 하나도 없는 행(제목·링크 다 빈 행)은 밀렸을 때 막을 길이 없어 받지 않는다.
  return fp.expectTitle || fp.expectIdx || fp.expectLink ? fp : { none: true };
}

function register(app, deps) {
  if (!deps.origin) throw new Error('tt: origin 이 필요합니다');   // 없으면 Origin 없는 요청이 undefined === undefined 로 통과한다
  const origin = String(deps.origin).replace(/\/+$/, '');
  // Express 4 는 async 처리기의 거부를 잡지 않는다 — 응답 없이 매달리지 않게 여기서 닫는다.
  const safe = h => (req, res) => Promise.resolve().then(() => h(req, res)).catch(e => { console.error('[tt]', e); if (!res.headersSent) res.status(500).json({ ok: false, error: '서버 오류' }); });
  const gas = deps.gas || httpGas(deps.gasUrl);
  let last = null, lastAt = 0;   // 가장 최근 전체 읽기 — 행 소유 확인용(화면에 주는 읽기는 캐시하지 않고 그대로 넘긴다)
  const readAll = async () => { const r = await gas('GET', { action: 'read' }); if (r && r.ok) { last = r; lastAt = Date.now(); } return r; };
  const sameOrigin = req => /^application\/json/i.test(req.headers['content-type'] || '') && req.headers.origin === origin;   // 같은 호스트의 다른 앱(8442·8443)이 쿠키를 실어 보내는 요청을 막는다
  let user = null;   // 사람별 저장·푸시·메일(tt-user.js) — 저장 폴더를 받았을 때만

  // 로그인 메일 → 작업자. 와이즈버즈·비로그인은 이 기능이 있는지도 모르게 404.
  function who(req, res) {
    const email = deps.userEmail(req);
    if (!email || deps.isWb(req)) { res.status(404).end(); return null; }
    const w = deps.workerOfEmail(email), name = w && !w.left ? hangul(w.name) : '';
    if (!name) { res.status(403).json({ ok: false, error: '작업자 명단에 없는 계정이에요' }); return null; }
    return { email, name };
  }
  const noStore = res => res.set('Cache-Control', 'no-store');

  // 화면 스크립트보다 먼저 읽히는 한 줄 — 「나」를 로그인 계정으로 정한다(설정에서 고르는 방식이 아니다).
  app.get('/api/tt/boot.js', (req, res) => {
    const email = deps.userEmail(req);
    if (!email || deps.isWb(req)) return res.status(404).end();
    // 같은 호스트의 다른 앱(8442·8443)이 <script src> 로 넣으면 쿠키가 실려 이름·메일을 읽힌다 — 같은 출처에서 부른 것만 답한다(머리글 없는 옛 브라우저는 통과).
    const sfs = req.headers['sec-fetch-site']; if (sfs && sfs !== 'same-origin') return res.status(404).end();
    const w = deps.workerOfEmail(email), name = w && !w.left ? hangul(w.name) : '';
    const tt = name ? Object.assign({ name, email, v: deps.version || '' }, user ? user.bootOf(email) : {}) : { deny: true, email: email || '' };
    noStore(res).type('application/javascript').send('window.__TT=' + JSON.stringify(tt).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '') + ';'
      + (name ? 'try{localStorage.setItem("myName",window.__TT.name)}catch(e){}' : '')
      + (tt.unread ? 'try{window.__TT.state=Object.assign({},localStorage)}catch(e){}' : ''));
  });

  app.get('/api/tt/read', safe(async (req, res) => { if (who(req, res)) noStore(res).json(await readAll()); }));
  app.get('/api/tt/members', safe(async (req, res) => { if (who(req, res)) noStore(res).json(await gas('GET', { action: 'members' })); }));

  app.post('/api/tt/write', safe(async (req, res) => {
    const me = who(req, res); if (!me) return;
    if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: '허용되지 않은 요청' });
    let body = req.body;
    if (body === undefined) body = await readJson(req);
    if (!body || typeof body !== 'object') return res.status(400).json({ ok: false, error: '본문 오류' });
    noStore(res).json(await write(me.name, body));
  }));

  async function write(name, body) {
    const action = typeof body.action === 'string' ? body.action : '';
    if (!Object.prototype.hasOwnProperty.call(PASS, action)) return { ok: false, error: '허용되지 않은 action' };
    const p = { action, member: name, targetMember: name };   // 둘 다 채운다 — insert 는 targetMember 만, 나머지는 member 를 먼저 읽는다
    for (const k of PASS[action]) if (body[k] != null && typeof body[k] !== 'object') p[k] = String(body[k]);
    const kind = ROW_KIND[action];
    if (kind) {
      // 숫자만 받는다 — "5e1" 은 여기선 50, GAS(parseInt)에선 5 로 읽혀 내 행을 확인하고 남의 행에 쓰게 된다.
      if (!(typeof body.row === 'string' || typeof body.row === 'number') || !/^[1-9]\d{0,5}$/.test(String(body.row))) return { ok: false, error: '행 번호 오류' };
      const row = Number(body.row);
      p.row = String(row);
      let fp = fingerprint(last, name, kind, row, body);
      if (!fp) {   // 캐시가 낡았을 수 있으니 한 번 새로 받아 다시 본다
        const r = await readAll();
        if (!r || !r.ok) return { ok: false, error: (r && r.error) || '시트를 읽지 못했어요' };   // 읽기 실패는 「밀림」이 아니다(쓰기는 안 나갔으니 timeout 키도 안 준다)
        fp = fingerprint(last, name, kind, row, body);
      }
      if (!fp) return STALE;
      if (fp.none) return { ok: false, error: '제목과 링크가 모두 빈 행은 여기서 고칠 수 없어요' };
      Object.assign(p, fp);
    }
    let r = await gas('POST', p);
    if (r && r.busy) { await sleep(deps.busyWaitMs == null ? 1500 : deps.busyWaitMs); r = await gas('POST', p); }   // busy = 확실히 안 쓰였다 → 한 번만 다시
    last = null;   // 쓰기 뒤엔 행 번호가 바뀌었을 수 있다
    return r;
  }
  if (deps.dataDir) user = require('./tt-user.js')(app, deps, { who, safe, origin, sameOrigin, hangul,
    readRecent: async ms => last && Date.now() - lastAt < ms ? last : readAll() });
  return { write, tick: user && user.tick };   // 시험용
}

function readJson(req) {
  return new Promise(resolve => {
    let s = '', over = false;
    req.on('data', c => { if (over) return; s += c; if (s.length > 65536) { over = true; resolve(null); } });
    req.on('end', () => { if (!over) { try { resolve(JSON.parse(s)); } catch (e) { resolve(null); } } });
    req.on('error', () => resolve(null));
  });
}

module.exports = register;
module.exports.httpGas = httpGas;
