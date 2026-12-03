# Orchestrator 사용법

[English](usage.md) | [한국어](usage.ko.md)

```bash
orchestrator orchestrate <repo> <task-slug> --request "<request>"
orchestrator validate-session <repo> <task-slug>
orchestrator cleanup-session <repo> <task-slug>
orchestrator status
orchestrator resume-session --target OWNER/REPO <repo> <task-slug>
```

Codex를 쓰는 작업 공간은 설정에 `agents.default: codex`와 `agents.allowAutoStart: [codex]`를 지정합니다. `orchestrate`는 worktree와 tmux 세션을 준비하며, `--start-agent`를 추가해야 해당 worktree에서 Codex를 실제로 시작합니다. 생성 프롬프트의 agent 필드는 선택 CLI를 나타낼 뿐, 모델이나 실행 성공을 보장하지 않습니다. Codex 어댑터는 로컬 Codex 모델과 권한 설정을 사용합니다. 기존 세션은 원래 에이전트를 유지하며 검증·정리 시 기록된 에이전트를 `--agent`로 지정합니다.

배포 예제는 `feature-resume-session` 같은 유형이 있는 작업 슬러그를 사용합니다. 예시와 전환 방법은 [브랜치 이름 안내](../github-project/branch-naming.ko.md)를 참고하세요.

대상 프로젝트의 `orchestration.config.yml`에 등록한 저장소 ID를 사용합니다. 생성 파일은 설정한 작업 공간 루트 아래에 둡니다: worktree, 프롬프트, 로그, 문서 및 세션 기록입니다.

기존 브랜치와 PR을 복구하려면 [resume-session 사용법](../task-resume/usage.ko.md)을 보세요. GitHub 변경에는 명시적 게시 옵션이 필요합니다. 이 명령은 커밋·푸시·머지를 하지 않습니다.

정리는 세션 메타데이터로 소유 관계를 확인하고 해당 세션에 속한다고 기록된 산출물만 삭제합니다. 통합·커밋·머지·배포·최종 완료 판단은 계속 사람이 통제합니다.
