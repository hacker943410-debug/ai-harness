# J Harness v8 정책 검증표

이 표는 Windows 이동형 배포의 `JHarness.cmd`와 번들 Node 진입점을 기준으로 합니다. Codex·Claude Code·AGY 모두 같은 로컬 런타임을 호출합니다. 아래의 정책별 통과는 클라이언트의 자동 판단이나 모델의 판단 품질까지 포함하지 않습니다.

각 행의 대표 요청은 작업 대상에서 `route`를 호출해 해당 정책 선택을 확인합니다. `policy read <ID>`로 짧은 지침을, `policy read <ID> --full`로 원문을 조회하고 두 응답의 원문 해시가 일치하는지 확인합니다. 실제 작업에서는 `begin` 뒤 `policy load`로 선택된 지침만 전달합니다. `progress`에는 선택, 지침 반환, 관찰된 명령이 별도로 기록됩니다. [라우팅·지침 테스트](../../core/tests/policy-routing.test.mjs)

| 정책 | 대표 요청 | 런타임에서 확인한 범위 |
| --- | --- | --- |
| P01 코드맵·심볼 탐색 | Find the implementation in a code map | `map find` · 정의 위치 반환 · 검색 결과 없음 |
| P02 멀티에이전트 위임 | Delegate part of the task to a sub-agent | 지침 제공 |
| P03 지침 라우팅 | Select the right policy routing rules | 지침 제공 |
| P04 변경 범위 | Check the change scope | 지침 제공 |
| P05 체크포인트·인수인계 | Record a checkpoint | 지침 제공 |
| P06 검증과 회귀 | Produce test evidence | `verify` · 테스트 종료 코드 0 · 0이 아닌 코드 |
| P07 모호한 요구사항 | Clarify the goal | 지침 제공 |
| P08 오류 재현과 교훈 | Identify the root cause | `learn` · 같은 명령의 실패 후 수정 통과 · 다른 명령의 통과 거부 |
| P09 초보자 안내 | Explain it to a beginner | 지침 제공 |
| P10 수용 기준 | Write acceptance criteria | 지침 제공 |
| P11 가정·불확실성 | Record assumptions | 지침 제공 |
| P12 디자인 기준 | Compare visual style options | 지침 제공 |
| P13 교훈 재사용 | Promote a verified lesson | `learn` · 검증 근거를 담은 교훈 기록 · 근거가 일치하지 않으면 거부 |
| P14 사용자 의도·동의 | Check user consent | 지침 제공 |
| P15 의존성과 외부 계약 | Check an external API dependency | 지침 제공 |
| P16 마이그레이션·복구 | Plan a rollback | `-Upgrade`, `-Action Recover` · 적용·복구 영수증 · 활성 작업 또는 충돌 차단 |
| P17 보안·권한 | Review permissions | 지침 제공 |
| P18 설계 결정 | Record a design decision | 지침 제공 |
| P19 하네스 감사 | Perform a harness audit | 지침 제공 |
| P20 로드맵 | Define a roadmap | 지침 제공 |
| P21 작업 추적 | Track the current task | 지침 제공 |
| P22 선행 조건 | Verify prerequisites before work | 지침 제공 |
| P23 범위 확장 방지 | Avoid scope creep | 지침 제공 |
| P24 진행 보고 | Produce a status report | 지침 제공 |
| P25 계획 이탈 | Resolve plan drift | 지침 제공 |
| P26 관련 구현·테스트 | Find existing code and tests | `map find` · 관련 테스트 경로 · 검색 결과가 없으면 테스트 위치 근거 생략 |

지침 제공 행은 정책별 선택과 조회를 검증합니다. 예를 들어 P02는 위임 계획을 안내하고, P17은 권한 경계를 점검하도록 안내합니다. 프로젝트 이동형 런타임은 P02에 대한 에이전트 호출 기록이나 P17에 대한 OS 강제 권한 증거를 생성하지 않습니다. P13의 실행 검사는 검증된 교훈 저장까지입니다. [런타임 정책 카탈로그](../../core/lib/policy-routing.mjs)

## 대표 작업과 회귀 검사

- **기존 앱 탐색**은 여러 앱을 등록한 작업 공간에서 모호한 요청을 차단하고, 대상 앱을 선택한 뒤 P01·P26을 전달합니다. 실제 코드와 테스트 위치, 검색 결과가 없는 경우의 근거를 검사합니다.
- **신규 제작**은 Windows에서 배포 ZIP을 설치한 뒤 소스·테스트를 작성하고 실패, 수정, 같은 테스트 통과, 교훈 저장, 완료까지 실행합니다. 다른 테스트의 통과만으로 교훈을 저장할 수 없음을 검사합니다.
- **업데이트·복구**는 설치기에서 이전 패키지를 업데이트하고 실제 영수증을 검사합니다. 활성 작업과 런처 충돌 차단, 활성화가 중단된 경우의 복구를 시험합니다.

[설치 ZIP 검증 스크립트](../../scripts/Test-JHarnessPortable.ps1) · [GitHub Actions 구성](../../.github/workflows/v8-project-portable.yml)

## CLI 실측 범위

Windows에서 8.3.5 배포본을 격리된 샘플 프로젝트에 설치하고, P01을 로드한 뒤 작은 카운터 함수의 소스와 관련 테스트를 찾는 요청을 사용했습니다.

| CLI | 지침 전달 | 명령 관측 |
| --- | --- | --- |
| Codex 0.171.0 | 실제 서비스 응답과 로컬 모의 서버 요청에 프로젝트 지침의 표식이 포함됐습니다. | 처음 두 세션에서 로컬 명령이 관찰되지 않았습니다. Windows `unelevated` 샌드박스와 번들 Node 진입점을 명시한 재시도에서 실제 서비스 세션이 두 명령을 실행해 종료 코드 0을 반환했습니다. P01 로드와 P01·P26 실행이 기록됐고, 최종 응답의 구현·테스트 경로도 확인했습니다. |
| Claude Code 2.1.273 | 서비스 세션이 만료돼 로컬 모의 서버로 전환했습니다. 연결한 프로젝트의 요청에 지침이 포함됐고, `CLAUDE.md`의 import를 연결하지 않은 대조군에는 포함되지 않았습니다. | 모의 서버가 요청한 도구 사용을 실제 Claude CLI가 수행했습니다. 별도 실행에서 P01 로드, P01 코드 위치 및 P26 테스트 위치 이벤트를 각각 확인했습니다. |
| AGY 1.5.20 | 실제 세션에서 CLI 도구로 P01 가이드를 반환한 기록을 확인했습니다. | P01 코드 위치, P26 관련 테스트 위치 이벤트를 확인했습니다. 최종 응답에 경로가 포함됐는지는 확인하지 못했습니다. |

공통 런타임에서는 26개 정책의 선택·요약·원문 조회와 실행 근거가 있는 정책 6개의 명령 경로를 검사합니다. CLI 실측은 위 표의 대표 요청 범위입니다.
