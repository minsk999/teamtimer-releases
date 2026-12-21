# 광고창 차단 (AdPopupBlock)

윈도우를 켤 때 광고 팝업을 띄우는 프로그램 셋의 광고창과 카카오톡 메인 창 광고를 막는 작은 도구. 작업 타이머와는 별개이고,
같은 설명서 페이지(`docs/index.html` 「01 시작하기」 → 크롬 탭 휠 아래)에서 배포한다. **현재 윈도우판만** 있다.

## 배포본 위치 — Releases 를 쓰지 않는다
배포 파일은 `docs/` 에 직접 커밋한다(크롬 탭 휠·인트라넷 딸깍과 같은 방식). 정식 릴리스를 만들면
`releases/latest` 가 바뀌어 **작업 타이머의 업데이트 배너가 고장 나고**, publish 만 해도 `release.yml` 이 타이머 빌드를 돌린다.

| 파일 | 내용 |
|---|---|
| `docs/AdPopupBlock-1.2.1-win.zip` | 윈도우판 1.2.1. SHA256 `6DB0C17394B56064BEE36B7EF405C3DEE2A490593B5239F7C85C153F804CD0EF`. 안의 exe 는 12-21 회사·집·미니 PC 에 설치한 바로 그 파일(`03D5C7EFB68AF1271F1330C8747EB598B79EF5BEC3D376F36D8A22B4CC7A7360`). csc 빌드는 매번 해시가 달라지니 다시 빌드하면 이 표를 고칠 것. 1.1.0 zip 은 내림. |

**2026-12-21 1.2.1 을 `docs/` 에 올림**(사용자 요청. 네이트온 실제 광고창 닫기는 미검증인 채로).
**2026-11-27 1.1.0 을 `docs/` 에 올림**(사용자 요청, 회사·집 PC 실사용 후).
1.1.0 은 대기 중 CPU 도 줄였다(아래 「프로세스 찾기」).

