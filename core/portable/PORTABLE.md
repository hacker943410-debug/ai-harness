# J Harness 8.3.9 Windows 이동형 시작 안내

## 설치하고 첫 작업 시작하기

1. Windows x64에서 패키지 압축을 풉니다. Node는 패키지에 들어 있습니다. 내 문서처럼 쓸 수 있는 폴더에 설치합니다.
2. 패키지 폴더에서 `.\Install-JHarness.cmd -ProjectPath "C:\Projects\MyProject" -ApproveInstall`을 실행합니다. 예시 경로를 작업할 폴더 경로로 바꾸세요. 패키지를 푼 폴더 자체에서 작업하려면 `.\JHarness.cmd setup`을 실행합니다.
3. 프로젝트 폴더에서 `.\JHarness.cmd quickstart`를 실행하고 사용할 AI CLI를 고릅니다. 실행 파일을 찾은 CLI가 목록에 먼저 표시됩니다. 예를 들어 Claude Code를 쓰려면 `.\JHarness.cmd select claude`를 실행하세요. 선택한 CLI가 없으면 그 CLI의 공식 설치 안내가 나옵니다.
4. Claude Code를 선택했고 연결 안내가 나오면 `.\JHarness.cmd connect claude`를 실행합니다. 기존 `CLAUDE.md` 내용은 보존하고 `AGENTS.md`를 읽는 줄을 추가합니다. Codex와 AGY는 프로젝트의 `AGENTS.md`를 사용합니다.
5. 같은 프로젝트 폴더에서 선택한 CLI를 시작하고, `quickstart`에 나온 첫 요청 예시를 실제 만들고 싶은 프로그램으로 바꿔 입력합니다. 하네스가 프로젝트 지침을 읽고 필요한 도구, 첫 기능, 테스트와 실행법을 안내하도록 요청합니다.

선택은 프로젝트에 저장됩니다. 이후에는 `.\JHarness.cmd quickstart`만 실행하세요. 사용 CLI를 바꾸려면 `select codex`, `select claude`, `select agy` 중 하나를 실행합니다. 이번에만 다른 CLI의 안내를 보려면 `quickstart --client agy`처럼 실행하세요.

새 AI 세션은 프로젝트 지침에 따라 대화 차례마다 `[J Harness v8.3.9]`를 한 번 표시합니다. 첫 차례에는 AI가 `badge`로 설치된 런타임과 프로젝트 연결을 읽기 전용으로 확인한 뒤 표시합니다. 확인 도구를 사용할 수 없으면 `[J Harness v8.3.9 · 지침 로드]`를 표시합니다. JSON 등 고정된 출력 형식에서는 별도의 진행 메시지를 지원할 때 표시합니다.

## 로그인 없이 세 CLI의 연결 확인

설치와 업데이트가 끝나면 `clientChecks`에 세 CLI의 결과가 나옵니다. 프로젝트 폴더에서 `.\JHarness.cmd doctor`로 다시 점검하고 `.\JHarness.cmd quickstart`에서 한글 안내를 확인하세요.

| 결과 | 의미 |
| --- | --- |
| `LOCAL_READY` | PATH에서 실행 파일을 찾았고 프로젝트 루트의 지침이 검증된 런타임에 연결됩니다. |
| `CLI_NOT_FOUND` | 이 터미널의 PATH에서 실행 파일을 찾지 못했습니다. `link`에 지침 연결 결과도 표시합니다. |
| `EXPLICIT_LINK_AVAILABLE` | Claude용 명시적 import를 확인하지 못했습니다. 버전과 설정에 따라 Claude가 AGENTS.md를 직접 읽을 수도 있습니다. `.\JHarness.cmd connect claude`로 명시적으로 연결할 수 있습니다. |
| `REVIEW_REQUIRED` / `SETUP_REQUIRED` | `link.file`과 `link.reason`에서 원인을, `next`에서 필요한 조치를 확인하세요. |

