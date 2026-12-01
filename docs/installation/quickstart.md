# 설치 확인과 문제 해결

처음이라면 [README의 설치 한 줄과 첫 요청](../../README.md#1-내-환경에-설치)부터 따라 하세요. 두 환경에 설치되는 것은 같은 `skills/workrelay`입니다. 별도 플러그인이나 npm 패키지, OMX, pstack을 설치할 필요는 없습니다.

아래 설치 목록은 GitHub CLI로 설치한 베타 기준입니다. npm으로 만든 로컬 후보의 세 가지 옵션과 재설치 판정은 [npm 설치기 가이드](npm.md)를 따르세요.

## 제대로 설치됐나요?

| 환경 | 터미널에서 설치 목록 확인 | 새 대화에서 호출 |
|---|---|---|
| Codex | `gh skill list --agent codex --scope user` | `$workrelay` 뒤에 요청 |
| Claude Code | `gh skill list --agent claude-code --scope user` | `/workrelay` 뒤에 요청 |

목록에 `workrelay`와 선택한 버전이 표시되는지 확인하세요. 목록은 **설치** 확인이고, **사용** 확인은 새 대화에서 첫 요청을 보내는 것입니다. 프로필이 없으면 작업 폴더, 비공개 기록 위치, 확인할 결과를 에이전트와 정하세요. 개인 프로필이나 요청 기록은 설치 폴더에 넣지 않습니다.

## 설치나 호출이 안 될 때

| 증상 | 다음 행동 |
|---|---|
| `gh`가 없거나 `unknown command "skill"` | [GitHub CLI](https://cli.github.com/)를 설치·업데이트하고 `gh skill install --help`를 확인하세요. 이 기능은 GitHub CLI의 프리뷰입니다. |
| GitHub 인증 또는 API 사용 한도 오류 | `gh auth status`로 확인하고 필요하면 `gh auth login` 후 다시 시도하세요. 다운로드 도중 멈췄다면 아래의 기존 설치 확인부터 하세요. |
| 이미 설치됐다고 나오거나 설치 도중 끊김 | `--force`로 덮어쓰지 마세요. 목록과 실제 설치 폴더(`SKILL.md`, `VERSION`, `scripts/intake.rb` 등)를 확인하세요. 정상 설치는 그대로 사용하고, 불완전한 설치는 해당 폴더만 스킬 검색 경로 밖에 별도로 보관한 뒤 다시 설치하세요. |
| 목록에는 있지만 채팅에서 보이지 않음 | 올바른 도구에서 **새 대화**를 열었는지 확인하세요. 기본 사용자 경로는 Codex의 `~/.codex/skills/workrelay`와 Claude Code의 `~/.claude/skills/workrelay`입니다. 사용자 지정 설정 경로에서는 [gh의 `--dir`](https://cli.github.com/manual/gh_skill_install)로 호스트가 실제 읽는 **상위 `skills` 폴더**를 지정하세요(`--agent`·`--scope` 대신). |
| 접수 단계에서 `ruby: command not found` | 호스트가 사용하는 터미널에 Ruby를 설치하고 `ruby --version`을 확인하세요. 로컬 접수에는 GitHub 로그인이나 저장소가 필요하지 않습니다. |

## 어디까지 공통인가요?

- 기본 에이전트 경로의 접수·검증 기록·PR 인계에는 같은 스킬을 씁니다. 실제 PR 인계에는 Git, 인증된 `gh`, 해당 저장소 권한이 필요합니다. 설치 자체는 원격 게시 동의가 아닙니다.
- [기존 worktree 실행기와 pstack 연결](../execution-routing/usage.md)은 선택 사항입니다. 현재 pstack 연결은 **Codex용 포트**를 대상으로 하며, Claude Code용 pstack 플러그인과의 연동을 뜻하지 않습니다.
- 버전을 바꿀 때는 진행 중인 작업을 멈추고 기록을 보존하세요. [수동 설치·버전 교체·복귀](../self-hosting/stable/release.md)는 운영자용입니다. 처음 쓰는 사람에게 SHA 대조나 수동 복사를 요구하지 않습니다.

공식 참고: [GitHub CLI의 스킬 설치](https://cli.github.com/manual/gh_skill_install) · [Claude Code의 스킬 위치와 호출](https://code.claude.com/docs/en/skills#choose-where-skills-load)
