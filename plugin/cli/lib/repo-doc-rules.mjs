// 서비스 저장소 문서(documentation 스킬이 쓰는 상시 문서) 검사. `wb lint --files`로 받은 경로 중 저장소 문서만 본다.
//   - 대상: projects.tsv에 등록된 저장소에서 공유 설정 docRoots 아래에 있는 .md. --all·--changed·--staged는 순회하지 않는다(K-7)
//   - 프론트매터 필드는 skills/documentation/SKILL.md "프론트매터"의 예시와 같다. test/coherence.test.mjs C-5가 대조한다
//   - 문서 저장소 파일 규칙이 아니므로 형식 버전(RULE_SINCE)으로 경고로 낮추지 않는다(CLAUDE.md K-3)
//   - finding의 file은 문서 저장소 기준 논리 경로(../{워크스페이스}/{저장소}/…)다. 이슈 outputs의 경로 표기와 같다
import fs from 'node:fs';
import path from 'node:path';
import { WB, LOGICAL_ROOT, posix, read, exists, parseFrontmatter, locateRepoPath, toLogicalPath } from './workbench.mjs';
import { SHARED_CONFIG_FILE, parseSharedConfig } from './shared-config.mjs';
import { anchorsOf, headingText, firstH1Text, gitlabSlug } from './model/markdown.mjs';
import { collectLinks, resolveHref } from './lint-rules.mjs';

/** 저장소 문서 프론트매터의 필수 키와 status 값 */
export const REPO_DOC_FIELDS = ['title', 'lifecycle', 'topics', 'status', 'updated'];
export const REPO_DOC_STATUS = ['draft', 'active', 'deprecated'];

const FM_TEMPLATE = ['---', 'title: <본문 H1과 같은 제목>', 'lifecycle: living', 'topics: [<주제어>, …]', 'status: active', 'updated: <YYYY-MM-DD>', '---'].join('\n');

/** 공유 설정의 문서 루트. 설정에 오류가 있어도 예외 없이 고칠 수 있는 값은 기본값으로 읽는다(오류는 CONFIG-SHARED가 알린다) */
function docRoots() {
  const file = path.join(WB, SHARED_CONFIG_FILE);
  return parseSharedConfig(exists(file) ? read(file) : '{}').config.docRoots;
}

/**
 * `--files` 경로 하나를 가른다.
 * @return {{kind: 'workbench', rel: string} | {kind: 'repoDoc', rel: string, abs: string, repo: string, logicalAbs: string}
 *   | {kind: 'unknown', rel: string, repo: string|null, roots: string[]}}
 */
export function classifyFile(abs, projects) {
  const inWb = path.relative(WB, abs);
  if (!inWb.startsWith('..') && !path.isAbsolute(inWb)) return { kind: 'workbench', rel: posix(inWb) };
  // 이 PC의 실제 경로를 링크용 논리 위치로 바꿔 저장소를 찾는다(repoPaths로 옮긴 저장소도 같은 표기가 된다)
  const logicalAbs = toLogicalPath(abs, projects.allRepos);
  const rel = posix(path.relative(WB, logicalAbs));
  const loc = locateRepoPath(logicalAbs, projects.allRepos);
  const roots = docRoots();
  if (!loc || !projects.allRepos.includes(loc.logical)) return { kind: 'unknown', rel, repo: null, roots };
  if (!abs.endsWith('.md') || !roots.some((d) => loc.inRepo.startsWith(`${d}/`))) return { kind: 'unknown', rel, repo: loc.logical, roots };
  return { kind: 'repoDoc', rel, abs, repo: loc.logical, logicalAbs };
}

/** 검사하지 않은 `--files` 경로를 알린다. 검사를 통과한 것과 구분하기 위해서다 */
export function unknownFileFinding(u) {
  return {
    rule: 'LINT-UNKNOWN-FILE', severity: 'warn', owner: 'user', related: [], file: u.rel,
    message: u.repo
      ? `저장소 ${u.repo}의 문서 루트(docRoots: ${u.roots.join(', ')}) 밖이라 검사하지 않았다`
      : `문서 저장소 파일도, projects.tsv에 등록된 저장소의 문서 루트(docRoots: ${u.roots.join(', ')}) 안 문서도 아니라 검사하지 않았다`,
    fix: [
      '경로가 맞는지 확인한다',
      '저장소 문서인데 문서 루트가 다르면, 문서 저장소 workbench.config.json의 docRoots에 그 폴더를 더할지 사용자에게 확인한다',
    ],
  };
}

