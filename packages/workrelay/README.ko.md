# WorkRelay

[English](https://github.com/ohamin26/workrelay/blob/main/packages/workrelay/README.md) · **한국어**

WorkRelay는 **Codex와 Claude Code**에서 쓰는 스킬입니다. 채팅이나 파일로 요청을 받으면 무엇을 바꾸고 어떻게 확인할지 정리합니다. 작업을 중간에 멈췄다가 이어갈 수 있고, 원하면 검증한 커밋으로 PR도 열 수 있습니다. GitHub 이슈나 프로젝트 보드 없이 시작해도 됩니다.

## 설치

이 문서는 소스에서 빌드한 **Node 버전**을 기준으로 합니다. npm에서 `workrelay@1.2.0`을 설치했다면 [1.2.0 사용법](https://github.com/ohamin26/workrelay/tree/v1.2.0)을 참고하세요.

npm이 포함된 Node.js 22 이상이 필요합니다. macOS와 Linux를 지원하며, 빌드한 운영체제와 CPU 아키텍처가 설치 환경과 일치해야 합니다. `WORKRELAY_TARBALL`에 빌드한 `.tgz` 파일의 절대 경로를 지정하세요. 먼저 Codex나 Claude Code를 설치하세요. [소스 빌드와 패키징](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.ko.md#소스에서-빌드하고-설치)

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

**1. Codex**, **2. Claude Code**, **3. 둘 다** 중 선택하세요. 사용자 계정에 설치하므로 프로젝트마다 반복할 필요가 없습니다. npm 로그인, GitHub CLI, GitHub 인증은 설치에 필요하지 않습니다.

메뉴를 건너뛰려면 아래에서 원하는 명령 하나만 실행하세요.

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent codex
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent claude-code
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent both
```

이미 동일한 스킬이 설치돼 있으면 그대로 둡니다. 내용이 다르거나 설치가 불완전하면 덮어쓰지 않고 중단합니다. 교체하기 전에 기존 스킬을 백업하세요. [업그레이드와 복원](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.ko.md#이전-npm-설치본-업그레이드)

## 작업 요청하기

작업할 프로젝트에서 **새 대화**를 열고 아래 예시 중 하나를 채팅창에 붙여 넣으세요.

**Codex**

```text
$workrelay 이 README의 설치 안내를 읽고 헷갈릴 만한 부분을 찾아줘. 원본은 그대로 두고, 어떤 문단이 왜 헷갈리는지 짚어줘. 지금은 요청만 기록하고 PR은 열지 마.
```

**Claude Code**

```text
/workrelay 이 README의 설치 안내를 읽고 헷갈릴 만한 부분을 찾아줘. 원본은 그대로 두고, 어떤 문단이 왜 헷갈리는지 짚어줘. 지금은 요청만 기록하고 PR은 열지 마.
```

이 예시에서는 요청을 기록한 뒤 멈춥니다. 작업할 폴더와 비공개 기록을 저장할 위치를 정하고, 원본을 보존해야 한다는 조건이 제대로 반영됐는지 확인하세요. tmux나 OMX는 필요 없습니다.

### 중단한 작업 이어가기

대화를 마치기 전에 이렇게 요청해 보세요.

> 지금까지 결정한 내용과 실패한 시도, 마지막 검사 결과, 다음에 할 일을 체크포인트에 저장해줘. 작업 ID와 기록을 저장한 위치도 알려줘.

새 대화에서 같은 작업 ID와 기록 위치를 알려 주고 이어서 작업해 달라고 하세요. 기본 설정에서는 요청 원문의 해시만 저장하므로 원문도 따로 보관하세요.

**Node 버전**의 `supervise run`으로 작업을 시작했다면 먼저 `supervise status`로 상태를 확인하세요. WorkRelay까지 종료됐다면 [중단된 작업 복구 방법](https://github.com/ohamin26/workrelay/blob/main/docs/task-resume/usage.ko.md)에 따라 `supervise resume`을 쓰세요. 이미 저장된 결과를 확인할 수 있으면 같은 요청을 다시 보내지 않고 남은 검증을 진행합니다.

## PR 열기

결과를 PR로 받고 싶다면 어느 저장소의 어떤 브랜치로 보낼지 알려 주세요. 아래 예시의 `OWNER/REPO`를 실제 저장소 이름으로 바꾸세요.

```text
앞에서 요청한 검토를 진행하고 결과를 REVIEW.md에 정리해줘. README가 그대로인지, 각 지적에 해당 문단이 적혀 있는지 확인한 뒤 OWNER/REPO의 main 브랜치로 PR을 열어줘. 머지는 하지 마.
```

PR을 열려면 Git, 로그인한 GitHub CLI(`gh`), 저장소에 쓸 수 있는 권한이 필요합니다. [PR을 열고 확인하는 방법](https://github.com/ohamin26/workrelay/blob/main/docs/pr-handoff/usage.ko.md)에서 검증한 커밋과 PR이 일치하는지 확인할 수 있습니다. 머지와 배포에는 별도 승인이 필요합니다.

## 실제 작업 사례

[PR #38](https://github.com/ohamin26/workrelay/pull/38)에서는 WorkRelay 1.0.2 설치 안내를 고치면서 빈 홈 폴더를 준비해 Codex 단독 설치, Claude Code 단독 설치, 두 도구 동시 설치를 각각 확인했습니다. 같은 명령을 다시 실행해도 파일이 바뀌지 않는지 확인한 뒤 [문서 네 개만 수정한 커밋](https://github.com/ohamin26/workrelay/commit/f17e087d97ecf3e36de9ada129b4f28a9f340ad0)을 PR로 올렸습니다.

[모바일 브라우저 테스트](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587)에서는 터치 동작과 키보드로 포커스를 옮기는 과정을 확인하고, 테스트한 커밋이 PR에 그대로 올라갔는지 대조했습니다.

문제 해결과 베타 교체는 [설치 가이드](https://github.com/ohamin26/workrelay/blob/main/docs/installation/quickstart.ko.md) 및 [npm 설치 가이드](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.ko.md)를 참고하세요. [전체 문서](https://github.com/ohamin26/workrelay/blob/main/docs/README.ko.md), [GitHub 저장소](https://github.com/ohamin26/workrelay), [문제 제보](https://github.com/ohamin26/workrelay/issues)도 확인할 수 있습니다.

## 라이선스

MIT입니다. 패키지에 포함된 `LICENSE`를 확인하세요. 선택형 외부 pstack 도구는 패키지에 포함되지 않으며 자체 라이선스를 따릅니다.
