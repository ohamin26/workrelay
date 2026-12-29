<a id="실행기-전환-검증--124"></a>

# Ruby에서 Node로 전환하기 전 검증 · #124

[계획 #116](https://github.com/ohamin26/workrelay/issues/116)과 [측정 사전 등록](https://github.com/ohamin26/workrelay/issues/124#issuecomment-8017729080)에 따라 [1단계 판정표](../migration/README.ko.md)를 적용했다. [#124에서 조정한 범위](https://github.com/ohamin26/workrelay/issues/124)에 따라 macOS의 실제 Codex 실행 24건을 기준으로 전환 여부를 판단했다. 이 문서의 R과 TS 비교는 전환 전 수집한 결과다. [#125의 기본 설치본](../../docs/installation/npm.ko.md)은 Node를 사용하며 공개된 1.2.0은 Ruby를 사용한다.

[측정 결과와 전환 판정](results.ko.md)에서 최초 측정 결과와 절전 영향을 확인하기 위해 다시 측정한 결과를 볼 수 있다.

<a id="기본-설치본과-복귀--125"></a>

## 기본 설치본과 이전 버전으로 돌아가기 · #125

- [설치본 비교 6쌍](install-125-darwin.json)은 macOS arm64에서 커밋 `6e75e1d`의 Ruby 패키지와 첫 전환 PR의 Node 패키지를 비교한 기록이다. 두 도구에 동시에 설치하는 데 걸린 시간의 중앙값은 44.64ms에서 30.43ms로 바뀌었다. 압축 크기는 2,218바이트, 도구별 설치 크기는 8,268바이트 늘었다. 설치 및 초기화 한도 안에 들었다.
- [최종 설치본 재측정 6쌍](install-125-final-darwin.json)도 같은 Ruby 패키지를 기준으로 삼았다. 두 도구에 동시에 설치하는 데 걸린 시간의 중앙값은 43.39ms에서 30.41ms로 바뀌었다. 압축 크기는 2,207바이트, 도구별 설치 크기는 8,284바이트 늘었다. [테스트](evidence.test.cjs)에서는 두 측정에서 각각 예정된 순서대로 실행했는지, 같은 패키지를 기준으로 삼았는지, 도구별 설치 크기와 소요 시간이 한도를 넘지 않았는지 확인한다.
- [복귀 시험](rollback.test.cjs)은 현재 설치를 비활성화하고, 별도 홈에 보관한 같은 빌드에서 작업 ID와 수정 이력, 승인을 기다리는 대상을 확인한다. 알 수 없는 형식은 쓰기 전에 중단한다. [PR 처리 시험](finish.test.cjs)은 PR 생성 또는 머지 응답이 사라진 뒤 호환되는 설치본으로 바꿔 조회만으로 복구할 수 있는지 확인한다. 이 시험은 임의의 이전 버전으로 복귀할 수 있음을 보장하지 않는다.
- [버전 간 호환성 시험](../compat/publication.cjs)은 Ruby 버전과 Node 버전에서 같은 작업의 PR을 번갈아 처리한다. 기존 버전이 보낸 PR 생성 요청의 결과를 확인할 수 없음을 나타내는 기록만 남아 있으면 조회만 허용한다. Node 버전은 새 요청을 보내기 전에 Ruby 버전도 확인하는 경로에 형식 2로 기록을 저장한다. 이 형식에는 시도 기록의 해시가 들어 있다. 구버전은 형식을 읽을 수 없으면 요청을 보내기 전에 멈춘다. 시도 기록이 없거나 해시가 다르면 호환 버전도 멈춘다.

<a id="후보와-기존-계약"></a>

## 후보가 기존 동작을 유지하는지 확인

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

- [설치 검사](install.test.cjs)는 로컬 tarball을 임시 홈에 설치한다. Codex와 Claude Code의 개별 설치와 동시 설치, 같은 버전 재설치, 사용자가 수정한 파일의 보호, 이전 버전 교체를 각각 확인한다. 압축 파일과 캐시를 제거한 뒤에는 각 설치본에서 직접 실행과 WorkRelay 강제 종료 후 재개를 확인한다. [크기와 초기화 시간](install-measure.cjs)은 빈 홈 디렉터리에서 두 도구에 동시에 설치해 비교한 6쌍의 기록을 사용한다.
- [최종 PR 처리](finish.test.cjs)는 실제 WorkRelay CLI, Codex와 Claude Code를 흉내 낸 테스트용 CLI, 모의 GitHub를 사용한다. PR을 열기 전에 `supervise`의 상태 요약과 함께 현재 계획, 실행, 기록과 최종 독립 검증이 모두 같은 커밋을 가리키는지 확인한다. 작업 도중에 잠정 통과했거나 검증 결과가 바뀌었거나 아직 실행 중이면 원격 요청을 거부한다. 게시 권한과 머지 승인은 따로 확인한다.
- 바이트 단위로 일치해야 하는 과거 자료는 [이전 기록을 읽는 스크립트와 원자료](../../docs/benchmark/balanced.ko.md)에 보존한다. `node tests/qualification/reliability.cjs "$BUNDLES_112"`는 로컬에 보관된 동일 과제의 제출물 여섯 개와 정상·결함 다섯 종류의 판정을 다시 검사한다. 제출물·인증 정보·작업 디렉터리는 저장소에 넣지 않는다.

## #124의 고정 입력 비교 재현

[당시 통합 후보](https://github.com/ohamin26/workrelay/tree/3a18dbfbfea41329a6dbb4cd9ab8b2a8935b93c4)를 별도 경로에 체크아웃한다. 당시 CI는 두 운영체제에서 Node 22.24.0을 사용했다. 아래 절차는 Ruby 설치본과 Node 설치본의 설치 측정, [#121에서 사용한 15개 시나리오](../comparison/README.ko.md)의 TS·TG 재검사를 실행한다.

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

설치 측정에는 Ruby가 필요하다. TS와 TG에서 모델 호출을 제외한 시간은 같은 테스트용 CLI와 검증 프로그램을 써서 측정했다. 로그인한 Codex로 R과 T, RS와 TS를 각각 비교했다. Claude Code는 설치와 테스트용 CLI에서 확인했다. [고정 입력 비교 결과](results.ko.md#고정-입력으로-5단계-결정-재확인) · [macOS 원자료](darwin-124.jsonl) · [Linux 원자료](linux-124.jsonl)

## 인증된 Codex 실험

최초 실험을 재현하려면 [전환 직전 커밋](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3)을 별도 경로에 준비한다. 과거 보고서는 두 OS의 실측을 요구한다. `--platform darwin`은 `scope_only`이고 종료 코드 1을 반환한다. 이번 결정은 [검산 테스트](evidence.test.cjs)가 확인하는 macOS의 실행 순서, 표본 수, 품질과 각 한도에 근거한다. 현재 트리에서 설치 측정만 재현하려면 `node tests/qualification/install-measure.cjs "$TRUSTED_RUBY_TARBALL"`을 실행한다. 이때 변수에는 전환 직전 커밋에서 만든 신뢰할 수 있는 Ruby 패키지의 절대 경로를 넣는다.

#114와 같은 macOS 환경에서 Node 22.23.1, npm 10.9.8의 semver 7.7.4, Codex CLI 0.179.0, 모델 `gpt-6.2-sol`과 추론 강도 `low`를 사용한다. 실험에는 모델 호출 비용이 든다. 인증 정보는 개발용 컴퓨터에 두고 GitHub Actions에 전달하지 않는다.

다음 실측과 보충 측정은 모두 위의 전환 직전 체크아웃에서만 실행한다.

```sh
npm ci --ignore-scripts
npm run build
node tests/qualification/bridge.cjs --build
OUT="$(mktemp -d)"
node tests/qualification/live.cjs --live "$OUT"
node tests/qualification/report.cjs "$OUT/trials.jsonl" --platform darwin
```

응답이 필요할 때마다 대리 사용자는 `view`로 요청을 읽고 해당 동작을 직접 입력한다. `start`와 `change`는 모든 조건에서 필요한 조작이고 `resume`, `help`, `stop`은 추가 개입으로 센다. 알림 대기는 요청을 확인하기까지 걸린 시간이며 최초 실행 전 대기는 뺀다. 대리 조작 시간은 요청 확인부터 입력까지다. 실제 사람의 응답 속도는 측정하지 않는다. 모델이 응답하는 중에 독립 검사를 하면 그 시간은 모델 시간에서 빼고 검사 시간에 한 번만 넣는다. 기타 처리 시간에는 개발 도구와 실험 코드가 작업을 준비하고 기록을 남기고 정리하거나 PR을 처리하는 시간이 포함된다. 수정 시간은 실패 결과를 받은 시점부터 다음 검증을 요청하기까지이며 전체 시간에 중복해서 더하지 않는다.

직접 실행하는 R과 T는 같은 입력과 프롬프트를 받아 각각 Ruby와 Node 명령을 호출한다. 자동으로 복구하는 RS와 TS는 실험 코드가 실제 중단을 감지하면 각각 기존 Ruby 구현과 자체 TypeScript 구현이 작업을 재개한다. [실험 연결 코드](bridge.cjs)는 TS에서 모델에 요청을 보내고 검증을 수행하는 부분만 #114의 공통 실험 코드에 연결한다. 작업 기록, 수정 한도, 독립 검증과 PR 처리에는 제품의 기준을 적용한다. 제품 CLI가 모델을 호출하는 방식과 비교용 어댑터가 메모리 안에서 처리하는 방식의 차이는 별도 통합 테스트에서 확인한다. 첫 검증에서는 이전 정책을 넣는다. 작업 중 검증은 읽기 전용 복사본으로 진행한다. 작업이 끝나면 모든 기준을 다시 확인한다. 모의 원격 서비스에서는 첫 PR 생성 응답이 사라지도록 설정했다.

홀수 회차는 R → T → TS → RS, 짝수 회차는 RS → TS → T → R 순서다. 각 조건은 같은 기준 커밋에서 시작한다. [보고서](report.cjs)는 OS별로 24건을 요구하며 누락과 실패를 따로 표시한다. 최초 사전 등록 기준에서 부분 보고와 기준 미달은 종료 코드 1을 반환한다. 비용은 [#114의 단가](../../docs/benchmark/balanced.ko.md)로 계산한 추정치다. 일반 입력량은 전체 입력에서 캐시 읽기를 빼서 계산한다. 캐시 보정은 비교 쌍의 전체 입력 중 캐시 읽기 비율을 양쪽에 똑같이 적용한다.

## 기록 재검산

`node --test tests/qualification/evidence.test.cjs`는 명령 중단, 턴별 토큰과 관측 합계, 최초 검증 실패, 최종 통과, 모의 PR 수와 실행 순서를 검사한다. 두 운영체제의 고정 입력 비교는 회차별 실행 시간을 다시 집계한다.

`node tests/qualification/report.cjs tests/qualification/codex-darwin.jsonl --platform darwin`으로 최초 표본의 평균·중앙값·표본 표준편차와 비교 기준을 출력한다. 보충 실측이 필요한 경우 빈 전용 디렉터리에서 `node tests/qualification/live.cjs --live "$REPEAT" --repeat-sleep-pair`를 실행한다. 이 명령은 3회차 직접 실행 두 건만 원래 순서로 다시 실행해 `repeat.jsonl`에 쓴다. 별도 파일이므로 최초 24건에 합산하지 않는다.
