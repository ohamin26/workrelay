# WorkRelay

[English](https://github.com/ohamin26/workrelay/blob/main/packages/workrelay/README.md) · **한국어**

WorkRelay는 **Codex와 Claude Code**에서 쓰는 스킬입니다. 채팅이나 파일로 작업을 요청하면 무엇을 바꾸고 어떻게 확인할지 정리해 줍니다. 중단했던 작업을 이어가거나 검증을 통과한 커밋으로 PR을 열 수도 있습니다. GitHub 이슈나 프로젝트 보드 없이도 시작할 수 있습니다.

## 설치

WorkRelay 2.0.0을 사용하려면 Node.js 22 이상과 npm이 필요합니다. macOS와 glibc 기반 Linux에서 arm64와 x64를 모두 지원합니다.

터미널에서 다음 명령을 실행하세요.

```sh
npx workrelay@2.0.0 init
```

메뉴에서 **1. Codex / 2. Claude Code / 3. 둘 다** 중 하나를 고르세요. 이 컴퓨터에서 쓰는 사용자 계정에 한 번만 설치하면 됩니다. 설치할 때는 npm에 로그인하거나 GitHub CLI를 설치할 필요가 없습니다.

메뉴를 건너뛰려면 아래에서 원하는 명령 하나만 실행하세요.

```sh
npx workrelay@2.0.0 init --agent codex
npx workrelay@2.0.0 init --agent claude-code
npx workrelay@2.0.0 init --agent both
```

같은 파일이 이미 설치돼 있으면 그대로 둡니다. 파일이 하나라도 다르면 덮어쓰지 않고 설치를 멈춥니다. 이전 버전을 사용 중이라면 먼저 백업하세요. [업데이트와 복원](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.ko.md#이전-npm-설치본-업그레이드)

직접 빌드한 `.tgz` 파일로 설치하려면 파일의 절대 경로를 `WORKRELAY_TARBALL`에 지정한 뒤 아래 명령을 실행하세요. [소스 빌드](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.ko.md#소스에서-빌드하고-설치)

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

## 작업 요청하기

작업할 프로젝트에서 **새 대화**를 열고 사용 중인 도구에 맞는 예시를 붙여 넣으세요.

**Codex**

```text
$workrelay 이 README의 설치 안내를 읽고 헷갈릴 만한 부분을 찾아줘. 원본은 그대로 두고, 어떤 문단이 왜 헷갈리는지 짚어줘. 지금은 요청만 기록하고 PR은 열지 마.
```

**Claude Code**

```text
/workrelay 이 README의 설치 안내를 읽고 헷갈릴 만한 부분을 찾아줘. 원본은 그대로 두고, 어떤 문단이 왜 헷갈리는지 짚어줘. 지금은 요청만 기록하고 PR은 열지 마.
```

이 예시에서는 WorkRelay가 요청만 기록하고 검토는 시작하지 않습니다. 작업할 폴더와 비공개 기록을 저장할 위치를 정한 뒤, README를 수정하지 말라는 조건이 기록에 들어갔는지 확인하세요. tmux나 OMX는 필요 없습니다.

### 중단한 작업 이어가기

대화를 마치기 전에 이렇게 요청해 보세요.

> 지금까지 결정한 내용과 실패한 시도, 마지막 검사 결과, 다음에 할 일을 체크포인트에 저장해줘. 작업 ID와 기록을 저장한 위치도 알려줘.

새 대화에서 작업 ID와 기록 위치를 알려 주고 작업을 이어 달라고 하세요. 기본 설정에서는 요청 원문의 해시만 저장하므로 원문은 따로 보관하세요.

`supervise run`으로 작업을 시작했다면 먼저 `supervise status`로 상태를 확인하세요. WorkRelay도 종료됐다면 [중단한 작업을 복구하는 방법](https://github.com/ohamin26/workrelay/blob/main/docs/task-resume/usage.ko.md)에 따라 `supervise resume`을 실행하세요. WorkRelay가 저장된 결과로 작업 완료 여부를 확인합니다. 이미 끝난 작업은 다시 요청하지 않고 남은 검사를 이어갑니다.

## PR 열기

PR을 열 저장소와 대상 브랜치를 알려 주세요. 아래 예시에서 `OWNER/REPO`를 실제 저장소의 소유자와 이름으로 바꾸세요.

```text
이제 README를 검토하고 결과를 REVIEW.md에 정리해줘. README 원본이 그대로인지, 문제점마다 근거가 되는 문단을 표시했는지 확인한 뒤 OWNER/REPO의 main 브랜치로 PR을 열어줘. 머지는 하지 마.
```

PR을 열려면 Git을 설치하고 GitHub CLI(`gh`)에 로그인하세요. 저장소에 쓸 수 있는 권한도 필요합니다. [PR을 열고 확인하는 방법](https://github.com/ohamin26/workrelay/blob/main/docs/pr-handoff/usage.ko.md)을 참고해 검증한 커밋이 PR에 그대로 올라갔는지 확인하세요. 머지와 배포에는 별도 승인이 필요합니다.

## 실제 작업 사례

[PR #38](https://github.com/ohamin26/workrelay/pull/38)에서는 WorkRelay 1.0.2 설치 안내를 고치면서 빈 홈 폴더에 Codex용과 Claude Code용 스킬을 각각 설치해 보고, 두 스킬을 함께 설치하는 경우도 테스트했습니다. 같은 명령을 다시 실행해도 파일이 바뀌지 않는지 확인한 뒤 [문서 네 개만 수정한 커밋](https://github.com/ohamin26/workrelay/commit/f17e087d97ecf3e36de9ada129b4f28a9f340ad0)을 PR로 올렸습니다.

[모바일 브라우저 테스트](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587)에서는 터치가 잘 되는지, 키보드로 포커스를 옮길 수 있는지 확인했습니다. 테스트한 커밋과 PR에 올라간 커밋도 대조했습니다.

설치 중 문제가 생기면 [문제 해결 방법](https://github.com/ohamin26/workrelay/blob/main/docs/installation/quickstart.ko.md)을, 베타 버전을 교체하려면 [npm 설치 가이드](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.ko.md)를 참고하세요. [전체 문서](https://github.com/ohamin26/workrelay/blob/main/docs/README.ko.md), [GitHub 저장소](https://github.com/ohamin26/workrelay), [문제 제보](https://github.com/ohamin26/workrelay/issues)도 확인할 수 있습니다.

## 라이선스

WorkRelay는 MIT 라이선스로 배포합니다. 전문은 패키지의 `LICENSE`에서 확인할 수 있습니다. pstack을 쓰려면 별도로 설치하세요. pstack에는 자체 라이선스가 적용됩니다.
