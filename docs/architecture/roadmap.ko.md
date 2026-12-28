# WorkRelay 리팩터링 계획

[English](roadmap.md) | **한국어** · [독립 리뷰와 엔진 결정](review.ko.md) · [#139](https://github.com/ohamin26/workrelay/issues/139)

**목표**는 작업자나 외부 서비스를 호출하지 않고도 다음 행동을 설명하고 시험할 수 있게 만드는 것이다. 현재 제품에 적용한 원칙과 단계별 계획을 함께 정리했다. 기능을 보존하는 변경과 외부 동작을 바꾸는 개선은 별도 PR로 나눈다. [#56](https://github.com/ohamin26/workrelay/issues/56)의 기록·어댑터 분리 범위는 TypeScript 전환 후에도 남은 항목만 대조한다.

## 도달할 구조

| 경계 | 책임 | 제한 |
|---|---|---|
| CLI와 설치기 | 요청 형식, 호스트 선택, 출력과 종료 코드, 패키지 일치 검사 | 권한이나 검증 통과를 추론하지 않는다. |
| 감독기 | 현재 사실을 읽고 다음 행동을 선택해 예약·실행·확인한다. | 작업을 독점하는 두 번째 진행 기록을 만들지 않는다. |
| 판정 규칙 | 승인 유효성, 대기, 재시작·수정 예산, 검증 자격과 중단 이유를 계산한다. | 코드가 파일·시계·네트워크·모델을 직접 호출하지 않게 한다. |
| 기록과 외부 실행 | 저널·잠금·관찰 기록, 제공자 세션, 검증기 프로세스, GitHub 명령을 처리한다. | 호출 성공과 검증 통과, PR 생성과 머지 권한을 구별한다. |

예를 들어 검증 결과를 저장한 직후 종료됐다면, 읽기 단계가 현재 계획·작업 경로·리비전·독립 관찰을 대조한다. 다음 행동은 기존 결과로 요약을 복구하거나, 관찰이 불완전하면 쓰기 전에 중단하는 것이다. 실행기는 잠금 안에서 판단의 전제를 다시 확인한다. 이 사이에 HEAD가 바뀌면 이전 판단을 폐기한다. [현행 검사](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L88-L169)와 [저널 갱신](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/storage/journal.ts#L386-L512)의 안전 조건을 그대로 사용한다.

## 실행 전에 남은 작업부터 확인한다

[#154](https://github.com/ohamin26/workrelay/issues/154)부터 Codex와 Claude Code에 작업을 맡길 때 다음 원칙을 적용한다. **WorkRelay는 실행 기록을 먼저 확인하고, 새 요청이 필요할 때만 프롬프트를 만들어 보낸다.** 처음 실행할 때와 중단된 작업을 이어갈 때 [같은 규칙](../../packages/workrelay/src/supervisor/decision.ts)을 쓴다. 무엇을 할지 결정하는 함수는 파일을 열거나 모델을 호출하지 않는다. [실행 코드](../../packages/workrelay/src/supervisor/run.ts)가 잠금을 잡고 기록을 읽어 판단에 필요한 정보를 넘긴다.

| 현재 상태 | WorkRelay의 동작 |
|---|---|
| 아직 실행을 시도하지 않았다 | 권한과 작업 대상을 확인하고 시도를 기록한 뒤 요청을 한 번 보낸다. |
| 이번 시도의 결과 파일이 있다 | 새 요청을 보내지 않고 결과를 읽는다. 파일의 형식과 소유권, 시도 ID, 작업 디렉터리의 현재 상태를 확인한다. 이미 결과를 확정했다면 기록된 해시와도 일치해야 한다. |
| 일반 실행 도중 끊겼고 결과를 확정하지 못했다 | 기존 실행을 지켜보던 프로세스의 기록을 조회한다. 전송 여부를 확인할 수 없으면 `unknown_delivery`로 멈춘다. |
| 결과 파일이 없는데 이미 결과를 확정했거나 라이브 세션을 시작하려고 시도했다 | 자동으로 다시 보내지 않고 `unknown_delivery`로 멈춘다. |

손상된 기록이나 달라진 작업 대상은 새 요청을 보낼 근거가 될 수 없다. 작업이 끝났다는 기록만으로 검증을 통과할 수도 없다. 작업 후에는 기존 독립 검증을 거치고, 검증이 실패해 수정한 뒤에는 전체 항목을 다시 검사한다.

나중에 여러 분기를 병렬로 처리할 때도 이 원칙을 적용한다. 실행 전에 완료된 분기를 제외하고 결과를 합칠 때 각 기록을 다시 확인한다. 현재 제품은 별도 병렬 실행기나 두 번째 진행 기록을 두지 않는다. [제품 적용 전후 비교와 복구 테스트](../../tests/dispatch-recovery/README.ko.md)

## 순서와 공통 판정

1단계 뒤에 2·3단계를 독립적으로 진행할 수 있다. 4단계는 2·3단계의 결과가 모두 필요하다. 5단계는 4단계 이후에 진행한다. 6단계는 별도 실험 조건이 충족될 때만 연다. 번호는 이전 [#116](https://github.com/ohamin26/workrelay/issues/116)의 전환 단계와 별개다.

- 각 단계에서 먼저 영향을 받는 기존 검사를 실행하고 새 실패 사례를 추가한다. 위험한 반례는 실제 원격 대신 임시 저장소와 제공자·GitHub 대역에서 재현한다. 실제 요청이나 자격 증명을 시험 자료에 넣지 않는다.
- 후보마다 Node 22로 `npm ci --ignore-scripts` 후 `npm test`를 실행한다. 병합에는 [두 OS의 기본·보관 호환 검사와 종합 검사](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/.github/workflows/verify-pr.yml#L9-L100)가 모두 필요하다. macOS에서는 실제 격리를 요구한다. Linux에서는 지원하지 않는 격리 기능을 강제했을 때 거부되는지, 기존 종료 후 검사가 동작하는지를 구분한다.
- [기존 호환 검사](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/compat/legacy.cjs), [검증 순서](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/verification/order.test.cjs#L139-L206), [감독기 복구](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/recovery.test.cjs#L260-L371), [인계·머지 거부](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/finish.test.cjs#L231-L386)를 계속 실행한다. Codex·Claude Code별로 성공, 거부, 중단, 재개, 미확인 전달을 따로 집계한다. 계정 없이 실행한 대역 시험을 인증 실측으로 보고하지 않는다.
- 기존 작업과 새 작업을 같은 사례로 비교한다. 예기치 않은 실행, 반복 승인, 검증 누락, 중복 POST·PUT, 무단 인계는 각각 0건이어야 한다. 안전 중단을 정상 완료로 세지 않는다. 재시작 최대 2회와 자동 수정 최대 2회를 각각 검사한다.
- 되돌릴 때는 호환성이 확인된 구현만 사용한다. 기록·승인·전송 시도를 되감지 않는다. 판독이 불확실하면 원본을 보존하고 중단한다. 한 작업에서 두 구현을 동시에 쓰기 모드로 실행하지 않는다.

## 1. 동작과 실패 지점을 고정한다

**대상** — [CLI](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/cli/workrelay.ts#L13-L59), [실행자 확인](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/witness.ts#L295-L321), [관찰 저장](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/verification.ts#L136-L181), [완료 판정](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L29-L78), [원격 인계](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/handoff.ts#L74-L208).

[기준 커밋](https://github.com/ohamin26/workrelay/tree/5468ccbf0b03df8e35bbff535e744a9a9c7c326e)에서 직접·감독·등록 세션별 입력, stdout·stderr, 종료 코드, 기록 변화, 외부 호출 횟수를 고정한다. 임시 경로·시간·생성 ID는 관계를 확인한 뒤에만 정규화한다. [설치 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/install.test.cjs#L245-L326)과 [프로토콜 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/agent.test.cjs#L150-L275)에는 각각 빌드 입력 혼합과 잘못된 작업 경로를, [복구 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/recovery.test.cjs#L273-L295)에는 감독기 종료 뒤 상태 조회를 추가한다.

양쪽 제공자에서 `--verify-first`의 [최초 통과](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/consent.test.cjs#L30-L40)는 전체 검사 1회와 작업자 호출 0회, [수정이 필요한 사례](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/integration.test.cjs#L75-L83)는 최초 전체 검사, 승인된 수정 1회, 종료 후 전체 재검사 순서여야 한다. 같은 결정을 재개해도 완료한 호출을 반복하지 않는다.

| 실패 주입 | 확인할 결과 |
|---|---|
| 작업자 시작 후 감독기 종료, 두 번 동시 재개 | 마지막 상태를 관측하되 재전송하지 않는다. 확인 가능한 작업은 시작 1회, 전체 검사 1회로 완료한다. |
| 승인 기록 직후, 검증 본문 저장 직후, 수정 예약 직후 종료 | 같은 승인·실행·수정 ID를 재사용한다. 이미 저장한 검증을 중복 실행하지 않는다. |
| 독립 관찰 저장 뒤 검증 본문 저장 전 종료 | 본문이 없으면 완료·수정·외부 쓰기를 허용하지 않는다. 검증기를 자동 재실행하지 않는다. |
| 전송 예약 후 요청 전 종료 또는 원격 성공 뒤 응답 유실 | 기존 시도가 불분명하면 조회한다. 총 POST·PUT은 동작별 최대 1회다. 미전송이 확정되지 않으면 재시도하지 않는다. |

**완료와 복귀** — 기존 동작과 새 기대를 구별한 사례표를 남긴다. 현행 결함을 의도한 보장으로 고정하지 않는다. 아직 미충족인 개선 검사는 수정 PR에서 실패·통과를 함께 보인다. 이 단계는 테스트만 되돌릴 수 있다.

## 2. 저널 해석과 다음 행동 결정을 분리한다

**대상** — [감독 루프](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196), [작업자 전달](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L71-L119), [저널](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/storage/journal.ts#L386-L512), [상태 조회](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/cli.ts#L158-L170).

1. 기존 저널의 행동 종류·순서·시도·승인·슬롯을 한 곳에서 읽어 타입이 있는 사실로 변환한다. 알 수 없는 조합은 거부한다. 파일 형식과 잠금 순서는 유지한다.
2. 판단 함수가 다음에 대기·전달·검증·수정·복구·중단 중 무엇을 할지 이유와 함께 반환하게 한다. 실제 실행부가 최신 권한과 대상을 재확인한다. 비교 기간에는 기존 경로만 쓰고 새 함수는 같은 입력을 읽어 결과만 비교한다.
3. `supervise status`의 마지막 기록과 생존 여부를 문서에서 구분한다. 추가 상태 정보가 필요하면 호환되는 선택형 조회로 설계한다. PID나 오래된 상태만으로 작업자를 다시 시작하지 않는다.

4. 비교 결과가 일치하면 표준 CLI가 새 함수로만 판단하게 전환한다. 하나의 실행 경로로 전체 사례를 재검사하고 전환 후 작성된 저널 사본을 이전 버전에서도 안전하게 재개하는지 확인한다. 모두 통과하면 중복 판정 코드를 삭제하고 회귀 검사를 다시 실행한다.

**완료와 복귀** — 1단계 사례에서 판정·이유·예산·대상 ID 불일치 0건, 조회에 의한 파일 변경과 새 프로세스 시작 0건이다. 차이가 나면 전환을 중단하거나 저장된 저널을 읽을 수 있는 이전 버전으로 복귀한다. 새 상태 파일은 만들지 않는다.

## 3. 제공자별 전달을 공통 관찰로 연결한다

**대상** — [일반 호출](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/agent.ts#L33-L118), [전달 관찰](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/witness.ts#L175-L216), [Codex](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/live-codex.ts#L145-L170), [Claude Code](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/live-claude.ts#L47-L97), [실행 중 검사](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/live-integration.test.cjs#L154-L208).

작업 문구 전송, 세션 확인, 수신 확인, 종료, 결과 불명을 별도 사실로 기록한다. 제공자별 메시지 순서와 허용 도구는 각 어댑터가 책임진다. 두 CLI에 동일한 초기화 순서를 강제하지 않는다. 잘못된 경로·정책·도구 목록, 중복·뒤늦은 응답, 전송 직후 종료를 설치된 실행기와 대역으로 검사한다. 전송 여부는 임의의 예제 문자열로 확인한다.

먼저 기존 기록에서 관찰할 수 있는 사실만 추출하고 확인할 수 없는 값은 미상으로 둔다. 관찰 로그에 작업 원문이나 자격 증명을 남기지 않는다. 새 영속 필드가 필요하다면 형식 버전과 이전·복귀 시험을 별도 변경으로 분리한다. 이전 기록에 새 필드가 없다고 미전송으로 간주하지 않는다.

**완료와 복귀** — 두 제공자 모두 잘못된 세션을 성공으로 처리하거나 검증을 요청하는 경우가 0건이다. 미확인 전송을 재전송하지 않는다. 실제 프로토콜 순서를 바꾸려면 해당 버전과 승인된 시험 계정으로 먼저 확인한다. 확인 전에는 기존 연결 방식을 유지하고 대역의 한계를 표시한다. 문제가 생기면 해당 어댑터 변경만 되돌리고 실행 중인 작업의 제공자를 바꾸지 않는다.

## 4. 독립 검증과 원격 인계의 판단 근거를 명시한다

**대상** — [관찰과 요약](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L88-L169), [수정 한도](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/feedback.ts#L141-L192), [검증기](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/validator.ts#L191-L228), [직접 인계](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/eligibility.ts#L13-L30), [PR 생성](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/handoff.ts#L74-L208), [머지](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/merge.ts#L97-L157).

검증 자료를 읽어 대조하는 코드와, 대조한 사실로 다음 행동을 정하는 코드를 나눈다. 직접 기록과 감독 작업의 증거 요건은 구분한다. 판정을 재사용할 때는 잠금 아래 현재 실행·계획·경로·HEAD를 다시 확인한다. 검증기 진입 파일의 지문이 외부 도구·환경·생성물까지 보장한다고 가정하지 않는다. 종료 후 전체 검사의 실행 위치나 격리 조건을 바꾸지 않는다.

**완료와 복귀** — 잠정 통과만 있는 경우, 수정 후 일부 기준만 확인한 경우, 변조·동률·더 최근의 실패, 변경된 HEAD, 승인 철회에서 게시·머지 0건이다. 적합한 경우도 게시 권한과 정확한 PR·HEAD의 머지 승인을 분리한다. [기존 거부 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/finish.test.cjs#L231-L386)과 정상 인계 기록이 일치해야 한다. 불일치가 있으면 기존 판정 경로로 복귀하며 미확인 전송 표식은 남긴다.

## 5. 빌드와 설치본의 일관성을 확인한다

**대상** — [번들 생성](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/scripts/build-candidates.cjs#L13-L57), [패키징](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/scripts/pack-workrelay.cjs#L125-L160), [설치기](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/bin/workrelay.cjs#L49-L170), [설치 시험](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/install.test.cjs#L245-L326).

스테이징한 동일 입력에서 CLI와 네이티브 잠금 모듈을 함께 빌드하고 패키징하거나 빌드 입력과 산출물의 목록·지문으로 일치 여부를 검사한다. 두 방법 중 재현 가능하고 더 단순한 한 가지를 선택한다. 플랫폼·CPU·스킬 버전과 npm 버전을 따로 다룬다.

**완료와 복귀** — 버전만 변경, 다른 빌드의 JS·네이티브 모듈 혼합, 누락된 산출물은 오래된 상태로 포장되지 않는다. 같은 환경에서 동일 입력 두 번의 결과가 일치한다. macOS와 Linux에서 Codex·Claude Code 단독 및 동시 설치, 소스·캐시 없는 재개, 사용자 편집 보호, 호환 설치본 복귀를 다시 확인한다. 섞인 빌드가 발견되면 배포물을 만들지 않고 이전 검증본을 유지한다.

<a id="engine"></a>
## 6. 병렬 복구가 실제 요구가 될 때 실행 엔진을 다시 비교한다

**진입 조건** — 독립적인 여러 작업을 동적으로 나누고, 일부 실패·승인 대기 뒤 성공한 작업을 재사용해 합쳐야 하는 실제 기능이 승인됐을 때만 시작한다. 조건이 없으면 5단계에서 끝낸다.

1. 같은 운영 판정 함수와 기록 경계를 쓰는 자체 방식과 LangGraph.js 읽기 전용 하위 흐름을 별도 실험에서 비교한다. 예제는 한 HEAD에서 여러 자료를 수집하고 한 분기만 실패시킨 뒤 합치는 작업이다. 수집 결과는 최종 독립 검증을 대체할 수 없다. 그래프에 작업 원문·권한·전송 자격을 복제하지 않는다.
2. 버전·저장 방식·입력·실패 시점·한도를 먼저 고정한다. 저장 지연·실패, 프로세스 종료, 두 번 동시 재개, 재개 중 승인 철회·HEAD 변경, 이전 버전 대기 상태의 복구를 시험한다. 모의 원격이 성공하고 영수증이 저장되기 전에도 종료한다. 체크포인트를 폐기해도 외부 쓰기가 중복되지 않아야 한다.
3. **유지보수 과제**로 두 구현에 분기 유형 하나를 추가하고, 별도 과제로 대기 중인 기존 작업을 유지하면서 합류 조건을 바꾼다. 동일 테스트와 독립 리뷰를 적용한다. 운영 코드에서 수작업 전이·복구 규칙 수, 변경 모듈 수, 호환 처리 지점, 재개 시 반복 호출 수와 추가 사용자 개입을 각각 센다. 생성물·테스트를 변경 모듈 수에 섞지 않는다.
4. **성능과 운영 비용**은 [이전 기준](../../tests/migration/README.ko.md)을 출발점으로 한다. 제안 기준은 두 OS·시나리오별 최소 12쌍, 두 순서 각 6회다. 시작·복구 시간 중앙값과 꼬리 지연, 메모리, 저장량, 설치 크기와 추가 의존성을 보고한다. 기본 허용치는 모델 외 시간 중앙값 증가가 자체 방식의 10%와 100ms 중 큰 값 이내이고 추가 개입 증가 0회다. 다른 한도를 쓸 경우 측정 전에 이유와 함께 정한다.
5. **결정** — 공통 안전 조건을 모두 충족하고 기존 작업과 복귀가 호환되어야 한다. 두 유지보수 과제 모두 변경 모듈·전이 규칙·호환 지점 중 어느 것도 늘지 않으면서 하나 이상 줄거나, 다른 비용의 증가 없이 장애 복구의 반복 호출이 줄어야 한다. 운영 한도도 통과하면 해당 부분만 채택 후보로 삼는다. 근거가 엇갈리면 자체 방식을 유지한다. 전체 감독기 교체에는 별도 결정과 이전 계획이 필요하다.

실험 실패 시 실험용 저장소와 빌드 경로만 분리한다. 기존 저널·영수증을 보존하고 승인되지 않은 네트워크 호출이나 실서비스 전환을 하지 않는다.
