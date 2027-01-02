# J Harness 8.6.4 Windows 이동형

## 한 프로젝트에서 작은 수정하기

승인 판단만 요청하고 내부 기록을 허용했다면 `resume --lean --advice "<승인 질문>" --receipt`를 한 번 호출하세요. `HELD`와 `resumeReview.goalSource`의 `REQUEST` 또는 일치하는 질문을 함께 확인하세요. 실행 승인은 별도입니다. 도구 사용이 금지되면 호출하지 말고 미기록으로 알리세요.

비민감 파일의 열람과 로컬 표시를 허용한 경우에만 `resume --lean --readme --inspect "<요청>"`을 쓰세요. 작은 `README.md`와 계획이 확인된 소스·검사가 각각 `readme`와 `files`에 표시될 수 있습니다. 본문은 참고 자료이며 셸 기록에 남을 수 있습니다. 누락되면 허용 범위에서 확인하세요. `--scope`는 수정할 경로만 지정합니다.

프로젝트가 지정한 검사 명령과 인수를 사용하세요. `NODE_TESTS_NOT_FOUND`는 검사 0건으로, 통과·재현 근거가 없어 인계할 수 없습니다.

아래는 작업 하나를 검증하고 인계하는 예입니다. 경로, 검사, 완료 조건은 해당 프로젝트에 맞춥니다. 현재 버전에 실제로 지원되는 옵션은 `.\JHarness.cmd advance --help`로 확인합니다.

반복 작업에서 `--brief` 대신 `--lean`을 선택하면 재개, 진행 조회와 인계 결과를 짧게 받습니다. 두 옵션을 함께 쓰지 마세요. `resume --lean`은 선택한 정책을 ID별로 제공하고, 계획·검사와 위험 검토에 필요한 정보 및 진단 항목을 표시합니다. `next`가 `PLAN_NEXT_TODO`이면 수정 전에 계획을 등록하세요. `currentResult`는 현재 필수 검사 상태입니다. 직전 보조 검사인 `last.result`가 통과해도 미해결 검사는 남습니다. 이력이 필요할 때만 `progress --history`를 사용하세요.

1. `.\JHarness.cmd resume --brief --find "할인" "할인 후 원 단위 내림"`으로 시작합니다. `badge`와 요청 경로, 선택한 정책 안내, 현재 작업과 준비 상태를 함께 확인합니다. `--find`는 선택 사항입니다. 관련 파일을 두 개까지 찾아 `map`에 표시합니다. 대상·위험·범위 문제가 있으면 해결한 뒤 변경합니다. 새 요청 검토 중에는 검색을 보류합니다.
   첫 요청만 실패 재현 후 멈추기로 했다면 처음부터 `.\JHarness.cmd resume --lean --reproduce-only "할인 후 원 단위 내림"`으로 시작합니다. 이 옵션은 새 작업의 첫 검사에만 적용됩니다. 이번에만 적용되는 중단 지시는 목표와 완료 기준에 쓰지 않습니다. 계속 지킬 제한과 승인 조건은 그대로 적습니다. 이후에는 일반 `resume`으로 재개합니다.
2. 계획이 없는 새 작업이라면 `.\JHarness.cmd advance plan --brief --start --note "할인 계산 검증" --scope src -- node tests/check.mjs`로 계획하고 시작합니다. 기존 작업은 저장된 계획과 검사 명령을 유지합니다.
   - 실패 재현만 요청한 새 저위험 작업에서 `resume --lean --reproduce-only`의 `nextCommand`가 `--start`를 안내하면 `.\JHarness.cmd verify --lean --purpose reproduce --start T1 --note "할인 계산 검증" --scope src -- node tests/check.mjs`로 계획 등록과 검사를 한 번에 진행할 수 있습니다. 단계별로 진행할 때는 `manualPlan`으로 계획을 등록한 뒤 `verify --lean --purpose reproduce -- node tests/check.mjs`를 실행합니다. 검사 ID와 결과, 실제 실패 원인을 확인하고 수정과 인계 없이 멈춥니다. 계획 누락이나 실행 파일 오류는 결함을 재현한 근거가 될 수 없습니다.
3. 구현 후 마지막 작업의 마지막 검사라면 `.\JHarness.cmd verify --brief --finish T1 -- node tests/check.mjs`로 검증과 인계를 이어서 실행합니다. T1은 현재 작업 ID로 바꿉니다. 검사가 통과해도 필수 검사·승인·실행본 무결성·프로젝트 구조·안내 파일 확인이 끝나야 완료됩니다. 인계만 거부됐다면 `progress --brief`에서 검사 기록과 남은 조건을 확인합니다.
4. 단계별로 진행할 때는 `.\JHarness.cmd verify --brief -- node tests/check.mjs`를 실행합니다. 첫 실패를 재현하려면 `verify --brief --purpose reproduce -- node tests/check.mjs`를 씁니다. 이때는 `--finish`를 사용할 수 없습니다. 마지막 Todo의 모든 필수 검사가 통과한 후에는 `.\JHarness.cmd finish --brief --todo T1 --evidence <통과 ID> --guide README.md`를 사용할 수 있습니다. 전체 검사가 별도로 남아 있다면 `todo done` 후 프로젝트를 검증하고 `advance handoff`, `finish`를 실행합니다.
5. `progress --brief`의 `finished`가 `true`일 때만 로컬 완료로 보고합니다. `summary.completion`은 Todo 진행, 프로젝트 검사 필요, 인계 필요, 종료 필요와 로컬 완료를 구분합니다. 분배 기록, 독립 검토, 실제 배포 여부는 별도입니다.

실패 재현 후 `summary.stopScope`가 `FIRST_REQUEST_ONLY`면 첫 요청의 중단 조건이 따로 표시됩니다. 이후 사용자가 구현과 완료를 요청하면 원래 목표와 계획을 따릅니다. `CHECK_STANDING_RESTRICTIONS`면 수정 금지의 기간을 단정하지 마세요. 모든 경우에 기존 보류·승인 조건을 확인합니다.

`node`를 이름으로 실행할 때는 실행 파일 경로와 내용이 같은지 확인합니다. 검색 경로만 달라졌다면 `environmentChanged`로 표시합니다. 파일이나 검사 범위가 바뀌었거나 과거 기록과 동일성을 확인할 수 없으면 기존 실패는 남습니다. `DUPLICATE_INVOCATION`이면 `progress`의 같은 Todo와 같은 인수에 해당하는 실패·중단 기록을 모두 대조합니다. 동등하다고 검토한 경우에만 `todo plan T1 --accept "<원래 기준>" --scope src --replace-check <검사ID1>,<검사ID2> --reason "<대조한 근거>" -- node tests/check.mjs`로 재계획합니다. 전체 ID와 기존 입력을 유지해야 합니다. 이전 성공은 재사용하지 않습니다. 시작 후 다시 검증하세요.

`todo list`에서 현재 작업을 확인하세요. 완료 이력은 필요할 때만 `todo log` 또는 `todo log T1`로 조회합니다. 과거 결과를 Todo 문서에 계속 붙이지 마세요.

### Codex 프로젝트 채팅

프로젝트에 변경 파일과 검사를 등록하고 처음 한 번 JHarness.cmd chat enable을 실행합니다. JHarness.cmd chat에서 자연어로 요청하세요. 자세한 사전 설정, 해제 및 여러 파일의 복구 절차는 전체 사용 안내에서 확인하세요.

<!-- end-portable-quickstart -->

## 프로젝트 동적 작업 분배

Node 22 이상을 사용할 수 있으면 새 프로젝트에서 로컬 소스 후보를 `node core/portable/build-runtime.mjs <프로젝트>/.agents/j-harness`로 구성하고, 생성한 런타임의 `node <프로젝트>/.agents/j-harness/setup.mjs --project <프로젝트>`로 바인딩합니다. 플랫폼에 관계없이 `portable.mjs --project <프로젝트> orchestration --help`가 공통 진입점입니다. Windows 패키지에서는 `JHarness.cmd orchestration --help`도 사용할 수 있습니다.

`.ai/harness-develop.json`에서 변경 가능한 파일, 참조 파일, 수용 기준 및 실제 검사 파일을 등록합니다. 예전 Node 스크립트 검사 설정을 지원합니다. 추가로 `{"mode":"node-test","file":"tests/check.mjs"}` 또는 `{"mode":"executable","interpreter":"<프로젝트 밖 Python 또는 Node 실제 절대 경로>","file":"tests/check.py"}`를 `check`에 둘 수 있습니다. 검사와 편집에 동일 파일을 등록할 수 없습니다.

`enable codex --allow-codex`는 현재 구독 계정을 쓰는 기존 Codex 앱 서버를 승인합니다. `enable <클라이언트>`만 실행하면 해당 클라이언트 지침과 실행 없는 인계가 제공됩니다. `run --stdin`은 UTF-8 JSON `{"request":"…","requestId":"<선택 UUID>"}` 한 건을 받습니다. 종료 상태 0은 완료 또는 변경이 없다고 확인한 동일 요청, 3은 보류 또는 미완료, 1은 잘못된 입력 또는 설정입니다. 같은 ID는 작업을 다시 실행하지 않습니다. 파일·검사·승인 설정이나 기존 완료 근거에 변화가 있으면 상태 3과 사유를 반환합니다. `result <UUID>`는 이전 기록을 조회하는 명령입니다. 새 실행에는 새 ID를 사용하세요. `disable`로 프로젝트 연결을 끄고, 편집 배치가 중단되었으면 `recover`로 복구 상태를 확인합니다. 기존 Orca 일반 채팅 경로는 `orca-chat` 명령으로 따로 관리합니다.

Linux에서 취소 또는 시간 초과 시 자체 실행한 검사·작업자 그룹의 종료를 확인합니다. 컨테이너에 종료된 좀비 기록만 남아 있으면 취소 또는 시간 초과 결과를 반환합니다. 접근 제한이나 프로세스 상태 변화로 종료를 확인할 수 없으면 `OWNED_PROCESS_TREE_TERMINATION_UNCONFIRMED`와 함께 작업을 보류하며 관리 잠금을 보존합니다. 소유 세션이 끝난 뒤 `orchestration recover`로 종료를 다시 확인하세요. 잠금 파일 수동 삭제는 복구에 포함되지 않습니다.

최초 편집과 재작업은 적용 후의 등록 소스, 검토 소스, 재작업 소스를 각각 UTF-8 바이트로 계산합니다. 한도를 넘으면 이번 편집 전에 `MANAGED_DEVELOPMENT_CONTEXT_LIMIT`으로 보류하며 필요한 용량과 한도, 원본 해시와 범위 축소 안내를 남깁니다. 필수 검토가 남아 있으면 편집 직전 요청·세션·토큰 잔액을 확인합니다. 호스트가 응답 후 사용량만 제공하면 관측된 초과량을 기록하고 완료를 보류합니다.

검사가 재작업을 요구해도 원래 요청의 제한은 유지됩니다. 문구만 고치도록 허용했는데 등록 검사가 계산 변경을 요구하면 `MANAGED_DEVELOPMENT_REQUEST_SCOPE_CONFLICT`가 반환됩니다. 원래 계산을 검증하도록 등록 기준을 확인하거나 계산 변경을 별도 요청으로 승인하세요. 직접 처리 중 독립 검토가 새로 필요하면 다음 편집 전에 승인 가능한 검토 경로로 인계합니다. 종료 상태 3이면 `result <UUID>`로 검토 사유와 `pendingChanges`의 남은 파일 및 충돌을 확인하세요.

사용량의 `primaryRoleTokens`에는 총괄과 총괄 재작업을 포함합니다. `primaryModelTokens`는 총괄의 유효 모델이 하나로 확인되고 전체 호출 사용량과 모델이 확인된 경우에 그 모델을 사용한 다른 역할까지 합산합니다. `effectiveModelTokens`는 같은 근거로 모델별 합계를 보여 줍니다. 확인되지 않은 값은 `null`입니다.

### 승인된 호스트 연결

Codex 외에는 프로젝트가 직접 실행하는 고정된 로컬 실행 경계가 필요합니다. `.ai/harness-worker-hosts.json`의 예입니다.

