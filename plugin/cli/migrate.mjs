#!/usr/bin/env node
// 문서 저장소를 엔진 2.x 형식(형식 버전 4)으로 옮긴다(WBENGINE-7).
//   바꾸는 것: 이슈 파일의 column: proposal, records/*/*/decisions.md의 요약 표 단계 값·진행 줄·다시 만든 단계의 proposal을
//     requirements로, workbench.config.json의 formatVersion을 4로(파일이 없으면 만든다)
//   바꾸지 않는 것: history의 from·to, 옛 proposal*.md 파일명과 본문, 산출물 구분 '제안'
//   전부 바꾸거나 아무것도 바꾸지 않는다. 바꾼 상태를 형식 버전 4로 lint해 새로 생긴 오류가 있으면(형식 버전 때문에 경고로 낮춰
//     두던 위반, 바꾼 값 때문에 생긴 위반) 쓰지 않고 목록을 낸다. 지금도 오류인 위반은 막지 않고 알리기만 한다
//   판정은 문서 저장소 자리에서 한다(이력이 있어야 지워진 대상 링크를 경고로 본다). 바꾼 내용을 잠시 쓰고 lint한 뒤,
//     미리 보기이거나 막히면 되돌린다
//   커밋은 하지 않는다. 트레일러 Workbench-Migration: 4를 붙여 wb sync commit으로 커밋하면 동결 판정에서 빠진다(D-18)
import fs from 'node:fs';
import path from 'node:path';
import { run, args, Rejection } from './lib/report.mjs';
import { WB, RECORDS, read, exists, rel, listFiles, posix } from './lib/workbench.mjs';
import { SHARED_CONFIG_FILE, MIN_FORMAT_VERSION, parseSharedConfig } from './lib/shared-config.mjs';
import { runRules } from './lib/lint-rules.mjs';
import { parseHeading } from './lib/model/markdown.mjs';

const USAGE = `사용법: wb migrate [--write]
  문서 저장소를 엔진 2.x 형식(형식 버전 ${MIN_FORMAT_VERSION})으로 옮긴다
  인자 없이  바꿀 파일과 막는 위반만 보여 준다
  --write    옮긴다. 막는 위반이 있으면 아무것도 쓰지 않는다. 커밋은 안내하는 wb sync commit으로 한다`;

export const TRAILER = `Workbench-Migration:${MIN_FORMAT_VERSION}`;

