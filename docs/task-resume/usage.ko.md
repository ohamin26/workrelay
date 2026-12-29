# 중단한 작업 이어가기

[English](usage.md) | [한국어](usage.ko.md)

먼저 **처음에 작업을 어떻게 시작했는지** 확인하세요. 새 작업 ID로 같은 요청을 보내면 아직 실행 중인 작업과 겹칠 수 있습니다.

| 처음에 한 일 | 지금 할 일 |
|---|---|
| 채팅에서 작업을 맡기고 체크포인트를 저장했어요 | [새 대화에서 이어가기](#chat) |
| `supervise run`으로 시작했는데 터미널이 닫혔어요 | [마지막 상태 확인하기](#status) |
| PR을 열다가 응답이 끊겼어요 | [기존 PR 조회하기](../pr-handoff/usage.ko.md#다시-실행할-때) |

아래 터미널 명령은 [WorkRelay 2.0.0](../installation/quickstart.ko.md)을 기준으로 합니다. `SKILL_DIR`은 설치한 스킬 폴더, `INTAKE`는 처음 저장한 `<작업 ID>.intake.json`의 경로입니다. npm 1.2.0을 쓰고 있다면 [해당 버전의 체크포인트 안내](https://github.com/ohamin26/workrelay/blob/v1.2.0/skills/workrelay/references/execution.ko.md#task-checkpoints)를 참고하세요.

<a id="chat"></a>

## 새 대화에서 이어가기

같은 프로젝트를 열고 아래 예시의 작업 ID와 기록 위치를 바꾸세요. Claude Code에서는 첫 단어를 `/workrelay`로 바꾸면 됩니다.

```text
$workrelay 작업 ID는 readme-check이고 기록은 ~/private/review/records에 있어.
원래 요청과 마지막 체크포인트를 확인하고 어디까지 했는지 알려줘.
이미 끝낸 일은 빼고 남은 작업부터 이어가 줘.
```

체크포인트에는 결정한 내용, 실패한 시도, 마지막 검사 결과와 다음에 할 일이 담겨 있습니다. 터미널에서 직접 확인하려면 아래 명령을 실행하세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" checkpoint resume --intake "$INTAKE"
```

`recovered`가 나오면 기록 폴더의 `<작업 ID>.checkpoint.json`에서 `notes`를 확인하세요. 이 명령은 프로세스를 시작하지 않습니다. 원문을 따로 저장하지 않았다면 처음 요청한 내용도 준비하세요. [원문과 체크포인트 관리](../../skills/workrelay/references/execution.ko.md#request-recovery)

<a id="status"></a>

## 마지막 상태 확인하기

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise status --intake "$INTAKE"
```

`state`는 마지막으로 저장한 상태입니다. 터미널이 닫혀도 백그라운드 작업은 계속될 수 있고, 반대로 컴퓨터를 재시작한 뒤에도 `running`이 남을 수 있습니다.

| 표시된 상태 | 다음에 할 일 |
|---|---|
| `running`, `restarting`, `repairing`, `verifying` | 기존 WorkRelay 프로세스가 실행 중이면 기다리세요. 종료됐다면 아래 절차로 재개하세요. |
| `needs_input` | `reason`과 `notice.nextAction`을 확인하세요. `unknown_delivery`라면 이전 요청을 받았는지 알 수 없으므로 기존 프로세스와 비공개 기록부터 확인하세요. 요청을 다시 보내지 마세요. |
| `verified` | 독립 검증을 통과했습니다. PR이 필요하다면 `run` 값을 기록하고 [검증한 커밋으로 PR 열기](../pr-handoff/usage.ko.md)를 따르세요. |
| `idle`, `cancelled` | 아직 상태가 저장되지 않았거나 실행을 취소한 경우입니다. 시작 명령의 출력이나 취소한 이유를 확인하세요. |

## WorkRelay도 종료됐다면

처음 쓴 요청 파일(`ORIGINAL`)과 작업 도구(`PROVIDER`), 검증에 사용한 스크립트나 프로그램(`VALIDATOR`)을 그대로 지정하세요. Codex는 `codex`, Claude Code는 `claude`입니다. 처음에 `--verify-first` 같은 옵션을 썼다면 함께 넣으세요. 아래 예시는 작업과 수정을 이미 승인한 경우입니다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise resume \
  --intake "$INTAKE" --request "$ORIGINAL" --provider "$PROVIDER" \
  --validator "$VALIDATOR" --access allowed
```

- **작업 결과를 저장한 뒤 중단됐다면** WorkRelay가 해당 시도의 기록과 현재 작업 내용을 대조합니다. 일치하면 모델에 같은 일을 다시 맡기지 않습니다. 남은 독립 검증은 그대로 진행합니다.
- **승인을 기다리는 중이라면** 실제로 승인한 뒤에만 위 명령에 `--wait "$WAIT_ID" --decision "$DECISION_ID"`를 추가하세요. `WAIT_ID`는 상태 조회에 나온 `waitId`, `DECISION_ID`는 해당 요청을 승인했을 때 남긴 ID입니다. `waitId`가 없는 오류에는 쓰지 마세요.
- **요청 원문이나 검증에 쓰던 파일이 바뀌었거나 기록이 맞지 않으면** 원래 파일과 실행 환경부터 확인하세요. 작업 기록을 지우거나 새 ID로 다시 시작하면 이전 시도를 확인할 수 없습니다.

[자동 재시작과 수정 한도](../../skills/workrelay/references/supervision.ko.md#resume) · [업데이트 후 이전 설치본 복원](../installation/npm.ko.md#이전-설치본으로-복귀하거나-작업-재개)

<a id="예전-독립-실행기를-쓰고-있다면"></a>

## 예전 버전의 `orchestrator`를 쓰고 있다면

`resume-session`은 별도로 배포했던 `orchestrator`의 명령입니다. 처음에 쓴 worktree, 프롬프트, 로그를 유지하고 [당시 사용법](https://github.com/ohamin26/workrelay/blob/standalone-runner-v0.1.0/docs/task-resume/usage.ko.md)과 [호환성 안내](../standalone-runner/archive.ko.md)를 참고하세요.