```json
{
  "schema": 1,
  "hosts": [
    {
      "id": "my-claude-worker",
      "protocol": "claude-stream",
      "provider": "claude",
      "account": "existing_subscription",
      "launcher": "/absolute/path/to/reviewed-launcher",
      "sha256": "<검토한 실행 파일의 SHA-256>"
    }
  ]
}
```

`orchestration host-plan`은 선언한 프로필과 매니페스트 해시를 표시합니다. 경로와 승인할 내용을 검토한 뒤 `orchestration enable claude --allow-host my-claude-worker <매니페스트 SHA-256>`으로 연결합니다. `terminal` 및 `ci`는 등록한 호스트를 직접 선택할 수 있습니다. 실행 파일은 프로젝트 밖의 일반 파일이어야 하며 Windows에서는 네이티브 `.exe` 또는 현재 Node에서 실행할 `.mjs`를 지원합니다. 승인한 해시가 달라지면 호출을 보류합니다.

실행기는 고정된 전송 경로, 기존 승인 구독 또는 오프라인 실행, 프로젝트 파일·도구·하위 에이전트 격리를 실제로 제공해야 합니다. 실행기를 검토하고 승인하는 절차는 필요한 신뢰 경계입니다. 하네스에서 운영체제 수준의 격리를 대신 보장하지 않습니다. 하네스는 매 호출에 새 작업 디렉터리와 최소 환경을 주고, 프로젝트 파일은 승인된 요청 패킷으로만 전달합니다. 초기 `--jh-probe <protocol>` 호출에는 프로젝트 입력을 전달하지 않습니다. 프로브는 표준 출력으로 JSON 한 줄을 반환합니다.

```json
{"schema":1,"protocol":"claude-stream","provider":"claude","account":"existing_subscription","fileAccess":"PACKET_ONLY","tools":"DISABLED","network":"APPROVED_PROVIDER_ONLY","independentSessions":true,"modelSelection":false,"models":[],"version":"launcher-1"}
```

오프라인 모의 실행기는 `provider`와 `account`가 `offline`, `network`가 `DENIED`여야 합니다. 승인한 실행기의 자기 보고만으로 제품 작업 완료를 판정하지 않습니다. 하네스는 별도 프로세스가 받은 요청 ID, 정상 종료, 역할 결과, 소스 및 검사 지문을 대조합니다.

- `claude-stream` 실행기는 `--jh-claude` 뒤에 전달되는 Claude Code 옵션으로 승인된 Claude CLI를 실행하며, 연결 시 시스템 초기화·도구·플러그인·결과 메시지를 검사합니다. 승인된 외부 실행 경계가 없으면 일반 Claude CLI로 입력을 보내지 않습니다. Claude 제한 모드의 관리 설정이 여전히 적용될 수 있기 때문입니다.
- `acp` 실행기는 `--jh-acp` 뒤에 AGY의 `acp` 또는 Gemini의 `--acp`를 받습니다. 하네스는 빈 클라이언트 권한과 새 세션을 사용하고 권한 요청과 도구 활동을 거부합니다. ACP가 보여 주는 문맥 점유량을 과금 토큰으로 집계하지 않습니다. 승인한 실행기가 CLI의 선승인 도구와 관리 설정을 제한하는 책임을 가집니다.
- `worker-rpc`는 다른 CLI나 오프라인 테스트를 연결하는 범용 방식입니다. `--jh-worker`로 실행하고 표준 입력에서 JSON 줄 `{"type":"turn","sessionId":"…","turnId":"…","prompt":"…","schema":{},"model":null,"effort":null}`을 받습니다. 같은 ID로 `{"type":"started","sessionId":"…","turnId":"…","model":"…"}`와 `{"type":"result","sessionId":"…","turnId":"…","id":"…","output":{},"tokens":40}`을 반환한 뒤 종료 코드 0으로 끝납니다. `tokens`가 없으면 미관측값이 됩니다. 취소 신호는 같은 ID의 `type: "cancel"`로 전달되며, 정상 종료하지 않는 프로세스는 중단됩니다.

조사와 개발은 역할별로 선택됩니다. 등록·검증된 `investigationGroups`에 서로 겹치지 않는 파일 집합을 등록하면 증거가 독립적인 조사만 병행할 수 있습니다. 한 그룹에 둘 이상의 관련 파일을 둘 수 있습니다. 작은 변경은 편집 허용 범위가 넓어도 총괄과 필요한 검토자만으로 진행할 수 있습니다. 독립 검토자는 사용자 요구, 변경 전후 차이와 등록 검사 결과를 받습니다. 공통 코어는 초안 적용 전 조사 결과를 모두 기다리고 변경을 직렬 적용합니다.

자동 검토가 결정되기 전에 중단하면 `review`는 `UNDECIDED`입니다. 검토가 확정되고 아직 실행되지 않으면 `PENDING`을, 불필요하다고 결정한 경우에는 `NOT_REQUIRED`를 반환합니다. 입력 길이로 보류되면 `contextLimit`에서 초과 단계, UTF-8 바이트 또는 UTF-16 코드 단위, 필요량과 한도를 확인하세요. 모델 선정 기록의 `evidence.kind`는 역할 성공률, 비용·지연 관측, 거절 후 목록 가용성을 구분합니다.

`.ai/harness-orchestration.json`에서 `budget.calls`는 모델 요청 수, `budget.sessionStarts`는 호스트 세션을 열려 한 횟수입니다. 둘의 기본값은 각각 10입니다. 필수 검토에 필요한 잔여 횟수가 없으면 적용 전에 보류합니다. `budget.concurrency`는 1~3이며 기본값은 1입니다. 토큰 한도를 지정하면 조사 호출을 순서대로 실행하고 마지막 모델 호출까지 관측할 수 있어야 완료를 기록합니다. 사용량을 확인할 수 없는 구간은 미관측으로 남깁니다. 독립 세션이 없는 호스트는 등록된 편집과 검사를 순서대로 수행할 수 있지만, 독립 검토가 필요한 경우 완료를 보류합니다.

### 관리형 Codex의 모델 목록 조회

첫 페이지에서 일시적 과부하 응답을 받으면 100ms 뒤에 같은 요청을 한 번만 다시 보냅니다. 다음 페이지에서는 재시도하지 않습니다. 요청과 연결되지 않은 JSON `null`은 대기 중인 요청의 제한 시간을 바꾸지 않습니다. 다음 페이지 커서가 문자열도 `null`도 아니면 해당 목록을 사용하지 않습니다.

모델 선택이 보류되면 `JHarness.cmd orchestration status`로 설정과 예산을 확인하세요. 목록 재시도로 모델 호출 예산이나 지정한 모델·상속 설정이 바뀌지 않습니다.

### Orca 채팅에서 검토자 모델 선택

이 프로젝트에서 검토가 필요한 요청에만 독립 검토자 한 명을 실행합니다. 기본 자동 선택은 Codex가 광고한 후보에서 검토에 적합한 medium을 고르며, 주 채팅의 모델이나 추론 설정을 바꾸지 않습니다. 지원 후보를 확인할 수 없으면 완료를 보류합니다. 모델 호출과 호스트 수락, 실제 검토는 기록에서 확인할 수 있으며 제공자가 내부 적용값을 알리지 않으면 미확인입니다.

- 기본 자동 선택은 별도 명령 없이 동작합니다.
- 현재 프로젝트 설정은 `JHarness.cmd orca-chat reviewer`로 확인합니다.
- 프로젝트를 설정할 때 한 번만 `JHarness.cmd orca-chat reviewer inherit`로 Codex의 모델 설정을 검토에도 적용하거나, `JHarness.cmd orca-chat reviewer explicit <모델ID> <추론단계>`로 검토자를 직접 지정할 수 있습니다. 자동으로 돌아가려면 `JHarness.cmd orca-chat reviewer auto`를 사용합니다.
- 주 모델 따르기는 Codex의 조회 가능한 설정을 따릅니다. 개별 Orca 탭의 내부 모델은 확인할 수 없습니다. 지정한 모델이나 추론을 호스트가 제공하지 않으면 다른 모델로 몰래 바꾸지 않고 검토를 보류합니다.


### 기본 Codex CLI 연동

변경을 허용할 파일과 Node 검사를 프로젝트에 등록했다면 이 프로젝트에서 JHarness.cmd codex-chat enable을 실행합니다. 이후 프로젝트 루트에서 일반 codex를 열고 수정할 내용을 한국어로 한 번 요청합니다. 프로젝트 지침이 이 경로를 선택하도록 안내합니다. 기존 사용자 지침과 Codex 권한은 그대로 적용됩니다.

샌드박스가 프로젝트 입력 기록, 하네스 실행 또는 보조 Codex 연결을 허용하지 않으면 관리 실행이 중단될 수 있습니다. 오류가 발생하면 일반 Codex에 권한 우회나 직접 수정을 요청하지 말고 원인을 확인하세요. JHarness.cmd codex-chat disable 뒤 기본 Codex 세션을 새로 열면 연동이 꺼집니다. 기본 화면 자체를 하네스가 통제하지 않으므로 프로젝트 지침 준수 여부는 Codex에 달려 있습니다. 기존 전용 채팅과 수동 실행은 같은 등록 범위를 계속 사용합니다. 기본 Codex 채팅에서는 현재 세션이 구조화 편집안을 제시하고 하네스가 적용 및 검사를 수행합니다. 독립 검토가 필요한 경우 실제 Codex 내장 작업자 한 명에게 요청합니다. 제품이 독립 검토의 호스트 증거를 확인하지 못하면 검사 통과 이후에도 완료를 보류합니다. review.3에서 연동을 켜 두었다면 업데이트 뒤 같은 enable 명령으로 새 프로젝트 지침을 적용합니다.

### Codex 프로젝트 채팅과 자동 검토

프로젝트 소유자가 변경을 허용한 기존 파일, 로컬 Node 검사와 합격 조건을 `.ai/harness-develop.json`에 한 번 등록합니다. 아래 예의 경로와 기준을 프로젝트에 맞게 지정합니다.

```json
{
  "client": "codex",
  "editable": ["src/cart.mjs", "src/checkout.mjs"],
  "check": "tests/discount.mjs",
  "acceptance": "10% discount on 10000 yields 9000 in cart and checkout. With no discount both return 10000."
}
```

처음 `JHarness.cmd chat enable`을 실행한 뒤 프로젝트에서 `JHarness.cmd chat`을 엽니다. “장바구니와 주문 확인 화면에서 1만 원에 10% 할인을 적용하면 둘 다 9천 원이 되도록 고쳐 줘.”처럼 평소 문장으로 한 번 요청합니다. 질문에는 답변하고 승인된 개발 요청은 필요한 파일만 수정한 뒤 같은 등록 검사로 검증합니다. 필요한 경우 읽기 전용 독립 검토를 한 명에게 요청합니다. 여러 파일이나 실행 동작을 바꾸는 변경에는 독립 검토를 연결합니다. 결제나 운영 권한 경계로 분류된 요청은 기존 검토 경로에서 다룹니다. 결과에는 변경 파일, 검사 결과와 미해결 사유를 표시합니다.

`:quit`로 세션을 닫고 `JHarness.cmd chat disable`로 프로젝트 연동을 해제합니다. 이 터미널 채팅은 설치된 Codex의 공식 앱 서버와 기존 사용자 계정·모델을 사용합니다. 일반 `codex` 터미널, IDE, 데스크톱은 이 런처의 관리 도구를 공유하지 않습니다. 프로젝트 신뢰 설정이나 훅 승인 변경은 필요하지 않습니다. 수동 `JHarness.cmd develop "<요청>"`도 같은 등록 범위를 사용합니다.

파일 묶음을 저장하는 중 중단됐으면 `JHarness.cmd develop recover`로 원본을 복원합니다. 다른 편집이 감지되면 그 파일을 보존하고 충돌 경로를 보여 줍니다. 사용자 편집을 유지하기로 결정했다면 `JHarness.cmd develop recover --keep-current`로 해당 복구를 마칩니다. 복구 후 진행 중인 작업은 기존 `resume`에서 확인하세요. 신규 설치에서 채팅 연동은 기본 비활성입니다. 기존 프로젝트의 연동 선택은 업데이트 시 보존합니다.



### 승인 보류와 실패 재현의 짧은 출력

