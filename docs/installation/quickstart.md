# 설치 확인과 문제 해결

먼저 [README의 설치 한 줄](../../README.md#1-내-환경에-설치)을 실행하세요. Codex와 Claude Code에는 같은 스킬이 설치됩니다. OMX나 pstack은 필요하지 않습니다.

## 제대로 설치됐나요?

설치가 끝나면 선택한 도구에서 **새 대화**를 열고 [README의 첫 요청](../../README.md#2-첫-작업-요청)을 보내세요.

| 환경 | 터미널에서 설치 파일 확인 | 새 대화에서 호출 |
|---|---|---|
| Codex | `ls "${CODEX_HOME:-$HOME/.codex}/skills/workrelay/SKILL.md"` | `$workrelay` 뒤에 요청 |
| Claude Code | `ls "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/workrelay/SKILL.md"` | `/workrelay` 뒤에 요청 |

파일이 있다는 것은 설치 확인이고, 새 대화에서 요청을 접수하는 것이 사용 확인입니다. 개인 프로필과 작업 기록은 설치 폴더 밖에 보관하세요.

## 설치나 호출이 안 될 때

| 증상 | 다음 행동 |
|---|---|
| `npx: command not found` | npm이 포함된 Node.js 22 이상을 설치한 뒤 새 터미널에서 `node --version`과 `npx --version`을 확인하세요. |
| 기존 설치가 다르다는 메시지 | 강제로 덮어쓰지 마세요. GitHub CLI로 설치한 베타나 수정본이 있다면 [교체 절차](npm.md#재설치와-베타에서-교체)를 따르세요. |
| 설치 파일은 있지만 스킬이 보이지 않음 | 설치할 때 선택한 도구와 지금 열어 둔 도구가 같은지 확인하세요. 사용자 지정 설정 경로를 쓴다면 호스트와 터미널이 같은 경로를 쓰는지 확인하고 새 대화를 여세요. |
| 접수 단계에서 `ruby: command not found` | Ruby를 설치하고 호스트가 쓰는 터미널에서 `ruby --version`을 확인하세요. 로컬 접수에는 GitHub 로그인이 필요하지 않습니다. |

## 어디까지 공통인가요?

- 기본 에이전트 경로의 접수·검증 기록·PR 인계에는 같은 스킬을 씁니다. 실제 PR 인계에는 Git, 인증된 `gh`, 해당 저장소 권한이 필요합니다. 설치 자체는 원격 게시 동의가 아닙니다.
- [기존 worktree 실행기와 pstack 연결](../execution-routing/usage.md)은 선택 사항입니다. 현재 pstack 연결은 **Codex용 포트**를 대상으로 하며, Claude Code용 pstack 플러그인과의 연동을 뜻하지 않습니다.
- 버전을 바꿀 때는 진행 중인 작업을 멈추고 기록을 보존하세요. [수동 설치·버전 교체·복귀](../self-hosting/stable/release.md)는 운영자용입니다. 처음 쓰는 사람에게 SHA 대조나 수동 복사를 요구하지 않습니다.

공식 참고: [Claude Code의 스킬 위치와 호출](https://code.claude.com/docs/en/skills#choose-where-skills-load)
