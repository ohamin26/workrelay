# Worktree Orchestrator

[English](overview.md) | [한국어](overview.ko.md)

Git worktree와 tmux 세션에서 사람의 확인을 거쳐 에이전트 작업을 수행하는 설정 기반 Shell/Ruby 오케스트레이션입니다.

## 구성

- `bin/orchestrator` — 공개 CLI 진입점.
- `orchestration/*.sh` — 명령 구현.
- `orchestration/lib/*` — 설정·정책·경로·세션 레지스트리 도우미.
- `templates/opencode/commands/*` — 범용 OpenCode 명령 템플릿.
- `examples/orchestration.config.yml` — 민감 정보가 제거된 예제 프로젝트 설정.

## OpenCode 연동

독립 패키지에서 재사용 가능한 사용자 수준 OpenCode 명령을 설치합니다.

```bash
orchestrator init-opencode --scope user --orchestrator-command /path/to/orchestrator/bin/orchestrator
```

각 작업공간에는 해당 작업공간의 `orchestration.config.yml`만 둡니다. 사용자 수준 명령은 현재 작업공간에서 설정을 찾아 독립 CLI에 명시적으로 전달합니다.

패키지에는 비공개 저장소 이름, 절대 작업공간 경로, 프롬프트, 로그, worktree 또는 검증 결과를 포함하지 않습니다.
