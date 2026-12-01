# WorkRelay

Codex와 Claude Code에서 작업 요청을 접수하고 **미리 정한 기준으로 검증한 뒤 PR로 전달**하는 스킬입니다. GitHub 이슈나 전용 보드 없이, 작업할 폴더와 채팅 요청만으로 시작할 수 있습니다.

## 1. 터미널에서 설치

Node.js 22 이상(npx 포함)과 Ruby가 필요합니다. 사용할 Codex 또는 Claude Code는 먼저 준비해 주세요.

```sh
npx workrelay@1 init
```

메뉴에서 **1. Codex / 2. Claude Code / 3. 둘 다** 중 하나를 고르세요. 사용자 계정에 한 번 설치하면 프로젝트마다 반복하지 않아도 됩니다. 설치 자체에는 npm 로그인이나 GitHub CLI가 필요하지 않습니다.

메뉴 없이 두 곳에 설치하려면 `npx workrelay@1 init --agent both`를 실행하세요. 한 곳만 설치할 때는 `both` 대신 `codex` 또는 `claude-code`를 씁니다.

## 2. 새 대화에서 첫 작업 요청

README가 있는 프로젝트를 열고 **터미널이 아니라 도구의 새 채팅창**에 아래 예시를 붙여 넣으세요. 둘 다 설치했어도 요청을 보낸 도구 하나에서만 작업합니다.

**Codex**

```text
$workrelay 이 README의 설치 안내를 검토해줘. 원본은 수정하지 말고, 빠진 단계마다 근거 문단을 적는 걸 완료 기준으로 삼아줘. 지금은 접수만 하고 PR은 열지 마.
```

**Claude Code**

```text
/workrelay 이 README의 설치 안내를 검토해줘. 원본은 수정하지 말고, 빠진 단계마다 근거 문단을 적는 걸 완료 기준으로 삼아줘. 지금은 접수만 하고 PR은 열지 마.
```

이 예시는 요청을 접수하는 단계에서 멈춥니다. 처음이라면 작업할 폴더, 비공개 기록을 둘 위치, 무엇을 확인하면 완료인지 정하세요. 이 단계에서는 원본 수정·커밋·PR이 필요하지 않습니다.

## 3. 결과를 PR로 받으려면

같은 대화에서 **만들 결과물, 건드리지 않을 범위, PR을 보낼 저장소와 대상 브랜치**를 지정하세요. 아래 예시의 `OWNER/REPO`를 실제 저장소 이름으로 바꿔 요청할 수 있습니다.

```text
원본 README는 그대로 두고 검토 보고서를 새 파일로 만들어줘. 지적마다 근거 문단이 있는지 검증한 뒤 OWNER/REPO의 main 브랜치로 PR을 열어줘. 머지는 하지 마.
```

실제 PR을 열 때는 Git, 인증된 GitHub CLI(`gh`), 제출할 저장소에 맞는 권한이 필요합니다. PR을 여는 것과 머지 승인은 별개입니다.

같은 버전을 재설치하면 동일한 스킬은 그대로 둡니다. 기존 베타나 수정본과 내용이 다르면 덮어쓰지 않고 중단합니다. [설치 확인·문제 해결](https://github.com/ohamin26/workrelay/blob/main/docs/installation/quickstart.md)과 [베타 교체 안내](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.md#재설치와-베타에서-교체)를 참고하세요.

[GitHub 저장소](https://github.com/ohamin26/workrelay) · [전체 문서](https://github.com/ohamin26/workrelay/blob/main/docs/README.md) · [문제 제보](https://github.com/ohamin26/workrelay/issues) · [MIT 라이선스](https://github.com/ohamin26/workrelay/blob/main/LICENSE)
