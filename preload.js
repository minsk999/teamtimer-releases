// ─────────────────────────────────────────────
//  preload — 렌더러와 메인 프로세스의 안전한 다리
//  window.timerAPI.* 로 앱 UI에서 호출
// ─────────────────────────────────────────────
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('timerAPI', {
  // OS 알림
  notify: (title, body, mailId) => ipcRenderer.invoke('notify', { title, body, mailId }),
  onNotificationMailClick: (cb) => ipcRenderer.on('notification-mail-click', (e, id) => cb(id)),

  // 창 컨트롤 (윈도우 커스텀 타이틀바)
  winMinimize: () => ipcRenderer.send('win:minimize'),
  winMaximize: () => ipcRenderer.send('win:maximize'),
  winClose: () => ipcRenderer.send('win:close'),
  // 최대화 상태 변화 수신 (아이콘 전환)
  onMaximizedChanged: (cb) => ipcRenderer.on('win:maximized-changed', (e, isMax) => cb(isMax)),

  // 외부 링크
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  listChromeProfiles: () => ipcRenderer.invoke('list-chrome-profiles'),
  setLinkProfile: (dir) => ipcRenderer.invoke('set-link-profile', dir),

  // 구글 시트 동기화 (읽기)
  syncSheet: (config) => ipcRenderer.invoke('sync-sheet', config),

  // 팀원 명단만 (가벼움) — 아직 이름을 안 고른 새 설치가 목록을 받는 유일한 경로
  fetchMembers: () => ipcRenderer.invoke('fetch-members'),

  // 구글 시트 쓰기 (완료토글·메모수정·작업추가)
  postSheet: (payload) => ipcRenderer.invoke('post-sheet', payload),

  // 인트라넷 파싱 (5단계)
  fetchIntranet: (url) => ipcRenderer.invoke('fetch-intranet', url),

  // Gmail 연동
  gmailStatus: () => ipcRenderer.invoke('gmail-status'),
  fetchHolidays: (year) => ipcRenderer.invoke('fetch-holidays', year),
  appVersion: () => ipcRenderer.invoke('app-version'),
  checkUpdate: () => ipcRenderer.invoke('check-update'),

  // 자동 업데이트 — 렌더러는 '무엇이 가능한지'만 묻고 URL·해시는 다루지 않는다
  updaterMode:     () => ipcRenderer.invoke('updater-mode'),
  updaterCheck:    () => ipcRenderer.invoke('updater-check'),
  updaterDownload: () => ipcRenderer.invoke('updater-download'),
  updaterReveal:   () => ipcRenderer.invoke('updater-reveal'),
  updaterInstall:  () => ipcRenderer.invoke('updater-install'),
  onUpdaterEvent:  (cb) => ipcRenderer.on('updater:event', (e, p) => cb(p)),
  gmailLogin: () => ipcRenderer.invoke('gmail-login'),
  gmailLogout: () => ipcRenderer.invoke('gmail-logout'),
  gmailList: (opts) => ipcRenderer.invoke('gmail-list', opts),
  gmailMarkRead: (id) => ipcRenderer.invoke('gmail-mark-read', id),
  gmailIntranetLink: (id) => ipcRenderer.invoke('gmail-intranet-link', id),
  gmailTrash: (id) => ipcRenderer.invoke('gmail-trash', id),

  // 폰 연동 — 설정 8종을 NAS 와 맞춘다(열쇠는 메인만 안다)
  ttPcStatus: () => ipcRenderer.invoke('tt-pc-status'),
  ttPcLink: () => ipcRenderer.invoke('tt-pc-link'),
  ttPcUnlink: () => ipcRenderer.invoke('tt-pc-unlink'),
  ttPcGet: () => ipcRenderer.invoke('tt-pc-get'),
  ttPcSet: (key, value) => ipcRenderer.invoke('tt-pc-set', key, value),

  // 시작 시 자동 실행
  getAutostart: () => ipcRenderer.invoke('get-autostart'),
  setAutostart: (enabled) => ipcRenderer.invoke('set-autostart', enabled),
  getAutostartMinimized: () => ipcRenderer.invoke('get-autostart-minimized'),
  setAutostartMinimized: (minimized) => ipcRenderer.invoke('set-autostart-minimized', minimized),
  updateMailUnread: (count, opts) => ipcRenderer.invoke('update-mail-unread', count, opts),

  // 오류 기록(userData/error.log)
  logError: (msg) => ipcRenderer.send('log-error', msg),
  // 테마(다음 시작 때 창 바탕색)
  setThemeBg: (dark) => ipcRenderer.send('theme-bg', !!dark),

  // 플랫폼 정보 (UI 분기용)
  platform: process.platform,
});
