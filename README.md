# J Harness — Windows v8.6.1 / policy provenance v7.0.0

**기본 설치는 [v8.6.1 Windows 이동형 배포](https://github.com/hacker943410-debug/ai-harness/releases/tag/v8.6.1)입니다.** [설치·업데이트 안내](docs/releases/v8.6.1.md). 실제 Core는 `8.6.1`, 이동형 어댑터는 `1.0.0`입니다. 제품 버전은 `J_HARNESS_VERSION`에서 확인하고, `HARNESS_VERSION`은 26개 공통 정책의 출처 버전 `7.0.0`을 유지합니다.

로컬 v8.6.2 후보는 [격리된 시험 프로젝트에서 검토](docs/releases/v8.6.2-candidate.md)할 수 있습니다.

새 PC에는 Windows x64와 PowerShell 5.1 이상이 필요합니다. ZIP에 Node 22.23.5와 Core·정책·Skills가 들어 있어 시스템 Node·Git·글로벌 프로필 없이 설치할 수 있습니다. 다운로드 후 하네스의 로컬 실행에는 네트워크가 필요하지 않습니다. 모델 서비스·문서 도구에는 각 도구의 이용 조건이 적용됩니다.

```powershell
$u = 'https://raw.githubusercontent.com/hacker943410-debug/ai-harness/v8.6.1/scripts/Install-JHarnessFromGitHub.ps1'
Invoke-WebRequest -UseBasicParsing -Uri $u -OutFile .\JHarness-Install.ps1
if ((Get-FileHash -Algorithm SHA256 -LiteralPath .\JHarness-Install.ps1).Hash -ne '134500805b915186f58973861f11362a65be0d4e5909c798f5d926f677b6fe8f') {
    throw 'Installer SHA-256 mismatch'
}
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\JHarness-Install.ps1 -Action Plan -ProjectPath 'C:\Projects\MyProject'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\JHarness-Install.ps1 -Action Install -ApproveInstall -ProjectPath 'C:\Projects\MyProject'
```

인수를 생략하면 설치 계획을 확인합니다. 기존 공식 v8.6.0 프로젝트는 같은 설치기에 `-Action Plan -Upgrade -ProjectPath`로 경로를 전달해 업데이트 계획을 확인하세요. 적용과 복구 명령은 [설치와 업데이트 안내](docs/releases/v8.6.1.md#설치와-업데이트)에 있습니다. 설치기는 `v8.6.1` ZIP의 고정 SHA-256을 확인합니다.

프로젝트의 `.agents/j-harness`에 실행 파일을 두고 루트 `JHarness.cmd status`로 `READY_LOCAL`을 확인합니다. 기존 사용자 지침·인증·PATH와 프로젝트 기록을 보존합니다. 기존 관리 지침이나 바인딩이 충돌하면 강제 덮어쓰기 없이 검토해야 합니다. Alpha2의 프로필 설치가 명시적으로 필요한 경우에만 `-Mode Profile`을 사용하며 [기존 안내](docs/releases/v8.0.0-alpha.2.md)를 따릅니다. v7·Alpha2 태그와 첨부파일은 불변으로 보존합니다.

`READY_LOCAL`은 로컬 런타임 준비 상태입니다. 발행자 서명·OS 보안 강제·실제 모델 행동·다른 물리 PC·운영 배포를 증명하지 않습니다. 실제 명령 결과와 배포 검증 기록은 릴리스 자료로 제공합니다.

## AI 채팅에서 첫 설치

Orca의 프로젝트 Codex Chat에서 **“이 프로젝트에 [공식 J Harness v8.6.1](https://github.com/hacker943410-debug/ai-harness/releases/tag/v8.6.1)을 설치하고 Orca에서 쓸 수 있게 해 줘. 설치할 위치와 변경 범위를 먼저 보여 줘.”**라고 요청하세요. 설치와 Orca의 파일·검사 범위는 각각 승인합니다. [한국어 첫 설치 안내](docs/core/FIRST_INSTALL_KO.md)

직접 설치하려면 Windows ZIP을 풀고 **Orca-Setup.exe**를 여세요. 기존 자동화에서는 아래 명령과 업데이트·복구 절차도 사용할 수 있습니다.

## 8.6.1 변경 사항

회사 형식으로 문서를 작성할 때 등록된 Word·PowerPoint 양식을 조회합니다. 프로젝트나 사용자에 등록한 양식과 지침을 확인하고 사본에 작업할 수 있습니다. 공식 8.6.0 프로젝트에서 업데이트할 때 기존 양식과 작업 기록을 보존합니다. [변경 사항과 사용법](docs/releases/v8.6.1.md)

## 8.4.7 변경 사항

등록된 Flutter Dart 소스의 클래스 선언과 하이픈 키가 일반 검색 및 재개 검색에 표시됩니다. 대응 테스트, 변경 사항과 보관 경로를 확인할 수 있습니다. [설치와 업데이트 안내](docs/releases/v8.4.7.md)에서 확인하세요.

## 8.4.6 변경 사항

대형 프로젝트에서 `progress --lean`을 반복할 때 바뀌지 않은 파일의 지문을 재사용합니다. 범위 이탈, 오래된 검증, 필수 검사와 완료의 전체 검증을 유지합니다. [설치와 업데이트 안내](docs/releases/v8.4.6.md)에서 확인하세요.

## 8.4.5 변경 사항

문구와 직접 일치하는 현행 소스가 일반 문서에 밀리지 않도록 검색 결과의 순위를 수정했습니다. 일반 검색과 재개 검색에서 같은 우선순위를 적용합니다. [설치와 업데이트 안내](docs/releases/v8.4.5.md)에서 확인하세요.

## 8.4.4 변경 사항

검색에서 현행 파일과 관련 검사를 먼저 찾고, 수정 대상이 모호하면 확인할 이유와 경로를 알려 줍니다. 대용량 작업의 간략 조회와 Windows 작업 기록 저장을 개선했습니다. [설치·업데이트와 변경 사항](docs/releases/v8.4.4.md)에서 확인하세요.

## 8.4.3 변경 사항

한 프로젝트에서 세션을 다시 열면 기존 목표와 필요한 검사를 이어갈 수 있습니다. `todo list`는 현재 할 일을, `todo log`는 과거 완료 기록을 보여줍니다. `progress --lean`으로 다음 행동을 확인하고 세부 근거가 필요할 때 `progress --full`을 사용하세요. [한 프로젝트에서 작업 이어가기](docs/releases/v8.4.3.md)에서 설치와 사용 방법을 확인하세요.

## 8.4.2 변경 사항

같은 작업 공간에 보관하는 독립 앱의 로그나 녹화 파일이 바뀌어도 작업을 다시 검증할 필요가 없도록 [폴더별 변경 감지 설정](docs/releases/v8.4.2.md)을 추가했습니다. 제외할 폴더는 작업 공간마다 직접 지정합니다. 설정이 없으면 기존대로 검사합니다.

## 8.4.1 변경 사항

- 검사가 실패했거나 결과를 기록하기 전에 중단되면 같은 작업에서 해당 검사를 다시 통과해야 합니다. 다른 검사의 성공으로 이전 실패를 가릴 수 없습니다.
- 작업을 재개할 때 저장한 목표와 새 요청을 비교합니다. 비로그인 사용자의 관리자 접근처럼 위험이 커진 요청은 변경 전에 계획을 다시 검토합니다.
- `progress --full`에서 완료한 항목의 변경, 남은 필수 검사와 현재 요청에서 확인한 작업 분배 기록을 구분합니다.
- v8.4.0에서 업데이트할 때 작업과 검사 이력을 보존합니다. 검사 기록이 서로 맞지 않으면 전환 전에 중단합니다.

[필수 검사와 요청 변경](core/portable/PORTABLE.md#필수-검사와-요청-변경) · [작업 분배 확인](core/portable/PORTABLE.md#작업-분배-확인)

## 8.4.0 변경 사항

작업 시작과 재개 시 검색 색인의 누락, 검사 지연, 개발 도구와 승인 기준의 차이를 먼저 알려 줍니다. 코드맵은 현행 소스와 실제 선언을 우선하고, 손상된 색인을 다시 만듭니다. 반복 조회의 중복 읽기를 줄이고 이번 요청의 작업 분배 결과를 구분합니다. [사전 진단 설정](core/portable/PORTABLE.md#첫-수정-전에-확인하는-항목) · [작업 분배 안내](core/portable/PORTABLE.md#작업-분배-확인)

## 주요 기능

설치 후 `.\JHarness.cmd quickstart`에서 사용할 AI CLI를 하나 고릅니다. `structure plan`으로 프로젝트 배치를 확인하고, `map find`로 기능과 관련된 코드와 테스트를 찾습니다. 기존 프로젝트를 업데이트할 때는 런타임과 승인한 파일 배치를 함께 적용합니다. 하네스는 26개 정책의 짧은 지침을 제공하고 실제 명령 기록을 표시합니다. 오류에서 배운 교훈은 같은 작업의 동일한 검사가 실패한 뒤 통과했을 때 저장합니다. [정책별 검증](docs/verification/policy-coverage-v8.md) · [Alpha 3부터의 변경 이력](CHANGELOG.md)

일반 배포 검증은 새 설치, 환경 안내, 첫 프로젝트의 실제 실행·테스트, 기존 프로젝트 보존, 업데이트와 복구를 확인합니다. 새 CLI 세션과 다른 PC의 동작은 해당 환경에서 확인합니다. Windows Supervisor 서비스와 보호된 감사 저장소는 별도 실험이며 이동형 설치 및 일반 배포의 선행 조건에서 제외합니다.

---

## 명시적으로 요청한 기존 정책 소스·운영 안내

아래 v7 및 `install.ps1` 절차는 기존 정책 소스·머신 런타임·CLI 연결 계약의 참고 문서입니다. 일반적인 J Harness 설치·업데이트 요청에는 위 v8 제품 경로를 우선 적용합니다. 정책 소스 자체를 요청한 경우에만 이 경로를 선택하며, 아래 버전을 최신 제품 버전으로 해석하지 않습니다.

A beginner-guided development harness with executable phase gates and safe, version-pinned project installation, adoption and updates.

**v7.0 Roblox Studio (opt-in):** [릴리즈 변경 사항](docs/v7_0/RELEASE_NOTES_v7.0.0.md), [실기 검증 요약](docs/v7_0/LIVE_VERIFICATION_SUMMARY.md), [상세 설치·운영 가이드](docs/v7_0/INSTALLATION_AND_OPERATIONS.md), [검증 매트릭스](docs/v7_0/VERIFICATION_MATRIX.md)를 참고하세요. For Codex and Roblox Studio MCP onboarding use [Roblox MCP setup](docs/v7_0/ROBLOX_MCP_SETUP.md) and [architecture / validation](docs/v7_0/ROBLOX_CAPABILITY_ARCHITECTURE.md). Doctor registration checks remain separate from actual Studio connectivity. PROJECT ETERNAL-specific design remains a [reference profile](docs/v7_0/PROJECT_ETERNAL_REQUIREMENTS.md).

**CLI로 저장소에 처음 접속한다면:** [CLI 접속·브랜치 선택·Codex 검증·Jev·병합 전 점검 상세 가이드](docs/v6_2/CLI_ACCESS_AND_OPERATIONS_GUIDE.md)를 먼저 확인하세요. 이전 v6.2 개발 시점의 CLI 운영 가이드로, 최신 설치 및 선택한 CLI의 정책 연결에는 아래의 v7.0 호환성 안내를 우선 적용하세요.

**Model-neutral Harness, choose ONE CLI:** [optional Codex / Claude / AGY policy compatibility](docs/v7_0/CLI_TRIAD_COMPATIBILITY.md). No need to install or subscribe to all three. Codex and AGY use `AGENTS.md`; Claude uses `CLAUDE.md`. When needed, opt in to one: `--clients agy` / `--clients codex` / `--clients claude`; multiple CLI targets are optional. Gemini CLI is legacy-only for this workflow. Same canonical policies, but real instruction uptake and executable guard enforcement remain distinct; no automatic installation, subscription or model switching.

Use one request in any connected project:

- New: “AI Harness v7.0.0 기준으로 이 프로젝트를 시작해줘.”
- Existing: “이 프로젝트에 AI Harness v7.0.0을 적용해줘.”
- Update: “이 프로젝트의 AI Harness를 v7.0.0으로 업데이트해줘.”
- Active development: “현재 개발 상태를 보존하면서 AI Harness를 v7.0.0으로 업데이트해줘.” The ordinary update request applies the same preservation procedure.

Version 7.0.0 retains the v6 lifecycle, project-preserving migrations, guards and 26 policies, integrates all six branch histories and adds an opt-in Roblox capability tested in a backed-up local Studio Place. Publication requires final-head CI and the operator review record; `v7.0.0` must identify the resulting main merge commit. The existing `v6.2.0` tag remains immutable. Jev live provider behavior and normal interactive Codex enforcement remain separately scoped checks.

The agent reads [PROJECT_INIT.md](PROJECT_INIT.md), diagnoses the project, runs the intent router, records Inventory → Gap Analysis → file migration plan, checkpoints and freezes active work, preserves local rules, validates, runs regression, audits critical gate backfill, records benchmark and resumes. Unsafe active deployment, DB transformation or incident work defers the update. Beginner Mode is ON unless explicitly changed; it survives migration. Existing code is not retroactively refactored.

Runtime (Node 22+, already used by the v5 harness; no new packages):

```powershell
node scripts/harness-v6.mjs diagnose --project C:/your/project
node scripts/harness-v6.mjs route --project C:/your/project --request 'AI Harness v7.0.0으로 업데이트해줘.'
node scripts/harness-v6.mjs plan --project C:/your/project --request 'AI Harness v7.0.0으로 업데이트해줘.' --out C:/your/project/.ai/v7-plan.json
node scripts/harness-v6.mjs apply --plan C:/your/project/.ai/v7-plan.json
node scripts/harness-v6.mjs verify --project C:/your/project
node scripts/harness-v6.mjs rollback --project C:/your/project
```

The agent performs these commands; beginners need only express their goal and resolve material choices. Existing projects require discovered build/test/critical regression commands as explicit argv configuration (or justified nonapplicability). `plan` is read-only; discovered commands are not automatically trusted. The project binding references a verified immutable global release snapshot, so upgrading a shared source cannot silently change active project rules. A custom managed block or modified bridge creates a conflict instead of being overwritten. Unmanaged instructions, custom Skills, decisions and product files remain intact.

Read [Update Protocol](harness/update/UPDATE_PROTOCOL.md), [Migration Notes](MIGRATION_NOTES.md), [Traceability](docs/v6/REQUIREMENTS_TRACEABILITY.md) and [Benchmark](harness/benchmark/README.md). Exact measurements and limits are in `harness/benchmark/results/`; deterministic fixtures are not claims about real novice completion or production deployment.

Validate source:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/Test-HarnessRepo.ps1 -Json
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/Test-HarnessRelease.ps1
node scripts/test-jev-scenarios.mjs
node scripts/validate-harness-v6.mjs
node scripts/test-harness-v6.mjs
node scripts/benchmark-harness-v6.mjs --baseline-root C:/your/v5-checkout
```

Existing machine runtime installers, credential boundaries, 26 JIT policies, dashboard Skill and optional Jev shadow fallback continue below. Machine installation/authentication is separate from project migration.

---

# AI Harness — 사용자 설치·운영 설명서

Version: 7.0.0 (Canonical Source: `HARNESS_VERSION`; Manifest / POLICY_INDEX와 일치)
구성: 26개 전문 정책 + CORE + ROUTER + POLICY_INDEX + PROJECT_INIT + HARNESS_DOCTOR
      + 공용 런타임 / 클라이언트 계약 / 스키마 / 설치·진단 스크립트
대상: Claude Code, Codex CLI, Antigravity(AGY) 및 유사한 파일 기반 Coding Agent

아래의 기존 운영 설명은 머신 Runtime·인증·Skill 절차를 보존한다. 프로젝트 초기화·상태 파일·업데이트는 위의 v6 실행 경로와 `PROJECT_INIT.md`가 정본이며, 과거 수동 템플릿으로 다시 초기화하지 않는다.

정본은 **GitHub 저장소**다. Google Drive 는 정본이 아니라 **불변 스냅샷**이다.

---

## 기존 정책 소스 받기 — 명시적 선택

```powershell
irm https://raw.githubusercontent.com/hacker943410-debug/ai-harness/main/install.ps1 | iex
```

이 명령은 명시적으로 선택한 기존 정책 소스 경로입니다. v8 제품 설치·업데이트 명령은 문서 상단을 따릅니다.

| | |
|---|---|
| 하는 일 | 사전 조건 확인 → 경로 검증 → GitHub `main` 정본으로 clone/갱신 → 비밀값 가드 → 저장소 검사 |
| 하지 않는 일 | 도구 루트를 만들지 않는다. MCP 를 설치·등록·인증하지 않는다. 프로젝트를 건드리지 않는다 |
| 필요한 것 | Windows 10/11 · PowerShell 5.1+ · git · Node 22+ |
| 기본 위치 | `%LOCALAPPDATA%\AI-Harness` (`-Path` 로 바꿀 수 있다) |

위치를 바꾸려면 환경변수를 먼저 준다 (`irm | iex` 는 인자를 못 넘긴다).

```powershell
$env:AI_HARNESS_PATH = 'C:\dev\ai-harness'
irm https://raw.githubusercontent.com/hacker943410-debug/ai-harness/main/install.ps1 | iex
```

> 실행 전에 내용을 보고 싶으면 위 URL 을 브라우저로 열면 된다.
> **받은 것을 실행하기 전에 읽을 수 있어야 한다** — 이 방식을 쓰는 이유다.
> 이미 고쳐 둔 클론이 있으면 건드리지 않고 멈춘다.

받은 다음은 목적에 따라 갈린다. **입구가 두 개다.**

```
기존 정책 소스·머신 계약을 선택한다 →  install.ps1  (Layer A 클론 + Layer B 도구 루트)
                                      PC 당 한 번. §15 · workflows/HARNESS_INSTALL.md

프로젝트를 하네스에 연결한다      →  PROJECT_INIT.md  또는  /harness-init
                                      프로젝트마다 한 번. .ai/ 만 생긴다. §4
```

**이 기존 공유 소스 방식에서는 Layer A를 프로젝트마다 두지 않습니다.** v8 이동형 배포는 프로젝트별로 검증된 Core와 26개 정책을 함께 둡니다.

무슨 도구를 쓸지 모르겠으면 설치 에스코트가 하나씩 설명하고 물어본다 (§22).

```powershell
.\scripts\Invoke-HarnessEscort.ps1 -SavePlan .\escort.json
```

Claude Code 사용자는 플러그인이 더 짧다 (§23).

```text
/plugin marketplace add hacker943410-debug/ai-harness
/plugin install ai-harness@ai-harness
```

---

## 0. 3계층 — 이 저장소가 무엇이고 무엇이 아닌가

무엇을 / 어디에 / 어떤 ID를 **절대 한 곳에 섞지 않는다.**
같은 사실을 세 군데에 적으면 언젠가 서로 달라지고, 그때 어느 쪽이 맞는지 판정할 방법이 없다.

| 계층 | 위치 | 담는 것 | git |
|---|---|---|---|
| **A 하네스** | 이 저장소 (`C:\AI-Harness` 등) | 정책·카탈로그·**레시피**(무엇을, 어떤 버전으로) | ✅ |
| **B 머신** | `%LOCALAPPDATA%\AI-Tools` | **실체**(어디에 설치, 누구로 인증), 토큰, 저널 | ❌ |
| **C 프로젝트** | `<프로젝트>\.ai` | capability ID·참조, v6 바인딩·안전한 작업 상태·Evidence (비밀값 제외) | ✅ |

따라서:

- 이 저장소에 **설치 경로·토큰·머신 상태를 적지 않는다.** 적는 순간 다른 PC 에서 깨진다
- 프로젝트 `.ai/` 에 **실제 비밀값을 적지 않는다.** 이름(참조)만 적는다
- Layer B 의 `runtimes.json` / `clients.json` / `tools-root.id` 는 **커밋 대상이 아니다.**
  `.githooks/pre-commit` 이 경로 이름으로 차단한다

**확장은 코드가 아니라 데이터다.** 새 정책·MCP·런타임·클라이언트·플러그인을 추가할 때
스크립트를 고쳐야 한다면 그것은 설계 실패로 간주한다. 선언 파일 1개 추가 + 스키마 검증 통과로 끝나야 한다.

**상태는 주장하지 않고 증명한다.** `installed ≠ registered ≠ authenticated ≠ verified`.
실제 API 를 한 번 호출한 증거가 있는 것만 `verified` 로 인정한다.

---

## 1. 이 파일은 누가 읽는가?

`README.md`는 **사람이 읽는 설명서**다.

일반 작업 때 AI에게 매번 읽힐 필요가 없다.

새 프로젝트를 AI가 자동으로 세팅하게 할 때는 `README.md`가 아니라:

```text
PROJECT_INIT.md
```

를 딱 한 번 읽히면 된다.

공식 초기화 파일명은 항상 `PROJECT_INIT.md`다. `BOOTSTRAP.md`를 설치나 Runtime의 공식 이름으로 사용하지 않는다. 기존 파일이 있다면 사용 여부를 확인한 뒤 Migration하며 임의 삭제하지 않는다.

---

## 2. 각 파일의 역할

```text
ai-harness/                          ← Layer A. 이 저장소가 전부다
├─ README.md                         사람이 읽는 설치/운영 설명서 (AI 는 읽지 않는다)
├─ PROJECT_INIT.md                   새 프로젝트에서 AI 에게 최초 1회 읽히는 초기화 지침
├─ CORE.md                           모든 작업의 최소 공통 원칙          ← Runtime 상시
├─ ROUTER.md                         필요한 정책을 JIT 로 고르는 Router  ← Runtime 상시
├─ POLICY_INDEX.yaml                 26개 정책의 ID·목적·Trigger·Bundle  ← Runtime 상시
│                                    harness_version 의 Canonical Source
├─ HARNESS_DOCTOR.md                 요청 시 읽는 Read-only 진단 계약 (P27 아님)
├─ PATCH_NOTES.md                    Version별 변경·설계 결정·검증 기록
│
├─ policies/                         26개 전문 정책 — 전체 preload 금지, JIT 로만
│  ├─ 01_....md  …  26_....md
├─ skills/                           하네스 번들 Agent Skills — 역시 JIT
│  └─ dashboard-builder/             Excel/Data → KPI/Chart → Web Dashboard
│     ├─ SKILL.md
│     ├─ references/
│     ├─ templates/
│     └─ scripts/
│
├─ catalogs/                         필요할 때 검색하는 Metadata
│  ├─ mcp-catalog.json
│  ├─ skill-catalog.json
│  ├─ escort-glossary.json           설치 에스코트가 쓰는 '쉬운 말' 사전
│  └─ escort-profiles.json           "뭘 하려고 하는지" → 추천 세트
│
├─ runtimes/                         공용 런타임 "레시피" — 무엇을 어떤 버전으로
│  ├─ google-workspace.runtime.json     설치 위치는 담지 않는다 (그건 Layer B)
│  └─ _TEMPLATE.runtime.json
│
├─ settings/clients/                 AI 클라이언트별 등록 방식·제약 선언
│  └─ claude / codex / agy .client.json
│
├─ schemas/                          기계가 읽는 계약. Test-HarnessRepo 가 매번 검증한다
│  └─ runtime-manifest / runtime-index / client-descriptor / client-index /
│     change-plan / capability-lock
│
├─ scripts/                          진단·설치·등록·인증·검증
│  └─ 적용하는 스크립트는 Install-Harness.ps1 하나뿐이다 (§21)
│     Invoke-HarnessEscort.ps1 은 설치 에스코트 (§22)
│
├─ workflows/                        절차서 — 필요할 때만 읽는다
│  ├─ HARNESS_INSTALL.md             PC 환경별 최초 설치
│  ├─ ESCORT.md                      설치 에스코트 — 도구를 설명받고 직접 고르기
│  ├─ SHARED_RUNTIME.md              런타임 수명주기 install→auth→verify→sync→restart
│  ├─ CAPABILITY_ACQUISITION.md      Capability 가 부족할 때의 획득 절차
│  ├─ DECISION_ENGINE.md             선택형 Jev 판단 계층의 계약·Fallback·단계 도입
│  └─ GOOGLE_WORKSPACE_*.md          Google 연결·권한 절차
│
├─ proposals/                        v3 설계 근거와 인수인계
│  ├─ HANDOFF.md                     이어서 작업할 때 가장 먼저 읽는 문서
│  └─ HARNESS_V3_PROPOSAL.md
│
├─ .claude-plugin/marketplace.json   (선택) Claude Code 플러그인 마켓플레이스 진입점
├─ plugins/ai-harness/               (선택) Claude Code 전용 편의 계층 — §23
└─ .githooks/pre-commit              비밀값·머신 상태 커밋 차단
```

핵심:

- `README.md` → 사람용
- `PROJECT_INIT.md` → 프로젝트 최초 설치용, 1회성
- `CORE.md` → Runtime 상시
- `ROUTER.md` → Runtime 상시
- `POLICY_INDEX.yaml` → Runtime 상시
- `HARNESS_DOCTOR.md` → 요청 시 진단용, 기본 Read-only
- `PATCH_NOTES.md` → 버전별 변경 기록
- `catalogs/*` → 필요할 때 검색하는 MCP/Skill Metadata
- `skills/dashboard-builder/SKILL.md` → Excel/CSV/JSON 기반 웹 대시보드 생성의 공용 실행 절차
- `catalogs/escort-*.json` → 설치 에스코트의 설명·추천 데이터 (스크립트가 아니라 여기를 고친다)
- `workflows/ESCORT.md` → 설치 에스코트 절차
- `workflows/CAPABILITY_ACQUISITION.md` → Capability가 부족할 때만 읽는 획득 절차
- `workflows/DECISION_ENGINE.md` → Jev를 사용할 수 있을 때만 읽는 선택형 판단 계약
- `runtimes/*.runtime.json` → 공용 런타임 선언 (무엇을 어떤 버전으로. 설치 위치는 담지 않는다)
- `settings/clients/*.client.json` → AI 클라이언트별 등록 방식과 제약 선언
- `schemas/*.schema.json` → 위 선언들의 기계가 읽는 계약. `Test-HarnessRepo.ps1` 이 매번 검증한다
- `workflows/SHARED_RUNTIME.md` → 공용 런타임 수명주기 (install → auth → verify → sync → restart)
- `workflows/GOOGLE_WORKSPACE_MCP.md` → PC 공용 Google Workspace MCP 연결·권한 절차
- `policies/*.md` → 필요한 것만 JIT

---

## 3. 정본은 어디에 있는가 (v2.2 에서 바뀐 부분)

```text
GitHub  = 정본 (CANONICAL)
Local   = 런타임 (RUNTIME)      git clone 으로 받는다
Drive   = 불변 스냅샷 (SNAPSHOT) 읽기 전용 사본. 정본이 아니다
```

v2.2 는 Google Drive 를 MASTER 로 썼다. **v3 에서 강등됐다.**

이유는 단순하다. Drive 동기화 폴더는 **되돌릴 수 없고, 누가 언제 무엇을 왜 바꿨는지 남지 않는다.**
두 PC 가 같은 파일을 만지면 조용히 충돌 사본이 생기고, 그 순간 정본이 둘이 된다.

그래서:

- **정본** — `https://github.com/hacker943410-debug/ai-harness` (**Public**, MIT). 이력·되돌리기·검사가 붙는다
- **런타임** — 이 저장소를 clone 한 로컬 경로. 예: `C:\AI-Harness`
- **스냅샷** — `Publish-HarnessSnapshot.ps1` 이 Drive 에 발행하는 **불변** 폴더.
  예: `/AI-Harness-snapshots/v3.0.0`. 갱신하지 않는다. 다음 스냅샷은 **새 라벨**로 만든다.
  추적 파일만 올라가며 `never_sync` 대상은 제외된다

Drive 스냅샷은 "git 을 쓸 수 없는 상황에서 내용을 열람"하기 위한 것이지 작업 사본이 아니다.
**스냅샷을 고쳐서 정본으로 되돌리지 않는다.**

---

## 4. 새 프로젝트를 자동으로 세팅하는 가장 간단한 방법

아무것도 없는 프로젝트:

```text
D:\projects\new-project\
```

에서 사용하는 CLI를 실행한다.

그 다음 한 줄만 요청한다.

### Windows 예시

```text
C:\AI-Harness\PROJECT_INIT.md를 읽고
현재 프로젝트에 AI Harness를 초기화해줘.
```

Claude Code 를 쓰고 플러그인을 설치했다면 이 한 줄 대신 `/harness-init` 만 쳐도 된다 (§23).
어느 쪽이든 **읽히는 파일은 같은 `PROJECT_INIT.md`** 다.

### macOS / Linux 예시

```text
~/.ai-harness/PROJECT_INIT.md를 읽고
현재 프로젝트에 AI Harness를 초기화해줘.
```

`PROJECT_INIT.md`는 자신이 위치한 디렉터리를 기본 `HARNESS_ROOT`로 취급하도록 설계돼 있다.

---

## 5. 그러면 AI가 무엇을 하는가?

`PROJECT_INIT.md`를 읽은 Agent는 현재 프로젝트를 조사한 뒤 최소한 다음을 수행한다.

```text
현재 프로젝트 확인
        ↓
기존 지침 파일 확인
        ↓
기존 내용을 덮어쓰지 않음
        ↓
.ai/ Harness Bridge 생성
        ↓
현재 CLI용 얇은 Adapter 생성/병합
        ↓
CORE / ROUTER / POLICY_INDEX 연결
        ↓
26개 전문 정책 전체 preload 금지 설정
        ↓
필요 정책만 JIT Load하도록 설정
        ↓
설치 검증
        ↓
결과 보고
```

---

## 6. 프로젝트에 실제로 생기는 구조

권장 최소 구조:

```text
project/
├─ AGENTS.md       # Codex를 쓰는 경우
├─ CLAUDE.md       # Claude Code를 쓰는 경우
├─ GEMINI.md       # Gemini CLI를 쓰는 경우
│
└─ .ai/
   ├─ HARNESS.md
   ├─ harness.yaml
   └─ current-state.md
```

모든 파일이 반드시 생성되는 것은 아니다.

`PROJECT_INIT.md`가 현재 CLI와 기존 프로젝트 구조를 보고 필요한 Adapter만 생성한다.

현재 CLI를 신뢰성 있게 구분할 수 없고 여러 CLI를 함께 사용할 가능성이 높다면, 기존 내용을 보존한 상태에서 여러 개의 얇은 Adapter를 만들 수 있다.

---

## 7. `.ai/HARNESS.md`가 중요한 이유

프로젝트별 Adapter 파일에 26개 정책 내용을 복제하지 않는다.

각 Adapter는 아주 짧게:

```text
이 프로젝트는 .ai/HARNESS.md를 따른다.
```

라고 연결하는 역할만 한다.

실제 프로젝트용 Harness Bridge는:

```text
.ai/HARNESS.md
```

가 담당한다.

그래서 도구를 바꿔도:

```text
AGENTS.md
CLAUDE.md
GEMINI.md
       │
       └──→ .ai/HARNESS.md
                    │
                    └──→ Global AI Harness
```

구조를 유지할 수 있다.

---

## 8. 정상 Runtime에서는 무엇을 읽는가?

매 작업 시작:

```text
.ai/HARNESS.md
        ↓
CORE.md
ROUTER.md
POLICY_INDEX.yaml
```

까지만 기본으로 사용한다.

그 후 Task를 분류한다.

예:

```text
"버튼 글자를 수정해줘"
```

이면 보통:

```text
P04 변경 범위
P06 검증
P26 코드베이스 실행
```

정도만 JIT로 읽는다.

---

## 9. 26개를 매번 읽지 않는다

절대 권장하지 않는 구조:

```text
AGENTS.md
  → 정책 01
  → 정책 02
  → ...
  → 정책 26
```

또는:

```text
GEMINI.md
@policies/01...
@policies/02...
...
@policies/26...
```

이렇게 하면 Harness의 JIT 목적이 사라진다.

---

## 10. 작업 중 전문 정책이 추가되는 방식

예:

초기 Feature 변경:

```text
P04
P06
P10
P21
P26
```

분석 도중 새 DB Column이 필요하다고 확인:

```text
DATABASE boundary detected
```

그때만:

```text
+ P16 Migration / Rollback
```

을 읽는다.

Permission까지 필요:

```text
+ P17 Security / Permission
```

External SDK 도입:

```text
+ P15 Dependency / External Contract
```

---

## 10.1 선택형 Jev Decision Engine

Jev는 고비용 Reasoning Model을 대체하는 Coding Model이 아니라, 미리 정한 후보 중 하나를 고르는 가벼운 Decision Advisor다.

```text
Deterministic Rule → Optional Jev → Existing Router / Reasoning Model
```

Global 기본값은 비활성이고 최초 활성 단계도 Shadow다. 프로젝트가 명시적으로 활성화한 Shadow에서도 기존 Router가 실제 경로를 정하며 Jev는 비교 결과만 남긴다. Jev가 없거나 실패해도 기존 흐름이 그대로 동작한다. JIT Loader, Agent/Model Hierarchy, 보안·권한·예산·승인 권한은 바뀌지 않는다.

현재 저장소에는 외부 SDK가 필요 없는 `scripts/jev-decision.mjs` 실행기와 오프라인 기본 검사기 `scripts/test-jev-scenarios.mjs`가 있다. Vercel AI Gateway의 `typesafe-ai/jev`, `AI_GATEWAY_API_KEY` 환경변수 참조, typed 응답 계약을 사용하며 비민감 합성·축약 입력만 허용한다. 실제 외부 Canary는 `--live`와 `JEV_ALLOW_LIVE_CANARY=1`을 함께 지정할 때만 실행된다. 신뢰도 기준은 Calibration 전 `CONFIG_REQUIRED`이고 Shadow 결과를 자동 수용하지 않는다. 세부 계약은 `workflows/DECISION_ENGINE.md`가 소유한다.

---

## 11. `PROJECT_INIT.md`는 매번 읽는가?

아니다.

정상 흐름:

```text
새 프로젝트
    ↓
PROJECT_INIT.md  ← 최초 1회
    ↓
프로젝트 Adapter / .ai Bridge 생성
    ↓
초기화 완료
    ↓

이후 작업
    ↓
PROJECT_INIT.md 읽지 않음
    ↓
CORE + ROUTER + POLICY_INDEX
    ↓
JIT Policies
```

프로젝트 Harness 연결 구조가 깨졌거나, Harness 설치 방식을 업그레이드할 때만 다시 실행한다.

---

## 12. 이미 AGENTS.md / CLAUDE.md / GEMINI.md가 있으면?

`PROJECT_INIT.md`는 기존 파일 전체를 교체하도록 설계하지 않았다.

기존 내용은 유지한다.

Harness가 관리하는 부분만 다음 Marker 내부에 추가/갱신한다.

```text
<!-- AI-HARNESS:START -->
...
<!-- AI-HARNESS:END -->
```

따라서 다시 초기화하더라도 Marker 내부만 갱신할 수 있다.

이것을 **Idempotent Initialization** 원칙으로 사용한다.

---

## 13. 프로젝트 고유 규칙과 Global Harness를 섞지 않는다

Global:

```text
AI-Harness/
└─ policies/
   └─ 공통 26개
```

Project:

```text
project/.ai/
├─ current-state.md
├─ active-spec.md        # 필요할 때
├─ active-plan.md        # 필요할 때
├─ roadmap.md            # 장기 프로젝트일 때
├─ maps/                 # 필요할 때
├─ decisions/            # 필요할 때
└─ learning/             # 필요할 때
```

Project별 정보는 Global 26개 정책에 넣지 않는다.

---

## 14. 작은 프로젝트에서는 `.ai`를 크게 만들지 않는다

처음부터 다음을 전부 만들 필요는 없다.

```text
roadmap
DAG
ADR registry
lessons database
maps
migration state
```

`PROJECT_INIT.md`는 최소 구조만 만든다.

전문 구조는 실제 Task가 필요로 할 때 해당 정책에 따라 생성한다.

---

## 15. 다른 PC에서도 사용하려면?

Layer A 만 받아오면 된다. Layer B 는 그 PC 에서 새로 만든다.

```powershell
git clone https://github.com/hacker943410-debug/ai-harness.git C:\AI-Harness
git -C C:\AI-Harness config core.hooksPath .githooks    # 비밀값 커밋 차단 활성화
powershell -NoProfile -ExecutionPolicy Bypass -File 'C:\AI-Harness\scripts\Test-HarnessRepo.ps1'
```

그다음 순서는 `workflows/HARNESS_INSTALL.md` 가 소유한다. 요약하면:

1. 저장소 clone + `Test-HarnessRepo.ps1` 통과 확인 — **Layer A**
2. `Get-HarnessEnvironment.ps1` 로 이 PC 상태 진단 (읽기 전용)
3. 계획 파일 생성 → 검토 → `Install-Harness.ps1` 로 적용 — **Layer B** 가 여기서 생긴다
4. `Connect-HarnessRuntimeAuth.ps1` 로 인증, `Test-HarnessRuntime.ps1` 로 실제 호출 검증
5. 프로젝트에서 `PROJECT_INIT.md` 최초 1회 실행 — **Layer C**

**토큰과 설치 경로는 따라오지 않는다.** 그건 Layer B 이고 PC 마다 다르다.
경로가 바뀌었다면 Adapter 를 다시 쓰지 말고 `.ai/harness.yaml` 의 Harness Root 만 갱신한다.

---

## 16. Harness 업데이트

26개 정책 또는 CORE/ROUTER/INDEX를 수정한 경우:

```text
브랜치에서 수정 → Test-HarnessRepo.ps1 통과 → 커밋 → push (정본 갱신)
↓
각 PC 에서 git pull
↓
다음 Task부터 새 Runtime 파일 사용
```

프로젝트마다 26개를 다시 복사하지 않는다.

Drive 스냅샷이 필요하면 `Publish-HarnessSnapshot.ps1` 로 **새 라벨**을 발행한다.
기존 스냅샷 폴더는 고치지 않는다 (§3).

---

## 17. 설치 검증

초기화 후 확인할 것:

- `.ai/HARNESS.md` 존재
- `.ai/harness.yaml` 존재
- 현재 CLI의 Adapter 존재 또는 기존 Adapter에 Managed Block 존재
- Adapter에 26개 원문이 복사되어 있지 않음
- HARNESS_ROOT가 유효
- CORE / ROUTER / POLICY_INDEX를 읽을 수 있음
- `policies/`에 26개가 존재
- Policy Index의 26개 파일 참조가 실제 파일과 일치
- 프로젝트 기존 지침을 삭제하지 않음
- `PROJECT_INIT.md`의 Doctor basic check 통과 또는 미통과 사유 보고

---

## 18. 운영 안정성 계약

### Policy Precedence

충돌의 상세 기준은 `ROUTER.md`가 소유한다. 운영자는 대략 다음 순서로 이해하면 된다.

```text
System / Platform / Safety
→ 현재 사용자 요청·금지사항
→ 더 구체적이고 확정된 Project Rule / Locked Spec
→ Security / Data Loss / Destructive Guard
→ 현재 Task의 JIT Policy
→ CORE
→ Agent 선호·추론
```

더 구체적인 Project Rule을 우선 검토하되 Secret Protection, Security Boundary, Data Loss 방지를 자동 약화하지 않는다. 실제 Source / Runtime / Test Evidence는 오래된 Map이나 AI 기억보다 우선하며, 해결되지 않는 중요한 충돌은 Agent가 조용히 임의 결정하지 않는다.

### Runtime Fast Health Check

Runtime 시작 시 다음 Metadata만 가볍게 확인한다.

- HARNESS_ROOT 접근
- CORE / ROUTER 존재 및 읽기
- POLICY_INDEX YAML 파싱
- `policy_count == 26`
- `policies/` 디렉터리 존재

일반 Task마다 26개 정책 본문 전체를 검사하지 않는다. 파일 매핑·Adapter·버전·참조까지 보는 상세 검사는 Doctor가 담당한다.

### Policy Load Trace

기본 모드는 `record_only`다. `.ai/current-state.md`에는 필요한 경우 Active Policy ID, Load Reason, 새 Boundary Trigger, Released Policy ID만 남긴다. 정책 전문은 복사하지 않으며, 사용자 요청 또는 Harness Debug / Doctor / Router 분석에서만 표시한다.

### Harness Version

Global Version의 Canonical Source는 `POLICY_INDEX.yaml`의 `harness_version`이다. Project의 `.ai/harness.yaml`에는 현재 `version`과 설치 또는 마지막 구조 Migration에 사용한 `initialized_with`를 구분해 기록한다.

두 값이 다르다는 사실만으로 오류는 아니다. Doctor가 구조와 경로를 함께 확인해 Compatibility 판단 필요 여부를 보고한다.

### Risk-aware Fail-safe

- `HEALTHY`: 핵심 Runtime과 현재 필요한 JIT 연결이 검증됨
- `DEGRADED`: 비핵심 결함이 있지만 현재 Task를 안전하게 제한 수행 가능
- `BLOCKED`: 핵심 Runtime을 신뢰할 수 없거나 현재 Task의 Critical Policy가 없음

예를 들어 Migration Task에서 P16이 없거나 Security Task에서 P17이 없으면 정상 Harness인 것처럼 계속하지 않는다. 현재 Task와 무관한 결함은 근거를 밝히고 `DEGRADED`로 제한 수행할 수 있다.

### Secret Protection

`.ai/current-state.md`, Plan, Spec, Decision, Map, Learning, Trace, Checkpoint, Handoff에는 API Key, Password, Token, Private Key, Database Password, Credential JSON, Session Cookie 같은 실제 값을 저장하지 않는다.

필요하면 `OPENAI_API_KEY`, `DATABASE_URL`, `AWS_PROFILE`, `GITHUB_TOKEN` 같은 참조 이름이나 “approved secret store를 통해 제공됨”만 기록한다. 상세 Security 정책은 P17이 소유한다.

---

## 19. Harness Doctor

다음처럼 자연어로 요청한다.

```text
AI Harness 상태 점검해줘
Harness Doctor 실행해줘
```

Doctor는 `HARNESS_DOCTOR.md`를 요청 시 JIT로 읽는 운영 기능이며 P27이 아니다. 기본 동작은 Read-only 진단이고 Application Source Code나 Business Logic을 수정하지 않는다.

주요 검사 범위는 Global Root와 Version, Project `initialized_with`, CORE/ROUTER/INDEX, P01~P26 매핑, Adapter와 Managed Block, JIT/Full Preload, 경로·참조, Version/Bridge mismatch, `.ai`의 명백한 Secret 값 흔적이다. Secret은 값 자체를 보고서에 출력하지 않는다.

문제는 먼저 `Suggested Fix`로 제시한다. 다음처럼 명시한 경우에만 기존 사용자 내용을 보존하면서 좁고 안전한 Harness Configuration 수정까지 수행한다.

```text
Harness Doctor 실행하고 안전하게 고칠 수 있는 것까지 수정해줘.
```

Global Harness Master 저장소에 Project Adapter가 없는 것은 Core Failure가 아니다. CLI 기능·import·hook·slash command는 현재 환경의 Evidence 없이 지원된다고 가정하지 않는다.

---

## 20. 한 문장 사용법

새 프로젝트에서:

```text
<AI-Harness 경로>/PROJECT_INIT.md를 읽고 현재 프로젝트를 초기화해줘.
```

**이 한 번이면 된다.**

그 뒤부터 `PROJECT_INIT.md`는 설치 설명서 역할을 끝내고, 실제 Runtime은 `CORE + ROUTER + POLICY_INDEX + 필요한 JIT Policy`가 담당한다.

---

## 21. 바꾸는 문은 하나다

Layer B(이 PC 의 실체)를 바꾸는 경로는 **하나뿐**이다.

```text
  Get-HarnessEnvironment.ps1  ─┐
                               ├─> 계획 파일 ─> Install-Harness.ps1
  Sync-HarnessClients.ps1     ─┘  (harness-change-plan v1.0)   확인 → 적용 → 롤백 저널
                                   사용자가 enabled 를 편집한다
```

계획을 **만드는** 스크립트는 여럿이어도 좋다. **적용하는** 스크립트는 하나여야 한다.
둘이 되는 순간 확인 절차를 우회하는 샛길이 생긴다.

```powershell
# 1) 계획 — 아무것도 바꾸지 않는다
powershell ... -File '...\Sync-HarnessClients.ps1' -SavePlan .\plan.json
# 2) 사용자가 enabled 를 편집
notepad .\plan.json
# 3) 실행될 명령만 확인
powershell ... -File '...\Install-Harness.ps1' -Plan .\plan.json -DryRun
# 4) 확인 후 적용
powershell ... -File '...\Install-Harness.ps1' -Plan .\plan.json
# 되돌리기
powershell ... -File '...\Install-Harness.ps1' -Rollback <저널경로>
```

진단 스크립트(`Get-HarnessEnvironment` / `Sync-HarnessClients` / `Resolve-HarnessRuntime`)는
**전부 읽기 전용**이다. 마음 놓고 돌려도 된다.

### 제약 고지

하네스가 **강제할 수 없는 것**은 최초 설치 시점에 선택지와 함께 제시한다.
등록한 뒤에 뜨는 경고는 사용자가 *이미 노출된 상태에서* 읽는 것이므로 정보이지 선택이 아니다.

제약은 `settings/clients/<id>.client.json` 의 `limitations` 에 **데이터로** 선언한다.
각 제약은 `what` / `why` / `consequence` / `options` 를 갖고, `options` 는 2개 이상,
`recommended` 는 정확히 1개다. `Test-HarnessRepo.ps1` 이 이것을 강제한다.
`severity: high` 는 `Install-Harness.ps1` 이 적용 전에 동의를 따로 받고, 거부하면 아무것도 적용되지 않는다.

---

## 22. 설치 에스코트 — 도구를 알고 고르게 한다

카탈로그에 109개가 있어도 그게 뭔지 모르면 0개다.
에스코트는 **도구를 하나씩 설명하고, 깔지 말지 매번 묻고, 설치 방식까지 고르게** 한다.

```powershell
.\scripts\Invoke-HarnessEscort.ps1 -SavePlan .\escort.json
```

```
0  인사 — 아무것도 안 깔고 나가도 된다고 먼저 말한다
1  "이 프로젝트에서 주로 뭘 하실 건가요?"  → 추천 세트와 그 이유
2  전체 카탈로그를 번호로 훑어보고, 번호를 치면 쉬운 말로 자세히
3  항목마다  설치할까요? [y/n/나중에]
             y → 자동? 직접?
                 자동 = 계획에 담고 Install-Harness.ps1 이 확인받고 실행
                 직접 = 명령을 순서대로 상세 안내하고 기록만 남김
4  계획 파일 저장 → Install-Harness.ps1 로 넘김

언제든  g 목표 다시 고르기   r 추천 다시 보기   h 메뉴   ? 보는 법   q 마치기
```

**되돌아갈 수 있다.** 한 번 지나가면 끝인 화면은 사용자를 껐다 켜게 만든다.
`g` 는 1단계로 돌아가 목표를 다시 고르고 추천을 다시 계산한다. 이미 담은 결정은 유지된다.

읽기 전용 모드도 있다.

```powershell
.\scripts\Invoke-HarnessEscort.ps1 -List             # 전체 목록
.\scripts\Invoke-HarnessEscort.ps1 -Explain 62       # 한 항목만 쉬운 말로
.\scripts\Invoke-HarnessEscort.ps1 -Tips             # 카탈로그 보는 법
```

**AI 없이 돌아간다.** 하네스를 처음 까는 사람에게는 아직 AI 가 연결돼 있지 않을 수 있다.

**에스코트도 적용하지 않는다.** 계획 파일을 낼 뿐이다 (§21).
계획을 만드는 스크립트는 이제 셋이지만 적용하는 스크립트는 여전히 하나다.

**자동 설치를 막는 경우가 있다.** `discovery_only` 처럼 어디서 받는지 확정되지 않은 항목,
정확한 버전을 못 정한 npm/pypi, 준비물이 필요한 컨테이너·SDK 방식이다.
막을 때는 **왜 막는지 말하고** 직접 설치 가이드로 넘어간다.

설명 문구는 스크립트가 아니라 `catalogs/escort-glossary.json` 과 `escort-profiles.json` 에 있다.
도구가 늘어도 스크립트를 고치지 않는다. 자세한 것은 `workflows/ESCORT.md`.

---

## 23. (선택) Claude Code 플러그인

Claude Code 사용자는 같은 하네스를 **플러그인 채널**로도 쓸 수 있다.

```text
/plugin marketplace add hacker943410-debug/ai-harness
/plugin install ai-harness@ai-harness
```

### 개발용 PC 는 로컬 경로로 붙인다

하네스를 계속 고치는 PC 라면 GitHub 대신 **로컬 clone 경로**를 마켓플레이스로 등록한다.

```text
/plugin marketplace add C:\AI-Harness
```

이러면 작업 트리를 고치는 즉시 플러그인에 반영된다. GitHub 로 붙이면 push → pull 을 거쳐야 한다.

| PC | 등록 방법 | 이유 |
|---|---|---|
| 하네스를 고치는 PC | `add C:\AI-Harness` (로컬 경로) | 고친 게 바로 반영된다 |
| 그냥 쓰는 PC | `add hacker943410-debug/ai-harness` | 정본을 따라간다 |

한 PC 에서 둘 다 등록하지 않는다. 같은 이름의 마켓플레이스가 둘이 되면 어느 쪽이 이겼는지 알 수 없다.

그러면 다음이 생긴다.

```text
/harness-init      PROJECT_INIT.md 를 읽고 현재 프로젝트를 초기화
/harness-doctor    HARNESS_DOCTOR.md 를 읽고 Read-only 진단
/harness-status    저장소·이 PC 상태를 읽기 전용으로 점검
Skill: harness-runtime      공용 런타임 수명주기
Skill: harness-capability   Capability 가 부족할 때의 획득 절차
```

**중요 — 플러그인은 정본이 아니다.**

- 플러그인은 `PROJECT_INIT.md` 를 **대체하지 않는다.** 같은 파일을 가리키는 얇은 진입점일 뿐이다
- Codex 와 AGY 에는 이 메커니즘이 없다. 플러그인이 정본이 되면 그 사용자들이 뒤처지고
  마스터가 또 둘로 갈라진다. **정본은 항상 Layer A 의 파일이다**
- 플러그인 안에 정책 원문을 복사하지 않는다. 경로만 넘긴다

### `.mcp.json` 을 넣지 않는 이유

플러그인으로 MCP 서버를 등록할 수도 있지만 **이 하네스는 그렇게 하지 않는다.**

공용 런타임의 실체는 Layer B(`%LOCALAPPDATA%\AI-Tools`)에 있고 그 경로는 PC 마다 다르다.
플러그인 `.mcp.json` 에 그 경로를 적으려면 절대경로가 필요하고, 적지 않으면 서버가 뜨지 않는다.
게다가 등록 경로가 `Register-HarnessRuntimeClient.ps1` 과 플러그인 둘로 갈라져
**§21 의 "문은 하나" 규칙이 깨진다.**

그래서 등록은 계속 하네스 스크립트가 담당하고, 플러그인은 절차를 부르는 역할만 한다.

---

## 24. 라이선스와 공개 범위

**MIT.** 누구든 쓰고, 고치고, 배포하고, 상업적으로 써도 된다. 저작권 표시만 유지하면 된다.
전문은 저장소 루트의 `LICENSE` 에 있다.

저장소는 **Public** 이다. v3 설계 당시의 결정(D1)은 Private 였으나 2026-08-24 에 뒤집혔다.

공개 전에 확인한 것:

- 전체 커밋 히스토리 diff **103,244줄에서 비밀값 0건**
  (private key / OAuth 토큰 / API 키 / secret 키+값 패턴)
- 머신 식별자 **0건** — 등록 지문(`hmac-sha256:…`), `tools-root.id`,
  Drive 폴더 id, OAuth client id 어느 것도 커밋된 적이 없다
- `credentials.json` / `tokens.json` / `runtimes.json` / `clients.json` 이 커밋된 적 **없음**

**이것이 3계층 분리가 실제로 지켜졌다는 증거다.** 비밀값과 머신 상태는 Layer B 에만 있었고,
`.githooks/pre-commit` 이 경로와 값 양쪽으로 막고 있었다.

fork 해서 쓰거나 기여할 때도 규칙은 같다.

- Layer A(이 저장소)에 **설치 경로·토큰·머신 상태를 적지 않는다**
- 훅을 켠다: `git config core.hooksPath .githooks`
- `--no-verify` 로 우회하지 않는다


---

## 24. v5.1 — Unified Skill Layer

v5.0은 기존 26개 정책/JIT Router 구조를 유지하면서 **하네스가 직접 소유하는 번들 Skill 계층**을 추가한다.

첫 번들 Skill은 `dashboard-builder`다.

```text
Excel / CSV / JSON
        ↓
Data Profile
        ↓
KPI / Business Questions
        ↓
Chart / Filter / Layout Plan
        ↓
Design System
        ↓
HTML Dashboard
        ↓
Data / UI / Responsive QA
```

### CLI별 동작

| CLI | v5.1 동작 |
|---|---|
| Claude Code | 기존 ai-harness 플러그인에 dashboard-builder wrapper를 추가해 정본 Skill로 연결 |
| Codex CLI | 프로젝트 `.agents/skills/dashboard-builder/`에 native 설치. 미설치 시 Router JIT fallback 가능 |
| AGY (Antigravity CLI) | 프로젝트 `.agents/skills/dashboard-builder/`에 native 설치. 미설치 시 Router JIT fallback |
| 기타 CLI | native Skill 규격이 검증되면 Adapter로 연결하고, 그 전에는 동일한 JIT fallback 사용 |

Skill을 도입해도 `CORE → ROUTER → POLICY_INDEX → 필요한 Policy/Skill만 JIT` 순서는 유지된다.

v5.1은 업데이트 실패 판정, native Skill의 준비·검증·복원, 전체 파일 무결성 검사와 잠금 파일 스키마를 수정한다. 기본 채널은 GitHub `main`이며 `-Ref v5.1.0`으로 출시 버전을 고정할 수 있다. 변경과 검증 명령은 [v5.1 패치노트](CLI_PATCH_NOTES_V5_1.md)를 참조한다.


## v6.1 Candidate (unmerged): Codex CLI and Office document skills

The `upgrade/v6.1` branch adds locally-authored Word (DOCX), PowerPoint (PPTX), Excel (XLSX), and PDF artifact skills. These are **not Vercel-authored**; Vercel's `skills.sh` is a broader discovery/install ecosystem and `vercel-labs/agent-skills` primarily provides web-development skills. No third-party Skill code or automatic document-conversion dependencies are copied into this branch.

The native skills are `office-docx`, `office-pptx`, `office-xlsx`, `office-pdf`; read them JIT only when needed. Use the existing safe project-scoped installer, for example `powershell -File scripts/Install-ProjectSkill.ps1 -Id office-docx -ProjectRoot <project> -Client Codex`. When local Office rendering is absent, do not claim visual verification passed.

For CLI compatibility, run `node scripts/check-codex-cli-v6-1.mjs` (read-only), `node --test scripts/test-codex-compat-v6-1.mjs`, `node scripts/validate-office-skills-v6-1.mjs`, and the existing v6 release test suite. See [the Codex/Office audit](docs/v6_1/CODEX_COMPATIBILITY_AND_OFFICE_SKILLS.md). Actual installation, artifact creation, user-visible rendering and Windows MCP validation remain **NOT_RUN** until tested in the target Codex environment. The released version and source pin remain 6.0.0 on this candidate branch; only Codex-approved verification should authorize the 6.1 release transition.

## v6.2 reliability candidate (unreleased)

Use the **opt-in managed Codex entry point** `node scripts/harness-guard-v6-2.mjs preflight|run|verify|report`. See [execution enforcement, commands and limitations](docs/v6_2/EXECUTION_ENFORCEMENT.md). Only guarded noninteractive Codex executions have actual preflight and post-run verification control; interactive sessions and actual JIT reads are **NOT** automatically enforced. Budget requires explicitly supplied thresholds and `turn.completed` usage for actual measurement. No new Office Skill is auto-installed. Existing `upgrade/v6.1` capabilities remain staged and unmerged.

## v6.2 Jev runtime activation (candidate / unreleased)

The Jev executor already existed, but API-key registration alone never connected it to task execution. The candidate adds [`scripts/jev-runtime-v6-2.mjs`](scripts/jev-runtime-v6-2.mjs) for read-only status, one-command live synthetic canary + safe per-project Shadow activation, disable, and deterministic-only fallback. It also connects eligible *managed* `codex exec --json` runs to the existing Jev evaluator. Use a Vercel AI Gateway `AI_GATEWAY_API_KEY` held in the process environment; never store it in `.ai`, Git, ChatGPT prompts or scripts. See the [full setup, security restrictions and verification gates](docs/v6_2/JEV_RUNTIME_INTEGRATION.md). Activation is explicitly opt-in to avoid unexpected paid calls; direct interactive Codex sessions are not intercepted.
