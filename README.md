# WorkRelay

작업마다 독립된 Git worktree와 tmux 세션을 준비하고, 요청·검증 결과를 기록하는 실행기입니다. 이 기준선에서는 환경 준비와 검증을 제공하며 **커밋·푸시·PR 생성·머지는 자동으로 수행하지 않습니다.** 검증된 PR까지 인계하는 범용 스킬은 [설계안](docs/pr-workflow/design.md)에서 다룹니다.

## 기준선 검증

저장소 루트에서 두 테스트 묶음을 실행합니다. 기존 패키지 이름(`worktree-orchestrator`)과 CLI 이름(`orchestrator`)은 호환성을 위해 유지합니다.

```sh
npm run test:orchestrator
npm run test:orchestration-config
```

[현재 실행기 사용법](docs/worktree-runner/usage.md) · [예시 설정](examples/orchestration.config.yml) · [프로젝트 문서](docs/README.md)
