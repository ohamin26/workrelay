# 자체 감독기와 CLI 복구 시험 · #122

[5단계 선택](../comparison/README.ko.md)에 따라 TypeScript 감독기 하나를 연결했다. 시험용 CLI는 `.candidate/common/workrelay.cjs`다. #125부터 기본 설치본도 이 감독기를 사용한다. 실제 CLI 검사는 요청을 처리할 권한이 있는 Codex에서만 별도 실행한다.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run build
WORKRELAY_REQUIRE_ISOLATION=1 npm run test:supervision
node tests/feasibility/provider-probe.cjs codex "$(command -v codex)" 90000
WORKRELAY_RECOVERY_AUTHENTICATED_CODEX="$(command -v codex)" node --test --test-name-pattern='authenticated Codex' tests/supervision/recovery.test.cjs
```

## #141에서 고정한 동작

기준은 [37f0b91](https://github.com/ohamin26/workrelay/tree/37f0b911e4be6581eaf49492f522abe5e75c5cfb)이다. `npm test`에서 아래 대역 시험을 실행하고 [보관 실행기 호환 검사](../compat/README.ko.md)로 등록 세션을 대조한다. 생성된 ID와 시각은 문자열을 지우기 전에 시도 간 연결과 선후 관계를 검사한다. 실제 모델의 수신 여부는 대역으로 판정할 수 없다.

| 입력 또는 중단 위치 | 보존할 결과 | 검사 |
|---|---|---|
| 직접 기록 뒤 더 최근 또는 동률인 검사 | 기존 통과 결과를 사용하지 않는다. 외부 도구 호출 0회 | [검증 순서](../verification/order.test.cjs) |
| 등록된 세션과 로그 | 원본 요청·세션·로그를 변경하지 않는다. 다른 HEAD와 변조된 로그를 거부한다. | [고정 생산자와 소비자](../verification/runner.cjs) |
| 두 제공자에서 최초 검사 우선, 같은 승인 반복 | 정상이면 종료 0, 표준 오류 없음, 전체 검사 1회, 작업자 0회. 수정할 수 있는 실패라면 수정 후 같은 기준 전체를 다시 확인한다. | [승인](consent.test.cjs) · [수정](integration.test.cjs) |
| 작업자 시작 뒤 감독기만 종료 | 수신 전 마지막 보고는 `running`이다. 두 번의 조회로 기록이 바뀌지 않는다. 동시 재개 뒤에도 작업자와 전체 검사는 각 1회다. | [복구](recovery.test.cjs) |
| 독립 관찰을 저장하고 본문을 게시하기 직전 종료 | 재개 시 종료 1과 `needs_input`을 반환한다. 기존 관찰, 행동과 체크포인트를 유지하며 재검사와 수정은 0회다. | [게시 사이 중단](recovery.test.cjs) |
| 승인·검증 본문·수정 배정 직후 종료 | 기존 승인과 시도를 재사용한다. 저장이 끝난 검사를 반복하지 않는다. | [동시 재개](recovery.test.cjs) |
| 잘못된 작업 경로 | 두 제공자 모두 확인과 검증 0회다. Codex는 작업 문구를 쓰기 전에 거부하고 Claude Code 대역은 문구를 한 번 쓴 뒤 거부한다. | [전송 순서](agent.test.cjs) |
| 시도만 기록되거나 재개 시 제공자 수신을 확인할 수 없는 경우 | `unknown_delivery`로 중단한다. 확인 불가 상태에서 추가 실행은 0회다. | [별도 관찰 프로세스](witness.test.cjs) |
| PR 요청 전 예약 또는 원격 성공 후 응답 유실 | 원격 조회만으로 대조하고 각 동작의 POST·PUT은 최대 1회다. | [게시](../remote/handoff.test.cjs) · [머지](../remote/merge.test.cjs) |

초기 [혼합 빌드 재현](../../docs/architecture/review.ko.md)에서는 스킬 VERSION만 바꿔도 기존 JS와 새 버전이 함께 포장됐다. #145의 [패키징 거부 시험](../test-workrelay-package.cjs)은 스킬·npm 버전 또는 빌드 입력 변경, 다른 빌드의 설치기·JS·네이티브 모듈 혼합, 빌드 기록 누락 시 패키지가 남지 않는지 검사한다.

## 기록과 안전 조건

- `supervise run`은 준비된 작업의 원본 접수증을 전용 일지에 바이트 그대로 보존하고, 기존 접수증 위치를 이전 실행기의 쓰기를 막는 형식으로 바꾼다. 후보를 시험할 때는 새 임시 작업을 쓴다. 호환되지 않는 실행기로 작업을 되돌리지 않는다.
- `supervise resume`은 같은 경로·실행 주체·검증기·계획을 확인하고 마지막으로 기록된 동작을 대조한다. 모든 옵션을 같은 값으로 전달한다. 권한은 현재 상태를 전달한다. `supervise status`가 알려 주는 대기 ID와 실제 승인 참조가 모두 있으면 `--access allowed --wait ID --decision DECISION_ID`를 추가한다. 재개 자체로 승인을 만들지 않는다. 권한이 철회된 실행은 중단한다. 이미 맡은 작업은 같은 검증기 경로의 파일이 교체되거나 삭제되어도 철회를 기록한다. [최종 증거 대조](../../packages/workrelay/src/supervisor/evidence.ts)는 상태가 갱신되기 전에 중단됐더라도 철회된 작업의 게시와 머지를 거부한다.
- 일반 작업은 별도 감시 프로세스가 작업·시도별 시작과 제공자 응답·종료 근거를 보존한다. 중단된 감독기가 복구할 수 없는 전달 상태나 실행 중 검증 대화는 재전송하지 않는다. 사용자 승인은 게시·머지 권한을 주지 않는다.
- [독립 검증](../../packages/workrelay/src/supervisor/inspection.ts)은 직접 실행과 같은 관찰값 판정을 사용한다. 필수 실패를 수정하면 새 ID로 전체 검증을 수행한다. 실행 중 통과는 완료 근거가 될 수 없다. 작업자 종료와 정리 여부를 확인한 뒤 같은 HEAD라도 다시 검사한다.
- 셸 검증기의 macOS 격리 시험은 읽기 전용 복사본, 원본 접근·네트워크·프로세스 그룹 이탈 차단, 임시 경로 정리를 검사한다. 격리가 없는 환경에서는 자동 모드가 종료 후 검증으로 전환되고 강제 모드는 실행 전에 거부된다.

## 실측 범위

[Codex 0.179.0 관찰값](codex-0.179.0.json)은 2단계의 3개 시점과 [6단계 강제 종료 시험](recovery.test.cjs)을 분리한다. 6단계는 최초 동작 전, 검증 저장 직후, 수정 배정 직후, 승인 직후, 작업자 시작 직후, 종료 확인 직후를 검사한다. 측정용 번들에만 종료 지점을 주입한다. 시작 직후에는 세션이 만들어진 다음 수신 확인 전까지 출력 전달을 늦춘다. 동시에 재개한 프로세스 하나가 잠금 획득에 실패하면 종료 코드 64로 돌아오며, 다른 하나가 같은 작업을 끝내야 한다.

이 시험은 임시 저장소에서 기존 커밋을 그대로 쓰는 짧은 요청이다. 수정 시험은 첫 검증에서만 실패를 주입한다. 실제 모델의 장기 개발 성능과 토큰·비용은 별도 비교 대상이다. Claude Code는 두 종류의 프로토콜 대역과 설치 경로만 검사했다. 실제 Claude Code 계정, 복구·성능·비용은 미검증이다.
