# 설치 확인과 문제 해결

[English](quickstart.md) | [한국어](quickstart.ko.md)

먼저 [README의 한 줄 설치](../../README.ko.md#1-설치)를 실행하세요. 같은 스킬을 Codex와 Claude Code에서 사용할 수 있습니다. OMX와 pstack은 선택 사항이며 설치에 필요하지 않습니다.

## 설치 확인

선택한 호스트에서 **새 대화**를 열고 [README의 첫 요청 예시](../../README.ko.md#2-첫-요청-보내기)를 실행해 보세요.

| 호스트 | 터미널에서 설치 파일 확인 | 새 대화에서 호출 |
|---|---|---|
| Codex | `ls ~/.codex/skills/workrelay/SKILL.md` | `$workrelay` 뒤에 요청 |
| Claude Code | `ls ~/.claude/skills/workrelay/SKILL.md` | `/workrelay` 뒤에 요청 |

표의 경로는 기본값이며 사용자 지정 설정은 다른 경로를 쓸 수 있습니다. 파일은 설치 여부를, 새 대화는 호스트에서 스킬을 사용할 수 있는지 확인합니다. 비공개 프로필과 기록은 스킬 폴더 밖에 두세요.

## 자주 발생하는 문제

| 증상 | 해결 방법 |
|---|---|
| `npx: command not found` | npm/npx가 포함된 Node.js 22 이상을 설치하고 새 터미널에서 `node --version`, `npx --version`을 확인하세요. |
| 다른 설치본이 이미 존재한다는 메시지 | 강제로 덮어쓰지 마세요. 정식 npm 설치본은 [백업을 보존하는 업그레이드 절차](npm.ko.md#이전-npm-설치본-업그레이드)를, GitHub CLI 베타는 [베타 교체 절차](npm.ko.md#재설치하거나-github-베타-교체)를 따르세요. |
| 설치했지만 호스트에서 보이지 않음 | 설치한 호스트를 열었는지, 사용자 지정 경로가 올바른지 확인한 뒤 새 대화를 시작하세요. |
| 접수 중 `ruby: command not found` | Ruby를 설치하고 호스트 환경에서 `ruby --version`을 확인하세요. 로컬 접수에는 GitHub 로그인이 필요하지 않습니다. |

## 개발용 설치에서 실행기를 찾지 못하는 경우

설치 경로에 `runtime/workrelay.cjs`가 있다면 [전환 후보](npm.ko.md)를 사용 중입니다. 해당 홈에서 `node "$SKILL_DIR/runtime/workrelay.cjs" supervise --help`로 확인하세요. 두 호스트에서 같은 작업을 이어간다면 빌드와 기록 형식이 일치하는지 먼저 확인하세요. 다른 버전이 쓴 기록에서 재개가 거부되면 기록을 보존하고 해당 작업을 만든 설치본에서 확인하세요.

## 공통 동작과 권한 경계

- 같은 스킬로 접수·검증 기록·PR 인계를 합니다. 실제 인계에는 Git, 인증된 `gh`, 목적지 저장소 접근 권한이 필요합니다. 설치가 작업물 게시 권한을 주지는 않습니다.
- [worktree 실행기와 pstack 연결](../execution-routing/usage.ko.md)은 선택 사항입니다. pstack 경로는 Codex용이며 Claude Code pstack 플러그인 호환을 보장하지 않습니다.
- 버전을 바꾸기 전에 진행 중인 작업을 멈추고 기록을 보존하세요. 일반 사용자는 [백업·업그레이드·복구 안내](npm.ko.md#이전-npm-설치본-업그레이드)를 따르세요. 유지보수자는 [릴리스 안내](../self-hosting/rollout.ko.md)([English](../self-hosting/rollout.md))를 참고하세요.

공식 참고: [Claude Code 스킬 위치와 호출](https://code.claude.com/docs/en/skills#choose-where-skills-load)