`badge` 명령과 같은 런타임 검사 함수를 사용합니다. 모델 로그인·응답, 개인 설정, 상위 폴더의 지침, CLI 실행 옵션은 점검 범위에서 제외합니다. `modelApplication: NOT_OBSERVED`는 현재 모델 세션의 실제 지침 로딩을 관찰하지 않았다는 뜻입니다.

## 프로젝트 구조와 코드맵

폴더를 정리할 때 프로젝트의 Claude 지침과 규칙이 가져오는 로컬 문서는 원래 위치에 보존합니다. ZIP을 푼 폴더에서 직접 작업하는 경우 배포 설치기 두 개도 루트에 유지합니다. 관리 지침의 줄바꿈은 Windows CRLF와 LF를 모두 지원합니다.

`.\JHarness.cmd structure plan`으로 이동 계획과 경로 충돌을 확인합니다. 기존 프로젝트 설치와 업데이트에서 안전하게 분류된 파일을 함께 옮깁니다. 소스는 `src/`, 테스트는 `tests/`, 문서는 `docs/`, 빌드 스크립트는 `scripts/`, 원본 자산은 `assets/`, 생성물은 `dist/`를 기본으로 사용합니다. 프로젝트의 루트 README에서 실행, 테스트와 문서 위치를 안내합니다.

소스와 런처의 경로 변경은 계획에 표시합니다. 앱 루트와 실행 참조를 확인한 뒤 `.ai/harness-layout.json`에서 구조 버전 `1`, `profile`, `assign`에 이전 상대 경로와 새 상대 경로를 지정합니다. `references`에는 설정·런처 파일의 `file`, 정확한 이전 문자열 `before`, 새 문자열 `after`를 넣을 수 있습니다. `keep`은 보존해야 하는 루트 경로를 명시합니다. `workspace` 프로필에서는 `projects`로 코드맵을 공유할 하위 앱 폴더를 지정합니다.

```json
{
  "version": 1,
  "profile": "python",
  "assign": {"recorder.py": "src/recorder.py"},
  "keep": []
}
```

지원 프로필은 `generic`, `workspace`, `windows`, `python`, `next`입니다. 이미 설치한 프로젝트는 `.\JHarness.cmd structure apply --approve`로 계획을 적용하고, 중단 상태가 있으면 `structure recover --approve`로 복구합니다. `structure check`는 추가 이동이나 검토가 필요할 때 종료 코드 3을 반환합니다. 적용 후 앱에서 평소 사용하는 빌드와 테스트를 실행합니다.

`.\JHarness.cmd map find "녹화 시작"`은 관련 파일, 줄, 식별한 함수와 테스트 후보를 반환합니다. 기본 5개 결과에서 시작하세요. 로컬 인덱스는 `.jh-artifacts/j-harness-core/code-map`에 저장되고, 바뀐 파일만 다시 색인합니다. `jh-project-structure` 스킬에서 신규 앱 계획과 조회 순서를 안내합니다.

`.\JHarness.cmd doctor`에서 하네스 설치와 프로젝트 연결, `clientGuidance`의 지침 파일 상태를 확인합니다. Codex에서 `AGENTS.override.md`를 쓰는 프로젝트는 해당 파일의 지침이 우선합니다. 기존 지침은 그대로 보존되므로 하네스 연결도 필요한 경우 파일을 검토하세요. `modelApplication`은 실제 CLI 세션에서 따로 확인합니다. 로그인 화면이 뜨면 선택한 CLI에서 진행합니다. `environment inspect`와 `environment plan`은 저장한 CLI를 검사합니다. `--client codex`처럼 CLI를 지정하면 그 실행에만 적용합니다.

## 작업 중 확인할 명령

