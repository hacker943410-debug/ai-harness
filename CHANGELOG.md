# Changelog

## 예정

### 정책 실행 범위와 릴리즈 회귀 검증

우선순위 높음. P01·P26의 설계 문서는 8.2.3에 있었고, 코드맵 명령은 8.3.0에 추가됐다. 8.3.0 이동형 패키지에는 정책 원문 26개가 있고, 기본 조회에서 짧은 지침을 제공하는 정책은 17개다. 정책 추천, 지침 조회, 실제 동작은 각각 확인한다.

- [ ] P01–P26의 검증 가능한 요구사항별로 Codex·Claude·AGY와 이동형 설치 범위, 라우팅 조건, 요약 경로, 구현·실행 경로와 증거를 연결한다. 안내만 제공하는 항목, 런타임에서 실행하는 항목, 미구현·미검증 항목을 명시한다.
- [ ] 기존 앱의 코드 탐색·수정, 신규 제작, 업데이트·복구 대표 요청으로 정책 선택과 실제 CLI 경로를 검증한다. P01·P26의 코드맵 조회와 관련 테스트 찾기를 우선 확인한다. 여러 앱이 있는 상위 작업 공간은 선택한 앱을 기준으로 작업 유형을 판별하는지 검증한다.
- [ ] 라우터가 선택한 정책의 짧은 지침 또는 명시적 원문 조회 경로를 검증한다. 지침 추천과 읽기, 도구 호출, 실제 결과의 증거를 나누고, 작업에 필요한 지침만 읽는다.
- [ ] 실행 지원으로 표기한 요구사항은 배포 ZIP의 일반 진입점에서 성공과 실패 사례를 모두 테스트한다. 정책 문서만 남기고 라우팅, 명령 또는 실행 연결을 끊으면 CI가 실패하도록 회귀 테스트를 추가한다. 출시 문서에는 검증 범위와 미구현 항목을 표시한다.

## J Harness 8.3.5

- Claude 지침이 가져오는 프로젝트 문서의 위치를 보존합니다. 직접 지정한 이동 경로가 import와 충돌하면 계획에서 해당 파일을 표시합니다.
- 배지, 재설정, 업데이트가 LF와 Windows CRLF를 같은 기준으로 판정합니다. 실제 관리 지침이 달라지면 검토를 요청합니다.
- 배포 ZIP을 푼 위치에서 설치 파일을 보존하고 프로젝트의 테스트·인도를 완료할 수 있습니다.

[설치와 업데이트](docs/releases/v8.3.5.md)

## J Harness 8.3.4

- 설치·업데이트 완료 결과와 `doctor`가 Codex·Claude Code·AGY의 로컬 지침 연결을 자동 점검합니다. CLI 실행 파일, 지침 경로, 판정의 근거와 필요한 조치를 표시합니다.
- `quickstart`에서 세 CLI의 상태를 확인할 수 있습니다. Claude의 프로젝트·로컬 import와 Codex의 우선 지침을 인식하며, 폴더 정리가 이 지침 파일을 이동하지 않도록 수정했습니다.

[설치와 업데이트](docs/releases/v8.3.4.md)

## J Harness 8.3.3

- 기본 검증 범위에 프로젝트 데이터를 포함하고 루트 `dist/` 빌드 출력을 제외합니다. 명시한 검증 범위가 우선합니다.
- 하네스 점검·적용 요청의 대상 선택과 작업 분류를 통합했습니다. 현재 버전만 확인하는 요청을 점검으로 안내합니다.
- 코드맵은 직접 import한 테스트와 대응하는 폴더를 확인합니다. 복수 후보는 따로 표시하며 C/C++ 소스도 조회합니다.
- 자동 이동할 Markdown의 상대 링크를 재배치하고 복잡한 링크는 검토 대상으로 표시합니다.
- `progress`는 현재 작업의 최근 이벤트를 표시합니다. 전체 기록은 `progress --history`로 조회합니다.

[설치와 업데이트](docs/releases/v8.3.3.md)

## J Harness 8.3.2

- `learn`은 같은 작업에서 동일한 검사 명령과 검증 범위의 실패와 통과를 연결합니다. 별개 검사만 통과하면 교훈 저장을 차단합니다.
- 이전 교훈 원본을 보존하고 조회 결과에 근거 상태를 표시합니다. 저장한 새 교훈에는 실패와 통과 기록의 식별자를 남깁니다.
- Windows 배포본 회귀 검사에서 다른 검사로 저장이 거부되는 경우, 원래 검사를 고쳐 저장하는 경우와 이전 기록 보존을 검증합니다.

[8.3.2 설치·업데이트 안내](docs/releases/v8.3.2.md)

## J Harness 8.3.1

- P01–P26의 요청별 선택 조건과 짧은 지침을 제공하고, 작업 공간의 대상 앱과 유효 작업 모드를 반환합니다.
- 정책 선택, 지침 반환, 실제 코드맵·테스트 명령 실행을 구분해 작업 기록에서 확인할 수 있습니다. 업데이트·복구 영수증에도 P16 실행 근거를 남깁니다.
- 정책 카탈로그와 원문, 요약, 설치 CLI의 연결을 확인하는 회귀 테스트를 추가했습니다.

## J Harness 8.3.0

