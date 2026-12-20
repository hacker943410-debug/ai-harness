import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

// Run as PID 1 in a private PID namespace. Node waits for the test runner it
// starts, leaving adopted descendants unreaped until the namespace exits.
assert.equal(process.platform,'linux');
assert.equal(process.pid,1,'Run under unshare --pid --fork --mount-proc');
const runner=spawn(process.execPath,['--test',
 '--test-name-pattern=verification cancellation finishes the check and its descendant|managed check cancellation and deadline|isolated Linux|worker cancellation and deadline',
 'core/tests/orchestration.test.mjs','core/tests/owned-process-tree.test.mjs','core/tests/orchestration-host.test.mjs'],{
 env:{...process.env,JH_TEST_NON_REAPING_INIT:'1'},stdio:'inherit',
});
const [status,signal]=await once(runner,'exit');
assert.equal(signal,null);
process.exitCode=status;
