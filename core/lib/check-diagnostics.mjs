import {channel} from 'node:diagnostics_channel';

// One CLI invocation subscribes to the checks it already performs. Do not
// enumerate the project for telemetry or include paths, queries or file data.
export const fileChecks = channel('j-harness.file-checks');
export const largeProjectFiles = 1000;
const slowCheckMs = 2000;
const labels = {
 todo: 'Todo 내용 확인', metadata: '경로·속성 비교', outside: '작업 범위 밖 확인',
 verification: '검증 대상 확인', search: '검색 색인 확인', map: '코드 검색',
};

export function checkNotice(scans) {
 if (!scans.length) return;
 const elapsedMs = scans.reduce((sum, scan) => sum + scan.ms, 0);
 const largest = scans.reduce((a, b) => b.files > a.files ? b : a);
 const spike = scans.find(scan => scan.previousMs > 0 && scan.ms >= 2 * scan.previousMs &&
  scan.ms - scan.previousMs >= 1000);
 if (!spike && largest.files < largeProjectFiles && elapsedMs < slowCheckMs) return;
 const focus = spike ?? (elapsedMs < slowCheckMs ? largest : scans.reduce((a, b) => b.ms > a.ms ? b : a));
 const reason = spike ? '이전 전체 확인 ' + spike.previousMs + 'ms에서 ' + spike.ms + 'ms로 늘었습니다.' :
  elapsedMs >= slowCheckMs ? '파일 검사 시간이 길어졌습니다.' : '검사 대상 파일이 많습니다.';
 const action = focus.kind === 'map' || focus.kind === 'search'
  ? '검색 누락 경고가 있으면 map find로 현행 경로를 확인하세요. 생성물은 색인 제외 폴더에 두세요.'
  : focus.kind === 'metadata' && focus.matches
  ? '현재 조회는 파일 속성만 비교했습니다. 본문 대조가 필요할 때 progress --full을 사용하세요.'
  : focus.kind === 'metadata'
  ? '파일 경로나 속성이 달라 본문을 다시 확인했습니다. 변경된 파일과 작업 범위를 확인하세요.'
  : '상태만 볼 때는 progress를 사용하세요. 생성물은 dist 또는 .jh-artifacts에 두고 검증은 유지하세요.';
 return {
  code: spike ? 'FILE_CHECK_SPIKE' : elapsedMs >= slowCheckMs ? 'SLOW_FILE_CHECK' : 'LARGE_FILE_CHECK',
  message: reason + ' ' + labels[focus.kind] + ' 대상 ' + focus.files + '개, 파일 검사 합계 ' + elapsedMs + 'ms.',
  action, elapsedMs, scans,
 };
}
