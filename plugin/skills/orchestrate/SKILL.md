---
name: orchestrate
description: workbench 보드 이슈의 다음 단계 하나(Discovery·Requirements·Design·Planning 중 필요한 것)를 쓰고 담당자 평가를 기다린다. 다시 실행하면 평가를 반영하고 다음 단계로 간다. 단계 안에서는 묻지 않고 결정을 이슈 폴더 decisions.md에 남기며, 컬럼을 단계에 맞춰 옮긴다. 담당자가 평가에서 고친 결정이나 산출물 지적이 있으면 그 단계부터 다시 쓴다. "이 이슈 진행해", "다음 단계 진행해", "orchestrate" 같은 명시적 지시에만 쓴다. 단계 진입 가드(PC별 설정 stage-entry-guard)가 단계 스킬을 막고 orchestrate로 진행하라고 안내했을 때도 사용자에게 다시 묻지 않고 쓴다. 단계 하나만 따로 쓰려면 groundwork·plan, 평가 기록은 evaluate-decisions.
argument-hint: "{task_id 또는 이슈 제목} [요구사항·추가 지시]"
allowed-tools: Skill, Agent, Read, Grep, Glob, Write, Edit, Bash
model: opus
---

이슈의 다음 단계 하나를 쓰고 담당자 평가를 기다린다.

> $ARGUMENTS

## 0. 규칙

먼저 읽는다.

- 공통 규칙 [workbench-rules.md](${CLAUDE_PLUGIN_ROOT}/references/workbench-rules.md). 특히 "보드" 2항의 `orchestrate` 이동 범위·절차
- 결정 기록 절차 [decision-recording.md](${CLAUDE_PLUGIN_ROOT}/references/decision-recording.md)와 형식 [decisions-format.md](${CLAUDE_PLUGIN_ROOT}/references/decisions-format.md)

지킬 것:

- 실행 한 번에 단계 하나만 쓴다. 단계를 마치면 담당자가 산출물과 결정을 평가할 때까지 멈춘다(**반드시**). 평가할 결정이 없어도 멈춘다.
- 범위는 Planning까지다. 브랜치 생성, 코드 수정, child 이슈 생성, 종료 컬럼 이동은 하지 않는다(**반드시**).
- 단계 안에서 사용자에게 결정을 묻지 않는다. 결정은 단계 스킬이 `decisions.md`에 기록한다.
- 상태는 파일에 있다. 컬럼은 "지금 하는 단계", `decisions.md`의 `진행:`은 "끝냈거나 건너뛴 단계", `평가 상태:`는 "마지막으로 끝낸 단계까지 담당자가 확인했는가"다. 다시 실행하면 이 세 값으로 할 일을 정한다.
- 단계 스킬은 이 세션에서 `Skill` 도구로 부른다. subagent에 맡기지 않는다. 단계 스킬이 띄우는 검토 subagent의 결과를 이 세션이 받아야 하기 때문이다.

## 1. 대상 확인

