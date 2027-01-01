# Changelog

## J Harness 8.6.4

- 관리형 Codex에서 모델 목록의 첫 페이지를 요청할 때 일시적 과부하 응답을 받으면 100ms 뒤에 같은 요청을 한 번 더 보냅니다. 다음 페이지나 다른 오류에는 이 재시도를 적용하지 않습니다.
- 요청과 연결되지 않은 JSON `null`은 무시하고 원래 응답 기한을 지킵니다. 다음 페이지 커서가 문자열도 `null`도 아니면 해당 목록을 모델 선택에 사용하지 않습니다.
- 공식 v8.6.3에서 업데이트, 반복 실행, 중단 복구와 재적용을 지원합니다. 사용자 지침, 등록 프로필, 정책과 완료 이력을 보존합니다.

## J Harness 8.6.3

- 등록된 회사 Word 프로필의 표지와 본문을 보존하면서 역할별 가로 흐름도, 편집 가능한 도형·연결선과 쪽간 참조를 생성합니다. 숨김 기본 서식에서도 카드의 글자와 줄바꿈을 표시합니다.
- 관리형 Codex의 자동 Builder·Integrator·Reviewer 선택은 역할에 적합한 최저 비용 티어를 사용합니다. 선택 근거와 적용된 모델·추론 강도 근거를 기록하고, 설정한 실행 토큰 상한을 적용합니다.
- 공식 8.6.2에서 업데이트, 반복 실행, 중단 복구와 재적용을 지원합니다. 신규 설치의 자동 원복이 중단되면 개인 경로 없이 원복 단계와 진행 상태를 진단합니다.

## J Harness 8.6.2

- 관리형 CLI와 Orca에서 승인된 편집 범위를 적용하고, 범위 밖 제안과 미승인 편집을 저장 전에 차단합니다.
- 편집 범위가 좁아져도 등록된 조사 자료는 읽기 전용으로 전달합니다. 독립 검토는 실제 변경·삭제 근거와 대조합니다.
- 중단된 편집을 복구한 뒤 새 변경을 계획하고, 재전송 시 완료 기록을 중복 추가하지 않습니다.
- 공식 8.6.1 프로젝트의 업데이트와 중단 복구를 지원합니다.

## J Harness 8.6.1

- 회사 Word·PowerPoint 양식을 조회하고 확인된 사본을 사용하는 방법을 프로젝트 지침에 추가했다.
- 등록된 프로젝트·사용자 양식의 우선순위를 보존하면서 명시적으로 지정한 패키지 양식을 지원한다.
- 공식 8.6.0 프로젝트의 업데이트와 중단 복구를 지원한다.

## J Harness 8.4.7

- 등록된 Flutter Dart 소스와 검사 파일을 검색에 포함합니다.
- 하이픈 키와 클래스 직접 일치의 경로와 줄을 결과 개수 제한 전에 우선합니다.
- v8.4.6 정식판의 기존 색인, 작업 상태와 설정을 보존하며 업데이트 및 복구할 수 있습니다.

## J Harness 8.4.6

- 대형 프로젝트의 반복 `progress --lean`에서 경로와 파일 속성이 동일한 지문을 재사용합니다. 변경되거나 새로 생긴 파일은 본문을 확인합니다.
- 과거 검사와 최신 검사 상태를 구분하고, 연결된 항목이 오래되었으면 전체 `STALE` 판정을 유지합니다. `progress --full`, 필수 검사 및 완료는 본문을 확인합니다.
- v8.4.5 정식판의 작업 상태와 설정을 보존하며 업데이트 및 복구할 수 있습니다.

## J Harness 8.4.5

- 현행 소스에 문구가 직접 일치하거나 정확한 선언이 있을 때 결과 개수를 제한하기 전에 우선 정렬합니다.
- 일반 검색과 연속 재개 검색에서 실제 결과와 후보 안내에 현행 파일이 함께 표시됩니다. 정확한 경로, 보관 검색과 기존 결과 상한을 지원합니다.
- v8.4.4 정식판의 사용자 지침과 활성 작업을 보존하며 업데이트하고 중단 후 복구할 수 있습니다.

## J Harness 8.4.4

- 문구가 여러 현행 파일에 직접 일치할 때 보관본이 검색 결과를 차지하는 문제를 수정했습니다.
- 등록된 현행 경로가 직접 일치한 경우 보관 폴더의 검색을 미루고, 대용량 작업의 간략 조회에서 현재 본문 확인 여부를 공개합니다.
- Windows의 일시적 상태 저장 실패를 재시도합니다. 작업 상태와 검색·완료 이력의 저장 여부를 구분합니다.
- v8.4.3 정식판에서 관리 지침과 진행 중인 작업을 유지하며 업데이트하고 중단 후 복구할 수 있습니다. Windows에서 제외된 앱 폴더의 대소문자 표기가 바뀌어도 동일한 필수 검사를 이어갑니다.

## J Harness 8.4.3

- 진행할 일과 완료 기록을 분리했습니다. `todo log`에서 이전 작업의 최근 기록과 항목별 근거를 조회할 수 있습니다.
- 단일 프로젝트의 재개, 계획, 검증과 인계에서 `--lean`으로 반복 출력을 줄이고 필요한 경고와 다음 명령을 표시합니다.
- 필수 검사 실패와 범위 변경을 추적합니다. 승인 판단만 요청하거나 실패를 재현한 뒤 멈춰야 하는 경우를 구분합니다.
- 파일 검색, 코드 지도, 작업 범위 진단과 CLI 설치 경로 탐색을 개선했습니다.
- v8.4.2 정식판에서 진행 중인 작업과 폴더별 변경 감지 설정을 보존하며 업데이트하고 중단 후 복구할 수 있습니다.

## J Harness 8.4.2