- `.\JHarness.cmd route "만들고 싶은 기능"`은 계획을 미리 보여줍니다. 코딩 CLI는 `begin`, `advance plan --note "구현 계획과 테스트 기준"`, `advance implement`, `verify`로 작업을 기록합니다. 각 명령 뒤에 `--help`를 붙이면 사용법을 볼 수 있습니다.
- 여러 앱이 있는 작업 공간은 `route --target "<앱 이름>" "요청"`으로 범위를 지정할 수 있습니다. 작업 기록은 선택된 앱 폴더에서 `begin`으로 시작합니다.
- `policy list`에서 정책별 명령 제공 범위를 확인합니다. `begin` 뒤 `policy load`는 선택된 짧은 지침을 반환하고, `policy read P01`은 읽기 전용 조회를 제공합니다. `progress`와 `finish`에서 선택, 지침 반환, 관찰된 명령 결과를 확인합니다. 모델이 지침을 따랐는지는 실제 CLI 응답으로 검증합니다.
- `.\JHarness.cmd progress`는 현재 작업 단계와 최근 검증 결과와 현재 작업의 최근 이벤트 8개를 보여줍니다. 전체 이벤트는 `progress --history`로 조회합니다. 결과가 `STALE`이면 마지막 통과 기록 이후 코드나 실행 환경이 바뀌었으므로 현재 버전에서 테스트를 다시 실행합니다.
- `learn --cause "<원인>" --fix "<수정>"`은 같은 작업에서 동일한 실행 파일·인수·검증 범위로 실패한 검사와 최신 통과 결과를 연결합니다. 통과한 검사는 실패한 검사가 끝난 뒤 시작해야 합니다. `lessons`에서 `MATCHED_VERIFICATION`은 연결된 근거, `UNVERIFIED_LEGACY`는 이전 기록의 근거 미확인, `EVIDENCE_UNAVAILABLE`은 현재 확인할 수 없는 근거를 뜻합니다. 기존 교훈 파일은 그대로 보존합니다.
- 테스트가 통과하면 코딩 CLI가 `advance handoff`로 넘어가고, 사용법을 담은 파일을 `finish --guide README.md`처럼 지정해 작업을 마칩니다.

PowerShell 스크립트를 직접 호출하는 코딩 CLI는 `& .\JHarness.ps1 verify '--' 'C:\path\to\test.exe' 'test-script'`처럼 검증 구분자 `'--'`를 따옴표로 감싸세요.

Windows Codex에서 **테스트 출력 안에** `spawn EPERM`이 보이면, 실행된 테스트 도구가 내부에서 별도 프로세스를 시작하지 못했을 수 있습니다. 같은 테스트를 프로젝트 폴더의 일반 터미널에서 `verify`로 실행하거나, 테스트 도구가 지원하는 단일 프로세스 옵션을 사용하세요.

Before importing Core, the wrapper checks every payload hash, path containment, completeness, version and any project manifest pin. Missing or damaged files block execution with no v7 fallback. Manifest checks attest local integrity, not an OS security boundary or publisher signature.

Mutable workflow, events, logs, approved external Skills and lessons live under project `.jh-artifacts/j-harness-core`. Events for a workflow carry its run ID. Verification persists the executable, argument count, exit status and hashes. The command response includes redacted argument previews. Portable discovery defaults to bundled and project Skills.

Ordinary local verification runs with the current user's OS permissions. Local evidence records the actual test command and result. `finish` records the verified handoff and its usage guide.

The canonical `project_mode` in `.ai/harness-state.json` and `.ai/harness-project.json` takes precedence over stack heuristics. Conflicting or invalid modes block workflow creation. The portable default fingerprints project data inputs and excludes the root dist/ output directory. For a project that consumes dist/ as input or builds elsewhere, declare its inputs and outputs. An explicit `verification_scope` in the project binding selects included relative inputs and exclusions; unsafe paths, links, missing or empty inputs block verification. A changed source fingerprint invalidates previous PASS evidence before handoff and finish.

## 로컬 양식 사용

프로젝트에서 확인할 수 있는 로컬 양식과 파일을 조회합니다.

```powershell
.\JHarness.cmd templates list
.\JHarness.cmd templates show project-review
```