1. `wb find-task <입력> --json`. `ambiguous`면 후보를 보이고 멈춘다. 없으면 이슈를 만들지 말고, `new-task`로 먼저 만들라고 알린 뒤 멈춘다.
2. 요구사항: 인자에서 이슈 지정 뒤의 글을 요구사항·추가 지시로 쓴다. 없으면 이슈 본문을 요구사항으로 쓴다. 둘 다 비었으면 멈춘다.
3. 이슈 폴더에 `decisions.md`가 없으면 만든다.
   1. `wb sync begin --files board/tasks/<task_id>.md`
   2. `wb new-record --to <task_id> --name decisions.md --title "<이슈 제목> 결정 기록" --repos -`
   3. 본문을 [형식](${CLAUDE_PLUGIN_ROOT}/references/decisions-format.md#구조)의 뼈대로 채운다: `평가 상태: 평가 전`, `진행: `(빈 값), `## 요약`(머리 행만), `## 상세`, `## 반영 기록`(머리 행만).
   4. `wb link-output --task <task_id> --kind 결정 --path <decisions.md> --desc "agent 결정과 담당자 평가"`
   5. `wb lint --files <decisions.md> <이슈 파일>` → `wb sync commit --files <decisions.md> <이슈 파일> --message "docs: <task_id> 결정 기록 시작 (<task_id>)"`

## 2. 할 일 고르기

아래 순서로 판정하고, 처음 맞는 행 하나만 한다. "단계 컬럼"은 `discovery`·`requirements`·`design`·`planning`이다.

| # | 조건 | 할 일 | 끝 |
|---|---|---|---|
| <a id="RN-1"></a>RN-1 | 이슈가 종료·보관 상태이거나 컬럼이 `in-progress` 이후다 | 하지 않는다 | 범위 밖이라고 알린다 |
| <a id="RN-2"></a>RN-2 | 이슈 파일·이슈 폴더에 커밋되지 않은 변경이 있다(`git -C <workbench> status --porcelain -- board/tasks/<task_id>.md records/<project>/<task_id>/`) | 덮어쓰지 않는다. `decisions.md`나 요구사항 정의서만 바뀌었으면 담당자가 직접 평가한 것일 수 있다 | `/workbench:evaluate-decisions <task_id>`로 마감한 뒤 다시 실행하라고 알린다 |
| <a id="RN-3"></a>RN-3 | 컬럼이 단계 컬럼이고 그 단계가 `진행:`에 없다 | 쓰다 끊긴 단계다. [3. 단계 쓰기](#3-단계-쓰기)로 그 단계를 쓴다 | [평가 대기](#4-보고)를 알린다 |
| <a id="RN-4"></a>RN-4 | 컬럼의 단계가 `진행:`에 있고 `평가 상태: 평가 전`이다 | 하지 않는다 | [평가 대기](#4-보고)를 알린다 |
| <a id="RN-5"></a>RN-5 | 반영하지 않은 `수정`·`누락`이나 `## 산출물 지적`이 있다 | [다시 쓰기](#다시-쓰기) | [평가 대기](#4-보고)를 알린다 |
| <a id="RN-6"></a>RN-6 | `진행:`에 `planning`이 있다 | 요구사항 정의서에 답이 빈 Open Questions가 있으면 목록을 보인다. 없으면 착수 승인으로 본다 | OQ가 남았으면 멈춘다. 없으면 child 이슈를 만들지 묻는다(만드는 것은 `new-task`) |
| <a id="RN-7"></a>RN-7 | 그 밖 | [다음 단계 고르기](#다음-단계-고르기)로 단계를 고른다. 그 단계를 막는 열린 OQ(요구사항 정의서 OQ 표의 "막히는 단계")가 있으면 쓰지 않는다. 없으면 [이동](#이동)하고 [3. 단계 쓰기](#3-단계-쓰기)를 한다 | OQ로 막혔으면 목록을 알리고 멈춘다. 썼으면 [평가 대기](#4-보고)를 알린다 |

- RN-6의 착수 승인은 planning 관문을 지났다는 뜻이다. RN-7이 막히는 단계를 쓰기 전에 OQ를 닫게 하므로, 답이 나오기 전에 쓴 설계·계획이 남지 않는다.

### 다음 단계 고르기

남은 단계 중 다음에 쓸 단계 하나를 고른다. 진행 판단이라 `decisions.md`에 올리지 않는다. **`planning`(작업계획)은 반드시 쓴다.** 나머지는 이슈 규모와 성격에 맞게 필요한 것만 쓴다. 담당자가 인자로 정했으면(예: "design도 써") 그대로 한다.

| 단계 | 쓴다 | 건너뛴다(예) |
|---|---|---|
| discovery | 원인·현황을 코드·데이터로 확인해야 다음 판단을 할 수 있다. 영향 범위(다른 저장소가 읽는 값 등)를 모른다 | 요구사항과 대상 코드가 이슈 본문에 이미 분명하다. 문구·설정값 변경처럼 영향이 한 곳에 갇힌다 |
| requirements | 이슈 본문만으로 기능·비기능 요구사항(FR·NFR)을 정할 수 없다. 해석이 갈리거나, 수용 기준·제외 범위·비기능 조건이 비어 있다 | 재현된 결함 수정, 문구·설정 변경처럼 바꿀 동작과 기준이 이슈 본문에 분명하다. 해석 가정은 다음에 쓰는 단계의 `D-n`으로 남긴다 |
| design | 정책·규칙을 새로 정하거나, 구조·데이터 모델·연동 규격이 바뀐다. 해법 선택지가 둘 이상이다. 답할 주체가 design인 OQ가 열려 있다 | 기존 구조 안의 국소 수정이다. 바뀌는 규칙을 계획서의 작업 설명으로 충분히 적을 수 있다. 이때 design 몫 OQ는 planning이 넘겨받는다 |
| planning | 항상 | — |

- 건너뛴 단계에서 내렸을 결정은 다음에 쓰는 단계 문서가 맡는다.
- discovery를 건너뛰어도 사실 확인은 생략하지 않는다. 다음 단계 스킬이 코드를 직접 읽고 근거를 붙인다.

### 이동

[workbench-rules.md](${CLAUDE_PLUGIN_ROOT}/references/workbench-rules.md) "보드" 2항 절차대로 한다. 실행 한 번에 한 칸만 옮긴다.

`wb sync begin --files <이슈 파일> <decisions.md>` → (`진행:`에 건너뛴 단계를 컬럼 순서대로 더하고, `평가 상태:`가 `평가 완료`면 `평가 전`으로 되돌린다) → `wb move-task <task_id> <단계>` → `wb lint --files <이슈 파일> <decisions.md>` → `wb sync commit --files <이슈 파일> <decisions.md> --message "chore: <task_id> <단계> 시작 (<task_id>)"`. 건너뛴 단계가 있으면 메시지 끝에 `— <단계> 건너뜀: <이유>`를 붙인다.

## 3. 단계 쓰기

`Skill` 도구로 부른다.

| 단계 | 스킬 | 인자 |
|---|---|---|
| discovery | `workbench:groundwork` | `<task_id> 조사 <요구사항 요지> 요구사항 원문: <요구사항>` |
| requirements | `workbench:groundwork` | `<task_id> 요구사항 <주제>` |
| design | `workbench:groundwork` | `<task_id> 설계 <주제>` |
| planning | `workbench:plan` | `작업명: <task_id> <이슈 제목>, 앞 단계 산출물 기준으로 계획` |

- 앞 단계를 건너뛰었으면 "앞 단계 산출물" 대신 요구사항 원문을 넘긴다. 예: planning만 쓰면 `작업명: <task_id> <이슈 제목>, 요구사항 원문: <요구사항>`.
- 단계 스킬의 지시를 끝까지 따른다. 독립 검토 결과도 받아 반영하고, 커밋까지 마친 뒤 이 흐름으로 돌아온다.

단계 스킬이 끝나면 확인한다. 하나라도 어긋나면 [멈출 때](#멈출-때)다.

- `wb find-task <task_id> --json`의 `outputs`에 이 단계의 산출물이 있다
- `wb decision-stats --task <task_id> --check`가 오류 0
- 이슈 파일·이슈 폴더에 커밋되지 않은 변경이 없다

확인이 끝나면 `진행:`에 이 단계를 더해 단독 커밋한다. 컬럼은 이 단계에 둔다: `wb sync begin --files <decisions.md>` → (`진행:` 갱신) → `wb lint --files <decisions.md>` → `wb sync commit --files <decisions.md> --message "chore: <task_id> <단계> 완료, 평가 대기 (<task_id>)"`.

### 다시 쓰기

담당자가 평가한 항목 중 반영되지 않은 `수정`·`누락`(상세 절에 `다시 만든 단계:` 줄이 없다)과, `## 산출물 지적` 중 `(반영: …)`이 붙지 않은 지적을 반영한다.

1. 다시 쓸 단계를 정한다: 그 항목의 `단계`(지적은 지적한 산출물의 단계)부터 마지막으로 끝낸 단계까지 중, 상세의 `근거 산출물:`이 가리키는 문서와 그 뒤 단계 문서. 이미 쓴 문서만 대상이다.
2. 앞 단계부터 단계 스킬을 다시 부른다. 인자에 "`D-n` 평가 반영: <평가 내용>"을 넣는다. 단계 스킬은 같은 파일을 고친다.
3. 그 항목 상세에 `다시 만든 단계: <단계들>`을, 반영한 지적 끝에 `(반영: <단계들>)`을 적는다. 컬럼과 `진행:`은 되돌리지 않는다.
4. `평가 상태:`를 `평가 전`으로 되돌린다. 다시 쓴 산출물도 담당자가 확인해야 한다.
5. 커밋은 단계 스킬이 한다. `decisions.md` 마지막 변경은 `wb sync commit --files <decisions.md> --message "docs: <task_id> 평가 반영 재작성 (<task_id>)"`.

## 4. 보고

멈출 때마다 같은 형식으로 보고한다.

- 이번 실행에서 쓰거나 다시 쓴 산출물과 커밋
- `decisions.md` 요약 표 중 평가가 빈 항목을 영향도 순으로(상 → 중). `상`은 결정할 것과 채택안을 그대로 보인다
- 요구사항 정의서의 열린 Open Questions와 답할 주체
- 다음에 쓸 단계와 건너뛸 단계, 그 이유. 담당자가 다시 실행할 때 인자로 바꿀 수 있다고 알린다
- 다음 할 일: 이번 단계의 산출물을 확인하고 결정을 평가한다. `/workbench:evaluate-decisions <task_id>`로 대화로 평가하거나 `decisions.md`를 직접 고친 뒤, `/workbench:orchestrate <task_id>`를 다시 실행하면 이어 간다. planning까지 마쳤으면 계획이 승인된 뒤 child 이슈를 사용자 지시로 `new-task`가 만든다

## 멈출 때

평가를 기다리며 멈추는 것은 정해진 절차이고, 이 절은 막혀서 멈추는 경우다. 아래면 그 자리에서 멈추고, 어디까지 커밋됐는지와 다시 실행할 명령(`/workbench:orchestrate <task_id>`)을 보고한다.

- 스크립트 거부의 `누가`가 "보드 수정"이나 "사용자 판단"이다(예: `SYNC-NOT-MAIN`, `SYNC-DIRTY-TARGET`, `ENV-FORMAT-OLDER`, 동결된 이슈)
- 단계 스킬이 이슈 없음·동결 같은 이유로 작성을 거부했다
- 확인 항목이 어긋났다
- 이 세션의 컨텍스트가 부족해 단계를 끝까지 하기 어렵다고 판단했다. 이때는 진행 중인 단계를 커밋까지 마친 뒤 멈춘다. 다음 실행이 RN-3으로 이어 쓴다

멈춤을 피하려고 파일을 직접 쓰거나, `--force`·`--no-verify`를 쓰거나, 컬럼을 건너뛰지 않는다.
