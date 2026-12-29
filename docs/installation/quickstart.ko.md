# 설치 확인과 문제 해결

[English](quickstart.md) | [한국어](quickstart.ko.md)

이 문서는 WorkRelay 2.0.0 기준입니다. 아직 설치하지 않았다면 [npm 설치 안내](npm.ko.md)를 참고하세요.

## 설치 확인

사용 중인 도구에 맞춰 아래 명령 중 하나로 `SKILL_DIR`을 설정하세요. 두 도구에 모두 설치했다면 한쪽을 확인한 뒤 다른 쪽도 같은 순서로 확인하세요.

```sh
# Codex
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/workrelay"
```

```sh
# Claude Code
SKILL_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/workrelay"
```

이제 아래 명령으로 스킬 파일이 있는지 확인하세요.

```sh
ls "$SKILL_DIR/SKILL.md"
```

파일 경로가 출력되면 해당 도구에서 **새 대화**를 열고 [첫 요청 예시](../../README.ko.md#2-첫-요청-보내기)를 입력하세요. Codex에서는 `$workrelay`, Claude Code에서는 `/workrelay`로 시작합니다. 응답을 읽고 요청 내용과 원본을 수정하지 말라는 조건이 제대로 반영됐는지 확인하세요.

<a id="로컬-node-설치-확인"></a>

<a id="node-실행-확인"></a>

## Node.js로 WorkRelay 실행해 보기

같은 터미널에서 아래 명령을 실행하세요. npm에서 `workrelay@1.2.0`을 설치했다면 [해당 버전의 안내](https://github.com/ohamin26/workrelay/blob/v1.2.0/docs/installation/quickstart.ko.md)를 따르세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise --help &&
DEMO_DIR="$(mktemp -d)" &&
mkdir -m 700 "$DEMO_DIR/records" &&
cp "$SKILL_DIR/assets/document-review.example.json" "$DEMO_DIR/profile.json" &&
printf '%s\n' 'README 원본을 수정하지 말고 검토해 줘.' | \
  node "$SKILL_DIR/runtime/workrelay.cjs" intake \
    --profile "$DEMO_DIR/profile.json" --task readme-check --chat
```

`supervise` 도움말에 `run`, `resume`, `status`가 표시되고, 이어서 JSON에 `"task": "readme-check"`와 `"type": "chat"`이 나오면 됩니다. 이 명령으로 실제 작업을 시작하기 전에 요청 내용을 미리 볼 수 있습니다. `--record`를 생략했으므로 작업 기록은 남지 않습니다. 모델을 호출하거나 GitHub에 접속하지도 않습니다.

## 자주 발생하는 문제

| 증상 | 확인할 내용 |
|---|---|
| `npx: command not found` | npm이 포함된 Node.js 22 이상을 설치하고 새 터미널에서 `node --version`, `npx --version`을 실행하세요. |
| 기존 파일이 달라 설치가 멈춤 | [백업 후 교체하는 방법](npm.ko.md#이전-npm-설치본-업그레이드)을 확인하세요. [GitHub 베타 버전](npm.ko.md#재설치하거나-github-베타-교체)도 먼저 백업하세요. |
| 설치했는데 채팅에서 스킬이 보이지 않음 | 터미널과 앱에서 `CODEX_HOME`이나 `CLAUDE_CONFIG_DIR`이 같은 폴더를 가리키는지 확인하고 새 대화를 시작하세요. |
| `ruby: command not found` | WorkRelay 1.2.0은 Ruby로 실행됩니다. 앱에서도 `ruby --version`이 실행되는지 확인하세요. |
| `runtime/workrelay.cjs`가 없음 | `scripts/intake.rb`가 있다면 Ruby 버전입니다. Node.js로 실행하려면 [2.0.0으로 업데이트](npm.ko.md#이전-npm-설치본-업그레이드)하세요. |
| `flock.node`를 불러올 수 없음 | `node -p "process.platform + '/' + process.arch"`로 운영체제와 CPU가 npm 패키지의 지원 대상인지 확인하세요. 직접 빌드했다면 빌드할 때와 같은 운영체제와 CPU 아키텍처에서 사용하세요. |
| 업데이트 후 예전 작업을 열 수 없음 | 기록을 고치거나 지우지 말고 [이전 설치본을 복원](npm.ko.md#이전-설치본으로-복귀하거나-작업-재개)하세요. |

[채팅이나 파일로 요청하기](../portable-intake/usage.ko.md) · [중단한 작업 이어가기](../task-resume/usage.ko.md) · [기존 `orchestrator` 세션에 연결하거나 pstack 사용하기](../execution-routing/usage.ko.md) · [Claude Code 스킬 공식 문서](https://code.claude.com/docs/en/skills#choose-where-skills-load)
