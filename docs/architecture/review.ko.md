<a id="workrelay-아키텍처-리뷰와-실행-엔진-결정"></a>
# WorkRelay 구조 검토와 작업 관리 방식

[English](review.md) | **한국어** · [단계별 리팩터링 계획](roadmap.ko.md) · [이슈 #139](https://github.com/ohamin26/workrelay/issues/139)

**TypeScript로 작성한 기존 작업 관리 코드를 유지하고, 다음 단계를 정하는 규칙부터 분리한다.** 지금 LangGraph.js를 도입하면 작업을 재개할 때 그래프와 WorkRelay 기록이 다를 경우까지 처리해야 한다. 지금은 승인, 검증, 전송의 조건이 여러 곳에 흩어져 있어 규칙을 바꾸기가 특히 어렵다. 분기마다 독립적인 복구가 필요한 기능이 확정되면 읽기 전용 부분에 한해 두 구현을 다시 비교한다.

## 검토 범위와 방법

[기준 소스 5468ccb](https://github.com/ohamin26/workrelay/tree/5468ccbf0b03df8e35bbff535e744a9a9c7c326e)에서 작업 실행과 저장, Codex·Claude Code 연동과 패키징, 검증과 GitHub 제출을 나눠 독립적으로 검토했다. 현재 코드를 기준으로 테스트 결과와 실패 사례, 공식 문서를 대조했다. 이번 검토 결과는 설계 문서에 담았다.

[기본 번들 설정](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/scripts/build-candidates.cjs#L13-L57)으로 `cli/workrelay.ts`를 다시 번들링했다. esbuild의 `metafile.inputs`에서 외부 모듈을 제외한 import 경로를 추적했다. 나온 JS 파일은 기준 빌드와 바이트 단위로 일치했다. 번들에 들어간 파일은 39개다. CLI 1개, Core 14개, 작업 관리 8개, 에이전트 연동 8개, GitHub 5개, 저장 3개다. 이 파일들은 import로 서로 순환 참조하지 않았다. 타입 전용 참조, 설치 스크립트, 네이티브 잠금 모듈, 파일 형식과 프로세스 간 통신 방식으로 이어지는 의존 관계는 집계에서 제외했다.

| 구분 | 현재 동작과 관련 코드 |
|---|---|
| 설치와 명령 실행 | [설치 스크립트](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/bin/workrelay.cjs#L49-L170)가 OS와 CPU, 잠금 모듈을 확인하고 두 도구에 같은 스킬을 설치한다. [스킬](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/skills/workrelay/SKILL.md#L13-L59)은 기본적으로 에이전트 하나가 작업하는 방식이다. [CLI](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/cli/workrelay.ts#L13-L59)는 직접 실행, 필요한 경우 사용하는 `supervise`, GitHub 명령에 따라 출력과 종료 코드가 다르다. |
| 요청과 작업 담당 | [접수](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/intake.ts#L59-L155)·[실행 경로](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/route.ts)·[계획 개정](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/plan.ts#L140-L205)이 요청, 담당자, 승인된 기준을 고정한다. [`supervise`로 시작한 작업](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/task.ts#L46-L89)은 재개할 때 에이전트 도구, 작업 폴더, 검증 프로그램 또는 실행 모드가 바뀌면 멈춘다. |
| 진행과 복구 | [`supervise`의 작업 관리 코드](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196)는 진행 기록을 읽고 어디서 이어갈지 정한다. [저널](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/storage/journal.ts#L386-L512)은 파일을 잠근 상태에서 승인과 다음 작업 예약을 함께 기록한다. 시도한 사실과 결과를 확인한 사실은 구분해 남긴다. [체크포인트](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/checkpoint.ts#L45-L107)에는 작업 메모와 검증 결과를 찾을 정보가 들어 있다. [상태 알림](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/notice.ts)은 마지막으로 보고한 상태를 보여 준다. 성공 여부는 이 기록을 함께 대조해 판단한다. |
| 에이전트 호출과 GitHub 요청 | [에이전트 호출](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/agent.ts#L33-L118)·[별도 관찰 프로세스](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/witness.ts#L295-L321)·[실행 기록](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L71-L119)이 전달 상태를 구분한다. 전달이 불확실하면 재전송을 중단한다. [PR 제출](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/handoff.ts#L74-L208)과 [머지](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/merge.ts#L97-L157)도 시도를 먼저 기록하고 원격 결과를 조회한다. |
| 검증과 권한 | [직접 확인한 결과의 기록](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/verification.ts#L136-L181)과 [`supervise` 완료 확인](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L29-L78)의 근거가 다르다. 두 경로 모두 [가장 최근 실행과 PR을 제출할 위치](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/eligibility.ts#L13-L30)를 함께 확인한다. PR을 게시할 권한과 해당 PR URL 및 HEAD에 대한 머지 승인, [원격 정책 확인](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/merge-remote.ts#L101-L224)은 각각 별도 조건이다. |

<a id="검증-결과가-권한으로-바뀌는-지점"></a>
## 검증 결과와 PR·머지 조건

1. **직접 실행**에서 `verify record`는 외부에서 관찰한 결과를 기록한다. 테스트는 별도로 실행해야 한다. `supervise`를 사용하지 않고 직접 PR을 전달하는 기존 방식에는 `supervise`에서 사용하는 추가 확인 자료를 소급해 요구하지 않는다. [스킬 사용 절차](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/skills/workrelay/SKILL.md#L13-L59) · [완료 확인 분기](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L29-L78)
2. **`supervise` 실행** 도중에 검사를 할 때는 [격리한 복사본](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/validator.ts#L191-L228)을 사용한다. 작업 중 실패한 항목은 수정에 참고하고, 통과 결과는 잠정 결과로 본다. 에이전트가 종료되면 신뢰할 수 있는 독립 검증 프로그램이 원래 체크아웃에서 계획의 전체 항목을 다시 검사한다. 종료 후 검사에 같은 OS 격리가 적용되는지는 별도로 확인해야 한다. `--verify-first`로 시작해 이미 [전체 검사에 통과](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/consent.test.cjs#L30-L40)하면 검사 한 번으로 끝나고 작업자를 호출하지 않는다. [수정할 수 있는 실패](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/integration.test.cjs#L75-L83)에는 승인 범위에서 수정 후 전체 기준을 다시 검사한다. [검증 프로그램을 신뢰할 수 있는 범위](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/skills/workrelay/references/supervision.md#L32-L47) · [검사 기록](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L88-L169)
3. **`supervise`로 진행한 작업을 넘길 때**는 현재 계획과 작업 경로를 확인하고, 검증 본문이 독립적으로 확인한 결과와 일치하는지 대조한다. 마지막 `check-` 시도가 성공했고 체크포인트가 HEAD와 일치해야 한다. 수정은 최대 2회다. 같은 계획에서 같은 항목들이 다시 실패하면 멈춘다. 중단된 에이전트를 다시 시작하는 횟수는 수정과 별도로 최대 2회다. [수정 정책](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/feedback.ts#L141-L192) · [재시작](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196) · [제출을 막는 조건 테스트](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/finish.test.cjs#L231-L386)
4. GitHub에 변경 사항을 쓰는 요청이 성공했지만 응답을 받지 못하면 기존 기록을 유지하고 GitHub의 상태를 조회한다. 전송 직전에 종료됐는지 직후에 종료됐는지 알 수 없으면 멈춘다. 그래프 재생이나 운영자의 재개 요청만으로 POST·PUT을 다시 허용하지 않는다. [제출](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/handoff.ts#L74-L208) · [머지](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/merge.ts#L97-L157)

**검증 기준 재확인** — macOS에서 [검증 재현 도구](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/reliability.cjs#L19-L74)에 #112의 여섯 작업 번들을 넣었다. 정상 입력은 6건 모두 11개 기준을 통과했고, 일부러 결함을 넣은 30건은 모두 검증에서 걸러졌다. 기존 직접 검사, 현재 직접 검사와 격리 검사 결과가 [당시 기록](../benchmark/balanced-reliability.json)과 일치했다. 기존 테스트 자료에서 검증 결과가 달라졌는지 확인했으며, 인증이 필요한 실제 모델 호출은 이번 검토 범위에 포함하지 않았다.

<a id="우선순위가-높은-발견"></a>
## 먼저 손볼 문제

### 1. 데이터를 보낸 시점과 세션을 확인한 시점이 다르다

**재현** — 메모리에서 메시지 전송을 흉내 내는 테스트 코드에 잘못된 작업 경로를 넣었다. [Codex](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/live-codex.ts#L145-L170)는 `thread/start` 응답 단계에서 중단해 작업 문구가 든 `turn/start`를 내보내지 않았다. [Claude Code](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/live-claude.ts#L47-L97)는 초기 제어 응답이 성공하면 `user` 메시지를 먼저 쓰고, 도구 목록 교환 뒤 `system/init`에서 경로 오류를 거부했다. 두 경우 모두 실패했고 검증 호출과 세션·수신 확인은 0건이었다.

**재현 방법** — 임시 사본의 [응답을 흉내 내는 함수](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/agent.test.cjs#L92-L137)에서 `codexReady()`의 세 번째 프레임 `result.thread.cwd`와 `claudeReady()`의 마지막 프레임 `cwd`만 각각 다른 경로로 바꾼다. 각 도구에 `live(provider, frames, 'failed', 0)`를 호출하고 반환한 `sent`에서 테스트 문구가 든 `turn/start`와 `user`의 위치·횟수, `observed`에서 세션과 확인 건수를 센다. 원문은 보관하지 않는다.

이 재현에서 확인한 범위는 로컬 메시지 순서까지다. 실제 모델이 메시지를 받았는지, 외부로 유출됐는지는 확인하지 못했다. 현재 두 구현의 `failed`만 보고 전송 전 실패로 분류하면 재전송 판단을 잘못할 수 있다. [프로토콜 테스트](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/agent.test.cjs#L150-L275)에 전송 바이트와 순서를 추가하고 각 CLI가 허용하는 초기화 순서를 확인한다. 전송 후 결과 불명 상태를 자동 재시도 대상으로 바꾸지 않는다.

<a id="2-상태-보고는-감독기-생존-증명이-아니다"></a>
### 2. 상태 조회가 성공해도 `supervise`가 종료됐을 수 있다

**재현** — [복구 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/recovery.test.cjs#L260-L371)에서 Codex와 Claude Code를 각각 테스트용 CLI로 바꿔 실행했다. 에이전트가 시작한 뒤 수신을 확인하기 전에 `supervise` 프로세스만 강제로 종료했다. [상태 조회](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/cli.ts#L158-L170)는 종료 직후와 80ms 뒤 모두 성공 코드와 `running`을 반환했다. 동시 재개 두 건 후 각각 작업자 시작 1회, 전체 검사 1회로 `verified`가 됐다. 작업자가 남아 있을 수 있으므로 마지막 상태만 보고 다시 시작하는 것도 위험하다.

**재현 방법** — 기존 시험에 없는 두 조회를 추가한다. 각 도구의 `worker` 사례에서 `killed(await running.result, boundary)` 직후, 첫 `resume`을 실행하고 테스트용 잠금을 풀기 전에 같은 WorkRelay 명령으로 `supervise status --intake <작업 접수 파일>`을 실행한다. 첫 조회 종료부터 80ms 뒤 다시 조회한다. 두 종료 코드와 상태를 수집한 뒤 기존 동시 재개 절차를 실행하고 `f.workers()`와 `f.checks()`의 건수를 확인한다.

마지막으로 기록한 상태와 지금 프로세스 상태를 확인할 수 있는지는 구분한다. 상태 조회에는 읽기 권한만 준다. 또 [승인 대기](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196)의 결정 ID와 [재개된 입력](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L71-L119)을 보면 승인 후 계속하는 것과 자유 형식 답을 전달하는 것은 다르다. 현재 [동의 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/consent.test.cjs#L30-L51)으로 후자까지 보장할 수 없다. 별도 요구가 생기기 전에는 답변 채널을 추가하지 않는다.

### 3. 규칙 변경의 영향이 여러 모듈에 번진다

**정적 검토** — [실행 순서](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196)는 행동 종류, 배열 위치와 `early-`·`answer-`·`restart-` 등의 이름을 해석한다. [완료 판정](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L29-L78)도 마지막 `check-`를 해석한다. GitHub 코드가 `supervise`의 작업 관리 모듈과 검사 모듈을 직접 참조하고 [수정 판정](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/feedback.ts#L141-L192)은 파일 기록까지 수행한다. 39개 입력 중 27개가 [파일 유틸리티](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/storage/files.ts)를 직접 참조한다. 이 수만으로 결함을 판정할 수는 없지만 시간·직렬화·저장 오류와 정책을 따로 시험하기 어렵다.

기존 파일 형식을 유지하되, 다음에 할 일과 그 이유는 한 함수에서 정한다. 실행하기 직전에 잠금을 걸고 최신 기록과 권한을 다시 확인한다. [검증 결과](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/verification.ts#L136-L181)를 저장하기 전에 [독립 검증 기록](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L88-L169)만 남긴 상태에서 프로세스가 종료되는 경우도 테스트한다. 기존 테스트의 `verification` 지점에서는 이미 두 파일을 모두 저장한 상태다. 두 파일을 저장하는 사이에 중단됐을 때 검증에 성공한 것으로 잘못 처리되거나 승인 없이 재검증되는 현상은 아직 확인되지 않았다.

### 4. 설치 파일들이 같은 빌드에서 나왔는지 확인하지 않는다

**재현** — 임시 소스 사본에서 스킬 `0.11.0`으로 빌드한 뒤 `skills/workrelay/VERSION`만 시험값 `0.11.1`로 바꾸고 재빌드 없이 [패키징](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/scripts/pack-workrelay.cjs#L125-L160)했다. 새 VERSION과 기존 JS가 같은 tarball에 들어갔다. JS는 변경 전과 바이트가 같았다. 패키지를 설치하거나 게시하지 않았다. npm 버전과 스킬 버전은 원래 서로 다른 식별자다.

[기존 재현성 검사](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/install.test.cjs#L245-L326)는 같은 빌드를 두 번 포장한다. 여기에 서로 다른 빌드 입력을 섞은 실패 사례를 추가한다. 설치본의 복구 시험과 [실행 중 검증 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/live-integration.test.cjs#L154-L208)이 사용하는 진입점도 달라서, 설치한 WorkRelay에서 Codex와 Claude Code를 각각 흉내 내는 CLI를 사용해 빠진 부분을 확인한다.

## LangGraph.js 도입 재평가

기존 비교에서 **TS와 TG는 모두 TypeScript**다. [TS 실험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/comparison/ts.ts#L22-L52)은 `runId`와 `phase`를 따로 저장했다. [TG 실험](https://github.com/ohamin26/workrelay/blob/26f49703bbef22bb895638745a2a3f4672cbdbdc/packages/workrelay/src/comparison/tg.ts#L39-L103)은 실행과 대기를 그래프 노드로 표현하고 체크포인트를 파일에 저장했다. 현재 제품의 `supervise`는 [진행 기록을 읽어 어디서 이어갈지 판단](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196)한다. 두 후보의 시간을 운영 버전 간 속도 차이로 해석할 수 없다.

- [#121 원자료와 결정](../../tests/comparison/README.ko.md)에서 두 후보가 OS별로 각각 180/180건을 통과했다. 승인 대기를 복구하면서 검토 대기를 추가하는 과제는 두 구현 모두 변경 위치가 한 곳이었다. TG의 모델 외 시간은 30개 조건 모두에서 한도를 넘었다.
- [#124 재검증](../../tests/qualification/results.ko.md)에서는 30개 중 29개가 한도를 넘었다. 실제 macOS Codex 24건은 Ruby와 자체 TypeScript 경로를 비교했다. TG의 모델 품질·비용이나 실제 Claude Code, 장기간의 변경 비용과 복잡한 병렬 흐름은 측정하지 않았다. [#137 정리](https://github.com/ohamin26/workrelay/issues/137#issuecomment-8023092688) 후 사용자용 설치본은 동일했다.

| 판단 기준 | 기존 작업 관리 코드 개선 | 전체 그래프 전환 | 읽기 전용 하위 흐름에 한정 |
|---|---|---|---|
| 구조의 일관성 | 기존 저널을 기준으로 전이 규칙을 한곳에서 시험 가능 | 전이가 명시적이지만 저널과 그래프의 재개 위치가 충돌할 때 조정 필요 | 결과를 버려도 재계산 가능한 영역에서 책임 구분 가능 |
| 확장성 | 현재 단일 담당자·순차 수정에 적합. 동적 분배·합류는 직접 구현 | 동적 분기, 결과 결합, 중단과 재개를 공통 API로 표현 가능 | 독립적인 조회가 많을 때 부분 재개 효과를 검증 가능 |
| 유지보수·시험 | 저장 형식과 양쪽 CLI를 그대로 사용. 전이 해석 중복 제거 필요 | 팀에 표준 도구 제공. 노드 변경·저장소 호환·업그레이드 시험 추가 | 적용 범위가 작아도 두 실행 모델과 장애 기록을 설명해야 함 |
| 검증·복구 | 기존 시도·승인·독립 관찰과 미확인 전송 규칙 유지 | 같은 규칙을 그래프 밖에서 보장하고 재실행 중복 시험 필요 | 검증 통과·권한·전송 결정은 전부 기존 경로에 남김 |
| 운영·성능 | 현행 배포물에 외부 JS 실행 의존성 없음 | 새 번들·고지·저장 비용과 실제 CLI 성능을 다시 측정해야 함 | 반복 조회 절감과 추가 초기화·패키지 비용을 함께 측정해야 함 |

[Graph API](https://docs.langchain.com/oss/javascript/langgraph/graph-api)로 동적 분기를 표현하고 [체크포인터](https://docs.langchain.com/oss/javascript/langgraph/checkpointers)에 저장한 병렬 결과를 재사용할 수 있다. 반대로 노드 재시도 및 [과거 시점 재생](https://docs.langchain.com/oss/javascript/langgraph/use-time-travel)은 외부 호출을 반복할 수 있다. [진행 중인 작업의 호환성](https://docs.langchain.com/oss/javascript/langgraph/backward-compatibility)도 새 관리 대상이다. 특정 저장 설정만으로 원격 쓰기와 로컬 저장의 원자성을 가정하지 않는다.

**성능 항목을 빼도 현재 결정은 같다.** 확인된 문제는 전송 순서, 마지막 상태의 의미, 판정과 기록의 결합, 빌드 일치 여부다. 그래프 도입으로 이 문제가 자동으로 해결되지는 않는다. 다만 여러 독립 작업을 따로 중단·재개하고 합쳐야 한다면 [재평가 실험](roadmap.ko.md#engine)을 진행한다. 그때는 자체 구현의 병렬 복구 유지비도 같은 기준으로 비교한다.
