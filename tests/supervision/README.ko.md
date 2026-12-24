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

## 기록과 안전 조건

- `supervise run`은 준비된 작업의 원본 접수증을 전용 일지에 바이트 그대로 보존하고, 기존 접수증 위치를 이전 실행기의 쓰기를 막는 형식으로 바꾼다. 후보를 시험할 때는 새 임시 작업을 쓴다. 호환되지 않는 실행기로 작업을 되돌리지 않는다.
- `supervise resume`은 같은 경로·실행 주체·검증기·계획을 확인하고 마지막으로 기록된 동작을 대조한다. 모든 옵션을 같은 값으로 전달한다. 권한은 현재 상태를 전달한다. `supervise status`가 알려 주는 대기 ID와 실제 승인 참조가 모두 있으면 `--access allowed --wait ID --decision DECISION_ID`를 추가한다. 재개 자체로 승인을 만들지 않는다. 권한이 철회된 실행은 중단한다.
- 일반 작업은 별도 감시 프로세스가 작업·시도별 시작과 제공자 응답·종료 근거를 보존한다. 중단된 감독기가 복구할 수 없는 전달 상태나 실행 중 검증 대화는 재전송하지 않는다. 사용자 승인은 게시·머지 권한을 주지 않는다.
- [독립 검증](../../packages/workrelay/src/supervisor/inspection.ts)은 직접 실행과 같은 관찰값 판정을 사용한다. 필수 실패를 수정하면 새 ID로 전체 검증을 수행한다. 실행 중 통과는 완료 근거가 될 수 없다. 작업자 종료와 정리 여부를 확인한 뒤 같은 HEAD라도 다시 검사한다.
- 셸 검증기의 macOS 격리 시험은 읽기 전용 복사본, 원본 접근·네트워크·프로세스 그룹 이탈 차단, 임시 경로 정리를 검사한다. 격리가 없는 환경에서는 자동 모드가 종료 후 검증으로 전환되고 강제 모드는 실행 전에 거부된다.

## 실측 범위

[Codex 0.179.0 관찰값](codex-0.179.0.json)은 2단계의 3개 시점과 [6단계 강제 종료 시험](recovery.test.cjs)을 분리한다. 6단계는 최초 동작 전, 검증 저장 직후, 수정 배정 직후, 승인 직후, 작업자 시작 직후, 종료 확인 직후를 검사한다. 측정용 번들에만 종료 지점을 주입한다. 시작 직후에는 세션이 만들어진 다음 수신 확인 전까지 출력 전달을 늦춘다. 동시에 재개한 프로세스 하나가 잠금 획득에 실패하면 종료 코드 64로 돌아오며, 다른 하나가 같은 작업을 끝내야 한다.

이 시험은 임시 저장소에서 기존 커밋을 그대로 쓰는 짧은 요청이다. 수정 시험은 첫 검증에서만 실패를 주입한다. 실제 모델의 장기 개발 성능과 토큰·비용은 별도 비교 대상이다. Claude Code는 두 종류의 프로토콜 대역과 설치 경로만 검사했다. 실제 Claude Code 계정, 복구·성능·비용은 미검증이다.