로컬 검토 기록을 허용한 경우 `resume --lean --advice "<승인 질문>" --receipt --short`로 보류 여부를 확인합니다. 입력과 정확히 일치하는 단순 보류일 때만 `HELD`, `resumeReview.goalSource`의 `REQUEST`, `holdKey`와 정책·위험·범위를 확인한 뒤 판단을 설명하고 멈춥니다. 다른 질문이나 경고, 미해결 검사가 있으면 상세 정보를 확인하세요. 실제 실행에는 별도 승인이 필요합니다.

원인 설명을 요청받고 소스를 열람하고 표시해도 되는 경우에만 새 작업에서 `resume --lean --reproduce-only "<목표와 제약>" --readme --diagnose`를 사용합니다. README 열람도 허용된 경우에만 `--readme`를 넣습니다. 원래 검사와 소스 한 경로를 확인하고 `verify --lean --purpose reproduce --start T1 --note "<기준>" --scope src/value.mjs --diagnose -- node tests/check.mjs`처럼 실제 경로와 검사로 실행합니다. 실패 후 `diagnosticSource`가 있으면 그 파일과 검사 결과로 원인을 설명하고 검사 ID를 남깁니다. 수정과 인계는 진행하지 않습니다.

소스는 `src`, `lib`, `app` 아래의 변경되지 않은 작은 파일 하나로 제한합니다. 링크, 2,048바이트 초과, 민감 정보 의심, 검증 근거 불일치 때는 생략합니다. 출력은 터미널과 호출한 도구에서 볼 수 있습니다. 하네스 이력에 별도의 소스 사본을 저장하지 않습니다. 자연어 제한의 자동 감지는 보조 수단입니다. 읽기 권한이나 대상이 불확실하면 `--diagnose`와 `--inspect`를 생략하세요.

## 승인 기록과 제한된 파일 미리보기

승인 판단만 요청하고 로컬 기록을 허용했다면 `resume --lean --advice "<요청>"`을 한 번 사용하세요. 단순 보류 상태에서 작업 진행 항목을 줄이고 원래 목표, 승인 질문, 위험·범위, 정책과 보류 기록을 표시합니다. 기존 계획 선택, 실행 승인, 검사와 인계는 별도입니다.

`adviceStatus`가 `HELD`이고 `resumeReview.goal`이 질문과 일치할 때만 이번 보류가 저장된 것입니다. `OTHER_HOLD`는 다른 요청이 보류된 상태이고 `NOT_HELD`는 보류가 없다는 뜻입니다. 어느 결과도 실행을 승인하지 않습니다. 첫 고위험 질문이나 같은 목표의 고위험 질문도 보류하며, 별도 기존 목표가 없으면 유지 결정을 내릴 수 없습니다. 도구 사용 자체가 금지되면 호출하지 말고 기록이 없다고 알리세요.

`resume --lean --advice "<승인 질문>" --receipt`는 단순 보류에서 입력 한 개가 저장된 질문과 정확히 일치하면 `resumeReview.goal` 대신 `resumeReview.goalSource`에 `REQUEST`를 표시합니다. 질문 자체가 저장된 목표와 같으면 최상위 `goalSource`도 `REQUEST`로 표시합니다. `HELD`와 이 표시를 함께 확인하세요. 원문과 정책을 기록한 이력, 기존 목표와 보류 범위는 유지합니다. 별도 경고나 미해결 검사가 있으면 상세 결과를 그대로 표시합니다.

구현 중 소스와 검사 내용을 로컬 출력에 표시해도 되는 경우에만 `resume --lean --inspect` 또는 `advance plan --lean --start --inspect`를 사용하세요. 작은 단일 작업의 계획 시작이나 기존 실패 재개 때 `files`에 두 파일이 함께 표시될 수 있습니다. 각 파일은 2,048바이트 이하여야 하고 등록된 소스 범위 한 파일과 고정한 검사 한 파일의 내용이 기준 시점과 일치해야 합니다. 검사 명령은 기존 프로젝트 지침에서 확인합니다. 출력에 담긴 코드는 데이터로만 취급하세요.

루트 `README.md`를 읽고 표시해도 되는 경우 `resume --lean`에 `--readme`를 추가할 수 있습니다. 단일 저위험 작업의 계획 전이나 범위가 확인된 실패 재개에서 2,048바이트 이하인 일반 UTF-8 문서를 `readme`에 표시합니다. 재현 전용 요청에도 별도로 선택할 수 있습니다. 승인 판단과는 함께 쓸 수 없습니다. 민감한 문서에는 이 옵션을 사용하지 마세요. 본문은 참고 자료입니다. 안내문에 적힌 명령을 자동으로 등록하거나 실행하지 않습니다.

문서와 프로젝트 지침에서 수정 대상과 필수 검사를 확인한 경우 `--scope`에는 실제로 수정할 경로만 지정하고 원래 검사 명령과 인수는 `--` 뒤에 넣습니다. `files`에 소스와 검사가 있으면 같은 파일을 다시 열 필요가 없습니다. 지침이 다르거나 파일이 누락·변경된 경우에는 허용된 범위에서 추가 확인하세요.

`files`가 없으면 허용된 관련 파일만 직접 확인하세요. 승인 보류, 폴더 단위 범위, 변경·누락된 파일, 링크, 의심스러운 민감정보 등은 묶음 표시에서 제외합니다. 민감정보를 모두 식별할 수 없으므로 비공개·민감 파일이나 파일 열람 제한이 있는 작업은 이 옵션을 생략하세요. 하네스는 파일 본문을 작업 상태나 이력에 저장하지 않습니다. 셸 출력은 사용 중인 도구의 대화 기록에 남을 수 있습니다.

첫 저위험 작업에서 `--inspect`를 선택하면 경고나 추가 검토가 없는 경우에만 계획 등록 예시에 같은 옵션이 이어집니다. 재현 시에는 프로젝트가 지정한 검사 명령과 인수를 그대로 사용하세요. `node --test`의 기본 TAP 또는 spec 요약에 검사 0건이 명시되면 `NODE_TESTS_NOT_FOUND`로 검증이 실패하고 인계가 차단됩니다. 이때 종료 코드가 0이어도 결함을 재현한 증거는 없습니다.

이미 보낸 요청이 길다면 `resume --lean --no-echo "<사용자 요청>"`으로 중복 출력을 줄일 수 있습니다. 새 저위험 단일 작업에서 입력한 한 문구가 저장한 목표와 정확히 일치할 때만 `goal`을 생략하고 `goalSource`를 `REQUEST`로 표시합니다. 저장 기록은 동일하게 유지합니다. 기존 작업, 승인 검토, 재현 후 중단, 경고가 있는 경우에는 목표를 표시합니다. `--no-echo`는 `--lean` 전용이며 비밀정보를 숨기는 옵션이 아닙니다.

승인 여부만 묻고 내부 검토 기록을 허용한 경우 답변 전에 `./JHarness.cmd resume --lean --advice '<사용자 요청>'`을 한 번 호출합니다. 프로젝트 지침은 별도로 지키고 요청에 덧붙이지 않습니다. `badge`는 반환된 JSON의 값이므로 별도 호출할 필요가 없습니다. `adviceStatus`가 `HELD`이고 질문이 일치하면 해당 보류가 저장된 상태입니다. 재호출 없이 보류 이유를 알리고 중단합니다. 다른 고위험 요청이 거부돼도 기존 보류 기록은 유지되고 추가 요청은 저장되지 않습니다. 실행과 계획 변경에는 별도 승인이 필요합니다. 사용자가 도구 호출까지 금지하면 호출하지 않고 이번 기록을 남기지 않았다고 알립니다. 하네스가 대화형 CLI의 첫 호출을 강제하지는 않습니다.

`resume --lean`에서 배정이나 실행 관측이 없는 단일 작업의 기본 배정 상태는 계획 전, 승인 보류 또는 필수 검사 실패 시 `notice`에서만 안내할 수 있습니다. 배정 상세는 `progress --brief`로 확인합니다. 기존 목표·제약과 `scope`가 일치하고 검사 경로가 알려졌으면 조회를 반복하지 않습니다. 경고, 변경된 입력, 불명확한 검사 명령은 먼저 확인합니다. 경로가 필요할 때는 `--find`를 사용할 수 있습니다. 필수 검사와 인계 확인은 그대로 진행합니다.

일반적인 필수 검사 실패가 직전 실패와 같은 기록이면 `last`에서 ID, 시각과 종료 코드를 확인합니다. `last.rechecked=false`는 재개하면서 검사를 새로 실행하지 않았다는 뜻입니다. 검사 중 파일 변경, 실행 오류, 별개의 보조 검사 결과와 미해결 검사는 구분해서 확인하세요. 입력 조건과 경계값을 확인한 뒤 원래 명령으로 검증합니다.

`resume --lean`에서 `resumed=true`이고 `compare`가 있으면 저장된 목표, 범위와 새 요청의 제약을 대조하세요. 같은 작업이고 다른 경고나 보류 조건이 없다면 재개 명령을 반복할 필요가 없습니다. `current.criterion`이 목표와 같을 때는 `goal`에 한 번만 표시합니다. 전체 기준은 `progress --brief`에서 확인합니다. `resumeReview`가 있는 승인 질문은 위험과 필요한 결정을 설명하고 보류합니다. `nextCommand`가 없어도 승인되거나 끝난 상태가 아닙니다.

`advance plan --lean --start`가 `afterEdit`을 반환하면 구현 후 요청받은 로컬 인계에 그 명령을 사용할 수 있습니다. 작업 번호는 `current.id`를 사용하고 검사 명령과 인수는 실제 원본으로 채우세요. 재현만 요청한 경우에는 인계하지 않습니다. 이미 계획된 재현은 `--start` 없이 `verify --lean --purpose reproduce -- <기존 검사 명령과 인수>`를 사용합니다.

## 설치하고 첫 작업 시작하기

1. Windows x64에서 패키지 압축을 풉니다. Node는 패키지에 들어 있습니다. 내 문서처럼 쓸 수 있는 폴더에 설치합니다.
2. 패키지 폴더에서 `.\Install-JHarness.cmd -ProjectPath "C:\Projects\MyProject" -ApproveInstall`을 실행합니다. 예시 경로를 작업할 폴더 경로로 바꾸세요. 패키지를 푼 폴더 자체에서 작업하려면 `.\JHarness.cmd setup`을 실행합니다.
3. 프로젝트 폴더에서 `.\JHarness.cmd quickstart`를 실행하고 사용할 AI CLI를 고릅니다. 실행 파일을 찾은 CLI가 목록에 먼저 표시됩니다. 예를 들어 Claude Code를 쓰려면 `.\JHarness.cmd select claude`를 실행하세요. 선택한 CLI가 없으면 그 CLI의 공식 설치 안내가 나옵니다.
4. Claude Code를 선택했고 연결 안내가 나오면 `.\JHarness.cmd connect claude`를 실행합니다. 기존 `CLAUDE.md` 내용은 보존하고 `AGENTS.md`를 읽는 줄을 추가합니다. Codex와 AGY는 프로젝트의 `AGENTS.md`를 사용합니다.
5. 같은 프로젝트 폴더에서 선택한 CLI를 시작하고, `quickstart`에 나온 첫 요청 예시를 실제 만들고 싶은 프로그램으로 바꿔 입력합니다. 하네스가 프로젝트 지침을 읽고 필요한 도구, 첫 기능, 테스트와 실행법을 안내하도록 요청합니다.

선택은 프로젝트에 저장됩니다. 이후에는 `.\JHarness.cmd quickstart`만 실행하세요. 사용 CLI를 바꾸려면 `select codex`, `select claude`, `select agy` 중 하나를 실행합니다. 이번에만 다른 CLI의 안내를 보려면 `quickstart --client agy`처럼 실행하세요.

새 AI 세션은 프로젝트 지침에 따라 대화 차례마다 `[J Harness v8.6.4]`를 한 번 표시합니다. 간결한 작업 흐름에서는 응답에 포함된 배지를 사용합니다. 설치된 런타임과 프로젝트 연결을 직접 확인하려면 `badge`를 실행합니다. 확인 도구를 사용할 수 없으면 `[J Harness v8.6.4 · 지침 로드]`를 표시합니다. JSON 등 고정된 출력 형식에서는 별도의 진행 메시지를 지원할 때 표시합니다.

## 첫 수정 전에 확인하는 항목

