# 설치 확인과 문제 해결

[English](quickstart.md) | [한국어](quickstart.ko.md)

[WorkRelay 2.0.0 설치](npm.ko.md) · [업데이트](npm.ko.md#이전-npm-설치본-업그레이드) · [이전 버전](../README.ko.md#previous-versions)

## 설치 확인

**새 대화**에서 [첫 요청](../../README.ko.md#2-첫-요청-보내기)을 보내세요. Codex는 `$workrelay`, Claude Code는 `/workrelay`로 시작합니다. 요청 내용과 원본을 유지하라는 조건이 기록됐는지 확인하세요.

<details>
<summary>터미널에서 설치 경로 확인하기</summary>

설치한 도구에 맞춰 아래 명령 중 하나를 실행하세요. 두 곳에 설치했다면 각각 확인하세요.

```sh
# Codex
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/workrelay"
```

```sh
# Claude Code
SKILL_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/workrelay"
```

다음 명령으로 `SKILL.md`의 경로가 출력되면 스킬 파일이 설치된 상태입니다.

```sh
ls "$SKILL_DIR/SKILL.md"
```

</details>

<a id="로컬-node-설치-확인"></a>
<a id="node-실행-확인"></a>
<a id="nodejs로-workrelay-실행해-보기"></a>

<details>
<summary>모델을 호출하지 않고 WorkRelay 실행해 보기</summary>

위에서 `SKILL_DIR`을 설정한 터미널에서 실행하세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise --help &&
DEMO_DIR="$(mktemp -d)" &&
mkdir -m 700 "$DEMO_DIR/records" &&
cp "$SKILL_DIR/assets/document-review.example.json" "$DEMO_DIR/profile.json" &&
printf '%s\n' 'README 원본을 수정하지 말고 검토해 줘.' | \
  node "$SKILL_DIR/runtime/workrelay.cjs" intake \
    --profile "$DEMO_DIR/profile.json" --task readme-check --chat
```

도움말에 `run`, `resume`, `status`가, JSON에 `"task": "readme-check"`와 `"type": "chat"`이 나오면 정상입니다. 임시 폴더에서 요청을 미리 보기만 하며 작업을 저장하거나 GitHub에 접속하지 않습니다.

</details>

## 자주 발생하는 문제

| 증상 | 확인할 내용 |
|---|---|
| 채팅에서 스킬이 보이지 않음 | 앱과 터미널에서 `CODEX_HOME`이나 `CLAUDE_CONFIG_DIR`이 같은 폴더를 가리키는지 확인하고 새 대화를 여세요. |
| `npx: command not found` | npm이 포함된 Node.js 22 이상을 설치하고 새 터미널에서 `node --version`과 `npx --version`을 확인하세요. |
| 기존 파일이 달라 설치가 멈춤 | [기존 설치를 백업한 뒤 교체](npm.ko.md#이전-npm-설치본-업그레이드)하세요. |
| `runtime/workrelay.cjs`가 없음 | `scripts/intake.rb`가 있다면 [이전 버전](../README.ko.md#previous-versions)입니다. Node.js 명령을 쓰려면 [업데이트](npm.ko.md#이전-npm-설치본-업그레이드)하세요. |
| `flock.node`를 불러올 수 없음 | `node -p "process.platform + '/' + process.arch"`로 [지원 환경](npm.ko.md#호환성)인지 확인하세요. 직접 빌드했다면 운영체제와 CPU가 빌드 환경과 같아야 합니다. |
| 업데이트 후 기존 작업을 열 수 없음 | 기록을 수정하거나 삭제하지 말고 [기존 설치를 복원](npm.ko.md#이전-설치본으로-복귀하거나-작업-재개)하세요. |

[작업 요청](../portable-intake/usage.ko.md) · [작업 재개](../task-resume/usage.ko.md) · [도구 선택](../execution-routing/usage.ko.md) · [Claude Code 스킬 문서](https://code.claude.com/docs/en/skills#choose-where-skills-load)