- `workspace`에서 `excludeFromChanges`로 지정한 독립 폴더는 작업 시작·재개, 진행 확인, 범위 이탈 검사, 검증과 완료 시 변경 감지에서 제외됩니다. 파일을 이동하거나 삭제하지 않습니다.
- 등록된 프로젝트, 기본 작업 폴더, 링크와 잘못된 경로는 제외할 수 없습니다. 다른 위치의 동명 폴더와 이름이 비슷한 폴더는 계속 검사합니다.
- 파일 이동·참조나 검증 입력과 제외 목록이 겹치면 설정 검사에서 알립니다. 보류했던 작업을 다시 시작할 때도 현재 제외 목록을 확인합니다.
- v8.4.1에서 이미 존재하던 독립 앱의 파일을 업데이트 후 삭제로 오인하던 문제를 해결했습니다. 작업 도중 제외 목록이 바뀌었다면 전환을 멈춥니다.
- 검증된 v8.3.11-todo.1과 v8.4.2-workspace.1에서 사용자 지침과 진행 중인 작업을 보존하며 전환할 수 있습니다. 업데이트 도중 중단된 경우 복구 시점까지 사용자가 수정한 폴더 설정을 유지합니다.

[설정과 업데이트 안내](docs/releases/v8.4.2.md)

## J Harness 8.4.1

- 검사가 실패했거나 결과를 기록하기 전에 중단되면 같은 작업에서 해당 검사를 다시 통과해야 합니다. 다른 검사의 성공으로 이전 실패를 가릴 수 없습니다.
- 작업을 재개할 때 저장한 목표와 새 요청을 비교합니다. 비로그인 사용자의 관리자 접근처럼 위험이 커진 요청은 변경 전에 계획을 다시 검토합니다.
- `progress --full`에서 완료한 항목의 변경, 남은 필수 검사와 현재 요청에서 확인한 작업 분배 기록을 구분합니다.
- v8.4.0에서 업데이트할 때 작업과 검사 이력을 보존합니다. 검사 기록이 서로 맞지 않으면 전환 전에 중단합니다.

[설치와 업데이트 안내](docs/releases/v8.4.1.md)

## J Harness 8.4.0

- 새 세션과 재개 시 검색 누락, 도구 요구 조건, 검사 지연과 직전 실패 원인을 확인합니다.
- 현행 소스와 선언을 우선하고 대형 파일을 보완 검색합니다. 손상된 색인은 허용된 경로에서 재생성합니다.
- 반복 조회와 작업 시작의 중복 읽기를 줄이고 검증 이후의 변경을 대조합니다.
- 작업자 응답과 시작·종료 기록을 현재 요청에만 연결합니다. 이전 버전의 작업과 사용자 규칙을 보존합니다.

[설치와 업데이트 안내](docs/releases/v8.4.0.md)

## J Harness 8.3.11

- Todo를 시작하고 종료할 때 모델 배정 계획과 실제 분담 결과를 확인합니다.
- Codex 프로젝트 훅과 공식 신뢰 검토를 통해 지원 작업에서 누락 알림을 표시합니다.
- 대용량 파일의 SHA-256을 일정한 크기로 읽어 계산해 Todo 스냅샷을 작성합니다.

[설치와 업데이트 안내](docs/releases/v8.3.11.md)

## J Harness 8.3.10

- 작업을 시작할 때 Todo를 만듭니다. 계획, 진행 중 항목, 차단·보류 사유와 검증 근거가 프로젝트에 저장됩니다.
- 변경 범위를 기준으로 이탈을 확인합니다. 관련 Todo가 완료되고 실제 검증 근거가 있을 때 작업을 인도할 수 있습니다.
- 개발 중에 첫 설치한 프로젝트도 `resume`으로 현재 요청의 목표를 Todo로 등록합니다. 이전 버전에서 업데이트하면 진행 중인 작업 ID와 계획을 보존하고 같은 작업에서 Todo를 이어갑니다.

[설치와 업데이트 안내](docs/releases/v8.3.10.md)

## J Harness 8.3.9

- 이동형 프로젝트에서 로컬 문서·프레젠테이션 양식의 목록과 파일을 확인할 수 있습니다.
- 8.3.8 이동형 프로젝트의 업데이트와 중단 후 복구를 지원합니다.

[설치와 업데이트 안내](docs/releases/v8.3.9.md)

## J Harness 8.3.8

- 8.3.7 이동형 프로젝트의 업데이트와 중단 후 복구를 지원합니다.
- Windows에서 다운로드한 설치 파일이 잠시 사용 중이면 임시 파일 정리를 재시도합니다.

[설치와 업데이트 안내](docs/releases/v8.3.8.md)

## J Harness 8.3.7

- PowerShell 7에서 설치 CMD로 진입할 때 Windows PowerShell의 기본 관리·유틸리티 모듈을 불러옵니다.
- 공식 8.3.6 패키지의 프로젝트 업데이트와 중단 후 복구를 지원합니다.
- 이동형 도움말에서 `supervisor status` 사용법을 표시합니다.

[설치와 업데이트](docs/releases/v8.3.7.md)

## J Harness 8.3.6

- 함수 정의가 어느 파일에 있는지 묻는 요청에 코드맵 정책(P01)을 선택합니다.
- 정책 26개에 대해 라우팅, 짧은 지침, 원문 조회를 검사합니다. Windows 배포본에서는 코드와 관련 테스트를 찾는 경로, 검색 결과가 없는 경로, 검증과 교훈 기록, 업데이트·복구를 실행합니다.
- [정책 검증표](docs/verification/policy-coverage-v8.md)에 CLI별 지침 전달과 실행을 확인한 범위를 기록했습니다.

[설치와 업데이트](docs/releases/v8.3.6.md)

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
