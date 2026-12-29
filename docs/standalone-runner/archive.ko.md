<a id="보관된-독립-실행기-사용-및-업그레이드"></a>
# 보관된 `orchestrator` 사용과 업데이트

[English](archive.md) | [한국어](archive.ko.md)

`orchestrator`는 Git worktree와 tmux 세션을 관리하던 별도 도구입니다. 이 문서는 기존 설치를 계속 쓰는 분을 위한 안내입니다. WorkRelay에서 요청을 받고 검증을 기록하거나 PR을 열 때는 tmux, OMX, 기존 세션 관리 도구 없이도 작업할 수 있습니다. `orchestrator`는 [`standalone-runner-v0.1.0`](https://github.com/ohamin26/workrelay/tree/standalone-runner-v0.1.0), 커밋 [`9e6631f`](https://github.com/ohamin26/workrelay/commit/9e6631f90e9f2d15bdaf795be2c0362c1798d733)에서 분리됐습니다. 이 태그에는 기존 설치와 호환성을 확인할 때 쓸 자료가 담겨 있습니다. 현재 WorkRelay를 설치할 때는 npm 설치 안내를 따르세요.

<a id="기존-실행기-사용"></a>
## 기존 설치를 계속 쓸 때

프로젝트에 `orchestrator`를 이미 설정해 뒀다면 지금 쓰는 설치본과 등록된 linked worktree를 계속 사용하세요. WorkRelay를 업데이트할 때는 기존 세션을 유지하고 설정, worktree, 프롬프트, 로그는 원래 위치에 두세요. 명령은 `bin/orchestrator`로 실행합니다. 검증 스크립트는 `orchestration/validate-session.sh`에 있습니다.

필요하다면 WorkRelay를 기존에 등록한 세션에 연결할 수 있습니다. `orchestrator`의 검증 결과를 남기려면 계획을 만들기 전에 설정한 명령을 검증 기준에 명시하세요. 그런 다음 해당 작업에 연결된 linked worktree에 변경 사항이 없는지 확인하고 실행하세요.

```sh
RUNNER="/absolute/path/to/the/archived-checkout/bin/orchestrator"
export ORCHESTRATION_CONFIG="/absolute/path/to/your/existing/orchestration.config.yml"
"$RUNNER" validate-session \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criterion unit-tests --evidence-run "validation-1" \
  "$REPO_ID" "$TASK"
```

예시의 기준 ID는 계획에 적은 값으로 바꾸고, 실행 ID는 이전에 쓰지 않은 새 값으로 지정하세요. `REPO_ID`와 `TASK`에는 등록된 세션에 설정한 저장소와 작업을 그대로 지정하세요. 설정에 명시한 명령을 사용하세요. 드라이런 결과, 변경 사항이 있는 worktree에서 얻은 결과, 설정에 없는 명령의 결과는 검증 근거로 쓸 수 없습니다. 검증 확인서와 명령 출력은 비공개로 보관하세요. 결과 형식과 검증 한계는 [검증 근거 안내](../verification-evidence/usage.ko.md)를 참고하세요.

등록된 세션에 연결하면 기존 linked worktree와 연결된 프롬프트, 로그를 계속 사용합니다. WorkRelay에서 어떤 요청을 받고 어디에 PR을 열지, 이동이나 정리, 커밋, 푸시, 머지를 해도 되는지는 별도로 확인해야 합니다. `orchestrator`를 쓸 수 없으면 해당 프로젝트나 운영자가 정한 복구 절차를 따르세요. 새 세션을 만들어 상태를 복원하지 마세요.

기존 세션을 처음 연결할 때는 `node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --session "$SESSION_METADATA"`에 원래 등록 파일을 전달하세요. 연결한 뒤 위 검증을 실행합니다.

호환성을 확인하려면 임시 worktree, 설정, 로그를 사용하세요. WorkRelay 저장소 루트에서 `npm ci --ignore-scripts`, `npm run build`, `npm run test:runner-compat -- "$RUNNER"`를 차례로 실행하세요. 이 시험에는 Ruby가 필요하며 [고정된 호환성 커밋](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3)을 로컬 Git에서 참조할 수 있어야 합니다.

## 기존 도우미의 안전한 업그레이드·중단

`orchestrator`와 WorkRelay npm 패키지는 따로 배포합니다. 배포된 `workrelay@1.1.0`에는 스킬 `0.6.0`이 포함되어 있으며, 스킬 내부 `skills/workrelay/VERSION`은 npm 버전과 별개입니다. `orchestrator` CLI는 저장소 기본 브랜치에서 제거했습니다. WorkRelay npm 패키지 1.0.3과 1.1.0에도 이 CLI는 들어 있지 않습니다. 기존 `orchestrator` 소스와 설정은 스킬 설치 폴더와 분리해서 관리하세요.

보관된 `orchestrator`는 처음 만든 계획만 읽으므로 [개정된 기준](../verification-evidence/usage.ko.md)으로 검증했는지 확인할 수 없습니다. 작업 기준을 변경했다면 해당 버전의 검증 결과로 제출하지 마세요.

기존 도구를 교체하거나 중단하기 전에 실행 중인 명령을 멈추세요. 설정 파일은 내용이 바이트 단위로 일치하도록 백업하고, 당시 소스와 태그, 커밋을 보관하세요. 등록된 worktree, 프롬프트, 로그, 비공개 WorkRelay 기록은 그대로 두세요. 교체 전에 새 파일을 비교하고, 로컬에서 수정한 파일이나 심볼릭 링크, 기존 데이터는 자동으로 덮어쓰지 마세요. 기존 등록 정보와 지정한 명령으로 작업 하나를 검증하세요. 이전 버전으로 돌아갈 때는 백업한 코드와 설정만 복원하세요. worktree를 지우거나 다시 만들지 말고, 최신 기록은 그대로 두세요. 다른 세션 관리 도구로 세션을 옮기는 절차는 별도로 마련해야 합니다.

현재 스킬을 설치하거나 업데이트할 때는 백업과 파일 보호 방법을 설명한 [npm 설치 안내](../installation/npm.ko.md)를 따르세요. WorkRelay를 설치할 때는 `orchestrator`와 별도로 npm 버전을 확인하세요.
