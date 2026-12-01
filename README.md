# WorkRelay

Codex와 Claude Code에서 쓰는 **요청 → 검증 → PR** 스킬입니다. 작업을 시작할 때 “무엇이 되면 끝인가”를 정하고, 검증한 커밋의 PR을 인계합니다. GitHub 이슈나 전용 보드 없이 문서 한 개로도 시작할 수 있습니다.

## 1. 내 환경에 설치

**현재 공개 버전은 GitHub 베타입니다.** Codex·Claude Code·둘 다를 한 번에 선택하는 [npm 설치기](docs/installation/npm.md)는 아직 레지스트리에 게시하지 않았습니다.

[GitHub CLI](https://cli.github.com/)(`gh skill install` 지원)와 Ruby가 필요합니다. **터미널**에서 사용하는 환경의 한 줄만 실행하세요. 두 환경 모두 쓰면 두 줄을 각각 실행합니다. 아래 명령은 [공개 베타](https://github.com/ohamin26/workrelay/releases/tag/v1.0.0-beta.1)를 사용자 계정에 설치하므로 프로젝트마다 반복할 필요가 없습니다.

**Codex**
```sh
gh skill install ohamin26/workrelay workrelay --pin v1.0.0-beta.1 --agent codex --scope user
```

**Claude Code**
```sh
gh skill install ohamin26/workrelay workrelay --pin v1.0.0-beta.1 --agent claude-code --scope user
```

## 2. 첫 작업 요청

README가 있는 프로젝트에서 새 대화를 열고, 해당 줄을 **채팅창**에 입력하세요.

**Codex**
```text
$workrelay 이 README의 설치 설명을 검토하고 싶어. 원본을 바꾸지 말고, 빠진 단계마다 근거 문단을 붙이는 걸 통과 기준으로 잡아줘. 지금은 접수만 하고 게시하지 마.
```

**Claude Code**
```text
/workrelay 이 README의 설치 설명을 검토하고 싶어. 원본을 바꾸지 말고, 빠진 단계마다 근거 문단을 붙이는 걸 통과 기준으로 잡아줘. 지금은 접수만 하고 게시하지 마.
```

첫 요청에서는 작업할 폴더와 검증 기준을 확인하면 됩니다. 이 단계에서 커밋이나 PR은 생기지 않습니다. 전체 작업을 진행할 때는 제출할 저장소와 대상 브랜치를 따로 지정합니다. PR 인계와 머지 승인은 별개입니다.

[설치 확인·문제 해결](docs/installation/quickstart.md) · [작업 프로필 예시](docs/portable-intake/usage.md) · [기존 worktree·로그 연결](docs/execution-routing/usage.md) · [전체 문서](docs/README.md)

## 기여자용

기존 CLI 이름은 `orchestrator`입니다. 저장소 루트에서 `npm run test:orchestrator`, `npm run test:orchestration-config`, `npm run test:workrelay-package`로 검증합니다. [실행기 사용법](docs/worktree-runner/usage.md) · [릴리스 담당자용 설치·교체·복귀 절차](docs/self-hosting/stable/release.md)

외부 기여는 **포크 → 작업 브랜치 → 원본 `main` 대상 PR** 순서로 제출해 주세요. [머지 조건과 원본 쓰기 권한](docs/github-project/workflow.md#원본-저장소의-쓰기-권한)을 충족한 경우에만 소유자가 반영합니다.

## 라이선스

WorkRelay는 [MIT 라이선스](LICENSE)로 배포합니다. 설치기와 공통 스킬에도 같은 전문을 포함합니다. 선택형 외부 도구 pstack은 함께 배포하지 않으며 자체 라이선스를 따릅니다.
