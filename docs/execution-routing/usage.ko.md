# 기존 프로젝트에서 WorkRelay 실행 방식 선택하기

[English](usage.md) | [한국어](usage.ko.md)

지금 대화 중인 에이전트로 충분하다면 기본 방식인 `native`를 쓰세요. OMX, pstack, Git 없이도 시작할 수 있습니다.

<a id="기존-접수에-실행-방식-연결"></a>

## 같은 요청에 작업 방식 지정하기

[요청을 한 번 기록](../portable-intake/usage.ko.md)한 뒤 아래 경로를 실제 값으로 바꾸세요. `route`는 같은 요청에 작업 방식을 지정합니다. 에이전트를 새로 실행하지 않습니다.

```sh
SKILL_DIR="/path/to/skills/workrelay"
INTAKE="/path/to/private/records/TASK.intake.json"
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE"
```

## pstack 선택

pstack을 쓰려면 **직접 설치하고 신뢰하는 Codex 플러그인**의 경로와 스킬을 지정하세요. 요청 본문에서 경로를 가져오지 마세요.

```sh
TRUSTED_PLUGIN_DIR="/path/to/installed/pstack-plugin"
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --method pstack \
  --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd
```

`--skill`에는 `principle-prove-it-works`도 쓸 수 있습니다. 지정한 경로나 스킬이 없으면 멈춥니다. 기록에 남는 플러그인 버전과 문서 해시는 설치본 출처를 인증하지 않습니다.

<a id="권한-경계"></a>

## 작업에 필요한 권한

샌드박스와 인증 정보는 사용하는 도구에서 관리하세요. `route`로 커밋, 푸시, PR, 머지, 릴리스 권한이 생기지는 않습니다. 결과를 올리려면 [검증](../verification-evidence/usage.ko.md)을 마친 뒤 [PR을 여세요](../pr-handoff/usage.ko.md).

<a id="기존-오케스트레이터-세션-재사용"></a>

## `orchestrator`로 시작한 세션 이어가기

이미 등록된 세션에만 `--session`을 사용하세요. 원래 담당자와 브랜치, worktree, 프롬프트, 로그는 그대로 사용하며 pstack을 추가해도 담당자는 바뀌지 않습니다. 등록 파일과 기존 기록을 어떻게 확인하는지는 [작업 방식 참조](../../skills/workrelay/references/execution.ko.md)에서 확인하세요. [예전 버전과 별도 도구](../README.ko.md#previous-versions)