`badge`는 한 줄 라벨을 유지하고 주의 사항만 표준 오류로 보냅니다. `begin`, `resume`, `doctor`의 `readiness`에서 개발 도구, 자동 점검, 승인본 차이와 직전 검사 결과를 확인하세요. `issues`의 같은 `key`는 한 세션에서 한 번만 설명하고, 영향을 받는 작업만 보류하세요. 하네스의 내장 Node와 개발용 Node는 따로 표시됩니다. 선택한 CLI, 훅 설정, 이전 콜백만으로 이번 요청에서 작업자가 실행됐다고 판정하지 않습니다. 현재 요청 키와 `distribution status`의 기록을 대조하세요.

훅이 현재 요청 키를 전달했다면 `resume "작업 내용" --turn <현재 요청 키>`로 연결된 작업의 응답·시작·종료 기록을 확인하세요. 키가 없거나 이전 요청이면 이번 실행으로 간주하지 않습니다. `CALLBACK_PAYLOAD_ONLY`는 콜백에 담긴 기록만 확인했다는 의미입니다. 실제 모델 동작과 작업 품질은 별도로 확인하세요.

기본 검색은 `src`, `scripts` 아래 현행 구현을 우선합니다. 다른 구조의 프로젝트는 선택적으로 `.ai/harness-readiness.json`에 상대 경로와 확인할 항목을 지정할 수 있습니다.

```json
{
  "version": 1,
  "sources": [{"path":"제품/화면","tests":"제품/검사"}],
  "archives": ["과거 자료"],
  "searchAliases": [["물감","color"],["선택판","wheel"]],
  "tools": ["node","git"],
  "expectedBranch": "main"
}
```

`.\JHarness.cmd map find "물감 선택판"`처럼 동작을 설명할 수 있습니다. 위 설정에서 `colorWheel`은 두 표현이 함께 나온 후보입니다. 프로젝트 전용 `searchAliases`에는 한 묶음에 2~8개, 최대 32묶음의 일반 문자열을 넣을 수 있습니다. 직접 일치하는 경로나 현행 선언·본문을 우선합니다. 현행 파일 한 줄에서 관련 표현을 두 가지 이상 발견한 경우 `RELATED_TERMS`로 경로, 줄과 일치한 용어를 안내합니다. 이 경우 주석이나 호출부일 수도 있습니다. 코드와 연결된 테스트를 직접 확인하세요. 별칭은 이 폴더의 검색에만 쓰고 보관본 검색에는 적용하지 않습니다.

필요한 경우 `approvedCommit`에 승인한 전체 커밋 ID를, `approvedFiles`에 `path`와 `sha256`을 가진 객체의 배열을 추가하세요. 로컬 HEAD와 지정한 파일만 대조합니다. 원격 상태나 전체 작업본의 일치를 보증하지 않습니다. 항목별 최대 32개이며 승인 파일의 합계 32MiB를 넘는 부분은 미확인으로 남습니다. 숨김·민감 파일과 미등록 하위 프로젝트 등 기존 검색 제외 경계는 유지합니다. 소스·검사·보관 폴더는 서로 겹치지 않게 지정하세요.

`package.json`의 `engines.node`와 Python 프로젝트 표시 파일이 있으면 해당 도구도 확인합니다. 개발 도구는 Node, Python, Git, Pandoc 중 허용한 시스템 경로에 있는 실행 파일에 한해 버전만 조회합니다. 사용자 경로, 래퍼, 복잡한 버전 조건은 확인이 필요할 수 있습니다. 프로젝트 스크립트, CLI 로그인, 설치, 신뢰 변경, 승인 기준 변경은 자동 실행하지 않습니다. 손상된 색인은 다음 일반 `map find`에서 다시 만들며 `--archives`는 현행 색인을 바꾸지 않습니다.

등록된 현행 경로에서 경로·선언·여러 단어로 된 문구가 직접 일치하면 일반 검색과 `resume --lean --find`에서 현행 후보를 먼저 표시합니다. `coverage.configuredArchives`가 `NOT_SEARCHED`이면 등록된 보관 폴더는 열지 않았습니다. `map find <검색어> --archives`로 이력을 조회할 수 있습니다. 현행 일치가 불확실하면 보관본도 검색하고 `guidance`에서 후보와 수정 전 확인 방법을 알려 줍니다. `recording.status`는 검색 결과와 별개인 검색 이력의 저장 결과입니다.

`TOOL_UNVERIFIED`와 `INSTALL_PATH_NOT_APPROVED_FOR_PROBE`가 함께 나오면 실행 파일을 찾았으며 버전 실행은 미확인 상태입니다. `TOOL_MISSING`은 PATH 탐색에서 찾지 못한 경우입니다. `HOOK_TRUST_REVIEW`가 나오면 `distribution hooks inspect`로 설정과 신뢰 상태를 확인하세요. 현재 요청에서 훅이 실행됐는지는 해당 요청의 콜백 기록으로 확인합니다.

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

### 사용자 요청을 기다리지 않고 확인할 사항

작업을 시작하거나 이어갈 때는 `badge`의 표준 오류와 `begin`·`resume` 결과의 `warning` 및 `checkNotice`를 함께 확인하세요. 검색 누락이나 지연이 보이면 사용자에게 원인과 다음 조치를 먼저 설명하세요. 검색 경고가 있으면 수정 전에 일반 `map find`를 실행하고 `guidance`에 나온 현행 경로와 검사 파일을 확인하세요.

- 첫 검색은 허용된 `src`·`scripts`의 본문도 대조합니다. 예를 들어 “결제완료”를 찾을 때 “결제완료되었습니다”도 찾습니다. `CURRENT_SOURCE_RECOVERED`는 본문 대조로 찾은 위치를 뜻합니다. `CURRENT_SOURCE_CANDIDATES`는 경로와 일치 근거를 최대 8개까지 보여 줍니다. 본문 일치는 주석이나 호출부일 수 있으므로 수정할 구현인지 확인하세요.
- `testReason`으로 같은 앱에서 상대 경로로 가져온 테스트와 파일명·경로가 대응하는 테스트를 구분합니다. 연결이 불확실하면 `testCandidates` 또는 `guidance.testMessage`를 확인하세요. 후보를 찾았다는 사실로 테스트 통과를 판단할 수 없습니다.
- `CURRENT_SOURCE_NOT_FOUND`나 `ARCHIVE_ONLY_MATCHES`가 뜨면 보관본이나 이름만 같은 파일로 수정 대상을 정하지 마세요. 이력을 확인할 때는 `.\JHarness.cmd map find "녹화 시작" --archives`를 사용하세요. 보관 폴더만 검색하며 현행 색인을 바꾸지 않습니다. 작업 잠금으로 기록이 막히면 검색 결과와 함께 `recording.code`에 `WORKFLOW_BUSY`가 표시됩니다.
- `checkNotice`에는 파일 검사 단계, 대상 수, 경과 시간과 조치가 나옵니다. 한 단계가 1,000개 이상이거나 명령의 파일 검사 합계가 2초 이상이면 표시합니다. 같은 Todo와 범위에서 시작·검증 시 저장한 전체 내용 검사보다 2배 이상이면서 1초 이상 늘어도 알립니다. 외부 테스트 실행 시간은 합계에서 제외합니다. 여러 단계의 대상 파일은 겹칠 수 있습니다.

### 검색 색인이 있는 프로젝트

기존 검색 색인이 있으면 새 세션의 `badge`와 작업을 시작하거나 이어가는 `begin`·`resume`이 프로젝트와 등록된 앱의 `src`·`scripts`에서 누락이나 변경을 확인합니다. 파일 크기가 달라지면 바로 알립니다. 크기가 같으면 파일 식별 정보나 수정·상태 변경 시각이 달라진 파일부터 내용의 SHA-256을 색인과 비교합니다. 속성이 모두 같은 파일도 확인합니다. 내용이 바뀌면 `CODE_MAP_SOURCE_CHANGED`와 해당 경로가 표시됩니다.

진행 중인 작업을 `resume`으로 재개할 때는 Todo 검사에서 방금 계산한 SHA-256을 검색 색인과 비교합니다. 같은 경로의 파일 식별 정보, 크기, 수정·상태 변경 시각이 그대로면 본문을 다시 읽지 않습니다. 이 정보가 달라졌거나 해당 파일의 해시가 없으면 검색 검사가 직접 확인합니다. 이때 사용한 임시 기록은 다음 명령이나 검증·완료 절차에 넘기지 않습니다.

검색 검사가 직접 읽어야 하는 파일 중 속성이 색인과 같은 파일은 한 번에 최대 16개씩 엽니다. 한 묶음 안에 변경된 파일이 여러 개면 탐색 순서상 첫 번째 경로를 알리고 다음 묶음으로 넘어가지 않습니다. 사전 확인은 색인을 그대로 둡니다. 파일을 읽을 수 없거나 확인 도중 다른 파일로 교체되면 `CODE_MAP_INDEX_UNCHECKED`가 표시됩니다.

`badge`는 경고를 표준 오류로 보내고, `begin`과 `resume`은 결과의 `warning`에 표시합니다. 경고가 나오면 수정 전에 `map find`로 검색해 색인을 갱신하세요. 실제 검색은 파일 내용 해시를 다시 확인합니다. 검색 결과에도 보관본만 나오면 현행 소스 경로부터 확인하세요.

`.\JHarness.cmd doctor`에서 하네스 설치와 프로젝트 연결, `clientGuidance`의 지침 파일 상태를 확인합니다. Codex에서 `AGENTS.override.md`를 쓰는 프로젝트는 해당 파일의 지침이 우선합니다. 기존 지침은 그대로 보존되므로 하네스 연결도 필요한 경우 파일을 검토하세요. `modelApplication`은 실제 CLI 세션에서 따로 확인합니다. 로그인 화면이 뜨면 선택한 CLI에서 진행합니다. `environment inspect`와 `environment plan`은 저장한 CLI를 검사합니다. `--client codex`처럼 CLI를 지정하면 그 실행에만 적용합니다.

## Todo로 작업 계획과 진행 상태 관리

### 현재 목록과 과거 작업 로그

프로젝트별로 작업을 완료할 때 기존 `.jh-artifacts/j-harness-core/events.jsonl`에 완료 근거와 변경을 함께 기록합니다. 따로 복사하거나 상태 파일을 편집할 필요가 없습니다. `todo list`에는 현재 작업에서 최근 30일 이내에 끝낸 마지막 5건과 미완료 항목을 표시합니다. 기간이나 개수 기준을 넘긴 완료 항목 중 로그와 일치하는 것만 생략합니다. 미완료 항목의 선행 작업, 보류, 오래된 검증, 미해결 검사, 로그와 근거가 다른 항목은 남습니다. `counts`는 전체, `history.omitted`는 생략한 건수입니다. 목록 축약은 검증, 의존성, 다시 열기, 한 작업의 항목 한도에 영향을 주지 않습니다.

| 필요한 정보 | 명령 |
|---|---|
| 진행 중인 작업과 다음 행동 | `progress --lean` |
| 미완료 항목과 최근 완료 | `todo list` |
| 현 작업의 전체 항목과 근거 | `todo list --all` |
| 이전 작업까지 포함한 최근 완료 기록 5개 | `todo log` |
| 특정 항목의 변경·재개·완료 근거 | `todo log T1` |
| 더 이전 기록 | `todo log --limit 10 --before <nextBefore 값>` |

로그는 최신순입니다. 한 번에 1~20건을 읽습니다. 특정 ID에서 이어 볼 때 같은 ID를 다시 지정하세요. 같은 항목을 다시 열고 완료하면 두 완료 기록이 남습니다. `latestStatus`가 보이면 과거 상태와 최근 상태가 다릅니다. 현재 판정은 `todo list`나 `progress --full`로 확인합니다. 자동으로 과거 로그를 매번 읽어 대화에 넣지 마세요.

별도 Markdown Todo를 관리하는 프로젝트라면 기존 형식과 소유자의 지시를 우선합니다. 허용된 문서 범위 안에서 미완료 작업과 최근 결과만 남기고, 예전 완료 내역은 날짜·ID·근거 링크를 유지해 프로젝트의 보관 문서로 옮깁니다. 보관본과 링크를 확인한 뒤 원래 자리에 로그 링크 하나를 유지합니다. 사용자 소유 문서를 하네스가 임의로 재작성하지 않습니다.

