# WorkRelay

[English](README.md) | [한국어](README.ko.md)

WorkRelay는 **Codex와 Claude Code**에서 쓰는 스킬입니다. 중단된 작업을 이어서 처리하고 검증을 통과한 커밋으로 PR을 열 수 있습니다.

<a id="1-내-환경에-설치"></a>

## 1. 설치

Node.js 22 이상과 npm이 필요합니다. macOS와 glibc 기반 Linux에서 arm64, x64를 지원합니다.

```sh
npx workrelay@2.0.0 init
```

메뉴에서 **Codex**, **Claude Code**, **둘 다** 중 하나를 고르세요. 한 번 설치하면 다른 프로젝트에서도 쓸 수 있습니다.

[설치 확인과 문제 해결](docs/installation/quickstart.ko.md) · [백업과 업데이트](docs/installation/npm.ko.md#이전-npm-설치본-업그레이드) · [소스에서 빌드](docs/installation/npm.ko.md#소스에서-빌드하고-설치)

<a id="2-첫-작업-요청"></a>

## 2. 첫 요청 보내기

프로젝트에서 **새 대화**를 열고 사용하는 도구에 맞춰 요청하세요.

**Codex**

```text
$workrelay 이 README의 설치 안내에서 헷갈리는 부분을 찾아줘. 원문은 그대로 두고 근거가 되는 문단을 짚어줘. 지금은 요청만 기록해줘.
```

**Claude Code**

```text
/workrelay 이 README의 설치 안내에서 헷갈리는 부분을 찾아줘. 원문은 그대로 두고 근거가 되는 문단을 짚어줘. 지금은 요청만 기록해줘.
```

요청은 비공개 폴더에 저장하세요. 기록에 **README를 수정하지 말 것**이 포함됐는지 확인하세요.

## 3. PR 열기

`OWNER/REPO`를 실제 저장소로 바꾸세요. Git을 설치하고 GitHub CLI(`gh`)에 로그인하세요. 저장소에 쓸 권한도 필요합니다.

```text
이제 검토 결과를 REVIEW.md에 정리해줘. README가 그대로인지, 지적한 내용마다 근거를 표시했는지 확인하고 OWNER/REPO의 main 브랜치로 PR을 열어줘. 머지는 하지 마.
```

머지와 배포는 따로 승인해야 합니다. [PR 확인 방법](docs/pr-handoff/usage.ko.md)

## 중단한 작업 이어가기

- 대화를 닫기 전에 체크포인트를 저장하세요. **새 대화**에서 작업 ID와 기록 위치를 알려 주고 이어 달라고 하세요. 기본 설정에서는 요청 원문의 해시만 저장하니 원문도 보관하세요.
- **`supervise run`으로 시작했다면** `supervise status`로 먼저 확인하세요. WorkRelay가 종료됐을 때만 `supervise resume`을 사용하세요. [상황별 복구 방법](docs/task-resume/usage.ko.md)

## 실제 작업 사례

[설치 안내 검토](https://github.com/ohamin26/workrelay/pull/38) · [검증한 커밋](https://github.com/ohamin26/workrelay/commit/f17e087d97ecf3e36de9ada129b4f28a9f340ad0) · [모바일 브라우저 테스트](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587)

[채팅과 파일로 작업 요청하기](docs/portable-intake/usage.ko.md) · [전체 문서](docs/README.ko.md) · [npm](https://www.npmjs.com/package/workrelay) · [릴리스](https://github.com/ohamin26/workrelay/releases/latest)

<details>
<summary>예전 버전으로 시작한 작업이 있다면</summary>

[이전 버전별 안내](docs/README.ko.md#previous-versions) · [기존 `orchestrator` 세션 사용법](docs/standalone-runner/archive.ko.md)

</details>

## 기여와 라이선스

[포크·PR 절차](docs/github-project/workflow.ko.md)를 따르세요. WorkRelay는 [MIT 라이선스](LICENSE)로 배포합니다. 원본 저장소에 직접 푸시하려면 별도 권한이 필요합니다. pstack은 따로 설치할 수 있으며 자체 라이선스가 적용됩니다.
