# 감독기 후보 비교 · #121

[사전 판정표](../migration/README.ko.md)를 적용했다. 비교 기준은 #120의 `d68535fe7bdf94c4f2898e8d2e5332405e27a297`이다. #125에서 자체 감독기를 기본으로 채택했다. [#137](https://github.com/ohamin26/workrelay/issues/137)부터 현재 빌드에는 LangGraph 후보를 포함하지 않는다. 당시 코드와 의존성은 아래 고정 커밋에 보존된다.

후속 [#146 동적 분기와 부분 복구 실험](../parallel-recovery/README.ko.md)은 한 커밋의 여러 자료를 병렬로 읽고 성공한 분기를 재사용할 때의 유지보수성과 비용을 비교했다. [#150–152 후속 실험](../parallel-recovery/pending/README.ko.md)에서는 미완료 분기만 실행하는 자체 방식을 추가해 세 후보를 다시 측정했다. 각 실험의 표본은 따로 집계한다.

## 현재 회귀 검사

현재 트리에서 `npm test`를 실행하면 자체 감독기의 복구, 안전 중단, 독립 검증과 추가 개입에 관한 회귀 검사도 실행된다. 이 시험만 따로 실행하려면 `npm run build`, `npm run build:comparison`, `npm run test:comparison` 순서로 실행한다.

## #121 비교 재현

별도 체크아웃에 당시 코드를 준비한다. macOS arm64에서 Node 22.23.1, Linux x64에서 Node 22.24.0을 사용했다. 당시 패키지 R을 초기화하려면 Ruby가 필요하다. 네이티브 잠금 빌드 조건은 [설치 검증](../feasibility/README.ko.md)을 따른다.

```sh
git worktree add --detach ../workrelay-121-replay fcda41ff9861a2590543dfef63197af50abcb53a
cd ../workrelay-121-replay
npm ci --ignore-scripts
npm run typecheck
npm run build
npm run build:comparison
npm run test:comparison
node tests/comparison/install.cjs > install.json
node tests/comparison/bench.cjs 12 > trials.json
node tests/comparison/evidence.cjs
```

대리 개입 시험은 위 성능 측정 뒤에 추가됐다. [결과를 정리한 고정 커밋](https://github.com/ohamin26/workrelay/tree/da437b134ce18380d1341dc3b0be2070aebbbae5)을 별도 체크아웃한 후 `npm ci --ignore-scripts`, `npm run build`, `npm run build:comparison`, `node --test tests/comparison/interventions.test.cjs`를 실행하면 당시의 Ruby·TS·TG 비교를 재현할 수 있다.

실험은 두 후보에 같은 작업자 대역과 별도 프로세스의 고정 입력 검증기를 사용한다. 유지보수 평가는 기존 승인 대기를 복구하면서 새 대기 상태를 추가하는 한 과제에 한정된다. 장기 유지보수 비용, 복잡한 병렬 분기, 모델 응답 시간과 비용은 측정 범위에 포함하지 않았다. Codex를 실제로 호출한 별도 시험은 [#118 중단 기록](../feasibility/codex-0.179.0.json)과 [#124 전환 결과](../qualification/results.ko.md)에 있다.

- 각 시나리오에서 TS→TG, TG→TS 순으로 번갈아 실행한다. 한 쌍의 두 실행은 각자 새 기록 폴더를 사용한다. 각 시도는 새 프로세스에서 시작하며 시간에는 CLI 기동, 검증기, 파일 동기화, 종료와 동시 재개까지 들어간다. 원자료에서는 최초 실행과 병렬 재개 구간을 나눈다. 완료 후의 멱등성 검사는 측정에서 제외한다.
- 작업 접수, 경로 봉인, 계획, 승인 및 시도 기록, 독립 검증의 전체 기준 확인, 수정 한도와 인계 직전 자격 판정을 공유한다. 같은 시각의 실행을 회피하려고 실제 기준을 바꾸지 않는다. 시험 전용 시계가 두 관찰에 1초 차이의 고정 시각을 부여하며 소요 시간은 단조 시계로 잰다.
- 자동 주입한 감독기 재개 요청은 두 후보 모두 장애당 2회다. 사용자 조작으로 집계하지 않는다. 승인 대기 횟수는 기록에 남은 고유 대기 수로 대조한다. 같은 승인 대상의 재요청·중복 전달은 허용하지 않는다. 실제 사용자의 수동 재개 횟수는 8단계에서 측정한다.
- 작업자 대역이 시작과 수신 여부를 시도 ID별로 남긴다. 미확인 시도는 재전송하지 않는다. 검증 결과 저장 후에는 동일 실행의 전체 관찰·최신성·경로를 재확인해 요약만 복원한다. 수정 배정은 같은 ID를 재사용한다. 승인 직후 재개에서는 대상 변경과 권한 철회를 따로 주입한다. 승인 전 대기, 다른 작업의 응답, 전달 직후 종료도 구분한다.
- 자체 감독기는 실행 ID와 진행 단계를 직접 저장한다. LangGraph 후보는 그래프 노드와 대기·재개의 진행 상황을 파일 체크포인터에 저장한다. 첫 저장 전 종료, 미완료 단계 재개, 승인 대기 재개를 구분한다. 원문·관찰·승인 자격은 두 후보가 공유하는 WorkRelay 기록에서 확인한다. [자체 감독기 당시 코드](https://github.com/ohamin26/workrelay/blob/fcda41ff9861a2590543dfef63197af50abcb53a/packages/workrelay/src/comparison/ts.ts) · [LangGraph 후보 당시 코드](https://github.com/ohamin26/workrelay/blob/fcda41ff9861a2590543dfef63197af50abcb53a/packages/workrelay/src/comparison/tg.ts)
- 유지보수 과제는 v1 승인 대기를 재개하면서 v2에 검토 대기를 추가하는 것이다. 자체 감독기의 대기 목록과 그래프의 라우팅 표에 각각 한 항목을 추가한다. 두 후보의 변경 위치와 전이 규칙은 각각 1개다. 노드 이름·파일 형식 변경이나 별도 호환 변환은 없다.
- 설치 측정은 매회 빈 홈에서 압축 해제 뒤 두 호스트를 한 번에 설치하는 시간을 잰다. 운영체제 캐시는 비우지 않는다. 기존 패키지에는 Ruby 확인 시간이 포함된다. 두 후보에는 공통 자산, 같은 시험 안내, 이관한 9개 명령과 실험 감독기를 포함한다. 안내문 크기 차이는 원자료에 표시한다. 최종 배포 크기와 실제 작업 성능은 8단계에서 다시 판정한다.

## 5단계 결정

**자체 TypeScript 감독기(TS)를 선택한다.** LangGraph.js 1.8.2(TG)는 복구·추가 개입·유지보수 과제에서 TS와 결과가 같았다. 모델 외 시간은 OS와 시나리오의 30개 조합 모두에서 TS보다 허용 한도를 넘겨 늦었다. TG는 재현 실험에만 남긴다. 실제 제품은 8단계 검증 전까지 Ruby를 유지한다.

[비교 커밋 fcda41f](https://github.com/ohamin26/workrelay/commit/fcda41ff9861a2590543dfef63197af50abcb53a)에서 승인 응답을 별도 파일로 분리하고 장애 전후 원본과 시도 ID를 확인한 뒤 다시 측정했다. 보강 전 탐색 실행은 합산하지 않았다. [macOS 원자료](darwin-121.jsonl)는 로컬 arm64 Node 22.23.1, [Linux 원자료](linux-121.jsonl)는 [GitHub Actions](https://github.com/ohamin26/workrelay/actions/runs/51487702023/job/159115494489) x64 Node 22.24.0에서 수집했다. Linux 로그의 두 압축 자료는 청크 개수와 SHA-256을 검증했다. 각 파일은 환경·설치 36건, 시나리오마다 시간 통계와 12쌍의 실행 순서·시작·재개·결과를 담는다. 통계는 평균·중앙값·표본 표준편차다. 시간 차이는 각 후보의 중앙값을 빼서 계산했다.

| OS | TS 예상 결과 일치 | TG 예상 결과 일치 | TG 추가 시간 범위 | 허용 한도 초과 |
|---|---:|---:|---:|---:|
| macOS | 180/180 | 180/180 | 117.0~277.2ms | 15/15 |
| Linux | 180/180 | 180/180 | 162.7~336.5ms | 15/15 |

두 환경에서 제외·미실행은 없었다. `pass`는 동작 일치, `limit.pass`는 시간 판정이다. 모든 TS 중앙값의 10%가 100ms 미만이어서 각 시간 한도는 100ms였다. 정상 완료의 중앙값은 macOS에서 TS 237.9ms와 TG 354.9ms, Linux에서 110.7ms와 273.4ms였다. 이 값에는 CLI 기동도 들어가므로 그래프 안의 단일 연산 비용으로 해석할 수 없다.

[별도 계약 시험](https://github.com/ohamin26/workrelay/blob/fcda41ff9861a2590543dfef63197af50abcb53a/tests/comparison/contracts.test.cjs)에서 두 후보 모두 사전 등록한 복구 5/5, 안전 중단 3/3을 통과했다. 기존 검증과 배정의 ID·바이트·파일, 승인·시도·수신 연결을 대조했다. 승인 재요청, 중복 실행, 권한 철회와 대상 변경 후 실행은 0건이었다. [4단계 검사](../verification/order.test.cjs)도 필수 실패와 오래된 성공 기록을 거부했다. [2단계 Codex 실측](../feasibility/codex-0.179.0.json)과 마찬가지로 미전달 확정 시 한 번만 실행했고, 시작 증거가 있으면 기존 작업을 관찰했으며, 전달 불명은 재전송 없이 중단했다.

[동일 장애에서 대리 개입을 비교한 시험](https://github.com/ohamin26/workrelay/blob/da437b134ce18380d1341dc3b0be2070aebbbae5/tests/comparison/interventions.test.cjs)은 별도 [macOS 기록](proxy-121.json)에 남겼다. 검증 저장 직후와 수정 배정 직후 각각 자동 재개를 두 번 순차 요청하고, 미해결일 때만 대리 사용자가 한 번 더 재개했다. Ruby의 Codex·Claude 대역은 4건 모두 대리 재개 1회 뒤에도 각각 종료 코드 64 또는 `already_assigned`로 멈췄다. 배정 사례의 대리 재개에는 피드백 명령 1회도 포함됐다. 두 후보의 공통 작업자 대역은 각각 2건 모두 자동으로 수정 1회와 전체 재검증을 마쳤다. 추가 대리 재개·재승인 0회다. 이 두 장애 외에 Ruby 대비 개입 감소를 주장하지 않는다. 사람의 개입·시간과 실제 모델의 토큰·비용은 이 단계에서 측정하지 않았다.

| 환경 | 구현 | 압축 바이트 | 호스트당 바이트 | 두 호스트 설치 중앙값 |
|---|---|---:|---:|---:|
| macOS | R | 105706 | 334499 | 44.02ms |
| macOS | TS | 67812 | 220457 | 30.40ms |
| macOS | TG | 457303 | 1739788 | 32.28ms |
| Linux | R | 105706 | 334499 | 58.52ms |
| Linux | TS | 68698 | 185985 | 35.65ms |
| Linux | TG | 458095 | 1705316 | 36.65ms |

두 후보 모두 설치 한도를 통과했다. 8단계에서는 완성된 후보로 설치와 고정 입력을 재검사한다. 필수 복구·안전 중단·독립 검증 위반, 추가 개입 증가, 증거 누락, 기존 대비 기계 시간 또는 관측 비용 중앙값 10% 초과 증가, 총 토큰 중앙값 5% 초과 증가 시 전환을 멈추고 결정을 다시 검토한다. 인증된 실행은 Codex만 포함한다. Claude Code는 대역과 호스트 설치만 확인한다.