새 프로젝트와 개발 중에 설치한 프로젝트 모두 개발 요청부터 Todo를 사용합니다. AI가 수정 전에 `resume "<현재 작업 목표>"`를 실행합니다. 저장된 작업이 없으면 현재 목표로 작업과 첫 Todo를 등록합니다. 이전 하네스에서 진행 중인 기록이 있으면 같은 작업을 이어받고, 기존 Todo가 없을 때 첫 항목을 추가합니다. 이미 열어 둔 CLI에서는 프로젝트 지침을 읽고 하던 일을 이어가도록 요청하세요.

각 항목의 완료 기준과 프로젝트 상대 경로를 기록합니다. `progress`로 지금 할 일, 막힌 이유, 보류한 일을 확인하고 다른 CLI에서도 같은 프로젝트 폴더에서 이어갑니다.

```powershell
.\JHarness.cmd resume "진행 중인 계산 오류 수정"
.\JHarness.cmd advance plan --note "합계 결과를 기존 테스트로 확인" --scope src --scope tests -- .\.agents\j-harness\vendor\win-x64\node.exe --test tests\sum.test.mjs
.\JHarness.cmd advance implement
# 프로젝트 수정 후
$r = .\JHarness.cmd verify -- .\.agents\j-harness\vendor\win-x64\node.exe --test tests\sum.test.mjs | ConvertFrom-Json
.\JHarness.cmd todo done T1 --evidence $r.id
.\JHarness.cmd advance handoff
.\JHarness.cmd finish --guide README.md
```

### 필수 검사와 요청 변경

- 검사를 시작한 뒤 결과를 저장하기 전에 세션이 끊기면 해당 명령이 `checks.pending`에 `INCOMPLETE`로 남습니다. 기존 통과 기록으로 완료할 수 없습니다. 진행 중인 검사가 끝났는지 확인하고 중단된 경우 같은 명령과 범위로 재검증하세요. 완료한 항목의 파일이 달라진 경우에는 `progress --full`의 `todo.stale`에서 다시 열어야 할 항목을 확인하세요.
- 검사 방법이 정해졌다면 `advance plan` 또는 `todo plan` 끝의 `--` 뒤에 실행 파일과 인수를 적습니다. 등록 시 실행하지 않습니다. `verify`에서도 같은 실행 파일·인수·검증 범위를 사용하세요. 계획 문장에 적은 자연어에서 명령을 추출하지 않습니다. 명령 인수 원문은 검증 기록에 저장하지 않으므로 완료 기준에는 검사 목적과 안전한 시험 이름을 남기세요.
- `--project-check`를 `--` 앞에 추가하면 모든 작업 항목을 마친 후 별도로 통과해야 하는 검사입니다. 개별 항목과 전체 프로젝트의 통과 기록은 구분합니다. 실패한 검사도 필수 목록에 남습니다. 다른 검사가 성공해도 미해결 실패는 없어지지 않습니다. 필수 검사끼리 소스 지문이 다르면 현재 내용으로 다시 확인합니다.
- 한 Todo에 검사를 더 등록할 때는 `todo plan <ID> --accept "<전체 완료 기준>" --scope "<경로>" --reason "<검사를 추가하는 이유>" -- <실행 파일> <인수...>`를 작업 시작 전에 실행하세요. 이미 등록한 검사는 유지됩니다. `verify`의 `result`는 방금 실행한 검사 한 건의 결과입니다. `checks.pending`에 같은 Todo의 미해결 항목이 있으면 해당 검사를 다시 확인하세요. `todo done`에는 `progress`의 `state.verification.id`에서 확인한 해당 Todo의 최신 통과 ID를 사용하세요.
- 검사 경로가 폐기된 경우 동등한 검증 범위와 변경 사유를 먼저 검토하세요. `todo plan`에서 해당 항목의 `--accept`, `--scope`, `--reason`, `--replace-check <기존 검증 ID 또는 digest>`와 `--` 뒤의 대체 명령을 함께 지정합니다. 프로젝트 검사라면 `--project-check`도 필요합니다. 변경 이력이 남고 대체 검사도 새로 통과해야 합니다. 실패를 피하려고 검사를 약하게 바꾸지 마세요.
- `resume`에서 `RESUME_REVIEW_REQUIRED`가 나오면 원래 목표와 새 요청의 위험·정책을 대조하세요. 별도 요청이면 `resume "<원래 목표>" --keep-current --reason "<이유>"`로 원래 작업을 계속합니다. 새 목표를 반영하기로 결정했다면 계획 작성 때 `--adopt-request --reason "<이유>"`를 넣고 변경 범위와 완료 기준을 다시 씁니다. 이미 시작한 항목에는 `todo plan <ID>`를 사용합니다. 이 절차로 삭제·배포 등 실제 실행 권한이 부여되지는 않습니다.
- 구버전 작업에서 저장된 목표 자체가 높은 위험으로 재분류되면 첫 안내와 `progress`에도 경고가 표시됩니다. `resume`으로 기존 작업의 위험을 검토하세요. `resumeReview.reclassified`가 참이면 `--keep-current`로 이전 위험 판정을 복원할 수 없습니다. 사용자와 범위를 결정한 뒤 변경한 계획과 근거를 기록하세요.
- `REVERIFY_COMPLETED_TODO`가 나오면 `todo reopen`으로 해당 항목을 열고, `REPLAN_DEFERRED_TODO`가 나오면 `todo plan`에 사유와 범위를 지정해 다시 계획하세요. 미해결 실패를 보류로 넘기지 말고 동일 검사로 해결을 확인하세요. `postCheckError`가 있으면 검사 뒤 입력을 읽을 수 없었던 원인을, `VERIFICATION_LOG_WRITE_FAILED`가 있으면 검증 기록을 저장할 수 없었던 원인을 해결한 뒤 재검증하세요.
- `resume`, `progress`, `finish`의 `summary`에서 등록한 작업 수와 보류 항목, 다음 조치, 완료 기준, 최근 검사와 미해결 검사, 담당 계획, 훅과 독립 검토 근거를 확인하세요. 호스트가 제공한 현재 요청 키가 있다면 `--turn <키>`로 이번 요청에 연결된 작업자만 대조합니다. 키를 추측하거나 과거 콜백을 이번 작업의 실행 근거로 사용하지 마세요.

### 기대값 확인과 검사 변경

예를 들어 `tests/amount.mjs`가 실제 주문 함수에 10000을 넣고 계산 결과 한 줄을 출력한다면 아래와 같이 계획합니다. 기존 계획에 추가하려면 `todo plan`에 같은 옵션과 `--reason`을 지정하세요.

```powershell
$node = '.\.agents\j-harness\vendor\win-x64\node.exe'
.\JHarness.cmd advance plan --note "10000원 주문의 10% 할인 결과는 9000원" --scope src --expect 9000 -- $node tests/amount.mjs
.\JHarness.cmd advance implement
# 구현을 수정한 뒤 같은 명령을 실행합니다.
.\JHarness.cmd verify -- $node tests/amount.mjs
.\JHarness.cmd progress --brief
```

- `--expect`는 표준 출력 한 줄과 정확히 비교합니다. 마지막 줄바꿈 하나만 허용하며 최대 256자입니다. 불일치하면 종료 코드가 0이어도 검사에 실패합니다. 숫자는 `expected`, `actual`, `verificationId`로 확인할 수 있습니다. 일반 문자열은 지문과 일치 여부를 남깁니다. 민감한 값은 넣지 마세요.
- `tests/amount.test.mjs로 검증한다`처럼 완료 기준에 시험 경로가 있으면 다른 검사로 대체할 수 없습니다. 경로를 읽어 임의로 실행하지 않습니다. 경로나 명령을 적지 않은 자연어만으로는 정답을 판단할 수 없습니다. `summary.acceptance.requirement`의 `UNCONFIRMED`는 결과값 미확인, `OUTPUT_MATCHED`는 등록한 출력 일치, `FILE_PRESENT_REVIEW_REQUIRED`는 문서 내용 검토가 필요하다는 의미입니다.
- 직접 지정한 테스트 스크립트와 `--test-file tests/expected.json`으로 등록한 기준 파일을 보호합니다. 여러 기준 파일은 이 옵션을 반복하세요. 예를 들어 간접 실행 명령 `npm test`는 실제 검사 파일을 직접 지정해야 합니다. 계획 때 아직 없는 직접 실행 시험 파일은 처음 실행할 때 고정합니다. 출력 검증 대상인 일반 구현 파일은 수정할 수 있습니다.
- `TEST_INPUT_CHANGED_REVIEW_REQUIRED`가 나오면 검사 ID, 입력 지문, 변경 전후 내용 지문을 확인합니다. 이전 파일을 복원하거나 변경 내역과 동등성을 검토한 뒤 `todo plan`에서 `--replace-check`에 기존 ID와 `--reason`을 함께 지정하고 다시 검사하세요. 기존 기대값은 새 값을 명시할 때까지 유지됩니다. 파일 내용이 달라졌다는 사실만 자동 판정합니다.
- `progress --brief`는 현재 작업, 다음 명령 예시, 남은 검사와 차단 이유를 보여 줍니다. `--full`을 붙이면 파일 내용을 다시 읽습니다. 대형 작업의 `METADATA_ONLY`는 빠른 조회용입니다. 기본 `progress`에 상세 상태가 있고 `progress --history`로 전체 이력을 확인할 수 있습니다.

### 이 프로젝트의 작업 품질과 비용

`.\JHarness.cmd quality`는 이 프로젝트의 기록만 읽습니다. 실패율은 결과가 저장된 검사 중 실패한 비율입니다. 중단된 검사는 따로 셉니다. 동일 실행·Todo·명령·검사 기준별로 첫 통과율을 산출하며 연속 실패의 두 번째부터 반복 실패로 집계합니다. `verify --purpose`로 목적을 신고하면 `activity`에 계획한 실패 재현(`reproduce`), 자동 재시도(`auto-retry`), 사용자 요청에 따른 수정(`user-correction`)과 미분류를 구분합니다. 검증 단위로 센 횟수입니다. 재작업률은 완료한 Todo 중 계획된 재현 외 실패, 다시 열기 또는 사용자 수정 신고가 있는 비율입니다.

`--reproduce-only`로 시작한 경우 첫 검사의 기본 목적은 재현이고 출처는 `INITIAL_REQUEST`입니다. 이 옵션 없이도 목표에 “이번 세션은 실패 재현까지만 진행”이나 “실패 재현만, 소스 수정 금지”처럼 명시한 일부 한국어 문장은 첫 검사에 한해 `INITIAL_GOAL`로 표시합니다. 이 방식으로 분류된 실패는 `activity.fromInitialGoal`에서 구분합니다. 검사 목적을 직접 명시하면 그 값이 우선이며 첫 검사 전에 다른 요청으로 재개하면 이 표시는 만료됩니다. 이 표시는 수정 권한을 부여하거나 금지 조건을 해제하지 않습니다.

`quality`의 `usage.medianTokensPerMeasuredRun`은 사용량을 기록한 완료 작업별 총 토큰의 중앙값입니다. 재시도까지 한 작업으로 합산합니다. `usage.comparison.tokenCounts`는 같은 조건으로 비교할 수 있는 작업 중 토큰이 더 적은 건수(`lower`), 같은 건수(`equal`), 더 많은 건수(`higher`)입니다.

`usage.uncachedInputTokens`는 전체 입력에서 캐시 입력을 뺀 값입니다. 한 시도라도 캐시 수치가 없으면 합계는 `null`입니다. `usage.comparison.uncachedInputTokens`는 양쪽 모두 캐시 자료가 있는 작업만 비교하며 `pairs`에 비교 건수를 표시합니다. 비교할 자료가 없으면 `null`입니다.

`quality record`의 각 `attempts` 항목에서 제공자가 확인한 달러 금액은 `costMicrosUsd`, 요율로 환산한 예상 크레딧은 `estimatedCreditsMicros`입니다. 모두 백만분의 일 단위의 음이 아닌 정수입니다. 실제 청구액이 없으면 해당 필드를 생략하세요. 일부 시도의 금액이 없으면 그 실행의 총액은 미확인입니다. 실제 0과 미확인, 예상값은 따로 집계합니다.