/** 이슈 파일 프론트매터의 column: proposal */
function migrateTask(text) {
  const fm = /^---\r?\n[\s\S]*?\r?\n---/.exec(text);
  if (!fm) return text;
  const head = fm[0].replace(/^(column:[ \t]*)(['"]?)proposal\2[ \t]*$/m, '$1requirements');
  return head + text.slice(fm[0].length);
}

/** decisions.md: 머리의 진행 줄, 요약 표의 단계 칸, 상세의 다시 만든 단계 줄 */
function migrateDecisions(text) {
  const list = (s) => s.split(',').map((x) => (x.trim() === 'proposal' ? 'requirements' : x.trim())).filter(Boolean).join(', ');
  let section = null;
  return text.split('\n').map((line) => {
    const h = parseHeading(line);
    if (h?.level === 2) { section = h.text; return line; }
    if (section === null) {
      const m = /^진행:(.*)$/.exec(line);
      return m ? `진행: ${list(m[1])}`.trimEnd() : line;
    }
    if (section === '요약') return line.replace(/^(\|\s*D-\d+\s*\|\s*)proposal(\s*\|)/, '$1requirements$2');
    if (section === '상세') {
      const m = /^- 다시 만든 단계:(.*)$/.exec(line);
      return m ? `- 다시 만든 단계: ${list(m[1])}` : line;
    }
    return line;
  }).join('\n');
}

const key = (f) => `${f.rule}|${f.file}|${f.line ?? ''}|${f.message}`;
const show = (f) => `[${f.rule}] ${f.file}${f.line ? `:${f.line}` : ''} — ${f.message}`;

run(async () => {
  const { values } = args({ write: { type: 'boolean' } }, USAGE, { positionals: false });
  const configFile = path.join(WB, SHARED_CONFIG_FILE);
  const configText = exists(configFile) ? read(configFile) : null;
  const { config, problems } = parseSharedConfig(configText ?? '{}');
  if (problems.some((p) => p.key === 'formatVersion' || p.key === '')) {
    throw new Rejection({ code: 'CONFIG-SHARED', file: SHARED_CONFIG_FILE, message: `${SHARED_CONFIG_FILE}의 형식 버전을 읽을 수 없다: ${problems.map((p) => p.message).join('; ')}`, fix: ['formatVersion을 정수로 고치거나 JSON 문법 오류를 고친 뒤 다시 실행한다'], owner: 'user' });
  }
  if (config.formatVersion >= MIN_FORMAT_VERSION) {
    return { data: { changed: false, written: false, formatVersion: config.formatVersion, files: [] }, text: `변경 없음: 형식 버전이 이미 ${config.formatVersion}이다` };
  }

  // 바꿀 내용
  const changes = new Map();
  for (const f of listFiles(path.join(WB, 'board', 'tasks')).filter((x) => x.endsWith('.md'))) {
    const before = read(f);
    const after = migrateTask(before);
    if (after !== before) changes.set(f, { before, after });
  }
  for (const f of listFiles(RECORDS).filter((x) => path.basename(x) === 'decisions.md' && posix(path.relative(RECORDS, x)).split('/').length === 3)) {
    const before = read(f);
    const after = migrateDecisions(before);
    if (after !== before) changes.set(f, { before, after });
  }
  const raw = configText ? JSON.parse(configText) : {};
  changes.set(configFile, { before: configText, after: `${JSON.stringify({ ...raw, formatVersion: MIN_FORMAT_VERSION }, null, 2)}\n` });

  // 바꾸기 전 오류와 바꾼 뒤(형식 버전 4) 오류를 비교한다
  const errorsOf = (findings) => findings.filter((f) => f.severity === 'error');
  const before = new Set(errorsOf(runRules()).map(key));
  const restore = () => { for (const [f, c] of changes) { if (c.before === null) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, c.before); } };
  let after;
  try {
    for (const [f, c] of changes) fs.writeFileSync(f, c.after);
    after = errorsOf(runRules());
  } catch (e) {
    restore();
    throw e;
  }
  const blocking = after.filter((f) => !before.has(key(f)));
  const existing = after.filter((f) => before.has(key(f)));
  if (!values.write || blocking.length) restore();

  const files = [...changes.keys()].map(rel).sort();
  if (blocking.length) {
    throw new Rejection({
      code: 'MIGRATE-BLOCKED', file: SHARED_CONFIG_FILE, owner: 'user',
      message: `형식 버전 ${MIN_FORMAT_VERSION}에서 새로 오류가 되는 위반 ${blocking.length}건이 있어 옮기지 않았다(아무 파일도 바꾸지 않았다)`,
      fix: [...blocking.map(show), '위반은 1.x 엔진으로 고쳐 따로 커밋한 뒤 다시 실행한다(npx -y @fiveeyes/workbench-engine@^1 lint --all). 평가 값처럼 판단이 필요한 값은 그 이슈 담당자에게 묻는다'],
      rerun: 'wb migrate',
    });
  }
  const commit = `wb sync commit --files ${files.join(' ')} --message "chore: 문서 저장소를 형식 버전 ${MIN_FORMAT_VERSION}으로 옮긴다 (workbench 2.x)" --trailer ${TRAILER}`;
  const lines = [
    `${values.write ? '옮김' : '미리 보기'}: 형식 버전 ${config.formatVersion} → ${MIN_FORMAT_VERSION}, 파일 ${files.length}개`,
    ...files.map((f) => `  - ${f}`),
    ...(existing.length ? [`  참고: 옮기기 전부터 있던 오류 ${existing.length}건은 이전과 관계없이 남는다`, ...existing.map((f) => `    ${show(f)}`)] : []),
    values.write
      ? `  다음: 문서 저장소 CI의 엔진 범위를 @^2로 바꾸고 그 파일도 --files에 넣어 커밋한다: ${commit}`
      : '  다음: wb migrate --write로 옮긴다',
  ];
  return {
    data: { changed: true, written: Boolean(values.write), formatVersion: config.formatVersion, files, existingErrors: existing.map(show), ...(values.write ? { commit } : {}) },
    text: lines.join('\n'),
  };
}, USAGE, { oldFormatOk: true });
