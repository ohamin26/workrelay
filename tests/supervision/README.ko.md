<a id="자체-감독기와-cli-복구-시험--122"></a>

# WorkRelay의 CLI 중단과 자동 복구 시험 · #122

[5단계 선택](../comparison/README.ko.md)에 따라 자체 TypeScript 구현으로 자동 복구 기능을 연결했다. 시험용 CLI는 `.candidate/common/workrelay.cjs`다. #125부터 기본 설치본에서도 이 구현을 사용한다. 실제 CLI 검사는 요청을 처리할 권한이 있는 Codex에서만 별도 실행한다.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run build
WORKRELAY_REQUIRE_ISOLATION=1 npm run test:supervision
node tests/feasibility/provider-probe.cjs codex "$(command -v codex)" 90000
WORKRELAY_RECOVERY_AUTHENTICATED_CODEX="$(command -v codex)" node --test --test-name-pattern='authenticated Codex' tests/supervision/recovery.test.cjs
```

## #141에서 고정한 동작

기준은 [37f0b91](https://github.com/ohamin26/workrelay/tree/37f0b911e4be6581eaf49492f522abe5e75c5cfb)이다. `npm test`에서 아래와 같이 테스트용 CLI로 검사하고 [이전 CLI 호환성 검사](../compat/README.ko.md)로 등록된 세션의 처리 결과를 대조한다. 실행마다 달라지는 ID와 시각을 비교 대상에서 빼기 전에 시도가 올바로 연결됐는지, 순서가 맞는지 확인한다. 테스트용 CLI로는 실제 모델이 요청을 받았는지 알 수 없다.

| 입력 또는 중단 위치 | 보존할 결과 | 검사 |
|---|---|---|
| 직접 기록 뒤 더 최근 또는 동률인 검사 | 기존 통과 결과를 사용하지 않는다. 외부 도구 호출 0회 | [검증 순서](../verification/order.test.cjs) |
| 등록된 세션과 로그 | 원본 요청·세션·로그를 변경하지 않는다. 다른 HEAD와 변조된 로그를 거부한다. | [이전 CLI의 검증 기록 읽기](../verification/runner.cjs) |
| 두 도구에서 작업 전에 검증하고 같은 승인을 반복 | 정상이면 종료 코드 0, 표준 오류 출력 없음, 전체 검사 1회, 작업 요청 0회. 수정할 수 있는 실패라면 수정 후 같은 기준 전체를 다시 확인한다. | [승인](consent.test.cjs) · [수정](integration.test.cjs) |
| 작업 프로세스가 시작된 뒤 WorkRelay만 종료 | 수신 전 마지막 보고는 `running`이다. 두 번의 조회로 기록이 바뀌지 않는다. 두 프로세스에서 동시에 재개해도 작업 요청과 전체 검사는 각각 1회다. | [복구](recovery.test.cjs) |
| 독립 검증의 관찰 결과를 저장한 뒤 검증 본문을 반영하기 직전에 종료 | 재개 시 종료 1과 `needs_input`을 반환한다. 기존 관찰, 행동과 체크포인트를 유지하며 재검사와 수정은 0회다. | [검증 결과를 저장하는 도중 중단](recovery.test.cjs) |
| 승인·검증 본문·수정 배정 직후 종료 | 기존 승인과 시도를 재사용한다. 저장이 끝난 검사를 반복하지 않는다. | [동시 재개](recovery.test.cjs) |
| 잘못된 작업 경로 | 두 도구 모두 확인과 검증 0회다. Codex는 작업 문구를 쓰기 전에 거부하고 Claude Code를 흉내 낸 CLI는 문구를 한 번 쓴 뒤 거부한다. | [전송 순서](agent.test.cjs) |
| 시도 기록만 남거나 재개할 때 CLI가 요청을 받았는지 알 수 없는 경우 | `unknown_delivery`로 중단한다. 확인 불가 상태에서 추가 실행은 0회다. | [응답과 종료를 기록하는 별도 프로세스](witness.test.cjs) |
| PR 요청 전 예약 또는 원격 성공 후 응답 유실 | 원격 조회만으로 대조하고 각 동작의 POST·PUT은 최대 1회다. | [게시](../remote/handoff.test.cjs) · [머지](../remote/merge.test.cjs) |

초기 [혼합 빌드 재현](../../docs/architecture/review.ko.md)에서는 스킬 VERSION만 바꿔도 기존 JS와 새 버전이 한 패키지에 들어갔다. #145의 [패키징 거부 시험](../test-workrelay-package.cjs)은 스킬이나 npm 버전 또는 빌드 입력을 바꿨을 때 패키징을 중단하는지 확인한다. 서로 다른 빌드의 설치 도구, JS, 네이티브 모듈을 섞거나 빌드 기록이 빠졌을 때도 패키지가 남지 않아야 한다.

## 기록과 안전 조건

- `supervise run`은 처음 저장한 요청 기록을 그대로 작업 로그에 복사하고, 기존 요청 기록 파일은 이전 버전이 덮어쓸 수 없는 형식으로 바꾼다. 후보를 시험할 때는 새 임시 작업을 만들고, 호환되지 않는 버전에서 그 작업을 열지 않는다.
- `supervise resume`은 같은 경로, 작업을 맡은 CLI, 검증 프로그램, 계획을 확인하고 마지막으로 기록된 동작을 대조한다. 모든 옵션을 같은 값으로 전달한다. 권한은 현재 상태를 전달한다. `supervise status`가 알려 주는 대기 ID와 실제 승인 참조가 모두 있으면 `--access allowed --wait ID --decision DECISION_ID`를 추가한다. 재개 자체로 승인을 만들지 않는다. 권한이 철회된 실행은 중단한다. 이미 맡은 작업은 검증 프로그램이 같은 경로에서 교체되거나 삭제돼도 철회를 기록한다. [마지막 검증 기록을 확인하는 코드](../../packages/workrelay/src/supervisor/evidence.ts)는 상태가 갱신되기 전에 중단됐더라도 철회된 작업의 게시와 머지를 거부한다.
- 일반 작업에서는 별도 프로세스가 작업과 시도마다 시작 시점, CLI 응답, 종료 상태를 기록한다. WorkRelay가 종료됐다가 다시 시작해도 확인할 수 없는 요청이나 실행 중 검증에서 오가던 대화는 다시 보내지 않는다. 사용자 승인은 게시·머지 권한을 주지 않는다.
- [독립 검증](../../packages/workrelay/src/supervisor/inspection.ts)은 직접 실행할 때와 같은 기준으로 결과를 판단한다. 필수 검사에 실패해 수정했다면 새 ID로 모든 기준을 다시 확인한다. 실행 중에 통과했던 작업도 작업 프로세스가 종료되고 정리가 끝난 뒤 같은 HEAD에서 다시 검사한다.
- macOS의 격리 테스트에서는 검증용 셸 스크립트가 읽기 전용 복사본을 쓰는지 확인한다. 원본이나 네트워크에 접근하거나 프로세스 그룹을 벗어날 수 없어야 하며 임시 경로도 정리돼야 한다. 격리가 없는 환경에서는 자동 모드가 종료 후 검증으로 전환되고 강제 모드는 실행 전에 거부된다.

## 실측 범위

[Codex 0.179.0 측정 기록](codex-0.179.0.json)은 2단계의 3개 시점과 [6단계 강제 종료 시험](recovery.test.cjs)을 분리한다. 6단계는 최초 동작 전, 검증 저장 직후, 수정 배정 직후, 승인 직후, 작업자 시작 직후, 종료 확인 직후를 검사한다. 측정용 번들에만 지정된 지점에서 프로그램을 종료하는 코드를 넣는다. 시작 직후에는 세션이 만들어진 다음 수신 확인 전까지 출력 전달을 늦춘다. 동시에 재개한 프로세스 중 잠금을 얻지 못한 쪽은 종료 코드 64를 반환하고, 다른 쪽은 같은 작업을 끝내야 한다.

이 시험은 임시 저장소에서 기존 커밋을 그대로 쓰는 짧은 요청이다. 수정 시험에서는 첫 검증을 일부러 실패하게 한다. 실제 모델의 장기 개발 성능과 토큰·비용은 별도 비교 대상이다. Claude Code는 두 가지 프로토콜을 흉내 낸 테스트용 CLI와 설치 경로를 확인했다. 실제 계정으로 접속하거나 복구, 성능과 비용을 측정한 결과는 없다.
