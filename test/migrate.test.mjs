// wb migrate: 문서 저장소를 2.x 형식(형식 버전 4)으로 옮긴다(WBENGINE-7 D-12·D-15·D-18).
// 전부 바꾸거나 아무것도 바꾸지 않는다. 이전 커밋은 proposal→requirements 치환만 했을 때 동결 판정에서 빠진다
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { makeWorkspace, cli, boardTask, withRemote } from './fixture.mjs';

const BOARD = `columns:
  - {id: backlog, label: 📋 Backlog, state: waiting}
  - {id: requirements, label: 🎯 Requirements, state: active}
  - {id: in-progress, label: 🏃 In Progress, state: active}
  - {id: done, label: ✅ Done, state: closed}
  - {id: dropped, label: 🗑️ Dropped, state: closed}
description: |
  📋 Backlog → 🎯 Requirements → 🏃 In Progress → ✅ Done / 🗑️ Dropped
`;
const FM = (task) => `---\ntitle: ${task} 결정 기록\nlifecycle: record\ntask_id: ${task}\nrepos: []\nbase: none\nupdated: 2026-12-01\n---\n\n# ${task} 결정 기록\n\n`;
const HEADER = '| D | 단계 | 결정할 것 | 채택안 | 영향도 | 평가 | 하네스 |\n|---|---|---|---|---|---|---|\n';
const OPEN_DEC = `${FM('KEYA-5')}평가 상태: 평가 전\n진행: discovery, proposal\n\n## 요약\n\n${HEADER}| D-1 | proposal | 무엇을 하는가 | 이것 | 상 |  | 1.9.0 |\n\n## 상세\n\n### <a id="D-1"></a>D-1 무엇을 하는가\n\n- 근거: x\n`;
const DONE_DEC = `${FM('KEYA-2')}평가 상태: 평가 완료 (2026-10-02, 담당자)\n진행: discovery, proposal, planning\n\n## 요약\n\n${HEADER}| D-1 | proposal | 범위를 넓히는가 | 넓힌다 | 상 | 수정 | 1.9.0 |\n| D-2 | planning | 나누는가 | 나눈다 | 중 | 승인 | 1.9.0 |\n\n## 상세\n\n### <a id="D-1"></a>D-1 범위를 넓히는가\n\n- 평가: 수정 · 담당자 · 2026-10-02 — 좁힌다\n- 다시 만든 단계: proposal, planning\n\n### <a id="D-2"></a>D-2 나누는가\n\n- 평가: 승인 · 담당자 · 2026-10-02\n`;
const outputs = (task, files) => `outputs:\n${files.map((f) => `  - kind: 결정\n    path: records/alpha/${task}/${f}\n`).join('')}`;
const PROPOSAL_TASK = boardTask({ id: 'KEYA-5', title: 'Proposal task', column: 'proposal', extra: `started: '2026-11-01T00:00:00.000Z'\n${outputs('KEYA-5', ['decisions.md'])}` })
  .replace('history: []', "history:\n  - type: moved\n    date: '2026-11-01T00:00:00.000Z'\n    author: tester\n    from: backlog\n    to: proposal");
const DONE_TASK = boardTask({ id: 'KEYA-2', title: 'Done task', column: 'done', extra: `completed: '2026-10-02T00:00:00.000Z'\noutputs:\n  - kind: 조사\n    path: records/alpha/KEYA-2/discovery.md\n  - kind: 결정\n    path: records/alpha/KEYA-2/decisions.md\n` });

let fx;
const git = (...a) => spawnSync('git', a, { cwd: fx.wb, encoding: 'utf8' }).stdout.trim();
const commitAll = (msg) => { git('add', '-A'); git('commit', '-qm', msg); };
const config = () => JSON.parse(fx.read('workbench.config.json'));
const migrate = (...a) => cli(fx, 'migrate', a, { json: true });

beforeEach(() => {
  fx = makeWorkspace();
  fx.write('board/board.yml', BOARD);
  fx.write('workbench.config.json', JSON.stringify({ formatVersion: 3, branch: 'main' }));
  fx.write('board/tasks/KEYA-5.md', PROPOSAL_TASK);
  fx.write('board/tasks/KEYA-2.md', DONE_TASK);
  fx.write('records/alpha/KEYA-5/decisions.md', OPEN_DEC);
  fx.write('records/alpha/KEYA-2/decisions.md', DONE_DEC);
  commitAll('old format');
});
afterEach(() => fx.cleanup());

test('migrate: 기본 실행은 바꿀 곳만 보이고 아무것도 쓰지 않는다', () => {
  const before = git('status', '--porcelain');
  const r = migrate();
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(r.json.files.sort(), ['board/tasks/KEYA-5.md', 'records/alpha/KEYA-2/decisions.md', 'records/alpha/KEYA-5/decisions.md', 'workbench.config.json']);
  assert.equal(r.json.written, false);
  assert.equal(git('status', '--porcelain'), before);
  assert.equal(config().formatVersion, 3);
});

