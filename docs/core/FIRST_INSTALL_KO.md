# AI에게 요청해서 J Harness 시작하기

Windows 프로젝트에서 사용하는 Codex 채팅을 열고 아래처럼 한 문장으로 요청하세요.

> 이 프로젝트에 공식 J Harness를 설치하고 Orca에서 쓸 수 있게 해 줘. 설치할 위치와 바뀌는 내용을 먼저 보여 줘.

공식 출처가 확실하지 않다는 답을 받으면 [J Harness 공식 릴리스](https://github.com/hacker943410-debug/ai-harness/releases/tag/v8.5.0)나 제품 담당자에게 받은 검토본 안내 링크를 채팅에 붙이세요. 공개 정식판과 배포 전 검토본은 버전과 체크섬이 따로 있습니다. 검토본에는 담당자가 제공한 로컬 ZIP과 체크섬이 있어야 합니다.

AI가 보여 준 프로젝트와 설치 범위가 맞을 때만 **설치해 줘**라고 승인하세요. 설치 뒤 **Codex 선택**은 이 프로젝트에 사용할 클라이언트를 정합니다. **Orca 연동 켜기**는 표시된 파일을 바꾸고 기존 검사를 실행할 수 있도록 프로젝트 범위를 승인하는 별도 선택입니다. 범위가 확실하지 않으면 Orca 연동을 보류할 수 있습니다. 이후 Orca에서 같은 프로젝트의 새 Codex Chat을 열고 평소처럼 요청하면 됩니다.

## 패키지에서 클릭으로 설치

1. 받은 Windows x64 ZIP의 체크섬을 확인하고 압축을 풉니다.
2. 압축을 푼 폴더에서 **Orca-Setup.exe**를 더블클릭합니다.
3. **프로젝트 폴더 선택**을 눌러 작업할 기존 폴더를 고릅니다. 대상·버전·변경 내용을 확인한 뒤 **설치 승인**을 누릅니다. 닫으면 설치하지 않습니다.
4. **Codex 선택**을 누르고, 표시한 파일과 기존 검사가 맞을 때 **연동 켜기**를 선택합니다. 이후 매번 새 채팅에서 실행할 명령은 없습니다. 해당 프로젝트 폴더의 **Orca-Setup.exe**에서 상태 확인과 해제를 할 수 있습니다.

## AI가 사용자 대신 실행하는 절차

1. 현재 작업 폴더와 Windows x64 환경을 확인합니다. 이름만으로 출처를 추측하지 않습니다. [공식 릴리스](https://github.com/hacker943410-debug/ai-harness/releases/tag/v8.5.0)의 Windows ZIP·체크섬·[태그 고정 설치기](https://raw.githubusercontent.com/hacker943410-debug/ai-harness/v8.5.0/scripts/Install-JHarnessFromGitHub.ps1)를 프로젝트 바깥에 준비합니다.
2. [릴리스 안내](../releases/v8.5.0.md)의 SHA-256과 실제 ZIP 및 설치기를 대조합니다. 쓰기 전에 공식 설치기의 `-Action Plan -ProjectPath <현재 프로젝트> -PackagePath <확인한 ZIP>`으로 버전·대상·설치 범위를 확인합니다.
3. `installChanges`와 구조 검사 결과를 알려 줍니다. 기존 설치나 중단 이력이 있으면 새 설치를 적용하지 않습니다. 이동 계획을 따로 설명합니다.
4. 명시적 승인 뒤 같은 출처와 대상에 `-Action Install -ApproveInstall`을 사용합니다. 계획의 `planSha256`은 `-ExpectedPlanSha256`에 전달합니다.
5. 프로젝트 클라이언트로 Codex를 선택하고 `doctor`에서 `READY_LOCAL`과 버전을 확인합니다. Orca 연동은 `orca-chat plan`의 파일과 검사 범위를 보여 주고 별도로 승인받은 뒤 `orca-chat enable <approval>`을 실행합니다.
6. 같은 프로젝트에서 새 Orca Codex Chat을 열어 평문으로 요청하는 방법을 알립니다. 출처나 계획이 바뀌면 적용을 보류합니다.

관리자가 실행을 제한하거나 AI CLI의 프로젝트 쓰기 권한이 부족하면 기존 승인 절차를 따르세요. 이 안내는 Windows 로컬 프로젝트에 적용되며 봇 홈과 원격 연결은 해당하지 않습니다.