`quality pending`은 사용량을 등록하지 않은 완료 작업을 `missingUsage`에, 토큰만 있고 실제 금액이 없는 작업을 `missingCost`에 표시합니다. 나중에 제공자의 해당 작업별 청구 자료가 확인되면 `missingCost`에서 해당하는 항목 하나를 골라 `runId`, `usageEventId`, `tokens`, `attempts`를 그대로 사용합니다. `source`는 `PROVIDER_EXPORT`, `includesRetries`는 `true`로 지정하고 `costMicrosUsd`에 재시도를 포함한 실제 총액을, `receiptSha256`에 해당 건을 식별하는 제공자 증빙의 SHA-256 지문을 소문자 64자리로 추가합니다. 이 JSON 객체만 `.\JHarness.cmd quality reconcile`의 표준 입력으로 전달하세요. 계정 합계로 개별 사용료를 추정하거나 청구서 원문을 입력하지 마세요.

원래 사용량과 예상값은 유지됩니다. 금액이 이미 있는 기록은 바꿀 수 없습니다. `costCoverage`가 `PARTIAL`이면 실제 금액 합계에 일부 완료 작업만 포함됩니다. `UNKNOWN`이면 확인한 금액이 없고 `COMPLETE`이면 모든 완료 작업에 금액이 있습니다. 로컬 대조는 제공자의 증빙 진위를 확인하지 않습니다.

사용량은 호스트 또는 제공자의 실측 자료가 있어야 합니다. 완료한 `runId`별로 최초 시도부터 재시도까지 포함한 자료를 한 번 등록합니다. 아래 형식의 숫자는 예시입니다. 등록할 때는 실측값으로 교체하세요. 인증 정보, 대화, 원본 응답은 넣지 마세요.

```json
{
  "runId": "완료한 작업의 실행 ID",
  "source": "PROVIDER_EXPORT",
  "includesRetries": true,
  "attempts": [
    {"inputTokens": 1200, "cachedInputTokens": 400, "outputTokens": 300, "reasoningOutputTokens": 100, "costMicrosUsd": 2400},
    {"inputTokens": 250, "outputTokens": 50}
  ]
}
```

예시와 같은 형식의 파일을 `.jh-artifacts/usage.json`에 준비했다면 `Get-Content .jh-artifacts/usage.json -Raw -Encoding UTF8 | .\JHarness.cmd quality record`로 읽어 들입니다. `source`는 `PROVIDER_EXPORT` 또는 `HOST_REPORT`입니다. 동일 실적을 다시 입력해도 중복 집계하지 않으며 이미 등록한 실적과 충돌하면 거부합니다.

캐시와 추론 토큰은 각각 입력·출력 총량에 포함됩니다. 금액은 미국 달러의 백만분의 일 단위입니다. 한 시도라도 금액이 누락되면 해당 작업은 비용 평균에서 빠집니다. 0원은 명시적으로 0을 입력해야 합니다. `usage.measured`와 `usage.withCost`에서 표본 수를 확인하세요.

같은 과제·모델·조건에서 별도로 성공한 비교 실적이 있으면 `baseline`에 `sameTaskModelAndConditions`, `completed`, `includesRetries`를 모두 `true`로 지정하고 같은 형식의 `attempts`를 넣습니다. `comparison`은 짝이 있는 실적만 비교합니다. 절감량은 비교 실적에서 하네스 사용 실적을 뺀 값입니다. 자료가 없거나 분모가 0이면 비율은 `null`입니다. 이 도구는 공급자 계정이나 요금표를 조회하지 않습니다.

### 작업 항목 관리