test('migrate --write: 컬럼·단계 값·진행·다시 만든 단계·형식 버전을 바꾸고 history와 다른 설정은 그대로 둔다. 다시 실행하면 변경 없음', () => {
  const r = migrate('--write');
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(r.json.written, true);
  assert.match(r.json.commit, /wb sync commit --files .* --trailer Workbench-Migration:4/);
  const task = fx.read('board/tasks/KEYA-5.md');
  assert.match(task, /^column: requirements$/m);
  assert.match(task, /to: proposal/, 'history는 바꾸지 않는다');
  const open = fx.read('records/alpha/KEYA-5/decisions.md');
  assert.match(open, /^진행: discovery, requirements$/m);
  assert.match(open, /^\| D-1 \| requirements \|/m);
  const done = fx.read('records/alpha/KEYA-2/decisions.md');
  assert.match(done, /^- 다시 만든 단계: requirements, planning$/m);
  assert.doesNotMatch(open + done, /proposal/);
  assert.deepEqual(config(), { formatVersion: 4, branch: 'main' });
  assert.equal(cli(fx, 'lint', ['--all'], { json: true }).json.findings.filter((f) => f.severity === 'error').length, 0);
  const again = migrate('--write');
  assert.equal(again.code, 0);
  assert.equal(again.json.changed, false);
});

test('migrate: 형식 버전을 올려 오류가 되는 위반이 있으면 아무것도 쓰지 않고 목록을 낸다', () => {
  fx.write('workbench.config.json', JSON.stringify({ formatVersion: 1 }));
  // 평가 완료인데 평가가 빈 항목: 형식 버전 1에서는 경고(DEC-FORMAT은 2부터 오류)
  fx.write('records/alpha/KEYA-2/decisions.md', DONE_DEC.replace('| 중 | 승인 |', '| 중 |  |'));
  commitAll('soft violation');
  const r = migrate('--write');
  assert.equal(r.code, 1, r.out + r.err);
  assert.equal(r.json.code, 'MIGRATE-BLOCKED');
  assert.match(r.json.fix.join('\n'), /DEC-FORMAT.*KEYA-2\/decisions\.md.*D-2/);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(config().formatVersion, 1);
});

test('migrate: 지금도 오류인 위반이나 지워진 대상 링크(경고)는 이전을 막지 않는다', () => {
  fx.write('records/alpha/KEYA-2/gone.md', '---\ntitle: gone\nlifecycle: record\ntask_id: KEYA-2\nrepos: []\nbase: none\nupdated: 2026-10-01\n---\n\n# gone\n');
  commitAll('add gone');
  fx.remove('records/alpha/KEYA-2/gone.md');
  fx.write('records/alpha/KEYA-5/decisions.md', `${OPEN_DEC}\n[지워진 기록](../KEYA-2/gone.md) [없는 기록](../KEYA-2/never.md)\n`);
  commitAll('links');
  const r = migrate('--write');
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.json.existingErrors.join('\n'), /LINK-BROKEN/);
  assert.equal(config().formatVersion, 4);
});

test('migrate: 공유 설정 파일이 없으면 형식 버전 4로 만든다', () => {
  fx.remove('workbench.config.json');
  commitAll('no config');
  assert.equal(migrate('--write').code, 0);
  assert.deepEqual(config(), { formatVersion: 4 });
});

test('sync commit --trailer: 이전 커밋은 치환만 했을 때 동결 판정에서 빠지고, 다른 변경이 섞이면 세어진다', () => {
  withRemote(fx);
  const frozenCount = () => {
    const f = cli(fx, 'lint', ['--all'], { json: true }).json.findings.find((x) => x.rule === 'REC-FROZEN' && x.file === 'records/alpha/KEYA-2/');
    return f ? Number(/종료 후 커밋 (\d+)건/.exec(f.message)[1]) : 0;
  };
  // 형식 버전 3 저장소는 2.x lint가 거부하므로 기준은 이전 직후에 잰다
  const r = migrate('--write');
  assert.equal(r.code, 0, r.out + r.err);
  const c = cli(fx, 'sync', ['commit', '--files', ...r.json.files, '--message', 'chore: 형식 버전 4로 옮긴다\n\nCo-Authored-By: X <x@x>', '--trailer', 'Workbench-Migration:4'], { json: true });
  assert.equal(c.code, 0, c.out + c.err);
  assert.equal(git('log', '-1', '--format=%(trailers:key=Workbench-Migration,valueonly)'), '4');
  assert.equal(git('log', '-1', '--format=%(trailers:key=Co-Authored-By,valueonly)'), 'X <x@x>', '기존 트레일러 문단에 붙는다');
  const afterMigration = frozenCount();
  const commitsSinceClose = git('log', '--since=2026-10-02T00:00:00.000Z', '--format=%h', '--', 'records/alpha/KEYA-2/').split('\n').length;
  assert.equal(afterMigration, commitsSinceClose - 1, '이전 커밋만 세지 않는다');
  // 같은 트레일러여도 평가를 바꾼 커밋은 센다
  fx.write('records/alpha/KEYA-2/decisions.md', fx.read('records/alpha/KEYA-2/decisions.md').replace('| 중 | 승인 |', '| 중 | 수정 |'));
  const c2 = cli(fx, 'sync', ['commit', '--files', 'records/alpha/KEYA-2/decisions.md', '--message', 'fix', '--trailer', 'Workbench-Migration:4'], { json: true });
  assert.equal(c2.code, 0, c2.out + c2.err);
  assert.equal(frozenCount(), afterMigration + 1);
  assert.equal(cli(fx, 'sync', ['commit', '--files', 'x', '--message', 'm', '--trailer', 'bad trailer'], { json: true }).code, 2);
});
