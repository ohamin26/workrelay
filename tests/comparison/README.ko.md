<a id="감독기-후보-비교--121"></a>

# 자동 복구 방식 비교 · #121

[사전 판정표](../migration/README.ko.md)를 적용했다. 비교 기준은 #120의 `d68535fe7bdf94c4f2898e8d2e5332405e27a297`이다. #125에서 WorkRelay의 자체 구현을 기본으로 채택했다. [#137](https://github.com/ohamin26/workrelay/issues/137)부터 현재 빌드에는 LangGraph 후보를 포함하지 않는다. 당시 코드와 의존성은 아래 고정 커밋에 보존된다.

후속 [#146 동적 분기와 부분 복구 실험](../parallel-recovery/README.ko.md)은 한 커밋의 여러 자료를 병렬로 읽고 성공한 분기를 재사용할 때의 유지보수성과 비용을 비교했다. [#150–152 후속 실험](../parallel-recovery/pending/README.ko.md)에서는 미완료 분기만 실행하는 자체 방식을 추가해 세 후보를 다시 측정했다. 각 실험의 표본은 따로 집계한다.

## 현재 회귀 검사

현재 코드에서 `npm test`를 실행하면 자체 구현이 작업을 복구하고, 필요한 상황에서 멈추며, 독립 검증과 추가 개입에 관한 기준을 여전히 만족하는지 확인한다. 이 시험만 따로 실행하려면 `npm run build`, `npm run build:comparison`, `npm run test:comparison` 순서로 실행한다.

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

두 후보 모두 같은 테스트용 CLI를 사용한다. 별도 프로세스에서 고정된 입력을 검증한다. 유지보수 평가는 기존에 승인을 기다리던 작업을 복구하면서 새 대기 상태를 추가하는 한 과제로 진행했다. 장기 유지보수 비용, 복잡한 병렬 분기, 모델 응답 시간과 비용은 측정 범위에 포함하지 않았다. Codex를 실제로 호출한 별도 시험은 [#118 중단 기록](../feasibility/codex-0.179.0.json)과 [#124 전환 결과](../qualification/results.ko.md)에 있다.

- 각 시나리오에서 TS→TG, TG→TS 순으로 번갈아 실행한다. 한 쌍의 두 실행은 각자 새 기록 폴더를 사용한다. 각 시도는 새 프로세스에서 시작하며 측정 시간에는 CLI 시작, 검증, 파일 동기화, 종료와 동시 재개가 포함된다. 원자료에서는 최초 실행과 병렬 재개 구간을 나눈다. 완료 후 다시 실행해도 결과가 달라지지 않는지 확인하는 시간은 뺐다.
- 두 후보는 작업 등록, 경로 고정, 계획, 승인과 시도 기록에 같은 코드를 사용한다. 독립 검증에서 모든 기준을 확인하는 방식, 수정 한도, PR을 열기 전에 조건을 확인하는 방식도 같다. 검증 시각이 겹치는 경우에도 실제 기준을 적용한다. 테스트에서는 두 검증 기록의 시각을 1초 간격으로 고정한다. 소요 시간은 단조 시계로 잰다.
- 두 후보 모두 장애가 날 때마다 테스트 코드에서 자동으로 작업 재개를 2번 요청한다. 사용자 조작으로 집계하지 않는다. 승인 대기 횟수는 기록에서 서로 다른 대기 건을 세어 확인한다. 같은 승인 대상의 재요청·중복 전달은 허용하지 않는다. 사용자가 작업을 직접 재개한 횟수는 8단계에서 측정한다.
- 테스트용 CLI는 시작과 요청 수신 여부를 시도 ID별로 남긴다. 전달 여부가 확인되지 않은 요청은 다시 보내지 않는다. 검증 결과가 이미 저장됐다면 같은 실행의 모든 결과를 읽고, 가장 최신 기록인지와 경로가 맞는지 확인한 뒤 요약만 복원한다. 수정 배정은 같은 ID를 재사용한다. 승인 직후 재개하는 테스트에서는 대상을 바꾼 경우와 권한을 철회한 경우를 따로 확인한다. 승인 전 대기, 다른 작업의 응답, 전달 직후 종료도 구분한다.
- WorkRelay의 자체 구현은 실행 ID와 진행 단계를 직접 저장한다. LangGraph 후보는 그래프 노드와 대기·재개의 진행 상황을 체크포인트 파일에 저장한다. 첫 저장 전 종료, 미완료 단계 재개, 승인 대기 재개를 구분한다. 요청 원문, 검증 결과와 승인 요건은 두 후보가 공유하는 WorkRelay 기록에서 확인한다. [자체 구현의 당시 코드](https://github.com/ohamin26/workrelay/blob/fcda41ff9861a2590543dfef63197af50abcb53a/packages/workrelay/src/comparison/ts.ts) · [LangGraph 후보 당시 코드](https://github.com/ohamin26/workrelay/blob/fcda41ff9861a2590543dfef63197af50abcb53a/packages/workrelay/src/comparison/tg.ts)
- 유지보수 과제에서는 v1에서 승인을 기다리던 작업을 이어 가면서 v2에 검토를 기다리는 상태를 추가한다. 자체 구현의 대기 상태 목록과 그래프에서 다음 단계를 고르는 표에 각각 한 항목을 추가한다. 두 후보의 변경 위치와 전이 규칙은 각각 1개다. 노드 이름·파일 형식 변경이나 별도 호환 변환은 없다.
- 설치 측정은 매회 빈 홈 디렉터리에서 압축을 푼 다음 두 도구에 스킬을 동시에 설치하는 시간을 잰다. 운영체제 캐시는 비우지 않는다. 기존 패키지에는 Ruby 확인 시간이 포함된다. 두 후보에는 공통 파일, 같은 테스트 안내문, 옮겨 온 9개 명령과 각 자동 복구 구현을 넣었다. 안내문 크기 차이는 원자료에 표시한다. 최종 배포 크기와 실제 작업 성능은 8단계에서 다시 판정한다.

## 5단계 결정

**자동 복구에는 자체 TypeScript 구현(TS)을 사용한다.** LangGraph.js 1.8.2(TG)는 복구·추가 개입·유지보수 과제에서 TS와 결과가 같았다. 모델 외 시간은 OS와 시나리오의 30개 조합 모두에서 TS보다 허용 한도를 넘겨 늦었다. TG는 재현 실험에만 남긴다. 실제 제품은 8단계 검증 전까지 Ruby를 유지한다.

[비교 커밋 fcda41f](https://github.com/ohamin26/workrelay/commit/fcda41ff9861a2590543dfef63197af50abcb53a)에서 승인 응답을 별도 파일로 분리하고 장애 전후 원본과 시도 ID를 확인한 뒤 다시 측정했다. 보강 전 탐색 실행은 합산하지 않았다. [macOS 원자료](darwin-121.jsonl)는 로컬 arm64 Node 22.23.1, [Linux 원자료](linux-121.jsonl)는 [GitHub Actions](https://github.com/ohamin26/workrelay/actions/runs/51487702023/job/159115494489) x64 Node 22.24.0에서 수집했다. Linux 로그의 두 압축 자료는 청크 개수와 SHA-256을 검증했다. 각 파일은 환경·설치 36건, 시나리오마다 시간 통계와 12쌍의 실행 순서·시작·재개·결과를 담는다. 통계는 평균·중앙값·표본 표준편차다. 시간 차이는 각 후보의 중앙값을 빼서 계산했다.

| OS | TS 예상 결과 일치 | TG 예상 결과 일치 | TG 추가 시간 범위 | 허용 한도 초과 |
|---|---:|---:|---:|---:|
| macOS | 180/180 | 180/180 | 117.0~277.2ms | 15/15 |
| Linux | 180/180 | 180/180 | 162.7~336.5ms | 15/15 |

두 환경에서 제외·미실행은 없었다. `pass`는 동작 일치, `limit.pass`는 시간 판정이다. 모든 TS 중앙값의 10%가 100ms 미만이어서 각 시간 한도는 100ms였다. 정상 완료의 중앙값은 macOS에서 TS 237.9ms와 TG 354.9ms, Linux에서 110.7ms와 273.4ms였다. 이 값에는 CLI를 시작하는 시간도 포함하므로 그래프 안의 단일 연산 비용으로 해석할 수 없다.

[복구와 중단 처리 테스트](https://github.com/ohamin26/workrelay/blob/fcda41ff9861a2590543dfef63197af50abcb53a/tests/comparison/contracts.test.cjs)에서 두 후보 모두 사전 등록한 복구 5/5, 안전 중단 3/3을 통과했다. 이전 검증 결과와 작업 배정에 쓰인 ID, 파일과 실제 바이트가 일치하고 승인, 실행 시도, 수신 확인이 서로 맞는지 대조했다. 승인 재요청, 중복 실행, 권한 철회와 대상 변경 후 실행은 0건이었다. [4단계 검사](../verification/order.test.cjs)도 필수 항목이 실패하거나 성공 기록이 오래된 경우를 거부했다. [2단계 Codex 실측](../feasibility/codex-0.179.0.json)과 마찬가지로 요청이 전달되지 않았음이 확인되면 한 번만 실행했다. 이미 시작한 기록이 있으면 그 작업을 지켜봤다. 전달 여부를 알 수 없으면 요청을 다시 보내지 않고 멈췄다.

[동일 장애에서 대리 개입을 비교한 시험](https://github.com/ohamin26/workrelay/blob/da437b134ce18380d1341dc3b0be2070aebbbae5/tests/comparison/interventions.test.cjs)은 별도 [macOS 기록](proxy-121.json)에 남겼다. 검증 저장 직후와 수정 배정 직후 각각 자동 재개를 두 번 순차 요청하고, 미해결일 때만 대리 사용자가 한 번 더 재개했다. Ruby 버전에서 테스트용 Codex와 Claude Code를 사용한 4건은 대리 사용자가 한 번 더 재개해도 모두 종료 코드 64 또는 `already_assigned`로 멈췄다. 배정 사례의 대리 재개에는 피드백 명령 1회도 포함됐다. 두 후보에 같은 테스트용 프로그램을 연결했더니 각각 2건 모두 자동으로 한 번 수정하고 전체 항목을 다시 검증했다. 추가 대리 재개·재승인 0회다. 이 두 장애 외에 Ruby 대비 개입 감소를 주장하지 않는다. 사람의 개입·시간과 실제 모델의 토큰·비용은 이 단계에서 측정하지 않았다.

| 환경 | 구현 | 압축 바이트 | 도구별 설치 크기(바이트) | 두 도구 동시 설치 시간 중앙값 |
|---|---|---:|---:|---:|
| macOS | R | 105706 | 334499 | 44.02ms |
| macOS | TS | 67812 | 220457 | 30.40ms |
| macOS | TG | 457303 | 1739788 | 32.28ms |
| Linux | R | 105706 | 334499 | 58.52ms |
| Linux | TS | 68698 | 185985 | 35.65ms |
| Linux | TG | 458095 | 1705316 | 36.65ms |

두 후보 모두 설치 한도를 통과했다. 8단계에서는 완성된 후보로 설치와 고정 입력을 재검사한다. 필수 복구·안전 중단·독립 검증 위반, 추가 개입 증가, 검증 기록 누락, 기존 대비 자동 실행 시간 또는 환산 비용 중앙값 10% 초과 증가, 총 토큰 중앙값 5% 초과 증가 시 전환을 멈추고 결정을 다시 검토한다. 로그인 후 실제 모델을 호출하는 시험은 Codex에서 진행한다. Claude Code는 테스트용 CLI와 설치를 확인한다.
