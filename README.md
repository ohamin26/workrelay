# WorkRelay

작업마다 독립된 Git worktree와 tmux 세션을 준비하고, 요청·검증 결과를 기록하는 실행기입니다. 실행 중 끊긴 작업은 [작업 재개](docs/task-resume/usage.md) 명령으로 기존 worktree와 GitHub PR을 다시 찾을 수 있습니다. 조회가 기본이며, 명시적으로 요청한 경우에만 검증·푸시한 기존 브랜치의 PR을 엽니다. 커밋·푸시·머지는 이 명령이 수행하지 않습니다. [전체 설계](docs/pr-workflow/design.md)는 별도입니다.

## 범용 스킬로 시작하기

[WorkRelay 스킬](skills/workrelay/SKILL.md)은 Git 저장소 밖의 채팅·파일 요청도 받습니다. 사용자 프로필에서 작업 공간·역할·검증할 결과·기록 위치를 정하고, 작업마다 PR을 낼 저장소와 대상 브랜치를 별도로 선택합니다. 접수만으로 게시 권한이 생기지는 않습니다. [설치와 첫 접수 예시](docs/portable-intake/usage.md)

[구현 방식 선택](docs/execution-routing/usage.md): 기본 에이전트가 직접 작업하거나 같은 담당자가 설치된 pstack 스킬을 사용합니다. 기존 실행기 세션을 선택하면 해당 worktree·프롬프트·로그를 재사용하며, 두 번째 구현 세션을 시작하지 않습니다.

[검증 근거 기록](docs/verification-evidence/usage.md): 원하는 동작과 바뀌면 안 되는 범위를 먼저 고정하고, 조건별 통과·실패·미확인과 근거를 연결합니다. 필수 조건이 미확인이거나 실패하면 검증 완료로 기록할 수 없습니다.

[검증된 PR 인계](docs/pr-handoff/usage.md): 이슈 없이 시작한 작업도 접수·검증 기록을 사용해 같은 커밋의 열린 PR을 찾거나 제출할 수 있습니다. 푸시만으로 완료 처리하지 않으며, 일반 작업은 PR URL을 확인하면 머지 없이 끝납니다.

[승인한 PR만 머지하기](docs/verified-merge/usage.md): 제출과 별개로 승인한 PR URL·커밋이 일치할 때만 squash merge하고, 원격 병합 결과를 다시 확인합니다.

릴리스 태그를 고정해 설치하거나 기존 스킬을 교체·복귀하려면 [버전별 설치 가이드](docs/self-hosting/stable/release.md)를 따른다.

## 기준선 검증

저장소 루트에서 두 테스트 묶음을 실행합니다. 기존 패키지 이름(`worktree-orchestrator`)과 CLI 이름(`orchestrator`)은 호환성을 위해 유지합니다.

```sh
npm run test:orchestrator
npm run test:orchestration-config
```

[현재 실행기 사용법](docs/worktree-runner/usage.md) · [예시 설정](examples/orchestration.config.yml) · [프로젝트 문서](docs/README.md)
