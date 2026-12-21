# Windows 오프라인 회귀

신뢰하는 저장소 소스의 Node 시험을 Windows에서 실행합니다. 준비물은 PATH에서 사용할 수 있는 로컬 Node.js 24입니다. 저장소 루트에서 실행하세요.

```powershell
node core/tests/offline/suite.mjs --preflight-only
node core/tests/offline/suite.mjs --isolation-only
node core/tests/offline/suite-controls.mjs
node core/tests/offline/suite.mjs
```

첫 명령은 실행기와 외부 소켓 차단이 주 프로세스, 자식 Node, Worker에 적용되는지 확인합니다. 집중 실행은 조사 그룹 0·1·3개의 모의 어댑터 누락·미등록 15조건, 정상 위임·독립 검토, 승인된 공급자를 가정한 우회 시도, 영문·한국어 치환을 확인합니다. 제어 시험은 별도 합성 소스에서 하위 실패, 시간 초과, 시험 누락과 중복을 유도해 모두 종료 코드 1인지 확인합니다. 전체 실행은 각 분할에서도 사전 차단을 확인합니다. 임시 홈·PATH와 합성 실행기를 자체 준비하며 계정, 패키지 설치, 공개 ZIP과 과거 검증 산출물이 필요 없습니다.

모의 관리 개발 시험은 `core/tests/offline-development.mjs`에서 등록한 총괄·작업자 쌍을 함께 전달합니다. Windows 오프라인 실행기와 Linux 소스 CI는 시험 모듈에서 실제 관리 개발 API를 직접 가져오면 로드 시 실패시킵니다. 테스트가 만드는 포터블 복제본과 제품 모듈은 기존 진입점을 검증할 수 있습니다.

`--jobs=4`는 동시에 실행할 Todo 분할 수, `--todo-shards=6`은 Todo 시험 분할 수를 설정합니다. `--timeout-ms`는 분할당 제한 시간이며 기본값은 1,800,000ms입니다. 작업자 취소·시간 초과를 확인하는 파일과 나머지 일반 시험을 순서대로 실행한 뒤 Todo를 병렬로 실행합니다. 일반 시험 파일은 필터 없이 한 번씩 실행합니다. Todo 시험은 파일에서 실제로 등록하는 이름을 발견해 중복 없이 분할하고, 결과를 이름별로 대조합니다. 시험 실패·취소, 시간 초과, 예상 밖 실행·네트워크 거절 또는 결과 누락이 발생하면 명령이 실패합니다. `kind: "complete"`와 종료 코드 0을 함께 확인하세요.

stdout은 줄 단위 JSON입니다. `preflight`는 의도적으로 거절한 시도, `shard`는 각 분할의 종료 결과와 실행 카운터, `complete`는 합계입니다. Node 계측은 등록 검사, 합성 프로토콜, 로컬 루프백, Windows의 한정된 로컬 보조 프로세스를 구별합니다. 계정·명령 인수·작업 경로를 출력하지 않습니다.

이 명령의 차단 경계는 추적된 시험과 그 시험이 생성한 로컬 합성 코드에 적용됩니다. Windows 방화벽이나 임의 실행 파일용 OS 샌드박스는 적용하지 않습니다. `NODE_OPTIONS`가 비어 있는 세션에서 사용하세요. 네트워크 관측은 허용된 Node 진입점과 차단 시도의 집계입니다. OS 전체 패킷이나 공급자 수신·요금은 계측하지 않습니다. 패키지나 별도 OS 실험실이 필요한 선택 시험은 기존 건너뜀 조건을 유지합니다. 포터블 PR 워크플로의 `windows-offline` 잡은 공개 ZIP 취득과 별도로 실행하며, 소스 식별값과 감사 로그를 `windows-offline-audit` 산출물로 남깁니다.

이전 Windows 병렬 부하를 대조하려면 `node core/tests/offline/suite.mjs --mixed-load --jobs=10 --shutdown-trials=3`을 사용하세요. 일반 시험과 Todo 분할이 동시에 실행됩니다. 같은 호스트에서 `node core/tests/offline/suite.mjs --jobs=5 --shutdown-trials=3`을 별도로 실행하면 순차 기본 경로와 대조할 수 있습니다. `shutdown` 진단에서 호출 시작·명시 취소 후 반환 시간, 자손 종료, 반환 후 쓰기, 관리 개발 잠금 해제와 재획득을 확인할 수 있습니다.
