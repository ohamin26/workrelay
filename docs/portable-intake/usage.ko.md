<a id="범용-작업-접수와-프로필"></a>

# 프로필을 준비하고 요청 기록하기

[English](usage.md) | [한국어](usage.ko.md)

`intake`로 채팅이나 파일의 요청을 기록하세요. Git 저장소 없이도 쓸 수 있습니다. 이 단계에서는 작업이나 검증을 시작하지 않습니다.

## 프로필 준비

[설치 안내](../../README.ko.md#1-설치)에 따라 WorkRelay를 설치하세요. 아래 예시에서 `SKILL_DIR`을 실제 스킬 폴더로 바꾸고, 만든 프로필의 작업 폴더와 검증 방법을 실제 환경에 맞게 수정하세요.

```sh
SKILL_DIR="/path/to/skills/workrelay"
PRIVATE_DIR="$(mktemp -d)"
mkdir -p "$PRIVATE_DIR/dev/records" "$PRIVATE_DIR/docs/records"
cp "$SKILL_DIR/assets/development.example.json" "$PRIVATE_DIR/dev/profile.json"
cp "$SKILL_DIR/assets/document-review.example.json" "$PRIVATE_DIR/docs/profile.json"
cd "$PRIVATE_DIR"
```

`workspace.path`와 `recordsDir`은 프로필 파일을 기준으로 한 상대 경로나 절대 경로입니다. 두 폴더를 미리 만드세요. `--record`로 저장하려면 기록 폴더를 현재 사용자가 소유해야 하고, 그룹이나 다른 사용자에게 쓰기 권한이 없어야 합니다.

<a id="채팅-요청-접수"></a>

## 채팅 요청 기록하기

사용자가 제출할 저장소와 브랜치를 정했다면 `--target`과 `--base`를 함께 넘기세요.

```sh
printf '%s\n' '모바일에서 세 링크를 키보드로 열 수 있게 한다.' | \
  node "$SKILL_DIR/runtime/workrelay.cjs" intake --profile "$PRIVATE_DIR/dev/profile.json" --task mobile-links \
    --chat --target example/web --base main --record
```

`--record`를 쓰면 요청 해시가 든 `$PRIVATE_DIR/dev/records/mobile-links.intake.json`이 생성됩니다. 기존 요청 기록은 덮어쓰지 않습니다. 원문이 필요하면 [별도로 비공개 보관](../../skills/workrelay/references/execution.ko.md#request-recovery)하세요.

<a id="파일-요청-접수"></a>

## 파일에서 요청 읽기

파일에서 요청을 읽으려면 `--file`을 쓰세요. 제출 대상을 아직 정하지 않은 예입니다.

```sh
printf '%s\n' '원본을 보존하고 문서 검토 보고서를 작성한다.' > request.txt
node "$SKILL_DIR/runtime/workrelay.cjs" intake --profile "$PRIVATE_DIR/docs/profile.json" \
  --task document-review --file request.txt
```

<a id="접수-후-제출-목적지-확정"></a>

## 나중에 제출 대상 정하기

처음 기록을 보존하세요. 아래 명령에서 `INTAKE`는 원래 요청 기록, `TARGET`과 `BASE`는 사용자가 직접 선택한 값입니다. 조회 결과는 비공개로 보관하세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" destination show --intake "$INTAKE"
node "$SKILL_DIR/runtime/workrelay.cjs" destination confirm --intake "$INTAKE" --target "$TARGET" --base "$BASE"
node "$SKILL_DIR/runtime/workrelay.cjs" destination show --intake "$INTAKE"
```

이미 확정한 대상은 바꿀 수 없습니다. 구버전에서 `handoff_blocked` 같은 중단 기록이 남았다면 대상을 지정해도 중단 상태는 해제되지 않습니다. 원인을 해결한 뒤 새 실행 ID로 다시 검증하세요.

<a id="제출-전-경계"></a>

## PR을 열기 전에 확인할 권한

프로필의 추천값과 Git 원격 주소는 참고용입니다. 실제 대상은 `destination`에서 확인하세요. 대상을 정하는 것과 푸시, PR 게시, 머지 승인은 각각 별도입니다. 사용자가 게시를 요청했고 저장소에 접근할 수 있는 경우에만 [검증한 커밋으로 PR을 여세요](../pr-handoff/usage.ko.md).

<details>
<summary>프로필 필드와 기록 값 자세히 보기</summary>

- `sources`는 `chat`과 `file` 중에 고릅니다. `workspace.mode`는 `current`, `directory`, `worktree` 중에 고릅니다.
- `roles`에는 담당자를 설명하고, `verification`에는 `method`와 확인할 `outcome`을 적습니다.
- `implementationMethod`의 기본값은 `native`이며 `pstack`도 선택할 수 있습니다. [작업 방식 지정하기](../execution-routing/usage.ko.md)
- 출력에는 요청 출처인 `source.type`, 스킬 버전인 `skillVersion`, 프로필 ID와 버전인 `profile.id`, `profile.version`이 들어 있습니다. 요청 파일 권한은 `0600`입니다.
- `defaults`는 `suggestedDestination`에 표시됩니다. 대상을 나중에 확정하면 `source`가 `unselected`에서 `confirmation`으로 바뀌고 `intakeSha256`은 유지됩니다. 처음에 정했다면 `source`는 `intake`입니다. 대상을 고른 뒤에도 `publicationAuthority`는 `not_granted`입니다.

</details>
