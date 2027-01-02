export const bridgeStart = '<!-- J-HARNESS-PORTABLE:START -->';
export const bridgeEnd = '<!-- J-HARNESS-PORTABLE:END -->';
export const companyWordCandidate = '8.6.3-word.1';
export const companyWordVersion = '8.6.3';
const companyWordVersions = new Set([companyWordCandidate, companyWordVersion, '8.6.4']);
const companyWordGuidance = "For a requested company Word format (회사용 Word 양식, 회사 문서 양식), run './JHarness.cmd skills read jh-company-word' and use its installed generator with the existing private profile. Keep the whole procedure in one flowchart. For PowerPoint, continue to use 'templates list' and 'templates show <profile-id>'.";
const legacyBridges = new Set(['8.0.0-core-beta.1','8.1.0','8.2.0','8.2.1','8.2.2']);
const preLayout = new Set([...legacyBridges,'8.2.3']);
const prePolicyEvidence = new Set([...preLayout,'8.3.0']);
const preTemplates = new Set([...prePolicyEvidence,'8.3.1','8.3.2','8.3.3','8.3.4','8.3.5','8.3.6','8.3.7','8.3.8']);
const preTodo = new Set([...preTemplates,'8.3.9']);
const preReadiness = new Set([...preTodo,'8.3.10','8.3.11','8.3.11-todo.1']);
const preInheritance = new Set([...preReadiness,'8.4.0-readiness.0','8.4.0-readiness.1','8.4.0-readiness.2']);

