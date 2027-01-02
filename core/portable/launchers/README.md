# J Harness JH_PRODUCT_VERSION Windows x64 빠른 시작

**AI에게 설치 요청** · 평소 쓰는 프로젝트 Codex 채팅에 “이 프로젝트에 공식 J Harness를 설치하고 Orca에서 쓸 수 있게 해 줘”라고 말하세요. AI가 출처를 확인할 수 없다면 [공식 릴리스](https://github.com/hacker943410-debug/ai-harness/releases/tag/vJH_PRODUCT_VERSION)를 전달하세요. 대상과 변경 내용을 확인하고 설치를 승인하세요.

**클릭으로 설치** · 압축을 푼 폴더의 **Orca-Setup.exe**를 더블클릭하고 프로젝트 폴더 선택, 설치 승인, Codex 선택을 순서대로 누르세요. 변경 허용 파일과 원래 검사가 맞으면 **연동 켜기**를 선택합니다. 다음에는 Orca의 해당 프로젝트에서 새 Codex 채팅만 열면 됩니다. 설치된 프로젝트의 같은 실행 파일에서 상태 확인과 해제가 가능합니다.

**명령줄과 자동화**

1. 압축을 푼 폴더에서 `.\Install-JHarness.cmd -ProjectPath "C:\Projects\MyProject" -ApproveInstall`을 실행하세요. 경로는 작업할 프로젝트 폴더로 바꾸세요. 압축을 푼 폴더에서 그대로 작업하려면 `.\JHarness.cmd setup`을 실행하세요.
2. 프로젝트 폴더에서 PowerShell을 열고 `.\JHarness.cmd quickstart`를 실행하세요. 실행 파일을 찾은 AI CLI부터 표시됩니다. 목록에 나온 선택 명령 중 하나를 실행하세요. 예를 들어 Codex는 `.\JHarness.cmd select codex`로 선택합니다. 처음 고른 CLI는 해당 프로젝트에 저장됩니다.
3. Claude Code 연결 안내가 나오면 `.\JHarness.cmd connect claude`를 실행하세요. 같은 폴더에서 선택한 CLI를 시작하고 만들고 싶은 프로그램을 설명하세요. 하네스가 환경 확인, 구현, 테스트, 실행법 안내까지 진행하도록 요청하세요.

패키지에는 Node가 포함됩니다. 설치에는 Windows PowerShell 5.1 이상과 작업 폴더 쓰기 권한이 필요합니다. `.\JHarness.cmd doctor`로 설치를 확인할 수 있습니다. 기존 지침과 작업 기록은 설치기가 보존합니다.

새 AI 세션의 첫 안내나 응답에서 현재 패키지의 `[J Harness vJH_PRODUCT_VERSION]` 표시를 확인하세요. 설치 후 `JHarness.cmd status`에도 버전과 `READY_LOCAL`이 표시됩니다.

공식 v8.6.1에서 업데이트하거나 중단을 복구하려면 [이 버전의 공식 설치기](https://raw.githubusercontent.com/hacker943410-debug/ai-harness/vJH_PRODUCT_VERSION/scripts/Install-JHarnessFromGitHub.ps1)와 [전체 사용 안내](.agents/j-harness/PORTABLE-REFERENCE.md)의 `-Upgrade` 절차를 사용하세요.