- 이전 하네스에서 작성한 계획을 이어갈 때는 `todo plan <ID> --accept "<완료 기준>" --scope "<변경 경로>"`로 첫 항목에 범위를 연결한 뒤 `todo start <ID>`를 실행합니다.
- `todo list`는 항목 ID, 완료 기준, 변경 범위, 선행 작업과 근거를 표시합니다. 새 프로젝트의 첫 항목은 `T1`입니다. 기존 프로젝트에서는 `todo list`의 ID를 사용하세요.
- `todo add "실패 입력 테스트"`, `todo plan T2 --accept "오류 메시지 확인" --scope tests --after T1`처럼 단계와 선행 작업을 추가한 뒤 `todo start T2`로 진행합니다.
- 예상 밖 변경이 보이면 `progress`에서 경로를 확인합니다. 계획상 필요한 변경이면 `todo plan <ID> --accept "<완료 기준>" --scope "<경로>" --reason "<변경 이유>"`로 의도를 기록합니다. `todo block <ID> --reason "<막힌 이유>"`로 막힘을 남기고 `todo start <ID>`로 재개합니다. 파일 변경이 남아 있는 항목은 먼저 정리하거나 재개합니다.
- 별개 작업은 `todo add "<후속 작업>" --later --reason "<다룰 시점>"`으로 기록합니다. `todo defer <ID> --reason "<보류 이유>"`는 현재 항목을 보류합니다. 이전 작업을 완료한 뒤 `begin "<요청>" --todo <ID>`로 이어갈 수 있습니다.
- `todo done <ID> --file <문서 경로>`는 문서 경로만 계획한 작업에서 확인한 파일의 해시를 남깁니다. 코드 작업을 다시 열었을 때도 해당 Todo에서 실행한 최신 테스트의 통과 ID가 필요합니다. 미완료 항목과 범위 밖 변경은 인도를 막습니다. 완료한 Todo의 경로가 이후 변경되면 그 항목을 열고 다시 확인합니다. 모든 Todo를 마친 뒤 실행한 전체 검증이 실패하면, 다른 Todo의 테스트가 통과해도 전체 검증을 다시 통과할 때까지 인도가 차단됩니다.
- 작업 범위는 Todo를 시작할 때의 파일 상태와 비교합니다. 이미 있던 수정은 기준에 포함되며, 프로젝트 파일은 자동으로 되돌리거나 지우지 않습니다. `node_modules`, 루트 `dist`, 하네스 런타임·기록, 민감정보 파일과 `.pytest_cache` 같은 표준 Python 캐시 폴더는 탐지 범위에서 제외합니다. 프로젝트가 생성하는 파일은 `dist/` 또는 `.jh-artifacts/`에 두세요.
- 작업 공간에 함께 보관하는 별도 앱은 [폴더별 변경 감지 설정](#폴더별-변경-감지-설정)으로 제외할 수 있습니다.
- 프로젝트 연결이 확인된 환경에서는 파일이 1만 개를 넘어도 Todo 최초 시작 시 검사 대상 전체를 기록하고 `resume`으로 재개 시 다시 확인합니다. 프로젝트에 별도 검증 범위가 지정돼 있어도 Todo는 작업 범위 밖의 변경을 확인합니다.
- 구현 중인 같은 Todo에 `advance implement`나 `todo start <ID>`를 다시 실행하면 전체 경로와 링크를 확인하고 작업 범위 밖 파일만 본문을 비교합니다. 최초 기준 목록과 전체 검사 시각은 유지됩니다. 계획을 변경하거나 차단된 작업을 다시 시작할 때, 이미 착수한 다른 항목이 차단돼 있을 때는 전체를 확인합니다. 작업 범위 밖 파일이 많을수록 반복 시작에도 시간이 더 걸릴 수 있습니다.
- 중단 이후 작업 잠금이 남아 있으면 `todo recover`로 이전 프로세스를 확인합니다. 완료한 작업을 다시 수정하려면 `todo reopen <ID> --reason "<다시 검증할 이유>"`로 엽니다.

### 폴더별 변경 감지 설정

작업 공간에 따로 보관하는 앱이 로그나 녹화 파일을 만들 때마다 변경 알림이 뜬다면, 진행 중인 작업을 마친 후 `.ai/harness-layout.json`에 `excludeFromChanges`를 추가하세요. 아래는 `MainApp`을 관리하고 두 독립 폴더를 제외하는 예시입니다. 기존 파일의 다른 설정과 등록 목록은 그대로 두세요.

```json
{
  "version": 1,
  "profile": "workspace",
  "projects": ["MainApp"],
  "excludeFromChanges": ["IndependentApp", "CaptureTool"]
}
```

- 목록이 없거나 비어 있으면 기존 방식으로 검사합니다. 설정은 해당 작업 공간에만 적용됩니다. 폴더를 이동하거나 안의 파일을 지우지 않습니다.
- 최상위 폴더 이름만 지정하세요. 같은 이름으로 시작하는 다른 폴더와 더 깊은 곳의 동명 폴더는 계속 검사합니다. 등록한 프로젝트, 기본 작업 폴더, 숨김 경로, 파일, 링크, 하위 경로와 와일드카드는 지정할 수 없습니다.
- Windows에서는 탐색기에 보이는 전체 이름을 쓰세요. 짧은 별칭은 허용하지 않습니다. 제외 폴더가 파일 이동이나 참조 수정 대상이거나 검증 입력과 겹치면 `structure check`에서 충돌을 알립니다.
- 진행 중인 Todo에서 제외 목록을 바꾼 경우 이전 설정과 작업 기록을 확인하고 기존 작업을 먼저 정리하세요. 업데이트는 시작 시점의 설정을 확인할 수 있을 때만 기존 기준에서 해당 폴더를 제외합니다.
- 제외한 폴더 안의 변경은 작업 시작·재개, 진행 확인, 범위 이탈 검사, 검증과 완료 판정에 영향을 주지 않습니다. 해당 폴더를 Todo 범위 또는 `verification_scope.include`에 지정하면 충돌을 알립니다. 별도로 실행하는 테스트나 백업 도구에는 각 도구의 설정이 적용됩니다.
- `JHarness.cmd structure check`로 설정을 확인합니다. 다시 감지하려면 목록에서 해당 이름을 빼세요.

## 작업 중 확인할 명령

- `.\JHarness.cmd route "만들고 싶은 기능"`은 계획을 미리 보여줍니다. 코딩 CLI는 `resume`, `advance plan --note "구현 계획과 테스트 기준" --scope src --scope tests`, `advance implement`, `verify`로 작업을 기록합니다. 각 명령 뒤에 `--help`를 붙이면 사용법을 볼 수 있습니다.
- `route`에서 등록된 앱을 확인한 경우에만 `route --target "<앱 이름>" "요청"`으로 범위를 지정합니다. 폴더명만으로 앱을 추정하지 마세요. `PROJECT_ROOT`이면 루트에서 `resume`을 실행하고 Todo 범위를 해당 앱의 경로로 제한합니다.
- `policy list`에서 정책별 명령 제공 범위를 확인합니다. `resume` 뒤 `policy load`는 선택된 짧은 지침을 반환하고, `policy read P01`은 읽기 전용 조회를 제공합니다. `progress`와 `finish`에서 선택, 지침 반환, 관찰된 명령 결과를 확인합니다. 모델이 지침을 따랐는지는 실제 CLI 응답으로 검증합니다.
- `.\JHarness.cmd progress`는 현재 작업 단계와 최근 검증 결과와 현재 작업의 최근 이벤트 8개를 보여줍니다. 전체 이벤트는 `progress --history`로 조회합니다. 결과가 `STALE`이면 마지막 통과 기록 이후 코드나 실행 환경이 바뀌었으므로 현재 버전에서 테스트를 다시 실행합니다.
- 진행 중인 Todo의 검사 대상이 1,000개 이상이거나 합계가 64MiB 이상이면 `progress`는 작업 시작이나 검증 때 기록한 경로와 파일 속성을 먼저 비교합니다. 합계가 64MiB 이상인 기존 작업에서는 `resume --lean`도 이 비교를 사용할 수 있습니다. 일치하면 `progressCheck` 또는 `resumeCheck`에 `METADATA_ONLY`, 마지막 본문 대조 시각 `lastContentCheckUtc`, 미확인 범위 `unchecked`가 나옵니다. 이전 통과 기록의 현재 상태는 `NOT_RECHECKED`입니다. 런타임이 변경된 검증은 `STALE`이고, 범위 밖 변경 여부는 `drift.checked: false`일 때 미확인입니다.
- 경로나 속성이 달라지거나 비교할 기록이 없으면 본문을 확인합니다. 이전 검증이 별도 범위를 사용한 경우도 본문을 확인합니다. 같은 속성을 유지한 편집까지 확인하려면 `.\JHarness.cmd progress --full`을 실행하세요. 이 명령은 현재 파일과 이전 결과를 대조합니다. 테스트를 다시 실행하려면 `verify`를 사용하세요.
- 파일이 많은 작업에서는 `progress --lean`이 지난 조회의 파일 지문을 프로젝트 내부 캐시에 보관합니다. 경로와 파일 속성이 같은 파일은 지문을 재사용하고 새로 생겼거나 바뀐 파일은 본문을 읽습니다. `progressCheck`의 `SNAPSHOT_REUSED`와 재사용·본문 확인 수로 확인할 수 있습니다. 이미 오래된 검증은 `STALE`이며 현재 PASS를 다시 판단하지 않은 경우 `NOT_RECHECKED`로 표시합니다.
- 전체 조회는 Todo와 검증 범위를 각각 확인합니다. 두 범위에 포함된 파일의 식별 정보, 크기, 수정·상태 변경 시각이 같으면 해당 조회에서 방금 계산한 해시를 사용합니다. 실제 검증과 완료 절차에서는 파일을 새로 읽습니다.
- `verify`는 테스트 실행 직전과 직후에 각각 파일을 새로 읽습니다. `todo done --evidence`도 완료 시점에 다시 읽습니다. 각 시점에 Todo와 검증 양쪽에 포함된 파일은 경로와 속성을 다시 확인한 뒤 같은 해시를 사용합니다. 별도 검증 범위가 있어도 Todo 범위 밖 변경과 검증 이후 수정은 계속 확인합니다.
- `WORKFLOW_SAVE_BLOCKED`가 나오면 파일을 열어 둔 프로세스와 쓰기 권한을 확인하세요. 완료 상태가 저장된 뒤 이력만 쓰지 못하면 `WORKFLOW_EVENTS_PENDING`이 표시됩니다. 완료 항목은 `todo log <ID>`로 확인할 수 있고 다음 상태 저장에서 같은 이벤트 ID로 이력을 동기화합니다.
- `learn --cause "<원인>" --fix "<수정>"`은 같은 작업에서 동일한 실행 파일·인수·검증 범위로 실패한 검사와 최신 통과 결과를 연결합니다. 통과한 검사는 실패한 검사가 끝난 뒤 시작해야 합니다. 이후 다른 검사까지 통과한 경우 `learn`에 `--evidence <해당 검사 재통과 ID>`를 추가할 수 있습니다. `checks.passed[].verificationId` 중 같은 작업·Todo·파일 내용·실행 환경에서 해당 명령이 마지막으로 통과한 기록만 선택하세요. 다른 명령의 성공이나 이후 실패한 명령의 과거 성공은 사용할 수 없습니다. `lessons`에서 `MATCHED_VERIFICATION`은 연결된 근거, `UNVERIFIED_LEGACY`는 이전 기록의 근거 미확인, `EVIDENCE_UNAVAILABLE`은 현재 확인할 수 없는 근거를 뜻합니다. 기존 교훈 파일은 그대로 보존합니다.
- 테스트가 통과하면 코딩 CLI가 `advance handoff`로 넘어가고, 사용법을 담은 파일을 `finish --guide README.md`처럼 지정해 작업을 마칩니다.

PowerShell 스크립트를 직접 호출하는 코딩 CLI는 `& .\JHarness.ps1 verify '--' 'C:\path\to\test.exe' 'test-script'`처럼 검증 구분자 `'--'`를 따옴표로 감싸세요.

Windows Codex에서 **테스트 출력 안에** `spawn EPERM`이 보이면, 실행된 테스트 도구가 내부에서 별도 프로세스를 시작하지 못했을 수 있습니다. 같은 테스트를 프로젝트 폴더의 일반 터미널에서 `verify`로 실행하거나, 테스트 도구가 지원하는 단일 프로세스 옵션을 사용하세요.

Before importing Core, the wrapper checks every payload hash, path containment, completeness, version and any project manifest pin. Missing or damaged files block execution with no v7 fallback. Manifest checks attest local integrity, not an OS security boundary or publisher signature.

Mutable workflow, events, logs, approved external Skills and lessons live under project `.jh-artifacts/j-harness-core`. Events for a workflow carry its run ID. Verification persists the executable, argument count, exit status and hashes. The command response includes redacted argument previews. Portable discovery defaults to bundled and project Skills.

Ordinary local verification runs with the current user's OS permissions. Local evidence records the actual test command and result. `finish` records the verified handoff and its usage guide.

The canonical `project_mode` in `.ai/harness-state.json` and `.ai/harness-project.json` takes precedence over stack heuristics. Conflicting or invalid modes block workflow creation. The portable default fingerprints project data inputs and excludes the root dist/ output directory. For a project that consumes dist/ as input or builds elsewhere, declare its inputs and outputs. An explicit `verification_scope` in the project binding selects included relative inputs and exclusions; unsafe paths, links, missing or empty inputs block verification. A changed source fingerprint invalidates previous PASS evidence before handoff and finish.


## 작업 분배 확인

Todo 계획을 작성한 뒤 착수 전에 AI가 `distribution plan <ID>`로 역할과 모델을 선택한 근거를 기록합니다. 독립 조회와 반복 검사는 가용한 경량 모델을 배정하고 복잡한 판단은 위험도에 맞춰 배정합니다. 작은 범위의 작업에는 직접 처리 이유를 기록합니다. 모델의 등급과 실제 사용할 수 있는 모델을 프로젝트에서 관측한 정보에 맞춰 구분합니다.

```powershell
.\JHarness.cmd distribution plan T1 --file .jh-artifacts/distribution-plan.json
.\JHarness.cmd todo start T1
.\JHarness.cmd distribution status T1
.\JHarness.cmd distribution close T1 --revision 1 --file .jh-artifacts/distribution-result.json
```

계획과 결과 JSON은 프로젝트 안의 임시 파일 또는 UTF-8 표준 입력으로 전달합니다. 여러 단계가 있으면 `--step <이름>`을 사용합니다. 기존 단계의 계획을 수정하거나 다시 연결할 때는 상태에 표시된 `--revision`을 사용합니다. 시작한 작업을 재개해 새 턴에 이어갈 때는 `distribution bind <ID> --revision <번호> --turn <요청 키>`로 현재 계획을 연결합니다. 범위가 변경되면 새 계획을 먼저 등록합니다.

작은 직접 작업에는 아래 계획과 종료 JSON을 사용합니다. 문구는 현재 작업 이유와 확인한 결과로 바꿉니다.

```json
{
  "workClass": "DETERMINISTIC",
  "primary": {"model": null, "effort": null, "reason": "기존 파일의 지문과 형식을 확인"},
  "directReason": "독립 분담보다 직접 확인하는 비용이 낮음"
}
```

```json
{"actual":[],"review":"ACCEPTED","reason":"실행 결과와 변경 범위를 대조함"}
```

위임 작업은 계획에 `catalog`의 `source`와 `models` 배열을 적습니다. 각 모델에는 `id`와 `tier`(`economy`, `balanced`, `frontier`)를 넣습니다. `assignments`에는 각 worker의 `worker`, `role`, `workClass`, `tier`, `model`, `effort`, `method`(`spawn_agent`, `followup_task`), `reason`, `scope`, `acceptance`를 넣습니다. 기존 worker를 쓰면 실제 `target`과 이전 선택을 재사용할 수 있는 근거를 적습니다. 종료 기록에서 각 `actual` 행은 `worker`, `method`, `model`, `effort`, `outcome`(`COMPLETE`, `PARTIAL`, `FAILED`, `STOPPED`)을 담습니다. 주 담당이 직접 대조를 마치면 `review: "ACCEPTED"`를 기록합니다.

상위 세션의 모델과 추론 강도를 그대로 상속하는 `spawn_agent`는 해당 배정에 `"inherit": true`를 넣고 `tier`, `model`, `effort`를 모두 `null`로 둡니다. 이 경우 모델 목록을 생략할 수 있습니다. 종료 기록에서도 `model`, `effort`는 `null`로 둡니다. 모델을 지정한 경우에는 가용 목록과 선택한 등급을 대조합니다. 임시 세션에서 대화 이력 복사가 실패하면 실제로 생성된 작업자가 없는지 먼저 확인하세요. 독립된 읽기 전용 요청에는 필요한 경로와 검토 기준만 전달하고, 답변을 받지 못했다면 `review`를 `PENDING`으로 남깁니다.

`todo start`, `todo done`은 분배 확인 결과를 함께 보여줍니다. `PLAN_REQUIRED`, `PLAN_STALE`, `REVIEW_REQUIRED`가 나오면 현재 범위의 계획과 종료 기록을 대조합니다. 기존 Todo와 파일·검증 증거는 유지됩니다. `DECLARATION_MATCHED`는 배정·종료 기록의 일치이며, 실제 제공자가 적용한 모델은 제공자가 공개한 근거가 있어야 확인할 수 있습니다.

기존 작업자의 설정을 유지하는 `followup_task`에도 같은 상속 표기를 사용합니다. 실제 `target`과 재사용 근거는 계속 필요합니다. 각 배정의 `scope`는 여러 경로를 포함해도 문자열 하나로 기록합니다. 독립 검토를 요청할 때의 배정 예시는 다음과 같습니다.

```json
{
  "workClass": "IMPLEMENTATION",
  "primary": {"model": null, "effort": null, "reason": "소스 수정과 검증을 직접 수행"},
  "assignments": [{
    "worker": "review", "role": "Reviewer", "workClass": "REVIEW",
    "inherit": true, "tier": null, "model": null, "effort": null,
    "method": "spawn_agent", "reason": "수정 전 현행 구현을 독립 검토",
    "scope": "src/main.mjs, tests/main.test.mjs",
    "acceptance": "파일을 수정하지 않고 현행 구현과 실패한 검사의 위치를 보고"
  }]
}
```

호스트가 이번 요청 키를 제공한 경우 `distribution status T1 --turn <키>`로 해당 요청의 콜백만 조회합니다. `host.request`에서 배정 수, 요청·응답·시작·종료가 연결된 수, 결과 수용 기록을 따로 확인합니다. `turnEvidence`에는 해결된 과거 알림도 남습니다. 키가 없으면 `TURN_KEY_REQUIRED`가 표시되며 기존 기록은 이력 조회에만 사용합니다. `NOT_DISCOVERED_OR_PARTIAL`이면 현재 프로필에서 프로젝트 훅 정의를 찾았는지 확인하세요. 신뢰 설정은 자동 변경하지 않습니다.

### Codex에서 착수·종료 점검 알림 받기

`begin`과 `resume`에 `hookNotice`가 표시되면 훅 설정을 확인하세요. `HOOK_CONFIGURATION_REVIEW`는 기존 정의가 현재 런타임과 맞는지 확인해야 한다는 뜻입니다. 업데이트 후에도 사용자 훅을 자동으로 덮어쓰지 않습니다.

`HOOK_PROFILE_CHANGED`는 현재 Codex 설정 폴더와 연결되지 않은 기록을 발견한 경우입니다. `CODEX_HOME`이 다르면 이전 프로필의 신뢰·실행 기록을 현재 요청의 근거로 사용하지 않습니다. 같은 설정 폴더 안에서 로그인 계정만 바뀌는 경우는 식별할 수 없습니다. 계정 전환 후에는 현재 프로필에서 신뢰 상태와 이번 요청의 실행 결과를 따로 확인하세요.

```powershell
.\JHarness.cmd distribution hooks plan
.\JHarness.cmd distribution hooks install
.\JHarness.cmd distribution hooks inspect
```

설치는 현재 프로젝트의 `.codex/hooks.json`에 분배 점검 정의를 추가합니다. 기존 훅은 보존합니다. Codex의 `/hooks` 또는 **Review hooks**에서 새 정의를 검토합니다. 런타임·프로젝트 경로가 바뀌어 이전 정의와 달라졌다면 `hooks plan`의 현재 정의를 확인하고 해당 J Harness 그룹만 교체한 뒤 Codex에서 다시 검토합니다. 다른 제품이나 사용자 훅은 보존합니다.

`DISTRIBUTION_HOOK_UNSAFE_NUMBER`가 나오면 기존 훅 설정에 그대로 다시 저장하기 어려운 큰 숫자가 있어 변경을 중단한 것입니다. 원본을 보존하고 설정의 숫자 형식을 확인하세요.

`HOOK_PROJECT_LAYER_DISABLED`는 마지막 검사에서 Codex가 현재 프로젝트의 `.codex` 설정을 비활성화했다고 응답한 경우입니다. 프로젝트 신뢰 상태와 `/hooks`에 표시되는 정의를 검토한 뒤 다시 조회하세요. 설치나 재조회만으로 신뢰가 부여되지 않습니다. 프로젝트 훅이 목록에 없을 때만 현재 프로젝트 설정의 활성 여부를 추가로 확인합니다. 설정 내용과 비활성화 사유 원문은 저장하지 않습니다.

호스트가 세션 식별자를 제공하면 같은 설정 폴더에서도 새 세션의 이전 신뢰 판정을 제외합니다. `HOOK_SESSION_CHANGED`가 나오거나 계정을 전환했다면 `distribution hooks inspect`를 다시 실행하세요. `TRUSTED_AT_INSPECTION`은 조회 당시의 설정만 가리킵니다. 하네스는 로그인 정보나 계정 파일을 읽지 않으며 계정 자체를 확인하지 않습니다. 실행 명령이 다르거나 같은 훅이 중복된 경우에도 신뢰를 확정하지 않습니다.

`APP_SERVER_PERMISSION_DENIED`는 현재 세션에서 조회 프로세스를 실행하지 못했다는 뜻입니다. `HOOK_INSPECTION_NOT_SAVED`가 나오면 현재 결과를 저장하지 못했으므로 이후 조회에서 이전 기록과 구분하세요. 저장 실패 시 명령은 종료 코드 1과 함께 이번 진단을 표시합니다.

실제 작업에서는 Codex가 `UserPromptSubmit`에서 준 키를 `distribution plan ... --turn <키>` 또는 `distribution bind`로 연결합니다. 선택한 도구 경로의 착수, 하위 요청, worker 신호, 종료를 대조합니다. 일반 대화에는 작업 기록이 생기지 않습니다. 현재 호스트가 제공하는 ID나 결과 정보가 부족하면 관련 상태가 미관측으로 남습니다. `distribution hooks inspect`는 실제 Codex의 정의 발견·신뢰 상태를 읽고, 콜백 수신과 호스트의 실제 실행 근거는 별도로 표시합니다. [Codex 훅 문서](https://learn.chatgpt.com/docs/hooks)

위임 응답에 검토자 ID가 있으면 `workerLink`는 `TOOL_RESPONSE`입니다. 이름만 있는 응답에서 `ID_UNAVAILABLE`이 나오면 동일한 이름이나 시간만으로 시작과 종료를 연결하지 않습니다. 일반 Codex 세션에서는 해당 요청의 실제 도구 기록과 수용 결과를 직접 대조하세요. `CONFLICT`가 나오면 서로 맞지 않는 ID를 확인하세요.

Codex app-server를 직접 사용하는 호스트는 `item/completed` 중 `subAgentActivity`의 `started` 알림을 받았을 때만 원본 알림 한 건을 `distribution activity --definition <marker>`의 표준 입력으로 전달할 수 있습니다. `marker`는 현재 프로젝트의 `distribution hooks plan`에서 확인합니다. 이 경로는 별도의 훅을 등록하지 않습니다. 상위 요청과 도구 호출 ID, 배정 경로를 대조하고 검토자 ID의 해시를 연결합니다. 원본 알림을 임의로 만들거나 다른 요청에서 재사용하지 마세요. `SUBAGENT_ACTIVITY`로 연결돼도 별도의 도구 응답과 해당 검토자의 시작·종료 훅이 모두 있어야 집계합니다. 이 기록만으로 호스트의 진위나 실제 적용 모델을 인증할 수 없습니다.

Node 호스트의 경우 설치본의 `runtime/core/lib/codex-distribution-inspect.mjs`에서 `createCodexActivityHandler({threadId, turnId, marker, run})`를 가져올 수 있습니다. 요청마다 만든 핸들러에 해당 app-server의 JSON-RPC 알림을 전달합니다. 핸들러는 해당 요청의 검토자 시작 알림에만 `run(argv, event)`를 호출합니다. 호스트는 검증한 프로젝트 런타임에 인수와 표준 입력 JSON을 전달하고 반환값 또는 오류를 확인합니다. 이 연동을 사용하지 않는 세션에는 자동 연결을 가정하지 마세요.

## 로컬 양식 사용

프로젝트에서 확인할 수 있는 로컬 양식과 파일을 조회합니다.

```powershell
.\JHarness.cmd templates list
.\JHarness.cmd templates show project-review
```

양식 폴더는 프로젝트의 `.ai/templates/<id>` 또는 현재 사용자의 `~/.agents/j-harness/templates/<id>`에 둡니다. 같은 ID가 있으면 프로젝트, 사용자, 패키지 기본 양식 순으로 선택합니다. 회사 양식을 등록해 사용 중이면 `templates list`에서 ID를 찾고 `templates show <id>`로 Word나 PowerPoint 파일과 지침을 확인합니다. 공개 Windows 패키지와 회사 파일은 별도로 보관합니다. ID는 영문 소문자, 숫자, 하이픈으로 구성합니다. 각 폴더의 `profile.json`은 아래 구조를 사용합니다. `sha256`은 파일 SHA-256의 소문자 64자리입니다.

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

### 회사 Word 양식

회사 양식을 요청하면 `JHarness.cmd skills read jh-company-word`로 내장 도구의
사용 절차를 확인합니다. 승인된 로컬 회사 프로필을 한 번 등록하면 표지·본문과
편집 가능한 역할별 가로 흐름도를 재사용합니다. 긴 절차는 한 입력에 담으면
흐름도 쪽을 자동으로 나누고 쪽 사이의 연결을 표시합니다. Python 3.9 이상이
필요하며 Word 출력 확인에는 Windows 데스크톱 Word를 사용합니다.
별도 템플릿을 이미 등록했다면 `templates show <id>`에서 확인한 로컬 안내를
따르세요. 회사 자료와 등록 파일은 사내에서 보관하세요.

신규 설치가 중단된 뒤 계획 또는 재설치 결과에
`PREPARATION_DIRECTORIES_PRESERVED`가 있으면 프로젝트 안의 해당 준비 폴더를
확인하세요. 재설치는 준비 폴더를 보존합니다. 소유권과 이전 설치 프로세스의
종료를 확인한 프로젝트 관리자만 해당 폴더의 정리를 판단합니다.

### 공식 v8.6.3에서 v8.6.4으로 업데이트

공식 v8.6.3 프로젝트에서 현재 Todo와 실행 중인 검사를 마치고 관련 CLI 세션을 닫습니다. [v8.6.4 태그의 공식 설치기](https://raw.githubusercontent.com/hacker943410-debug/ai-harness/v8.6.4/scripts/Install-JHarnessFromGitHub.ps1)를 준비하고 예시 경로를 업데이트할 프로젝트로 바꾸세요. 이전 버전은 [v8.6.3의 지원 경로](https://github.com/hacker943410-debug/ai-harness/releases/tag/v8.6.3)를 먼저 확인하세요.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Install-JHarnessFromGitHub.ps1 -Action Plan -Upgrade -ProjectPath 'C:\Projects\MyProject'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Install-JHarnessFromGitHub.ps1 -Action Install -Upgrade -ApproveInstall -ProjectPath 'C:\Projects\MyProject'
```

계획은 v8.6.3 공식 매니페스트와 안정된 체크포인트를 확인합니다. 관리 지침, 실행 파일 또는 이전 런타임에 충돌이 있으면 업데이트를 중단합니다. 설치기는 이전 런타임과 관리 파일을 `.jh-artifacts/j-harness-core/upgrades`에 백업한 뒤 새 `doctor`를 실행합니다. 실패하면 이전 버전으로 복구하고 검증합니다.

업데이트 후 `progress`로 기존 작업과 범위를 확인하세요. 이전 런타임에서 받은 통과 기록은 새 검증을 대신할 수 없습니다. 이전 검색 색인에서 누락이 발견되거나 색인을 확인할 수 없다는 경고가 나오면 첫 `map find`로 색인을 갱신하세요.

중단으로 `upgrade.lock`이 남으면 잠금 파일, 작업 기록과 백업을 보관하세요. 업데이트에 사용한 공식 설치기와 같은 프로젝트 경로로 복구를 실행합니다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Install-JHarnessFromGitHub.ps1 -Action Recover -Upgrade -ApproveInstall -ProjectPath 'C:\Projects\MyProject'
```

복구는 기존 프로세스가 종료됐는지, 파일이 작업 기록과 일치하는지 확인합니다. 완료된 업데이트는 그대로 검증하고, 중단된 업데이트는 이전 런타임과 관리 파일을 복구합니다. 복구 중 다시 중단되면 같은 패키지로 같은 복구 명령을 실행하세요. 소유 프로세스가 종료됐고 거래 기록이 일치할 때만 복구를 다시 시도합니다. 잠금 파일이나 백업을 수동으로 삭제하지 마세요. 충돌이 나오면 복구 기록을 보관해 검토하세요.

이미 받은 ZIP으로 실행하려면 각 호출에 `-PackagePath <ZIP 경로>`를 추가하세요. 설치기는 이 경우에도 동일한 ZIP 해시를 확인합니다.

Run `JHarness.cmd doctor` and `JHarness.cmd progress` from the upgraded project. Project settings and historical workflow records remain available. An old verification appears as `STALE` when it was recorded against a different runtime, even when the product sources are byte-identical. In the coding session, run `resume "<current task>"` to continue the saved workflow, then rerun project verification.

Read the bundled `jh-guided-development` Skill for analysis → plan → implement → verify → handoff. Beginner Mode stays on. Real command evidence and independent release review remain required. `READY_LOCAL` means local runtime readiness; global connection, model behavior, real user verification and production deployment require separate observed evidence.

## 기본 Codex 터미널에서 검토 증명

등록 검사와 편집 범위를 정한 프로젝트에서 `JHarness.cmd codex-chat enable`을 한 번 실행합니다. review.4에서 전환한 경우에도 한 번 실행하면 사용자 지침을 보존하면서 하네스가 관리하는 채팅 지침을 갱신합니다.
`JHarness.cmd codex-chat verified`를 실행하면 설치된 공식 Codex TUI가 이 프로젝트의 일시적인 검증 연결에서 열립니다. 평소와 같이 자연어 요청 한 번을 입력합니다. 제품은 현재 요청의 검토자 호출·완료와 실제 결과를 파일별 지문·원래 검사에 연결할 수 있을 때 완료합니다.
`JHarness.cmd codex-chat result`로 최종 상태를 확인할 수 있습니다. 인증 없이 연 일반 `codex`는 독립 검토를 스스로 인증할 수 없는 경우 완료를 보류합니다.
전용 채팅 `JHarness.cmd chat`과 수동 `JHarness.cmd develop`은 기존 경로입니다. 이 후보는 화면, 계정이나 모델 설정을 바꾸지 않습니다. 검증 연결은 Windows의 해당 실행 동안만 열리고 다른 프로젝트나 대화의 내역에는 연결하지 않습니다.

## Orca 프로젝트 채팅 연동

Windows 탐색기에서 프로젝트의 **Orca-Setup.exe**를 더블클릭하고, 표시된 프로젝트와 변경 범위·검사를 확인한 뒤 **연동 켜기**를 선택하세요. 같은 화면에서 상태 확인과 해제가 가능합니다. 명령줄에서 설정할 때는 `JHarness.cmd orca-chat enable`을 한 번 실행하세요. 이미 승인한 검사와 파일 범위가 있으면 그대로 사용합니다. 간단한 Node 프로젝트에서는 `tests` 또는 `test`의 검사 파일 하나가 직접 가져오는 `src` 구현만 제안합니다. 먼저 범위를 보려면 `JHarness.cmd orca-chat plan`을 실행하세요. 확실한 범위를 찾을 수 없으면 변경을 보류합니다.

이후 Orca에서 해당 프로젝트의 새 Codex Chat 탭을 평소처럼 열고 원하는 일을 자연어로 한 번 요청하세요. 프로젝트용 채팅에만 적용됩니다. `JHarness.cmd orca-chat status`에서 설정을 확인하고, `JHarness.cmd orca-chat disable`에서 이 프로젝트의 연동을 해제할 수 있습니다. 실제 호스트가 검토자로부터 확인할 수 있는 증거를 제공하지 못하면 완료를 보류합니다.
