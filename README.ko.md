# WorkRelay

[English](README.md) | [한국어](README.ko.md)

WorkRelay는 **Codex와 Claude Code**용 범용 스킬입니다. 채팅이나 파일 요청을 완료 기준으로 구체화하고, 검증 근거를 기록한 뒤 검증한 커밋을 PR로 인계합니다. GitHub 이슈나 Project 보드 없이 시작할 수 있습니다.

<a id="1-내-환경에-설치"></a>

## 1. 설치

Node.js 22 이상(npx 포함)과 Ruby를 준비하고 **터미널**에서 실행하세요.

```sh
npx workrelay@1.0.1 init
```

**1. Codex / 2. Claude Code / 3. 둘 다** 중 하나를 선택합니다. 설치는 사용자 환경에 이뤄지므로 프로젝트마다 반복할 필요가 없습니다. WorkRelay 설치만으로 npm 로그인이나 GitHub CLI가 필요하지 않습니다. 자동화 환경에서는 `--agent codex`, `--agent claude-code`, `--agent both` 중 하나를 추가하세요.

[설치·문제 해결](docs/installation/quickstart.ko.md) · [설치와 베타 교체](docs/installation/npm.ko.md) · [npm 패키지](https://www.npmjs.com/package/workrelay/v/1.0.1) · [GitHub 릴리스](https://github.com/ohamin26/workrelay/releases/tag/v1.0.1)

<a id="2-첫-작업-요청"></a>

## 2. 첫 요청 보내기

작업할 프로젝트를 열고 새 대화를 시작한 다음 예시를 **채팅창**에 붙여 넣으세요. 터미널에 입력하는 명령이 아닙니다.

**Codex**
```text
$workrelay 이 README의 설치 안내를 검토해줘. 원본은 수정하지 말고, 각 지적이 해당 문단을 근거로 들도록 해줘. 지금은 요청만 접수하고 PR은 열지 마.
```

**Claude Code**
```text
/workrelay 이 README의 설치 안내를 검토해줘. 원본은 수정하지 말고, 각 지적이 해당 문단을 근거로 들도록 해줘. 지금은 요청만 접수하고 PR은 열지 마.
```

작업 폴더, 비공개 기록 위치, 완료로 볼 관찰 가능한 결과를 정하세요. 로컬 검증은 PR이나 릴리스가 아닙니다.

## 3. PR 인계 요청

원하는 결과물, 변경 금지 범위, 저장소와 대상 브랜치를 명시하세요.

```text
원본 README는 그대로 두고 검토 보고서를 별도로 작성해줘. 각 지적이 원문 문단을 근거로 드는지 검증하고 OWNER/REPO의 main으로 PR을 열어줘. 머지하지 마.
```

OWNER/REPO를 선택한 저장소로 바꾸세요. PR에는 Git, 인증된 GitHub CLI(`gh`), 저장소 접근 권한이 필요합니다. PR 인계는 머지나 릴리스 권한이 아닙니다.

[작업 프로필](docs/portable-intake/usage.ko.md) · [기존 worktree와 로그](docs/execution-routing/usage.ko.md) · [전체 문서](docs/README.ko.md)

## 기여와 라이선스

[포크·PR 절차](docs/github-project/workflow.md)를 따르세요. MIT 라이선스는 원본 저장소 쓰기 권한을 부여하지 않습니다. WorkRelay는 [MIT](LICENSE)로 배포합니다. 선택형 pstack은 포함하지 않으며 자체 라이선스를 따릅니다.
