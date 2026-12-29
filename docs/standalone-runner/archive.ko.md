<a id="보관된-독립-실행기-사용-및-업그레이드"></a>
# 보관된 `orchestrator` 사용과 업데이트

[English](archive.md) | [한국어](archive.ko.md)

WorkRelay를 설치하려면 [현재 npm 설치 안내](../installation/npm.ko.md)부터 보세요. 이 문서는 Git worktree와 tmux 세션을 관리하는 별도 도구 `orchestrator`를 이미 사용하는 프로젝트를 위한 안내입니다. 보관된 소스는 [`standalone-runner-v0.1.0`](https://github.com/ohamin26/workrelay/tree/standalone-runner-v0.1.0) 태그의 [커밋 `9e6631f`](https://github.com/ohamin26/workrelay/commit/9e6631f90e9f2d15bdaf795be2c0362c1798d733)에서 확인할 수 있습니다.

<a id="기존-실행기-사용"></a>
## 기존 설치를 계속 쓸 때

기존 설치본과 등록 정보, worktree, 설정, 프롬프트, 로그는 그대로 두세요. 도구를 쓸 수 없으면 새 세션을 만들지 말고 프로젝트에서 정한 복구 절차를 따르세요. 세션을 연결했다고 파일 이동, 정리, 커밋, 푸시, 머지 권한이 생기지는 않습니다. WorkRelay에서 받을 요청과 PR을 열 위치는 따로 정합니다.

1. `node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --session "$SESSION_METADATA"` 명령에 원래 세션 등록 파일을 넘기세요.
2. 검증 계획을 만들기 전에 설정에 있는 명령을 검증 기준에 명시하세요. 등록된 worktree에 커밋하지 않은 변경이 없는지 확인하고 그 위치에서 실행하세요. 계획에 적힌 기준 ID와 새 실행 ID, 원래 저장소와 작업을 지정하세요. CLI는 `bin/orchestrator`, 검증 스크립트는 `orchestration/validate-session.sh`입니다.

```sh
RUNNER="/absolute/path/to/the/archived-checkout/bin/orchestrator"
export ORCHESTRATION_CONFIG="/absolute/path/to/your/existing/orchestration.config.yml"
"$RUNNER" validate-session \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criterion unit-tests --evidence-run "validation-1" \
  "$REPO_ID" "$TASK"
```

드라이런 결과와 설정에 없는 명령의 결과는 검증 근거로 쓸 수 없습니다. 검증 기록과 명령 출력은 비공개로 보관하세요. 보관된 도구는 처음 만든 계획만 읽을 수 있으므로 [기준을 바꾼 작업](../verification-evidence/usage.ko.md)은 현재 검증 방식으로 확인하세요.

호환성은 임시 worktree, 설정, 로그로 테스트합니다. WorkRelay 저장소 루트에서 `npm ci --ignore-scripts`, `npm run build`, `npm run test:runner-compat -- "$RUNNER"`를 차례대로 실행하세요. Ruby가 필요하며, 로컬 Git에서 [지정된 테스트 커밋](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3)을 참조할 수 있어야 합니다.

<a id="기존-도우미의-안전한-업그레이드중단"></a>

## `orchestrator`를 교체하거나 사용을 중단할 때

1. 실행 중인 명령을 멈추세요. 설정 파일은 원본 그대로 백업하고 당시 소스, 태그, 커밋도 보관하세요.
2. 교체 전에 파일을 비교하세요. 직접 수정한 파일, 심볼릭 링크, 기존 데이터가 있으면 자동으로 교체하지 마세요. 원래 등록 정보와 설정에 있는 명령으로 기존 작업 하나를 검증하세요.
3. 문제가 생기면 백업한 코드와 설정을 복원하세요. 등록된 worktree, 프롬프트, 로그, 최신 기록은 원래 위치에 두세요. 다른 도구로 세션을 옮기는 작업은 별도 절차가 필요합니다.