양식 폴더는 프로젝트의 `.ai/templates/<id>` 또는 현재 사용자의 `~/.agents/j-harness/templates/<id>`에 둡니다. 같은 ID가 있으면 프로젝트 양식을 먼저 사용합니다. ID는 영문 소문자, 숫자, 하이픈으로 구성합니다. 각 폴더의 `profile.json`은 아래 구조를 사용합니다. `sha256`은 파일 SHA-256의 소문자 64자리입니다.

```json
{
  "schema": 1,
  "title": "Project Review",
  "aliases": ["project review"],
  "assets": [{"file": "review.docx", "sha256": "<sha256>"}],
  "instructions": {"file": "instructions.md", "sha256": "<sha256>"}
}
```

파일은 프로필과 같은 폴더에 둡니다. `.docx`, `.pptx`, `.xlsx` 양식을 지원하며 `instructions`는 선택 항목입니다. `show`가 확인한 사본 경로와 지침을 사용해 대상 프로젝트에 결과물을 작성합니다.

## 기존 프로젝트 업데이트

프로젝트의 CLI 세션을 닫고 진행 중인 작업을 마칩니다. 8.3.9 패키지를 별도 폴더에 푼 다음, 패키지 폴더에서 아래 명령을 실행합니다. 예시 경로를 업데이트할 프로젝트 폴더로 바꾸세요.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Install-JHarnessLocal.ps1 -Action Plan -Upgrade -ProjectPath 'C:\Projects\MyProject'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Install-JHarnessLocal.ps1 -Action Install -Upgrade -ApproveInstall -ProjectPath 'C:\Projects\MyProject'
```

설치기는 지원하는 Alpha 3, 8.1.0, 8.2.0, 8.2.1, 8.2.2, 8.2.3, 8.3.0, 8.3.1, 8.3.2, 8.3.3, 8.3.4, 8.3.5, 8.3.6, 8.3.7, 8.3.8의 배포 해시를 확인합니다. 첫 명령은 변경 계획을 보여줍니다. 관리 지침, 실행 파일 또는 이전 런타임에 충돌이 있으면 업데이트를 중단합니다. 설치기는 이전 런타임과 관리 파일을 `.jh-artifacts/j-harness-core/upgrades`에 백업한 뒤 새 `doctor`를 실행합니다. 실패하면 이전 버전으로 복구하고 검증합니다.

중단으로 `upgrade.lock`이 남으면 잠금 파일, 작업 기록과 백업을 보관하세요. 업데이트에 사용한 8.3.9 패키지와 같은 프로젝트 경로로 복구를 실행합니다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Install-JHarnessLocal.ps1 -Action Recover -Upgrade -ApproveInstall -ProjectPath 'C:\Projects\MyProject'
```

복구는 기존 프로세스가 종료됐는지, 파일이 작업 기록과 일치하는지 확인합니다. 완료된 업데이트는 그대로 검증하고, 중단된 업데이트는 이전 런타임과 관리 파일을 복구합니다. 충돌이 나오면 복구 기록을 보관해 검토하세요.

해당 릴리스의 GitHub 설치기 `Install-JHarnessFromGitHub.ps1`에도 같은 `-Action`과 `-Upgrade` 인수를 전달할 수 있습니다. GitHub 경로는 해시를 검증한 ZIP을 임시로 풀어 위 절차를 실행합니다. 업그레이드 계획은 ZIP을 내려받을 수 있지만 프로젝트 파일을 바꾸지 않습니다. 복구할 때는 업데이트에 사용한 버전의 설치기를 사용하세요.

Run `JHarness.cmd doctor` and `JHarness.cmd progress` from the upgraded project. Project settings and historical workflow records remain available. An old verification appears as `STALE` when it was recorded against a different runtime, even when the product sources are byte-identical. Open a new coding session and rerun the project's verification before relying on fresh results.

Read the bundled `jh-guided-development` Skill for analysis → plan → implement → verify → handoff. Beginner Mode stays on. Real command evidence and independent release review remain required. `READY_LOCAL` means local runtime readiness; global connection, model behavior, real user verification and production deployment require separate observed evidence.
