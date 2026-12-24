# WorkRelay 아키텍처 리뷰와 실행 엔진 결정

[English](review.md) | **한국어** · [단계별 리팩터링 계획](roadmap.ko.md) · [이슈 #139](https://github.com/ohamin26/workrelay/issues/139)

**결정 — 자체 TypeScript 감독기를 유지하고, 다음 행동을 결정하는 규칙부터 분리한다.** 지금 LangGraph.js를 도입하면 작업을 재개할 때 그래프와 WorkRelay 기록이 다를 경우까지 처리해야 한다. 현재의 가장 큰 변경 위험은 승인·검증·전송을 허용하는 조건이 여러 곳에 흩어져 있다는 점이다. 분기마다 독립적인 복구가 필요한 기능이 확정되면 읽기 전용 부분에 한해 두 구현을 다시 비교한다.

## 검토 범위와 방법

[기준 소스 5468ccb](https://github.com/ohamin26/workrelay/tree/5468ccbf0b03df8e35bbff535e744a9a9c7c326e)에서 실행·저장, 제공자·패키지, 검증·원격 인계를 나눠 독립적으로 검토했다. 이전 선택과 별개로 현재 코드에서 출발해 시험 결과, 반례, 공식 문서를 대조했다. 아래에서 재현 결과와 향후 위험을 구분한다. 이번 변경은 설계 문서에 한정된다.

[기본 번들 설정](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/scripts/build-candidates.cjs#L13-L57)으로 `cli/workrelay.ts`를 다시 번들하고 esbuild의 `metafile.inputs`에서 외부 모듈을 뺀 import 경로를 추적했다. 생성된 JS는 기준 빌드와 바이트가 같았다. 런타임 입력 39개는 CLI 1, Core 14, 감독기 8, 제공자 8, GitHub 5, 저장소 3개다. 이 그래프에는 순환이 없었다. 타입 전용 참조, 설치기와 네이티브 잠금 모듈, 파일 형식이나 프로세스 간 프로토콜에 의한 결합은 이 수치에 들어가지 않는다.

| 경계 | 현재 책임과 판단 근거 |
|---|---|
| 설치와 진입 | [설치기](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/bin/workrelay.cjs#L49-L170)가 OS·CPU와 잠금 모듈을 확인하고 두 호스트에 같은 스킬을 설치한다. [스킬](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/skills/workrelay/SKILL.md#L13-L59)의 기본 경로는 단일 수행자다. [CLI](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/cli/workrelay.ts#L13-L59)의 직접 명령, 선택형 감독 실행, GitHub 명령은 출력과 종료 코드가 다르다. |
| 요청과 작업 소유권 | [접수](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/intake.ts#L59-L155)·[실행 경로](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/route.ts)·[계획 개정](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/plan.ts#L140-L205)이 요청, 담당자, 승인된 기준을 고정한다. [감독 작업](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/task.ts#L46-L89)은 제공자·작업 공간·검증기·모드가 재개 시 달라지는 것을 차단한다. |
| 진행과 복구 | [감독기](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196)는 저널에 저장된 행동과 대기 기록으로 재개 위치를 계산한다. [저널](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/storage/journal.ts#L386-L512)은 잠금 아래 승인과 후속 예약을 함께 쓰고 시도와 확인을 구분한다. [체크포인트](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/checkpoint.ts#L45-L107)는 작업 메모와 검증 참조, [상태 알림](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/notice.ts)은 마지막 보고를 제공한다. 어느 하나만으로 성공을 결정하지 않는다. |
| 작업자와 외부 효과 | [제공자 호출](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/agent.ts#L33-L118)·[별도 관찰 프로세스](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/witness.ts#L295-L321)·[실행 증거](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L71-L119)가 전달 상태를 구분한다. 전달이 불확실하면 재전송을 중단한다. [PR 인계](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/handoff.ts#L74-L208)와 [머지](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/merge.ts#L97-L157)도 시도를 먼저 기록하고 원격 결과를 조회한다. |
| 검증과 권한 | [직접 관찰 기록](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/verification.ts#L136-L181)과 [감독 완료 확인](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L29-L78)의 근거가 다르다. 두 경로 모두 [최신 실행과 목적지](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/eligibility.ts#L13-L30)를 확인한다. PR 게시 위임, 정확한 PR URL·HEAD에 대한 머지 승인, [원격 정책 확인](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/merge-remote.ts#L101-L224)은 각각 별도 조건이다. |

## 검증 결과가 권한으로 바뀌는 지점

1. **직접 실행**에서 `verify record`는 외부에서 관찰한 결과를 기록한다. 이 명령이 테스트를 실행했다고 간주하지 않는다. 감독기가 소유하지 않은 기존 직접 인계에 새 감독용 증거를 소급 요구하지 않는다. [스킬 사용 절차](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/skills/workrelay/SKILL.md#L13-L59) · [완료 확인 분기](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L29-L78)
2. **감독 실행**에서 실행 중 검사를 사용할 때는 [격리한 복사본](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/validator.ts#L191-L228)을 사용한다. 중간 실패는 수정에 사용하되 통과는 잠정 결과다. 작업자 종료 후 원래 체크아웃에서 신뢰한 독립 검증기가 전체 계획을 다시 확인한다. 종료 후 검사에도 같은 OS 격리가 적용된다고 가정하면 안 된다. `--verify-first`로 시작해 이미 [전체 검사에 통과](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/consent.test.cjs#L30-L40)하면 검사 한 번으로 끝나고 작업자를 호출하지 않는다. [수정할 수 있는 실패](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/integration.test.cjs#L75-L83)에는 승인 범위에서 수정 후 전체 기준을 다시 검사한다. [검증기 신뢰 범위](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/skills/workrelay/references/supervision.md#L32-L47) · [검사 기록](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L88-L169)
3. **감독 작업의 최종 인계**에는 해당 실행의 현재 계획·경로, 검증 본문과 독립 관찰의 일치, 최종 `check-` 시도 성공, 체크포인트와 HEAD의 일치가 필요하다. 수정은 최대 2회이며 동일 계획의 같은 실패 집합은 중단한다. 중단된 작업자의 재시작 최대 2회는 별도 예산이다. [수정 정책](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/feedback.ts#L141-L192) · [재시작](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196) · [인계 거부 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/finish.test.cjs#L231-L386)
4. **원격 쓰기**가 성공했지만 응답이 유실되면 기존 기록을 유지하고 조회한다. 전송 직전 종료와 전송 직후 종료를 구별할 수 없다면 진행을 보류한다. 그래프 재생이나 운영자의 재개 요청만으로 POST·PUT을 다시 허용하지 않는다. [인계](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/handoff.ts#L74-L208) · [머지](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/merge.ts#L97-L157)

**검증 기준 재확인** — macOS에서 [검증 재현 도구](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/reliability.cjs#L19-L74)에 #112의 여섯 작업 번들을 넣었다. 정상 입력은 6건 모두 11개 기준을 통과했고, 주입한 결함은 30건 모두 거부됐다. 기존 직접 검사, 현재 직접 검사와 격리 검사 결과가 [보존된 관찰](../benchmark/balanced-reliability.json)과 일치했다. 이 검사는 고정된 자료에 대한 회귀 확인이다. 이번 리뷰에서 인증된 모델을 호출하지 않았다.

## 우선순위가 높은 발견

### 1. 데이터를 보낸 시점과 세션을 확인한 시점이 다르다

**재현** — 메모리 전송 대역에 잘못된 작업 경로를 넣었다. [Codex](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/live-codex.ts#L145-L170)는 `thread/start` 응답 단계에서 중단해 작업 문구가 든 `turn/start`를 내보내지 않았다. [Claude Code](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/live-claude.ts#L47-L97)는 초기 제어 응답이 성공하면 `user` 메시지를 먼저 쓰고, 도구 목록 교환 뒤 `system/init`에서 경로 오류를 거부했다. 두 경우 모두 실패했고 검증 호출과 세션·수신 확인은 0건이었다.

**재현 방법** — 임시 사본의 [대역 함수](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/agent.test.cjs#L92-L137)에서 `codexReady()`의 세 번째 프레임 `result.thread.cwd`와 `claudeReady()`의 마지막 프레임 `cwd`만 각각 다른 경로로 바꾼다. 각 제공자에 `live(provider, frames, 'failed', 0)`를 호출하고 반환한 `sent`에서 테스트 문구가 든 `turn/start`와 `user`의 위치·횟수, `observed`에서 세션과 확인 건수를 센다. 원문은 보관하지 않는다.

관찰한 것은 로컬 메시지 순서다. 실제 모델의 수신이나 외부 유출을 입증하지 않는다. 현재 두 구현의 `failed`만 보고 전송 전 실패로 분류하면 재전송 판단을 잘못할 수 있다. [프로토콜 테스트](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/agent.test.cjs#L150-L275)에 전송 바이트와 순서를 추가하고 각 CLI가 허용하는 초기화 순서를 확인한다. 전송 후 결과 불명 상태를 자동 재시도 대상으로 바꾸지 않는다.

### 2. 상태 보고는 감독기 생존 증명이 아니다

**재현** — [복구 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/recovery.test.cjs#L260-L371)의 두 제공자 대역에서 작업자 시작 후 수신 확인 전에 해당 감독기만 강제 종료했다. [상태 조회](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/cli.ts#L158-L170)는 즉시와 80ms 뒤 모두 성공 코드와 `running`을 반환했다. 동시 재개 두 건 후 각각 작업자 시작 1회, 전체 검사 1회로 `verified`가 됐다. 작업자가 남아 있을 수 있으므로 마지막 상태만 보고 다시 시작하는 것도 위험하다.

**재현 방법** — 기존 시험에 없는 두 조회를 추가한다. 두 제공자의 `worker` 사례에서 `killed(await running.result, boundary)` 직후, 첫 `resume`과 대역 잠금 해제 전에 같은 실행기로 `supervise status --intake <작업 접수 파일>`을 실행한다. 첫 조회 종료부터 80ms 뒤 다시 조회한다. 두 종료 코드와 상태를 수집한 뒤 기존 동시 재개 절차를 실행하고 `f.workers()`와 `f.checks()`의 건수를 확인한다.

마지막 기록과 현재 관찰 가능 여부를 구분한다. 상태 조회에는 쓰기·실행 권한을 주지 않는다. 또 [승인 대기](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196)의 결정 ID와 [재개된 입력](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L71-L119)을 보면 승인 후 계속하는 것과 자유 형식 답을 전달하는 것은 다르다. 현재 [동의 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/consent.test.cjs#L30-L51)으로 후자까지 보장할 수 없다. 별도 요구가 생기기 전에는 답변 채널을 추가하지 않는다.

### 3. 규칙 변경의 영향이 여러 모듈에 번진다

**정적 검토** — [실행 순서](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196)는 행동 종류, 배열 위치와 `early-`·`answer-`·`restart-` 등의 이름을 해석한다. [완료 판정](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L29-L78)도 마지막 `check-`를 해석한다. GitHub 코드가 감독기의 작업과 검사 모듈을 직접 참조하고 [수정 판정](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/feedback.ts#L141-L192)은 파일 기록까지 수행한다. 39개 입력 중 27개가 [파일 유틸리티](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/storage/files.ts)를 직접 참조한다. 이 수만으로 결함을 판정할 수는 없지만 시간·직렬화·저장 오류와 정책을 따로 시험하기 어렵다.

기존 형식은 그대로 읽고 하나의 해석 함수가 다음 행동과 이유를 계산하게 한다. 행동 실행 직전에는 실제 잠금 아래 최신 기록과 권한을 다시 확인한다. [검증 본문](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/verification.ts#L136-L181)보다 [독립 관찰 파일](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L88-L169)이 먼저 기록되는 두 쓰기 사이에 종료되는 경우를 새로 시험한다. 지금의 명시적 `verification` 중단 지점은 두 쓰기 뒤다. 이 틈에서 성공으로 복구되거나 무단 재검증된다는 증거는 없다.

### 4. 설치 파일들이 같은 빌드에서 나왔는지 확인하지 않는다

**재현** — 임시 소스 사본에서 스킬 `0.11.0`으로 빌드한 뒤 `skills/workrelay/VERSION`만 시험값 `0.11.1`로 바꾸고 재빌드 없이 [패키징](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/scripts/pack-workrelay.cjs#L125-L160)했다. 새 VERSION과 기존 JS가 같은 tarball에 들어갔다. JS는 변경 전과 바이트가 같았다. 패키지를 설치하거나 게시하지 않았다. npm 버전과 스킬 버전은 원래 서로 다른 식별자다.

[기존 재현성 검사](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/install.test.cjs#L245-L326)는 같은 빌드를 두 번 포장한다. 여기에 서로 다른 빌드 입력을 섞은 실패 사례를 추가한다. 설치본의 복구 시험과 [실행 중 검증 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/live-integration.test.cjs#L154-L208)이 사용하는 진입점도 달라서, 설치된 바이너리를 통한 두 제공자 대역 검사로 공백을 줄인다.

## LangGraph.js 도입 재평가

기존 비교에서 **TS와 TG는 모두 TypeScript**다. [TS 실험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/comparison/ts.ts#L22-L52)은 `runId`와 `phase`를 따로 저장했다. [TG 실험](https://github.com/ohamin26/workrelay/blob/26f49703bbef22bb895638745a2a3f4672cbdbdc/packages/workrelay/src/comparison/tg.ts#L39-L103)은 실행·대기 노드와 파일 체크포인터를 사용했다. 운영 감독기는 [저널에서 진행 위치를 도출](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196)한다. 두 후보의 시간을 운영 버전 간 속도 차이로 해석할 수 없다.

- [#121 원자료와 결정](../../tests/comparison/README.ko.md)에서 두 후보가 OS별로 각각 180/180건을 통과했다. 승인 대기를 복구하면서 검토 대기를 추가하는 과제는 두 구현 모두 변경 위치가 한 곳이었다. TG의 모델 외 시간은 30개 조건 모두에서 한도를 넘었다.
- [#124 재검증](../../tests/qualification/results.ko.md)에서는 30개 중 29개가 한도를 넘었다. 실제 macOS Codex 24건은 Ruby와 자체 TypeScript 경로를 비교했다. TG의 모델 품질·비용이나 실제 Claude Code, 장기간의 변경 비용과 복잡한 병렬 흐름은 측정하지 않았다. [#137 정리](https://github.com/ohamin26/workrelay/issues/137#issuecomment-8023092688) 후 사용자용 설치본은 동일했다.

| 판단 기준 | 자체 감독기 개선 | 전체 그래프 전환 | 읽기 전용 하위 흐름에 한정 |
|---|---|---|---|
| 구조의 일관성 | 기존 저널을 기준으로 전이 규칙을 한곳에서 시험 가능 | 전이가 명시적이지만 저널과 그래프의 재개 위치가 충돌할 때 조정 필요 | 결과를 버려도 재계산 가능한 영역에서 책임 구분 가능 |
| 확장성 | 현재 단일 담당자·순차 수정에 적합. 동적 분배·합류는 직접 구현 | 동적 분기, 결과 결합, 중단과 재개를 공통 API로 표현 가능 | 독립적인 조회가 많을 때 부분 재개 효과를 검증 가능 |
| 유지보수·시험 | 저장 형식과 양쪽 CLI를 그대로 사용. 전이 해석 중복 제거 필요 | 팀에 표준 도구 제공. 노드 변경·저장소 호환·업그레이드 시험 추가 | 도입 면적은 작아도 두 실행 모델과 장애 기록을 설명해야 함 |
| 검증·복구 | 기존 시도·승인·독립 관찰과 미확인 전송 규칙 유지 | 같은 규칙을 그래프 밖에서 보장하고 재실행 중복 시험 필요 | 검증 통과·권한·전송 결정은 전부 기존 경로에 남김 |
| 운영·성능 | 현행 배포물에 외부 JS 실행 의존성 없음 | 새 번들·고지·저장 비용과 실제 CLI 성능을 다시 측정해야 함 | 반복 조회 절감과 추가 초기화·패키지 비용을 함께 측정해야 함 |

[Graph API](https://docs.langchain.com/oss/javascript/langgraph/graph-api)로 동적 분기를 표현하고 [체크포인터](https://docs.langchain.com/oss/javascript/langgraph/checkpointers)에 저장한 병렬 결과를 재사용할 수 있다. 반대로 노드 재시도 및 [과거 시점 재생](https://docs.langchain.com/oss/javascript/langgraph/use-time-travel)은 외부 호출을 반복할 수 있다. [진행 중인 작업의 호환성](https://docs.langchain.com/oss/javascript/langgraph/backward-compatibility)도 새 관리 대상이다. 특정 저장 설정만으로 원격 쓰기와 로컬 저장의 원자성을 가정하지 않는다.

**성능 항목을 빼도 현재 결정은 같다.** 확인된 문제는 전송 순서, 마지막 상태의 의미, 판정과 기록의 결합, 빌드 일치 여부다. 그래프 도입으로 이 문제가 자동으로 해결되지는 않는다. 다만 여러 독립 작업을 따로 중단·재개하고 합쳐야 한다면 [재평가 실험](roadmap.ko.md#engine)을 진행한다. 그때는 자체 구현의 병렬 복구 유지비도 같은 기준으로 비교한다.
