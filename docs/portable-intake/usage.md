# 범용 작업 접수와 프로필

`workrelay` 스킬은 요청 출처와 결과를 제출할 목적지를 분리한다. 이번 단계의 `intake.rb`는 프로필과 요청을 확인하고 접수 정보를 출력한다. Git 저장소가 아닌 폴더에서도 실행할 수 있다. **PR 생성, 원격 접근, 작업 수행과 검증은 이 명령의 기능이 아니다.**

## 프로필 준비

스킬 디렉터리 경로를 `SKILL_DIR`로 지정한다. 다음 예는 Ruby가 필요하며, 현재 폴더가 Git 저장소일 필요는 없다. `/path/to/skills/workrelay`는 받은 스킬 폴더의 실제 경로로 바꾼다.

```sh
SKILL_DIR="/path/to/skills/workrelay"
PRIVATE_DIR="$(mktemp -d)"
mkdir -p "$PRIVATE_DIR/dev/records" "$PRIVATE_DIR/docs/records"
cp "$SKILL_DIR/assets/development.example.json" "$PRIVATE_DIR/dev/profile.json"
cp "$SKILL_DIR/assets/document-review.example.json" "$PRIVATE_DIR/docs/profile.json"
cd "$PRIVATE_DIR"
```

`workspace.path`와 `recordsDir`은 프로필 파일 기준 상대 경로 또는 절대 경로다. 두 디렉터리 모두 실행 전에 있어야 하며 예시의 `.`과 `records`는 각각 해당 프로필 폴더와 그 아래 기록 폴더를 가리킨다. `--record` 사용 시 기록 디렉터리는 현재 사용자 소유여야 하며 그룹·다른 사용자에게 쓰기 권한이 없어야 한다. `workspace.mode`는 `current`, `directory`, `worktree` 중 하나로 계획을 기록하며 이 명령이 폴더나 worktree를 생성하지는 않는다. 요청 원문이나 비밀값은 공개 저장소에 넣지 않는다.

| 항목 | 의미 |
|---|---|
| `schemaVersion`, `id`, `version` | 프로필 형식과 사용자가 관리하는 프로필 식별자·버전 |
| `sources` | 이 프로필에서 사용할 요청 출처 `chat`, `file` |
| `workspace`, `recordsDir` | 작업 공간과 접수 기록 디렉터리 |
| `roles` | 수행자 `implementer`와 검증자 `verifier`의 설명. 에이전트를 실행하지 않는다. |
| `implementationMethod` | 선택 사항. 기본값 `native` 또는 `pstack`. 실제 경로와 담당자는 [구현 연결](../execution-routing/usage.md) 단계에서 확인한다. |
| `verification` | `method`와 관찰할 `outcome`의 목록. 도구명만이 아니라 결과를 정의한다. |
| `defaults` | 선택 사항인 `target`, `base` 추천값. 제출 선택이나 권한이 아니다. |

개발 예시의 검증 결과는 모바일에서 세 링크를 키보드로 열 수 있는지다. `assets/document-review.example.json`은 원본 보존과 지적별 근거 문단을 검증 결과로 설정한다. 예시는 자신의 실제 환경에 맞춰 복사·수정한다.

## 채팅 요청 접수

사용자가 이번 작업에서 제출 대상을 선택한 경우 `--target`과 `--base`를 함께 지정한다. 이 예의 `example/web`과 `main`은 형식 예시이며 실제 게시를 수행하지 않는다. `--chat`은 표준 입력을 읽는다.

```sh
printf '%s\n' '모바일에서 세 링크를 키보드로 열 수 있게 한다.' | \
  ruby "$SKILL_DIR/scripts/intake.rb" --profile "$PRIVATE_DIR/dev/profile.json" --task mobile-links \
    --chat --target example/web --base main --record
```

출력 JSON에서 `source.type`, `destination`, `skillVersion`, `profile.id`, `profile.version`을 확인한다. `--record`를 지정하면 `$PRIVATE_DIR/dev/records/mobile-links.intake.json`을 권한 `0600`으로 새로 만든다. 동일 이름의 기록은 덮어쓰지 않는다. 명령은 요청 원문 대신 요청의 해시를 기록하므로, 원문이 필요한 경우 사용자가 별도로 안전하게 보관한다.

## 파일 요청 접수

요청 파일과 결과 제출 저장소는 서로 다를 수 있다. 아래는 별도 문서 검토 프로필로 요청 파일을 읽는 예다. `destination`을 지정하지 않아도 접수 정보는 만들 수 있지만, 프로필의 추천값은 제출 선택으로 바뀌지 않는다.

```sh
printf '%s\n' '원본을 보존하고 문서 검토 보고서를 작성한다.' > request.txt
ruby "$SKILL_DIR/scripts/intake.rb" --profile "$PRIVATE_DIR/docs/profile.json" \
  --task document-review --file request.txt
```

초안을 저장한 뒤 목적지가 정해지면 같은 작업 ID에 `--target`과 `--base`를 넣고 `--record` 없이 결과를 확인한다. 최초 접수 기록은 바뀌지 않는다. 선택 결과를 최초 기록에 남기려면 목적지가 정해질 때까지 미리보기로 진행한 뒤 한 번만 저장한다.

## 제출 전 경계

`destination`은 이번 요청에서 명시한 저장소와 base이고, `suggestedDestination`은 프로필의 추천값이다. 입력한 목적지가 있어도 출력의 `publicationAuthority`는 `not_granted`다. 프로필이나 선택된 목적지만으로 게시 권한을 추정하지 않는다. 실제 제출 전에는 요청의 게시 범위와 저장소 접근권을 별도로 확인한다. 목적지 또는 접근권이 불분명하면 게시하지 않는다.

이 명령은 검증 방법과 관찰 결과를 **설정**할 뿐 실행하거나 통과를 보증하지 않는다. 검증된 변경의 PR 제출은 별도 [인계 명령](../pr-handoff/usage.md)으로 진행한다. 현재 동작과 전체 목표의 차이는 [범용 PR 오케스트레이션 설계](../pr-workflow/design.md)를 참고한다.

## 선택: Codex 스킬 디렉터리에 복사

스킬을 Codex에서 발견하도록 하려면 받은 스킬 폴더를 별도로 복사할 수 있다. 아래는 `CODEX_HOME`이 설정돼 있으면 그곳을, 아니면 `~/.codex`를 사용한다. 같은 이름이 이미 있으면 덮어쓰지 않고 중단한다. 실제 설치는 사용자가 선택해서 실행한다. 프로필과 기록은 복사하지 않는다.

```sh
DEST="${CODEX_HOME:-$HOME/.codex}/skills/workrelay"
mkdir -p "$(dirname "$DEST")"
if mkdir "$DEST"; then
  cp -R "$SKILL_DIR/." "$DEST/"
else
  printf '%s\n' "이미 존재하거나 생성할 수 없습니다: $DEST" >&2
fi
```

복사가 중간에 실패했다면 대상 내용을 확인한 뒤 직접 정리한다. 기존 스킬이나 프로필을 자동으로 교체하지 않는다.
