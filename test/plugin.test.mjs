// 플러그인은 설치물 안에서만 자기 파일을 찾는다: 스킬·규칙은 플러그인 상위 폴더를 가리키지 않고,
// 세션 안내 훅은 PC별 설정으로 문서 저장소를 찾는다
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeWorkspace } from './fixture.mjs';

const PLUGIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugin');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

test('스킬·규칙·에이전트는 플러그인 밖 파일을 가리키지 않는다', () => {
  const bad = [];
  for (const f of walk(PLUGIN).filter((x) => /\.(md|json)$/.test(x))) {
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/\.\.|workbench clone/g)) bad.push(`${path.relative(PLUGIN, f)}: ${m[0]}`);
    // 상대 링크는 풀어서 플러그인 폴더 안인지 본다(설치물에는 플러그인 폴더만 있다). 코드 안의 예시는 링크가 아니다
    const prose = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    for (const m of prose.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
      const href = m[1];
      if (/^(https?:|mailto:|\$\{)/.test(href)) continue;
      const target = path.resolve(path.dirname(f), decodeURIComponent(href));
      if (!target.startsWith(PLUGIN + path.sep)) bad.push(`${path.relative(PLUGIN, f)}: ${href}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('스킬·규칙이 가리키는 플러그인 안 문서가 있다', () => {
  const missing = [];
  for (const f of walk(PLUGIN).filter((x) => x.endsWith('.md'))) {
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^)\s`]+)/g)) {
      if (!fs.existsSync(path.join(PLUGIN, m[1].split('#')[0]))) missing.push(`${path.relative(PLUGIN, f)}: ${m[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});

// 플러그인 에이전트는 `subagent_type: workbench:<이름>`으로 부른다. 정의 파일을 지우고 부르는 줄을 남기면 호출이 실패한다
const agentCalls = (files, read) => files.filter((f) => f.endsWith('.md'))
  .flatMap((f) => [...read(f).matchAll(/subagent_type: workbench:([\w-]+)/g)].map((m) => ({ f, name: m[1] })));

test('스킬·규칙이 부르는 플러그인 에이전트는 agents/에 있다', () => {
  const missing = agentCalls(walk(PLUGIN), (f) => fs.readFileSync(f, 'utf8'))
    .filter(({ name }) => !fs.existsSync(path.join(PLUGIN, 'agents', `${name}.md`)))
    .map(({ f, name }) => `${path.relative(PLUGIN, f)}: ${name}`);
  assert.deepEqual(missing, []);
});

test('groundwork·plan은 타당성 검토자 문서를 가리킨다', () => {
  for (const skill of ['groundwork', 'plan']) {
    assert.match(fs.readFileSync(path.join(PLUGIN, 'skills', skill, 'SKILL.md'), 'utf8'), /\$\{CLAUDE_PLUGIN_ROOT\}\/references\/feasibility-review\.md/, skill);
  }
});

let fx;
beforeEach(() => { fx = makeWorkspace(); });
afterEach(() => fx.cleanup());

const hook = (env) => {
  const e = { ...process.env, WORKBENCH_CONFIG_DIR: path.join(fx.ws, '.wb-config'), ...env };
  for (const [k, v] of Object.entries(e)) if (v === undefined) delete e[k];
  const r = spawnSync(process.execPath, [path.join(PLUGIN, 'hooks', 'session-context.mjs')], { encoding: 'utf8', env: e });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

test('세션 안내: PC별 설정의 문서 저장소와 그 task_id 접두사, 플러그인 안 규칙 문서를 알린다', () => {
  fs.mkdirSync(path.join(fx.ws, '.wb-config'));
  fs.writeFileSync(path.join(fx.ws, '.wb-config', 'config.json'), JSON.stringify({ dataRoot: fx.wb }));
  const out = hook({ WORKBENCH_ROOT: undefined });
  assert.ok(out.includes(`문서 저장소(작업 보드 이슈`), out);
  assert.ok(out.includes(fx.wb.split(path.sep).join('/')), out);
  assert.match(out, /접두사는 `KEYA`, `KEYB`, `KEYC`다/);
  assert.match(out, /references\/workbench-rules\.md/);
  assert.match(out, /references\/workbench-format\.md/);
});

test('세션 안내: 문서 저장소가 정해지지 않았으면 설정 방법을 알린다', () => {
  const out = hook({ WORKBENCH_ROOT: undefined });
  assert.match(out, /wb config set data-root/);
  assert.doesNotMatch(out, /접두사는/);
});

test('세션 안내: 환경변수 WORKBENCH_ROOT가 설정보다 우선한다', () => {
  assert.ok(hook({ WORKBENCH_ROOT: fx.wb }).includes(fx.wb.split(path.sep).join('/')));
});

test('세션 안내: 단계 진입 가드가 켜져 있을 때만 안내 줄을 더하고, 꺼져 있으면 출력이 그대로다', () => {
  const cfgDir = path.join(fx.ws, '.wb-config');
  fs.mkdirSync(cfgDir);
  fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({ dataRoot: fx.wb }));
  const off = hook({ WORKBENCH_ROOT: undefined });
  assert.doesNotMatch(off, /단계 진입 실험/);
  fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({ dataRoot: fx.wb, stageEntryGuard: true }));
  const on = hook({ WORKBENCH_ROOT: undefined });
  assert.match(on, /단계 진입 실험 중/);
  assert.equal(on.split('\n').filter((l) => !/단계 진입 실험/.test(l)).join('\n'), off);
});

test('hooks.json: 단계 진입 가드를 Skill PreToolUse와 UserPromptExpansion에 등록하고, 스크립트가 있다', () => {
  const h = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.equal(h.PreToolUse[0].matcher, 'Skill');
  assert.match(h.UserPromptExpansion[0].matcher, /workbench:groundwork/);
  for (const ev of ['SessionStart', 'SessionEnd', 'PreToolUse', 'UserPromptExpansion']) {
    for (const x of h[ev].flatMap((g) => g.hooks)) {
      const file = x.args[0].replace('${CLAUDE_PLUGIN_ROOT}', PLUGIN);
      assert.ok(fs.existsSync(file), file);
    }
  }
});

test('단계 진행: orchestrate·규칙·단계 스킬·결정 기록 문서에 옛 단계(proposal)와 --자율이 없다', () => {
  const files = [
    ...['orchestrate', 'groundwork', 'plan', 'evaluate-decisions'].flatMap((s) => walk(path.join(PLUGIN, 'skills', s))),
    ...walk(path.join(PLUGIN, 'references')),
  ].filter((f) => f.endsWith('.md'));
  const bad = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
      if (/--자율|\bproposal\b(?!-review)/.test(l)) bad.push(`${path.relative(PLUGIN, f)}:${i + 1}: ${l.trim().slice(0, 80)}`);
    });
  }
  assert.deepEqual(bad, []);
});

test('groundwork: 대상 문서 표가 가리키는 단계 지침이 모두 있고 제안 지침은 없다', () => {
  const dir = path.join(PLUGIN, 'skills', 'groundwork');
  const body = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  const linked = [...body.matchAll(/\]\((stages\/[a-z-]+\.md)\)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(linked)].sort(), ['stages/design.md', 'stages/discovery.md', 'stages/requirements.md']);
  for (const s of linked) assert.ok(fs.existsSync(path.join(dir, s)), s);
  assert.ok(!fs.existsSync(path.join(dir, 'stages', 'proposal.md')));
});

test('orchestrate: 단계 순서와 할 일 표(RN-1~RN-7)를 둔다', () => {
  const body = fs.readFileSync(path.join(PLUGIN, 'skills', 'orchestrate', 'SKILL.md'), 'utf8');
  for (let n = 1; n <= 7; n++) assert.match(body, new RegExp(`<a id="RN-${n}"></a>RN-${n}`), `RN-${n}`);
  for (const stage of ['discovery', 'requirements', 'design', 'planning']) assert.match(body, new RegExp(`^\\| ${stage} \\|`, 'm'), stage);
});

test('스킬·README: 단계 진입 가드를 안내한다', () => {
  const read = (...p) => fs.readFileSync(path.join(PLUGIN, ...p), 'utf8');
  assert.match(read('skills', 'orchestrate', 'SKILL.md').split('\n')[2], /stage-entry-guard/, 'description');
  assert.match(read('references', 'workbench-rules.md'), /단계 진입 가드/);
  assert.match(read('README.md'), /## 단계 진입 가드 \(실험\)/);
});