## 윈도우판 (`win/`)
- `AdPopupBlock.cs` 하나. .NET Framework 4.x **기본 컴파일러(csc.exe, C# 5)** 로 빌드 → SDK 불필요.
  빌드: `powershell -NoProfile -ExecutionPolicy Bypass -File adpopupblock\win\build.ps1` → `win/build/AdPopupBlock-<버전>-win.zip`.
  버전은 `AppVersion` 과 `AssemblyVersion`/`AssemblyFileVersion` 을 같이 올린다(빌드 스크립트가 불일치를 막는다).
- **관리자 권한(requireAdministrator)** 으로 돈다 — 디자인210 FontManager 가 `requireAdministrator` 라 그 설정 파일이 Program Files 안에 있고,
  관리자 창은 일반 권한 프로그램이 닫을 수도 없다(UIPI).
- 자동 실행은 HKCU Run 이 아니라 **작업 스케줄러 로그온 작업**(`AdPopupBlock`, 가장 높은 권한, `--autostart`). Run 으로는 관리자 앱이 부팅 때 뜨지 않는다.
- 트레이 메뉴: 대상별 켜고 끄기 · 윈도우 시작 시 자동 실행 · 기록 보기 · 종료. 설정 `HKCU\Software\AdPopupBlock`(값 없으면 켬).
- 기록: `%LOCALAPPDATA%\AdPopupBlock\AdPopupBlock.log` (512KB 넘으면 `.1` 로 돌림).
- 옵션: `--autostart=on|off`(종료 코드 0 = 성공), `--quit`, `--dry-run`(닫거나 쓰지 않고 기록만), `--version`.
- 프로세스 찾기: `Process.GetProcessesByName` 은 한 번에 ~10ms(프로세스 550개 기준)라 0.4초마다 두 번 부르면
  대기 CPU 가 ~5% 였다. 1.1.0 부터 최상위 창 목록 + pid→이름 캐시(60초마다 비움)로 찾는다 → ~0.5%.

### 대상별 원리 (2026-11-18 실측)
| 대상 | 광고가 뜨는 방식 | 막는 방법 |
|---|---|---|
| 디자인210 FontManager | `System\Conf.ini` `[POPUP] DATE` 가 오늘(`yyyyMMdd`)과 **같지 않으면** 시작할 때 광고창(메인 창이 소유한 제목 없는 WinForms 창 452x530, 제목 줄 X 단추 + 아래 「하루 동안 보지 않기 X」 글자, 2026-11-29 실측). | **1.2.0: 광고창이 뜨면 바로 숨기고 20초 뒤 닫는다**(WM_CLOSE, 거부되면 다시 보이게 해 사용자가 닫게). 날짜는 건드리지 않는다. ⚠️ 1.1.0 까지는 2초마다 DATE 를 오늘로 맞춰 광고창을 건너뛰게 했는데, 그러면 디자인210 이 시작 3~5초 만에 서버 조회를 하다 가끔 실패해 「로그인 정보를/보유 목록 정보를 조회하지 못 했습니다」 창이 떴다(집 PC `%LOCALAPPDATA%\Design210 FontManager\Log\LogData.log*` — 설치 전 03-05~11-18 오류 0건, 설치 후 11-19~11-29 6건, 광고창이 그대로 뜬 11-29 20:14 부팅은 0건). 가짜 광고창으로 숨김·닫기·거부 시 다시 보이기 시험함, 실제 광고창으로는 집 PC 실사용 대기. |
| 산돌구름 | Flutter 앱. 광고·공지는 내장 WebView2 로 `https://www.sandollcloud.com/sandollcloudagent/pop?msg_id=…` 를 연다. WebView2 는 **이 팝업에만** 쓰인다(앱 코드·방문 기록 확인). | 0.4초마다 `SandollCloud.exe` 의 보이는 최상위 창 중 Flutter 본창(`FLUTTER_RUNNER*`)이 아니고 WebView2 자식(`Chrome_WidgetWin*`/`Chrome_RenderWidgetHostHWND`)을 품은 창에 `WM_CLOSE`, 0.8초 뒤에도 있으면 숨김. 본창 안에서 웹뷰가 보이면 닫지 않고 기록만. ⚠️ 실제 팝업으로는 **아직 미검증**(재현 못 함) — 같은 이름의 가짜 창으로만 확인. |
| 네이트온 | 로그인 때 `networkad.nate.com` 에서 `ad_login_popup.xml`(로그인 팝업)·`ad_login7.xml`(토스트)·`ad_polling7.xml`(정각 광고)을 `%LOCALAPPDATA%\SK Communications\NATEON5\Temp` 에 받아 띄운다. 받기·읽기에 실패하면 건너뛴다(`FAILED: InitAdLogin()` 등 문자열). | 30초마다 `NATEON*\Temp` 의 `ad_login_popup.xml`·`login7.xml`·`polling7.xml` 을 빈 XML + 읽기 전용으로 유지. 끄면 파일을 풀어 지운다. ⚠️ **파일 잠금만으로는 못 막는다**: 네이트온이 로그인(정각 광고는 1시간)마다 읽기 전용 파일도 새로 만들어 곧바로 띄운다(2026-12-21 집 PC 에 「네이트온 안내」 광고창이 뜸, 28초 뒤에야 잠금). **1.2.1: 로그인 팝업은 창을 닫는다** — `NateOnMain` 의 제목 「네이트온 안내」 + 웹 화면 자식 + 안쪽 비율 550:495(서버 `ad_login_popup.xml` 의 `rollingad.html` 크기)인 창만 `WM_CLOSE`, 비율이 다르면 기록만(진짜 안내 보호). 가짜 창으로 시험함, 실제 광고창은 미검증. 토스트(`login7.xml`)·정각 광고(`polling7.xml`)는 파일 잠금뿐이라 새어 나올 수 있다. |

| 카카오톡 (1.1.0) | 메인 창(`EVA_Window_Dblclk`, 직속 자식 `OnlineMainView_*`) 아래에 광고 세 겹: ① 메인 창이 소유한 제목 없는 `EVA_Window_Dblclk` 창 안의 `AdFit NAS Advertisement` 웹뷰(실제로 보이는 광고) ② 메인 창 직속의 제목 없는 `EVA_ChildWindow`(광고 자리) ③ `OnlineMainView_*`·`LockModeView_*` 가 광고 높이만큼 짧음. 창 크기가 바뀔 때마다 카카오톡이 ①②를 다시 깔고 ③을 줄인다. | ①② **숨기기만**(크기는 안 건드림), ③ 메인 창 아래 끝까지 늘림(8px 이내 차이는 무시). ①을 숨겨 두면 카카오톡이 창 크기를 바꿀 때도 ①을 다시 보이지 않고 목록을 스스로 끝까지 깐다(실측) → 대개 ③은 시작할 때 한 번뿐. 0.4초 타이머 + 카카오톡 pid 에 `SetWinEventHook`(SHOW·LOCATIONCHANGE는 메인 창·그 자식·소유 창만, 몰리면 한 번으로 합침; 사용자가 창을 끄는 동안(MOVESIZESTART~END)은 손대지 않고 놓을 때 한 번). **알려진 한계: 끄는 동안 목록 아래 광고 높이만큼 빈칸이 보인다**(광고 내용은 안 보임). 끄는 동안에도 늘려 봤으나 카카오톡이 WM_SIZE 마다 줄인 목록을 먼저 그려 빈칸은 그대로였고, 목록을 매 프레임 두 번 그려 다시 버벅였다(사용자 실사용 확인 후 되돌림). 시험 스크립트(SetWindowPos)로는 이 현상이 재현되지 않으니 끌기 관련 수정은 반드시 실제 마우스로 확인할 것. 없애려면 카카오톡 프로세스 안에 코드를 심어야 해서 하지 않는다. ⚠️ 1.1.0 첫 빌드는 ①을 매 이벤트마다 크기 0 으로 줄였다 → 카카오톡이 옮길 때마다 되돌리고 우리가 또 줄이는 다툼으로 **창 이동·크기 조절이 심하게 버벅였다**(사용자 제보, 같은 날 수정). 기존 KakaoTalkAdBlock(Go)은 드래그 중 광고가 잠깐 보였다(사용자 제보). 카카오톡은 관리자 권한으로 돌아 일반 권한으로는 창을 못 바꾼다. 실측(시험 스크립트로 크기 60번 바꾸기): 단계당 33ms — 차단기 없을 때 42ms 와 차이 없음, 광고 창 계속 숨김. |

## 맥판 (`mac/`) — 0.9.0 시험판, 미배포
2026-11-27 사용자 요청으로 시작. 맥에서 광고가 어떻게 뜨는지 아무도 직접 본 적이 없고(공개 자료도 거의 없음) 이 PC 에선 맥 앱을 못 돌리므로,
**팀원 맥에서 돌려 기록을 받아 오는 방식**으로 다듬는다. `main.swift` 하나, 메뉴 막대 앱, 권한은 「손쉬운 사용」.
빌드는 CI(`.github/workflows/adpopupblock-mac.yml`, `mac/**` 푸시 때 자동) → 아티팩트 zip. 로컬 맥이면 `bash adpopupblock/mac/build.sh`.
- 조사 기록(`~/Library/Logs/AdPopupBlock.log`): 대상 앱의 새 창마다 제목·크기·역할 개수·웹뷰(URL)·글자, 앱이 처음 보일 때 관련 폴더의 광고·설정으로 보이는 파일 이름.
  카카오톡·네이트온 창은 대화 내용이 남지 않게 단추·체크·링크 글자만 기록. 「자세히 기록」을 켜면 창 서버 목록(AX 에 안 잡히는 창)도.
- 막기(추측 포함): 모든 대상 — 1000px 미만 창의 「보지 않기」류 체크·단추·링크를 누르고 닫기 / 산돌구름 — 본창 아닌 웹뷰 창 닫기 /
  디자인210 — 관련 폴더에 `Conf.ini` 가 있고 `[POPUP]` 이 있으면 DATE 를 오늘로 / 네이트온 — 관련 폴더에 광고 XML 이 있으면 비우고 `uchg` 잠금 /
  카카오톡 — 목록 아래 광고는 남의 창 안쪽이라 AX 로 숨길 수 없어 기록만.
- 팀원 기록을 받으면 실제 창 모양에 맞춰 규칙을 고치고 1.1.0(윈도우와 같은 번호)으로 `docs/` 에 올린다.