- 프로젝트 배치 계획, 검사, 적용과 복구를 추가했습니다. 기존 프로젝트 설치와 업그레이드에서 이동 계획을 검증합니다.
- 프로젝트 구조 및 문서 배치 스킬과 관련 코드의 경로 및 줄을 찾는 로컬 코드맵을 추가했습니다.

[8.3.0 설치·업데이트 안내](docs/releases/v8.3.0.md)

## J Harness 8.2.3

- 대화 차례마다 첫 안내나 응답에 버전 표시를 한 번 출력하도록 프로젝트 지침을 추가했습니다. 초기 `badge` 확인 결과와 지침 로드 상태를 구분하고, 고정 출력 형식은 보존합니다.
- 8.2.2 프로젝트의 업데이트와 중단 후 복구를 지원합니다.

[8.2.3 설치·업데이트 안내와 검증 범위](docs/releases/v8.2.3.md)

## J Harness 8.2.2

- `environment inspect`와 `environment plan`이 프로젝트에 저장한 AI CLI를 기본으로 점검합니다. `--client`는 해당 명령에만 적용됩니다.
- GitHub 설치기에서 기존 프로젝트에 대한 업데이트 계획, 적용, 복구를 지원합니다. `8.2.1`에서의 전환을 추가하고, ZIP 안의 안내서에 Windows PowerShell에서 바로 실행할 수 있는 업데이트·복구 명령을 적었습니다.

[8.2.2 설치·업데이트 안내와 검증 범위](docs/releases/v8.2.2.md)

## J Harness 8.2.1

- 새 설치 후 첫 `quickstart`에서 Codex, Claude Code, AGY 중 사용할 CLI를 고릅니다. 선택은 프로젝트에 저장하고, 이후에는 해당 CLI의 설정 및 첫 요청을 안내합니다.
- 공개 Alpha 3, 검증한 8.1.0과 8.2.0 이동형 배포본에 대해 프로젝트 업데이트와 중단 후 복구를 지원합니다.

## J Harness 8.2.0

- Claude Code의 프로젝트 지침 연결을 추가하고, `doctor`에서 공통 지침과 CLI별 지침 상태를 보고합니다.
- 번들 Node를 22.23.5로 보안 업데이트했습니다. 이동형 안내서 무결성 검사, 런처의 Node 시작 환경 격리, 검증 로그의 민감한 값 마스킹을 보강했습니다.

## J Harness 8.1.0

- 선택한 CLI 하나로 환경 점검, 첫 기능 구현, 실제 테스트와 초보자용 인계까지 진행하는 이동형 흐름을 추가했습니다.
- Alpha 3에서의 업데이트·복구, 작업별 실행 기록, 변경 후 이전 검증 결과 무효화, Windows 경로와 명령 인수 처리를 보강했습니다.

## J Harness 8.0.0-alpha.3

- Windows 프로젝트 이동형 배포를 기본 설치로 제공했습니다. 버전과 ZIP 해시를 고정하고, 프로젝트에 런타임과 지침을 설치했습니다.

[버전별 변경 배경, 사용법과 검증 범위](docs/releases/v8.2.1.md)

## 7.0.0 — 2026-10-13

- First-party official Roblox Studio Agent Plugin discovery, safe Codex MCP doctor and Studio session evidence consistency gate.
- Rojo/Rokit/Luau template, opt-in static build/lint checks, Roblox capability permission model, PROJECT ETERNAL game requirements.
- Expand installation and CLI operations manual, live test evidence consistency gate (strictly untrusted), negative tests and full Windows/Linux plus v6.2 regression coverage.
- Consolidate all six branch histories and port separate-client Skill integrity tracking into the current transactional installer without removing Force protection or rollback.
- Preserve v6.2 token/guard/verification architecture and all 26 policies. Actual local Studio read/edit/play/console/screenshots, source reconciliation, restoration and a two-client StudioTestService run were observed; the user reviewed original private evidence.
- Synchronize 7.0.0 identity and add Windows/Linux verification plus operator-review/runtime-hash publication gates. Tags remain immutable. PROJECT ETERNAL gameplay and production DataStore behavior remain outside the tested starter scope.

## 6.2.0 — release candidate (final CI validation required)

- Wire existing Jev decision executor to opt-in project Shadow activation, safe Vercel Gateway live canary, guarded Codex execution and typed offline regression tests.
- Keep global Jev disabled by default; preserve fallback, explicit consent and synthetic-only provider state.
- Update Jev HTTP call to Vercel documented `/v1/evaluate` contract; provider live testing still required.
- Include previously staged v6.1 changes; no release version bump until Codex verifies.

## 6.0.0

- Add executable sixteen-phase lifecycle and evidence, acceptance, review, release and production gates.
- Add four project modes, independent development state, beginner guidance, decision/risk profiles and delta-first maintenance.
- Add self-contained install/adoption/update route, source manifest/version agreement, read-only plans, immutable source pins, transactional project checkpoint/freeze/rollback/audit/backfill/resume.
- Preserve 26 policies, existing machine runtime/client installers, dashboard Skill and disabled-by-default Jev advisor.
- Add token/model/reasoning profiles, compaction actions, bounded role packets, benchmark cases and evidence/traceability.
- Validation and measured benchmark are linked from harness/build-log.md; unsupported real production/model/novice outcomes remain explicit limitations.

## 5.1.0

See CLI_PATCH_NOTES_V5_1.md and historical PATCH_NOTES.md for native Skill integrity and safe source update fixes.
