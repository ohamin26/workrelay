<a id="범용-작업-접수와-프로필"></a>

# 프로필을 준비하고 요청 기록하기

[English](usage.md) | [한국어](usage.ko.md)

요청을 어디서 받았는지와 작업 결과를 어디에 올릴지는 따로 정할 수 있습니다. `workrelay`의 `intake` 명령은 프로필과 요청을 확인하고 기록할 정보를 출력합니다. Git 저장소 밖에서도 실행할 수 있고, 이 단계에서는 PR을 만들거나 원격 저장소에 접속하거나 작업과 검증을 시작하지 않습니다.

처음이라면 [Codex·Claude Code 설치 안내](../../README.ko.md#1-설치)부터 읽어 보세요. 에이전트가 대신 하는 요청 기록을 터미널에서 직접 만들려면 아래 순서대로 진행하세요.

## 프로필 준비

아래 예시에는 Node.js 22 이상과 `runtime/workrelay.cjs`가 들어 있는 WorkRelay 설치본이 필요합니다. `SKILL_DIR`의 `/path/to/skills/workrelay`를 실제 스킬 폴더의 경로로 바꾸세요.

```sh
SKILL_DIR="/path/to/skills/workrelay"
PRIVATE_DIR="$(mktemp -d)"
mkdir -p "$PRIVATE_DIR/dev/records" "$PRIVATE_DIR/docs/records"
cp "$SKILL_DIR/assets/development.example.json" "$PRIVATE_DIR/dev/profile.json"
cp "$SKILL_DIR/assets/document-review.example.json" "$PRIVATE_DIR/docs/profile.json"
cd "$PRIVATE_DIR"
```

`workspace.path`와 `recordsDir`은 프로필 파일을 기준으로 한 상대 경로나 절대 경로로 적으세요. 두 폴더는 실행 전에 만들어 두세요. 예시의 `.`은 프로필이 있는 폴더, `records`는 그 아래의 기록 폴더입니다. `--record`를 쓸 때는 현재 사용자가 기록 폴더를 소유해야 하며, 그룹이나 다른 사용자에게 쓰기 권한이 없어야 합니다. `workspace.mode`는 `current`, `directory`, `worktree` 중 하나를 선택해 기록하는 설정입니다. 폴더나 worktree는 이 명령과 별도로 준비하세요. 요청 원문이나 비밀값은 공개 저장소에 넣지 마세요.

| 항목 | 의미 |
|---|---|
| `schemaVersion`, `id`, `version` | 프로필 파일의 형식 버전과 직접 관리하는 프로필 ID 및 버전 |
| `sources` | 프로필에서 받을 요청의 형식 (`chat`, `file`) |
| `workspace`, `recordsDir` | 작업 폴더와 요청 기록을 저장할 폴더 |
| `roles` | 작업 담당자 `implementer`와 검증 담당자 `verifier`에 대한 설명입니다. 적어 둔 역할만으로 에이전트가 실행되지는 않습니다. |
| `implementationMethod` | 선택 사항입니다. `native`가 기본값이며 `pstack`도 선택할 수 있습니다. 실제 경로와 담당자는 [작업 방식을 정할 때](../execution-routing/usage.ko.md) 확인하세요. |
| `verification` | 확인 방법 `method`와 기대 결과 `outcome`의 목록입니다. 도구 이름을 적을 때는 어떤 결과를 확인해야 하는지도 정하세요. |
| `defaults` | 추천하는 저장소 `target`과 브랜치 `base`입니다. 비워 둘 수 있습니다. 실제 제출 대상과 게시 권한은 작업마다 확인하세요. |

개발 예시에서는 모바일에서 키보드로 링크 세 개를 열 수 있는지 확인합니다. `assets/document-review.example.json`은 문서 원본이 그대로인지, 지적마다 근거 문단이 적혀 있는지 확인하는 예시입니다. 예시 파일을 복사해서 실제 작업에 맞게 고치세요.

<a id="채팅-요청-접수"></a>

## 채팅 요청 기록하기

사용자가 이번 작업의 제출 대상을 정했다면 `--target`과 `--base`를 함께 지정하세요. 아래의 `example/web`과 `main`은 입력 예시입니다. 이 명령은 원격에 게시하지 않습니다. `--chat`은 표준 입력에서 요청을 읽습니다.

```sh
printf '%s\n' '모바일에서 세 링크를 키보드로 열 수 있게 한다.' | \
  node "$SKILL_DIR/runtime/workrelay.cjs" intake --profile "$PRIVATE_DIR/dev/profile.json" --task mobile-links \
    --chat --target example/web --base main --record
```

출력 JSON에서 `source.type`, `destination`, `skillVersion`, `profile.id`, `profile.version`을 확인하세요. `--record`를 지정하면 `$PRIVATE_DIR/dev/records/mobile-links.intake.json`을 권한 `0600`으로 새로 만듭니다. 같은 이름의 파일이 있으면 덮어쓰지 않습니다. 요청에서 기록하는 값은 해시입니다. 처음 요청한 내용도 필요하다면 [원문을 비공개로 보관하고 복구하는 방법](../../skills/workrelay/references/execution.ko.md#request-recovery)을 참고하세요.

<a id="파일-요청-접수"></a>

## 파일에서 요청 읽기

요청 파일이 있는 곳과 결과를 올릴 저장소가 달라도 됩니다. 아래 예시에서는 문서 검토 프로필로 요청 파일을 읽습니다. `destination`을 지정하기 전에도 요청을 기록할 수 있습니다. 이 경우 실제 제출 대상은 선택 전 상태로 남고, 프로필의 추천값은 참고용으로만 표시됩니다.

```sh
printf '%s\n' '원본을 보존하고 문서 검토 보고서를 작성한다.' > request.txt
node "$SKILL_DIR/runtime/workrelay.cjs" intake --profile "$PRIVATE_DIR/docs/profile.json" \
  --task document-review --file request.txt
```

<a id="접수-후-제출-목적지-확정"></a>

## 나중에 제출 대상 정하기

제출 대상을 고르기 전에 요청부터 기록했다면 처음 만든 파일을 그대로 두세요. 이후 사용자가 저장소와 대상 브랜치를 직접 선택했을 때 아래 명령을 실행하세요. `show` 출력은 비공개로 보관하세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" destination show --intake "$INTAKE"
node "$SKILL_DIR/runtime/workrelay.cjs" destination confirm --intake "$INTAKE" --target "$TARGET" --base "$BASE"
node "$SKILL_DIR/runtime/workrelay.cjs" destination show --intake "$INTAKE"
```

`source`가 `unselected`에서 `confirmation`으로 바뀌고 `intakeSha256`은 그대로 유지됩니다. 처음 요청을 기록할 때 이미 대상을 정했다면 `source`는 `intake`이고 선택을 바꿀 수 없습니다. 나중에 선택을 확정하면 최초 요청 기록 옆에 확인한 내용을 비공개로 한 번만 저장합니다. 실제 대상을 정할 때는 사용자가 선택한 값을 사용하세요. 미리보기나 프로필 추천, Git 원격 주소만으로는 확정할 수 없습니다. WorkRelay는 PR을 열거나 이미 열린 PR을 확인할 때, 그리고 머지할 때도 사용자가 선택한 대상을 실제 PR과 대조합니다. 대상이 비어 있거나 확인할 수 없거나 일치하지 않으면 멈춥니다. 대상을 확정해도 원격 저장소에는 아무것도 쓰지 않습니다. 기존 PR을 조회하는 일, 브랜치나 PR을 올리는 일, 특정 PR과 HEAD의 머지를 승인하는 일은 각각 별도입니다. 구버전에서 중단 기록(예: `handoff_blocked`)을 남겼다면 그대로 보관하세요. 대상을 확정해도 중단 상태는 해제되지 않으므로 원인을 해결한 뒤 새 실행 ID로 다시 검증하세요.

<a id="제출-전-경계"></a>

## PR을 열기 전에 확인할 권한

`destination`은 이번 작업에서 사용자가 정한 저장소와 대상 브랜치이고, `suggestedDestination`은 프로필에 적어 둔 추천값입니다. 제출 대상을 입력해도 `publicationAuthority`는 `not_granted`로 표시됩니다. 실제로 올리기 전에 사용자가 승인한 게시 범위와 저장소 접근 권한을 따로 확인하세요. 대상이나 권한이 불분명하면 게시하지 마세요.

요청을 기록할 때 검증 방법과 기대 결과를 정합니다. 실제 검사는 작업을 진행한 뒤 별도로 실행하고 결과를 확인하세요. 검증한 변경을 제출할 때는 [PR 여는 방법](../pr-handoff/usage.ko.md)을 따르세요. 지금 지원하는 기능과 전체 개발 목표는 [PR 작업 흐름 설계](../pr-workflow/design.md)에서 확인할 수 있습니다.
