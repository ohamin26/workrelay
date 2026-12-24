# WorkRelay

[English](https://github.com/ohamin26/workrelay/blob/main/packages/workrelay/README.md) · **한국어**

WorkRelay는 채팅이나 파일로 받은 요청을 구체적인 작업으로 정리하고, 관찰 가능한 기준으로 결과를 검증한 뒤 PR로 전달하는 스킬입니다. GitHub 이슈나 프로젝트 보드 없이 시작할 수 있습니다.

## 실제 PR: 설치 안내대로 동작할까?

- **요청:** WorkRelay 1.0.2에 맞게 영어·한국어 설치 안내를 갱신한다. 문서만 바꾸고 코드는 건드리지 않는다.
- **검증:** 빈 홈 디렉터리에서 Codex만, Claude Code만, 둘 다를 각각 선택했다. 스킬은 선택한 곳에만 설치됐고, 같은 선택으로 다시 실행해도 파일이 바뀌지 않았다.
- **결과:** [PR #38](https://github.com/ohamin26/workrelay/pull/38)에는 문서 네 개의 변경만 담겼다. [검증한 커밋 `f17e087`](https://github.com/ohamin26/workrelay/commit/f17e087d97ecf3e36de9ada129b4f28a9f340ad0)을 열면 리뷰에 넘긴 변경 내용을 그대로 볼 수 있다.

기능을 구현한 예는 [모바일 브라우저 검증 기록](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587)에서 볼 수 있다. 터치와 키보드 포커스 이동을 확인한 뒤, 기능 PR이 검사를 통과한 커밋을 가리키는지 대조했다.

## 설치

로컬 WorkRelay 패키지에는 npm이 포함된 Node.js 22 이상이 필요합니다. macOS와 Linux를 지원하며, 빌드한 운영체제와 CPU 아키텍처가 설치 환경과 일치해야 합니다. `WORKRELAY_TARBALL`에 빌드한 tarball의 절대 경로를 지정하세요. 사용할 호스트 앱을 먼저 설치하세요. [소스 빌드와 패키징](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.ko.md#소스에서-빌드하고-설치)

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

**1. Codex**, **2. Claude Code**, **3. 둘 다** 중 선택하세요. 사용자 계정에 설치하므로 프로젝트마다 반복할 필요가 없습니다. npm 로그인, GitHub CLI, GitHub 인증은 설치에 필요하지 않습니다.

메뉴 없이 선택하려면 다음 명령을 사용하세요.

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent codex
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent claude-code
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent both
```

이미 동일한 스킬이 설치돼 있으면 그대로 둡니다. 내용이 다르거나 설치가 불완전하면 덮어쓰지 않고 중단합니다. 교체하기 전에 기존 스킬을 백업하세요. npm에 게시된 1.2.0 패키지는 Ruby를 사용하므로 해당 릴리스의 설치 안내를 확인하세요. [업그레이드와 복귀](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.ko.md#이전-npm-설치본-업그레이드) · [WorkRelay 1.2.0](https://github.com/ohamin26/workrelay/tree/v1.2.0)

## 작업 요청 시작하기

작업하려는 프로젝트를 열고 선택한 도구에서 **새 대화**를 시작한 다음, 아래 해당 예시를 채팅창에 붙여 넣으세요. 이 문장은 터미널이 아닌 채팅창에서 사용합니다.

**Codex**

```text
$workrelay 이 README의 설치 안내를 검토해줘. 원본은 수정하지 말고, 빠진 단계마다 근거 문단을 적어줘. 먼저 요청만 접수하고 PR은 열지 마.
```

**Claude Code**

```text
/workrelay 이 README의 설치 안내를 검토해줘. 원본은 수정하지 말고, 빠진 단계마다 근거 문단을 적어줘. 먼저 요청만 접수하고 PR은 열지 마.
```

이 예시는 접수 단계에서 멈춥니다. 작업을 시작하기 전 프로젝트 폴더, 비공개 작업 기록 위치, 관찰 가능한 완료 조건, 변경하지 않을 범위를 정하세요. WorkRelay 설치만으로 파일 수정, 게시, 커밋, PR 권한이 생기지는 않습니다.

## 중단한 작업 이어가기

이 작업의 결정 사항과 실패 이유, 마지막 검사와 다음 행동을 비공개 체크포인트로 남겨 달라고 요청하세요. 다음 대화에서는 같은 작업 ID와 기록 위치를 지정하고 체크포인트 복구를 요청하세요. [작업 체크포인트](https://github.com/ohamin26/workrelay/blob/main/skills/workrelay/references/execution.ko.md#task-checkpoints)

기본 접수는 원문 대신 지문만 저장합니다. 민감하지 않은 최초 요청을 나중에 복구하려면 원문이 있을 때 보존을 명시적으로 허용하세요. 제출 저장소와 대상 브랜치를 나중에 확정해도 게시·병합 권한이 생기지는 않습니다.

## 결과를 PR로 전달하기

구현을 요청할 때는 결과물, 유지할 범위, PR을 보낼 저장소와 대상 브랜치를 지정하세요. 예를 들면 다음과 같습니다.

```text
원본 README는 그대로 두고 별도 검토 보고서를 작성해줘. 각 지적에 원문 근거 문단이 있는지 확인한 뒤 OWNER/REPO의 main 브랜치로 PR을 열어줘. 머지는 하지 마.
```

`OWNER/REPO`를 직접 선택한 대상 저장소로 바꾸세요. PR을 열려면 Git, 인증된 GitHub CLI(`gh`), 해당 저장소에 대한 접근 권한이 필요합니다. PR 제출과 머지 승인은 별개입니다.

문제 해결과 베타 교체는 [설치 가이드](https://github.com/ohamin26/workrelay/blob/main/docs/installation/quickstart.ko.md) 및 [npm 설치 가이드](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.ko.md)를 참고하세요. [전체 문서](https://github.com/ohamin26/workrelay/blob/main/docs/README.ko.md), [GitHub 저장소](https://github.com/ohamin26/workrelay), [문제 제보](https://github.com/ohamin26/workrelay/issues)도 확인할 수 있습니다.

## 라이선스

MIT입니다. 패키지에 포함된 `LICENSE`를 확인하세요. 선택형 외부 pstack 도구는 패키지에 포함되지 않으며 자체 라이선스를 따릅니다.