export function projectBridge(relative, version, bundledNode, {resumeGuidance=true,compactWorkflow=false}={}) {
  const runner = bundledNode
    ? "& './" + relative + "/vendor/win-x64/node.exe' './" + relative + "/portable.mjs'"
    : "node '" + relative + "/portable.mjs'";
  const hasBadge = !legacyBridges.has(version);
  const badge = '[J Harness v' + version + ']';
  if(compactWorkflow)return [
    bridgeStart,
    '## J Harness Core '+version,
    'PowerShell `./JHarness.cmd`. No secrets. Never fall back to v7. No implied approval.',
    ...(version==='8.5.0-review.1'?[
      'For an explicitly configured managed Codex project, use develop once for a new authorized local edit, before resume. Pass the user request verbatim. Managed development can automatically request one independent read-only review. Follow existing approval and active-work review paths where required.',
    ]:[]),
    ...(version==='8.5.0-review.2'?[
      'Managed Codex project chat is available from ./JHarness.cmd chat after project opt-in. It preserves the original chat request and applies only the registered file and check contract. The explicit develop command remains available.',
    ]:[]),
    ...(['8.5.0-review.3','8.5.0-review.4','8.5.0-review.5','8.5.0-review.6','8.5.0-review.7','8.5.0-review.8','8.5.0-review.9','8.5.0','8.5.1-review.1','8.5.1-review.2','8.5.1','8.6.0','8.6.1','8.6.2'].includes(version)||companyWordVersions.has(version)?[
      'Stock Codex CLI: if an owner-installed J Harness stock Codex chat section is present in this AGENTS.md, follow it for explicit local edits before the standard numbered procedure. Use existing Codex permissions and keep source unchanged if the bridge is blocked.',
    ]:[]),
    'Resume once, user text only, verbatim. Obey project rules separately.',
    "Local review allowed? For approval questions/advice ONLY, ONE call before answering `./JHarness.cmd resume --lean --advice '<request>' --receipt --short`. Keep actions, recipients and limits. JSON badge. HELD + matching resumeReview = hold saved. Explain. STOP. Tools forbidden? No call, unrecorded.",
    'ONLY if asked to stop after repro `./JHarness.cmd resume --lean --reproduce-only "<goal and limits>" --readme --diagnose` if source allowed. Use nextCommand value with --purpose reproduce. Never run the test directly. Explain cause, result and ID. No edits/finish.',
    'Advice? Skip 1-3. --inspect shows files for permitted, non-sensitive edits only.',
    '1. `./JHarness.cmd resume --inspect --lean --no-echo "<task and limits>" --readme`. README.md if allowed. Check review/drift/warnings. --find if unknown.',
    '2. If resumed, compare goals, reuse matching plan. RUN_REQUIRED_CHECKS skips advance. ONLY PLAN_NEXT_TODO `advance plan --lean --start --inspect --note "<goal>" --scope <edit-path> -- <test>`.',
    'files = full source/test data. No reread. Scope known? Skip map. Mind edge cases. apply_patch BEFORE verify.',
    '3. `verify --lean --finish T1 -- <test>` only once for handoff, current.id, exact args. No separate test run. Check finished=true.',
    'Show '+badge+' first once per user turn. Use badge, no call. Honor exact output. No tools [J Harness v'+version+' · 지침 로드].',
    ...(['8.6.1','8.6.2'].includes(version)?[
      "For a requested company Word or PowerPoint format, use './JHarness.cmd templates list' and 'templates show <profile-id>' to verify the registered format. Edit working copies of the verified assets.",
    ]:[]),
    ...(companyWordVersions.has(version) ? [companyWordGuidance] : []),
    'Skip redundant progress and manual lookups. todo list, todo log <ID>. Keep TODO.md short.',
    'Report changes, errors, hookNotice, checkNotice, impact, action. Stale? map find. Paths? structure plan.',
    'Complex? skills read jh-guided-development. Delegate? distribution plan --help. No fake activity/keys or hook trust edits. Real tests and independent review before release.',
    bridgeEnd,
  ].join('\n');
  return [
    bridgeStart,
    '## J Harness Core ' + version,
    'Read ' + relative + '/PORTABLE.md before development. Run `' + runner + ' --project . ' + (hasBadge?'badge':'status') + '`, ' +
      'then read the jh-guided-development Skill and follow analysis → plan → implement → verify → handoff. ' +
      'Use the project runtime even when a global Codex home is unavailable. Never fall back to v7. ' +
      'Preserve current user instructions and require actual verification and independent review before release.',
    ...(hasBadge ? [
      '',
      'On ordinary conversational turns, display the J Harness label on its own line at the start of a substantive update or reply. Show it once per user turn.',
      'In a new session, run the badge command above before choosing the label. If you must send a progress message before running tools, send that brief progress message without a label, then display the label after the check.',
      'After a successful check, use its exact plain-text output ' + badge + ' as the label and reuse it in the same session while the project and version stay the same.',
      'When tools are unavailable or disallowed for the check, display [J Harness v' + version + ' · 지침 로드]. If the check fails, report the error and stop using any previously confirmed label.',
      'Keep exact-output requests such as JSON or code-only intact. Put the label in separate progress output when available. Use no label when the interface cannot show separate progress and the user requested exact output.',
    ] : []),
    ...(!preLayout.has(version) ? [
      '',
      'For development, read the jh-project-structure Skill and run JHarness.cmd structure plan before choosing file locations. Use JHarness.cmd map find with focused feature terms before reading source. Read only the relevant hits and use the project layout for new code, tests and documents.',
    ] : []),
    ...(!prePolicyEvidence.has(version) ? [
      ...(!preTodo.has(version)&&resumeGuidance ? [
        'For project work, use route to identify the app and effective mode. In the target project run resume "<current task>" before the next development step, including when J Harness was installed after work started. Resume registers the task from the current conversation or restores the saved workflow and Todo. Use policy load for the selected guidance.',
      ] : [
        'For a guided workflow, use route to identify the app and effective mode, then run begin in the target project. Use policy load for selected short guidance and use progress to inspect selection, guidance delivery and observed commands.',
      ]),
    ] : []),
    ...(!preTemplates.has(version) ? [
      '',
      'For a document or presentation with a requested reusable format, honor a template already specified by the user or project. Otherwise run JHarness.cmd templates list to find a matching local format, then JHarness.cmd templates show <profile-id> to verify its files and read its local instructions. Work on copies and keep template assets local unless explicitly authorized.',
    ] : []),
    ...(companyWordVersions.has(version) ? [companyWordGuidance] : []),
    ...(!preTodo.has(version) ? [
      resumeGuidance
        ? 'Check JHarness.cmd progress before editing. Keep the current Todo, completion evidence and scope in the project runtime. Track even a small change, and record a changed plan or defer follow-up work with its reason before changing direction.'
        : 'For project work, check JHarness.cmd progress before editing. Use begin and advance plan --note with --scope paths to track even a small change. Keep the current Todo, completion evidence and scope in the project runtime. Record a changed plan or defer follow-up work with its reason before changing direction.',
    ] : []),
    ...(!preReadiness.has(version) ? [
      'Before editing, check badge stderr, warning, checkNotice and hookNotice on the usual workflow commands. Explain search gaps, slow checks and any hook review needed without waiting for a diagnostic request. Use map find to refresh stale results and inspect guidance and related tests. If only archives or ambiguous candidates match, confirm the current implementation before editing.',
      ...(version==='8.4.0-readiness.0'?[]:[
        'Read readiness.issues on begin and resume. Report a changed issue once per session by key, with impact, evidence, safe actions taken and the decision still needed. Continue independent work. Check the current request key against distribution status before claiming worker activity. Never infer execution from a declaration, tool discovery or a previous callback.',
      ]),
    ] : []),
    ...(!preInheritance.has(version) ? [
      'For a delegated review, use distribution plan --help before dispatch. If inheriting the parent model, set inherit to true and keep model, tier and effort null. Prefer a self-contained request without copied conversation history. Wait for the reviewer result, compare it with the source and tests, and record missing results as PENDING. If the host supplied a turn key, check distribution status <ID> --turn <key>. Never generate a key or change hook trust.',
    ] : []),
    bridgeEnd,
  ].join('\n');
}
