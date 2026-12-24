# WorkRelay

[English](README.md) | [한국어](README.ko.md)

WorkRelay는 **Codex와 Claude Code**용 범용 스킬입니다. 채팅이나 파일 요청을 완료 기준으로 구체화하고, 검증 근거를 기록한 뒤 검증한 커밋을 PR로 인계합니다. GitHub 이슈나 Project 보드 없이 시작할 수 있습니다.

## 실제 PR: 설치 안내대로 동작할까?

- **요청:** WorkRelay 1.0.2에 맞게 영어·한국어 설치 안내를 갱신한다. 문서만 바꾸고 코드는 건드리지 않는다.
- **검증:** 빈 홈 디렉터리에서 Codex만, Claude Code만, 둘 다를 각각 선택했다. 스킬은 선택한 곳에만 설치됐고, 같은 선택으로 다시 실행해도 파일이 바뀌지 않았다.
- **결과:** [PR #38](https://github.com/ohamin26/workrelay/pull/38)에는 문서 네 개의 변경만 담겼다. [검증한 커밋 `f17e087`](https://github.com/ohamin26/workrelay/commit/f17e087d97ecf3e36de9ada129b4f28a9f340ad0)을 열면 리뷰에 넘긴 변경 내용을 그대로 볼 수 있다.

기능을 구현한 예는 [모바일 브라우저 검증 기록](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587)에서 볼 수 있다. 터치와 키보드 포커스 이동을 확인한 뒤, 기능 PR이 검사를 통과한 커밋을 가리키는지 대조했다.

<a id="1-내-환경에-설치"></a>

## 1. 설치

게시된 WorkRelay 1.2.0은 Ruby를 사용하며 npm이 포함된 Node.js 22 이상이 필요합니다. 터미널에서 버전을 지정해 실행하세요.

```sh
npx workrelay@1.2.0 init
```

**1. Codex / 2. Claude Code / 3. 둘 다** 중 하나를 선택합니다. 설치는 사용자 환경에 이뤄지므로 프로젝트마다 반복할 필요가 없습니다. WorkRelay 설치만으로 npm 로그인이나 GitHub CLI가 필요하지 않습니다. 자동화 환경에서는 `--agent codex`, `--agent claude-code`, `--agent both` 중 하나를 추가하세요.

현재 소스는 macOS와 Linux용 Node 실행기를 빌드합니다. 이 저장소의 Node 명령을 쓰려면 운영체제와 CPU 아키텍처에 맞는 로컬 패키지를 만들어 설치하세요. npm에 게시된 설치본에는 해당 릴리스 문서를 사용하세요. [소스에서 빌드하고 설치](docs/installation/npm.ko.md#소스에서-빌드하고-설치) · [WorkRelay 1.2.0](https://github.com/ohamin26/workrelay/tree/v1.2.0)

[설치·문제 해결](docs/installation/quickstart.ko.md) · [설치와 베타 교체](docs/installation/npm.ko.md) · [npm 패키지](https://www.npmjs.com/package/workrelay) · [최신 GitHub 릴리스](https://github.com/ohamin26/workrelay/releases/latest)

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

작업 폴더, 비공개 기록 위치, 완료로 볼 관찰 가능한 결과를 정하세요. 현재 스킬은 tmux, OMX, 보관된 독립 실행기 없이 사용할 수 있습니다. 로컬 검증은 PR이나 릴리스가 아닙니다.

### 중단한 작업 이어가기

예시: “이 작업의 결정 사항과 실패 이유, 마지막 검사와 다음 행동을 비공개 체크포인트로 남겨줘.” 다음 대화에서는 같은 작업 ID와 기록 위치를 지정하고 [체크포인트 복구](skills/workrelay/references/execution.ko.md#task-checkpoints)를 요청하세요.

체크포인트를 저장한 로컬 작업에서 [작업 감독](skills/workrelay/references/supervision.ko.md)을 켜면 중단된 Codex 또는 Claude Code 자식 프로세스를 다시 시작하고 백그라운드에서 검증합니다. 자동으로 처리할 수 없을 때만 결정을 요청합니다. 신뢰할 수 있는 별도 검증기를 준비한 뒤 명시적으로 시작하세요.

기본 접수는 원문 대신 지문만 저장합니다. 민감하지 않은 최초 요청을 나중에 복구하려면 원문이 있을 때 보존을 명시적으로 허용하세요. 제출 저장소와 대상 브랜치를 나중에 확정해도 게시·병합 권한이 생기지는 않습니다.

## 3. PR 인계 요청

원하는 결과물, 변경 금지 범위, 저장소와 대상 브랜치를 명시하세요.

```text
원본 README는 그대로 두고 검토 보고서를 별도로 작성해줘. 각 지적이 원문 문단을 근거로 드는지 검증하고 OWNER/REPO의 main으로 PR을 열어줘. 머지하지 마.
```

OWNER/REPO를 선택한 저장소로 바꾸세요. PR에는 Git, 인증된 GitHub CLI(`gh`), 저장소 접근 권한이 필요합니다. PR 인계는 머지나 릴리스 권한이 아닙니다.

[작업 프로필](docs/portable-intake/usage.ko.md) · [선택형 기존 실행기 호환성·업그레이드](docs/standalone-runner/archive.ko.md) · [전체 문서](docs/README.ko.md)

## 기여와 라이선스

[포크·PR 절차](docs/github-project/workflow.ko.md)를 따르세요. MIT 라이선스는 원본 저장소 쓰기 권한을 부여하지 않습니다. WorkRelay는 [MIT](LICENSE)로 배포합니다. 선택형 pstack은 포함하지 않으며 자체 라이선스를 따릅니다.
