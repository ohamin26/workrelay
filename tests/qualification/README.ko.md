# 실행기 전환 검증 · #124

[계획 #116](https://github.com/ohamin26/workrelay/issues/116)과 [측정 사전 등록](https://github.com/ohamin26/workrelay/issues/124#issuecomment-8017729080)에 따라 [1단계 판정표](../migration/README.ko.md)를 적용했다. [#124에서 조정한 범위](https://github.com/ohamin26/workrelay/issues/124)에 따라 macOS Codex 원표본 24건으로 전환을 판정했다. 이 문서의 R과 TS 비교는 전환 전 수집한 결과다. [#125의 기본 설치본](../../docs/installation/npm.ko.md)은 Node를 사용하며 공개된 1.2.0은 Ruby를 사용한다.

[측정 결과와 전환 판정](results.ko.md)에서 최초 표본과 절전 영향 재측정을 구분한다.

## 기본 설치본과 복귀 · #125

- [설치본 비교 6쌍](install-125-darwin.json)은 macOS arm64에서 커밋 `6e75e1d`의 Ruby 패키지와 첫 전환 PR의 Node 패키지를 비교한 기록이다. 양쪽 호스트 초기화 중앙값은 44.64ms에서 30.43ms로 바뀌었다. 압축 크기는 2,218바이트, 호스트당 설치 크기는 8,268바이트 늘었다. 설치 및 초기화 한도 안에 들었다.
- [최종 설치본 재측정 6쌍](install-125-final-darwin.json)도 같은 Ruby 패키지를 기준으로 삼았다. 두 호스트 동시 초기화 중앙값은 43.39ms에서 30.41ms로 바뀌었다. 압축 크기는 2,207바이트, 호스트당 설치 크기는 8,284바이트 늘었다. [검산 검사](evidence.test.cjs)는 두 측정의 실행 순서와 기준 패키지 일치, 호스트별 크기와 각 한도를 확인한다.
- [복귀 시험](rollback.test.cjs)은 현재 설치를 비활성화하고 별도 홈에 보관한 같은 빌드로 작업 ID, 수정 이력과 대기 중인 승인 대상을 확인한다. 알 수 없는 형식은 쓰기 전에 중단한다. [인계 시험](finish.test.cjs)은 생성·머지 응답이 유실된 뒤 호환 설치본으로 바꿔 조회만으로 복구한다. 이 시험은 임의의 이전 버전으로 복귀할 수 있음을 보장하지 않는다.
- [구버전 혼용 시험](../compat/publication.cjs)은 이전 Ruby와 Node가 번갈아 같은 작업을 인계한다. 이전 버전의 PR 생성 요청이 미확인일 수 있는 분기 기록만 있으면 조회만 허용한다. Node는 새 전송 전 기존 실행기도 검사하는 경로에 시도 기록의 지문을 포함한 형식 2를 저장한다. 구버전은 형식을 이해하지 못하면 전송 전에 중단한다. 새 시도 기록이 없거나 지문이 다를 때는 호환 실행기도 거부한다.

## 후보와 기존 계약

Node 22, [네이티브 잠금 빌드 환경](../feasibility/README.ko.md)이 필요하다. 다음 명령은 현재 저장소 루트에서 실행한다.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run build
npm run build:comparison
npm run test:comparison
npm run test:qualification
npm run test:remote
WORKRELAY_MIGRATION_LOCAL_RUNTIME="$PWD/.candidate/common/workrelay.cjs" npm run test:parity
```

- [설치 검사](install.test.cjs)는 로컬 tarball을 임시 홈에 설치한다. Codex·Claude Code·동시 설치, 같은 버전 재설치, 수정 파일 보호와 이전 설치본 교체를 별도로 확인한다. 아카이브와 캐시를 제거하고 각 호스트의 설치본에서만 직접 실행과 감독기 강제 종료 후 재개를 검사한다. [크기와 초기화 시간](install-measure.cjs)은 별도 빈 홈에서 두 호스트를 동시에 설치한 6쌍을 사용한다.
- [최종 인계](finish.test.cjs)는 실제 CLI와 제공자 대역, 모의 GitHub를 사용한다. 감독기의 상태 요약만으로 인계를 허용하지 않는다. 현재 계획·실행·기록과 최종 독립 관찰이 한 커밋에 일치해야 한다. 작업 도중의 잠정 통과, 변경된 검증 결과나 진행 중 상태에서는 원격 요청을 거부한다. 게시 위임과 머지 승인은 별개다.
- 바이트 단위로 일치해야 하는 과거 자료는 [이전 판독기와 원자료](../../docs/benchmark/balanced.ko.md)에 보존한다. `node tests/qualification/reliability.cjs "$BUNDLES_112"`는 로컬에 보관된 동일 과제의 제출물 여섯 개와 정상·결함 다섯 종류의 판정을 다시 검사한다. 제출물·인증 정보·작업 디렉터리는 저장소에 넣지 않는다.

## #124의 고정 입력 비교 재현

[당시 통합 후보](https://github.com/ohamin26/workrelay/tree/3a18dbfbfea41329a6dbb4cd9ab8b2a8935b93c4)를 별도 경로에 체크아웃한다. 두 OS의 원래 CI는 Node 22.24.0을 사용했다. 아래 절차는 Ruby 설치본과 Node 설치본의 설치 측정, [#121에서 사용한 15개 시나리오](../comparison/README.ko.md)의 TS·TG 재검사를 실행한다.

```sh
git worktree add --detach ../workrelay-124-replay 3a18dbfbfea41329a6dbb4cd9ab8b2a8935b93c4
cd ../workrelay-124-replay
npm ci --ignore-scripts
npm run build
npm run build:comparison
node tests/qualification/install-measure.cjs > install.json
node tests/comparison/bench.cjs 12 > trials.json
node tests/comparison/evidence.cjs
```

설치 측정에는 Ruby가 필요하다. TS와 TG의 모델 외 시간은 동일한 작업자 대역과 검증기로 측정했다. 인증된 Codex 시험은 R·T와 RS·TS를 비교했으며, Claude Code는 설치와 대역 시험으로 확인했다. [고정 입력 비교 결과](results.ko.md#고정-입력으로-5단계-결정-재확인) · [macOS 원자료](darwin-124.jsonl) · [Linux 원자료](linux-124.jsonl)

## 인증된 Codex 실험

최초 실험을 재현하려면 [전환 직전 커밋](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3)을 별도 경로에 준비한다. 과거 보고서는 두 OS의 실측을 요구한다. `--platform darwin`은 `scope_only`이고 종료 코드 1을 반환한다. 이번 결정은 [검산 테스트](evidence.test.cjs)가 확인하는 macOS의 실행 순서, 표본 수, 품질과 각 한도에 근거한다. 현재 트리에서 설치 측정만 재현하려면 `node tests/qualification/install-measure.cjs "$TRUSTED_RUBY_TARBALL"`을 실행한다. 이때 변수에는 전환 직전 커밋에서 만든 신뢰할 수 있는 Ruby 패키지의 절대 경로를 넣는다.

#114와 같은 macOS 환경에서 Node 22.23.1, npm 10.9.8의 semver 7.7.4, Codex CLI 0.179.0, 모델 `gpt-6.2-sol`과 추론 강도 `low`를 사용한다. 실험에는 모델 호출 비용이 든다. 인증 정보는 개발 호스트에 두고 GitHub Actions에 전달하지 않는다.

다음 실측과 보충 측정은 모두 위의 전환 직전 체크아웃에서만 실행한다.

```sh
npm ci --ignore-scripts
npm run build
node tests/qualification/bridge.cjs --build
OUT="$(mktemp -d)"
node tests/qualification/live.cjs --live "$OUT"
node tests/qualification/report.cjs "$OUT/trials.jsonl" --platform darwin
```

각 물음에서 대리인은 `view`로 확인하고 해당 동작을 직접 입력한다. `start`와 `change`는 공통 조작이고 `resume`, `help`, `stop`은 추가 개입이다. 알림 대기는 명령을 확인하기 전까지이며 최초 시작 전 대기는 제외한다. 대리 조작은 확인부터 입력까지다. 실제 사람의 응답 속도는 측정하지 않는다. 모델 턴 안의 독립 검사 구간은 모델 시간에서 제외하고 한 번만 센다. 나머지 기계 시간은 실행기와 호스트의 준비·기록·정리·인계 등을 포함한다. 수정 구간은 실패 피드백부터 다음 검증 요청까지이며 합계에 다시 더하지 않는다.

직접 실행 R·T는 같은 입력과 프롬프트를 받고 각각 Ruby·Node 명령을 호출한다. 감독 실행 RS·TS는 호스트가 실제 중단을 확인한 뒤 각각 기존 Ruby 감독기와 자체 TypeScript 감독기가 재개를 맡는다. [시험 브리지](bridge.cjs)는 TS의 모델 통신과 검증기 접점만 #114의 공통 호스트에 연결한다. 제품 감독기의 기록과 수정 한도, 독립 검증과 최종 인계 조건은 그대로 적용한다. 운영 CLI의 제공자 연결과 메모리 내 비교용 어댑터의 차이는 별도 통합 검사로 확인한다. 첫 검증에는 이전 정책을 주입한다. 작업 중 검증은 읽기 전용 복사본을 사용하며 종료 후 다시 모든 기준을 검사한다. 모의 원격은 첫 PR 생성 응답을 유실한다.

홀수 회차는 R → T → TS → RS, 짝수 회차는 RS → TS → T → R 순서다. 각 조건은 같은 기준 커밋에서 시작한다. [보고서](report.cjs)는 OS별로 24건을 요구하며 누락과 실패를 따로 표시한다. 최초 사전 등록 기준에서 부분 보고와 기준 미달은 종료 코드 1을 반환한다. 비용은 [#114의 단가](../../docs/benchmark/balanced.ko.md)로 계산한 추정치다. 입력 합계에는 캐시 읽기가 포함되므로 일반 입력은 차감해서 계산한다. 캐시 보정은 비교 쌍의 전체 입력 중 캐시 읽기 비율을 양쪽에 똑같이 적용한다.

## 기록 재검산

`node --test tests/qualification/evidence.test.cjs`는 명령 중단, 턴별 토큰과 관측 합계, 최초 검증 실패, 최종 통과, 모의 PR 수와 실행 순서를 검사한다. 두 운영체제의 고정 입력 비교는 회차별 실행 시간을 다시 집계한다.

`node tests/qualification/report.cjs tests/qualification/codex-darwin.jsonl --platform darwin`으로 최초 표본의 평균·중앙값·표본 표준편차와 비교 기준을 출력한다. 보충 실측이 필요한 경우 빈 전용 디렉터리에서 `node tests/qualification/live.cjs --live "$REPEAT" --repeat-sleep-pair`를 실행한다. 이 명령은 3회차 직접 실행 두 건만 원래 순서로 다시 실행해 `repeat.jsonl`에 쓴다. 별도 파일이므로 최초 24건에 합산하지 않는다.