const empty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** 저장소 문서 하나의 프론트매터·링크 위반 */
export function repoDocRules(doc, projects) {
  const findings = [];
  const add = (f) => findings.push({ severity: 'error', owner: 'agent', related: [], file: doc.rel, ...f, fix: [].concat(f.fix) });
  const text = read(doc.abs);

  // ── 프론트매터 (documentation 스킬 "프론트매터") ───────────────
  const fm = parseFrontmatter(text);
  if (!fm.has) {
    add({ rule: 'RDOC-FM-MISSING', line: 1, message: '저장소 문서에 프론트매터가 없다', fix: [`파일 맨 앞에 프론트매터를 붙인다(documentation 스킬 "프론트매터"):\n${FM_TEMPLATE}`] });
  } else {
    const missing = REPO_DOC_FIELDS.filter((k) => empty(fm.data[k]));
    if (missing.length) add({ rule: 'RDOC-FM-FIELD', line: 1, message: `프론트매터에 ${missing.join(', ')}가 없다`, fix: [`빠진 키를 채운다(documentation 스킬 "프론트매터"):\n${FM_TEMPLATE}`] });
    if (!empty(fm.data.lifecycle) && fm.data.lifecycle !== 'living') {
      add({ rule: 'RDOC-LIFECYCLE', line: fm.lines.lifecycle, message: `lifecycle이 '${fm.data.lifecycle}'다. 저장소 문서는 living이다`, fix: ['`lifecycle: living`으로 고친다. 특정 시점의 기록이면 저장소가 아니라 문서 저장소 records/에 둔다 — 사용자에게 확인한다'] });
    }
    if (!empty(fm.data.status) && !REPO_DOC_STATUS.includes(fm.data.status)) {
      add({ rule: 'RDOC-STATUS', line: fm.lines.status, message: `status '${fm.data.status}'는 쓸 수 없다`, fix: [`${REPO_DOC_STATUS.join(' · ')} 중 하나로 고친다`] });
    }
    if (typeof fm.data.title === 'string' && fm.data.title) {
      const h = firstH1Text(fm.body);
      if (h !== headingText(fm.data.title)) {
        add({ rule: 'RDOC-TITLE', line: fm.lines.title,
          message: h === null ? `본문에 H1 제목이 없다. title은 '${fm.data.title}'다` : `title '${fm.data.title}'와 본문 H1 '${h}'가 다르다`,
          fix: ['title과 본문 첫 H1을 같은 글자로 맞춘다. 어느 쪽이 맞는지는 문서를 읽고 정한다(인라인 서식 차이는 괜찮다)'] });
      }
    }
  }

  // ── 링크 ───────────────────────────────────────────────
  // documentation 스킬은 저장소 루트 기준 링크(/docs/…, /src/…)를 쓴다. 상대 링크는 문서 기준이다.
  // 논리 위치에서 풀고 이 PC의 실제 폴더로 바꿔 확인한다. 등록되지 않은 곳이나 이 PC에 없는 저장소는 확인할 수 없어 건너뛴다
  const repoRoot = path.join(LOGICAL_ROOT, ...doc.repo.split('/'));
  const base = path.dirname(doc.logicalAbs);
  const anchorCache = new Map();
  const checkAnchor = (line, href, target) => {
    const at = href.indexOf('#');
    if (at < 0 || !target.endsWith('.md') || !fs.statSync(target).isFile()) return;
    let anchor = href.slice(at + 1);
    try { anchor = decodeURIComponent(anchor); } catch { /* 그대로 */ }
    if (!anchor) return;
    if (!anchorCache.has(target)) anchorCache.set(target, anchorsOf(read(target)).ids);
    const ids = anchorCache.get(target);
    // 저장소 문서는 GitLab에서도 읽는다. GitLab은 연속 하이픈을 하나로 줄인 slug를 만든다
    if (ids.has(anchor) || [...ids].some((id) => gitlabSlug(id) === anchor)) return;
    add({ rule: 'LINK-ANCHOR', line, message: `링크 앵커 '#${anchor}'가 ${target === doc.abs ? '이 문서' : '대상 문서'}에 없다: ${href}`, fix: ['제목을 가리키면 제목 문구가 바뀌었는지 확인해 새 slug로 고친다'] });
  };
  for (const { href, line } of collectLinks(text)) {
    if (/^(https?|mailto|vscode|workspace):/i.test(href)) continue;
    if (/^file:/i.test(href) || /^[A-Za-z]:[\\/]/.test(href)) {
      add({ rule: 'LINK-ABS', line, message: `절대경로 링크 '${href}'는 PC마다 경로가 달라 깨진다`, fix: ['저장소 루트 기준(/docs/…) 또는 이 문서 기준 상대경로로 바꾼다'] });
      continue;
    }
    if (href.startsWith('#')) { checkAnchor(line, href, doc.abs); continue; }
    if (!/[/.#]/.test(href)) continue;
    const logical = href.startsWith('/') ? resolveHref(href.replace(/^\/+/, ''), repoRoot) : resolveHref(href, base);
    if (!logical) continue;
    const loc = locateRepoPath(logical, projects.allRepos);
    if (!loc || !projects.allRepos.includes(loc.logical) || !exists(loc.dir)) continue;
    if (!exists(loc.abs)) {
      add({ rule: 'LINK-BROKEN', line, message: `링크 대상이 없다: ${href}`, fix: ['대상 파일이 옮겨졌거나 이름이 바뀌었는지 확인해 경로를 고친다. 지워진 문서라면 링크를 지운다'] });
      continue;
    }
    checkAnchor(line, href, loc.abs);
  }
  return findings;
}
