# 프로젝트 문서

[English](README.md) | **한국어**

공유 실행기를 GitHub에 올려 같은 저장소의 개발에 직접 사용하는 과정과, 검증된 PR 제출을 기본으로 하는 범용 스킬의 설계를 관리한다.

**사용자:** [Codex·Claude Code 설치와 첫 요청](../README.ko.md#1-설치) · [설치 확인과 문제 해결](installation/quickstart.ko.md)

**저장소 기여자:** [진행 순서](self-hosting/rollout.ko.md)로 다음 단계를 확인하고 [체크리스트](self-hosting/checklist.ko.md)에 결과와 근거를 남긴다. 설계 문서가 있다고 해당 기능이 구현된 것은 아니다.

| 기능 폴더 | 문서 | 용도 |
|---|---|---|
| `installation/` | [설치 확인과 문제 해결](installation/quickstart.ko.md) · [npm 설치기](installation/npm.ko.md) | Codex·Claude Code 사용자 설치, 호출, 업그레이드, 환경별 제한 |
| `worktree-runner/` | [구조](worktree-runner/overview.ko.md) · [사용법](worktree-runner/usage.ko.md) | 선택형 실행기가 제공하는 기능과 명령 |
| `pr-workflow/` | [범용 PR 작업 스킬 설계](pr-workflow/design.ko.md) | 프로필, 수행·검증 역할, PR 필수·머지 별도 승인 원칙 |
| `portable-intake/` | [범용 스킬 설치·프로필·접수](portable-intake/usage.ko.md) | 채팅·파일 입력, 로컬 기록, 제출 대상과 권한의 분리 |
| `execution-routing/` | [구현 방식 선택과 기존 세션 연결](execution-routing/usage.ko.md) | 기본 에이전트·pstack 방법 선택, worktree·프롬프트·로그 보존 |
| `verification-evidence/` | [검증 계획과 결과 기록](verification-evidence/usage.ko.md) | 동작·범위별 판정, 검증 상태, 비공개 근거와 공개용 요약 |
| `pr-handoff/` | [검증한 커밋의 원격 PR 인계](pr-handoff/usage.ko.md) | 열린 PR 재사용·제출, 원격 URL과 HEAD 확인, 머지 없이 종료 |
| `verified-merge/` | [별도 승인과 머지 결과 확인](verified-merge/usage.ko.md) | 승인한 PR·HEAD만 병합, 재개 시 원격 결과 확인 |
| `task-resume/` | [작업 재개 사용법](task-resume/usage.ko.md) · [인수 기준](task-resume/acceptance.ko.md) | 기존 실행의 안전한 재개 및 인수 조건 |
| `github-project/` | [이슈·PR 운영 방식](github-project/workflow.ko.md) · [브랜치 이름](github-project/branch-naming.ko.md) | 저장소 자체 개발용 보드 설정, 상태 전환, 이슈·PR 연결 |
| `self-hosting/` | [진행 순서](self-hosting/rollout.ko.md) · [실행 체크리스트](self-hosting/checklist.ko.md) · [베타 재현](self-hosting/beta/rehearsal.ko.md) · [안정판 설치·복귀](self-hosting/stable/release.ko.md) | 최초 기준선부터 자체 적용·외부 검증·릴리스까지 |

## 문서를 추가할 때

- 정본은 프로젝트 루트의 `docs/<기능명>/`에 둔다. 폴더·파일 이름은 영문 소문자와 하이픈을 쓰고, 새 기능 문서는 이 목차에 상대 링크로 등록한다.
- 설계 문서는 목표와 판단 근거를, 사용법은 실제 지원 동작을, 체크리스트는 완료 여부와 근거를 담는다. 같은 내용을 여러 경로에서 따로 갱신하지 않는다.
- `templates/`의 명령 템플릿은 실행에 쓰이는 배포 자산이므로 옮기지 않는다. 개인 작업 프롬프트, 실행 로그, 인증정보, 로컬 절대 경로도 이 문서 트리에 넣지 않는다.
- 사용자 문서는 기본 영문 `.md`와 한국어 `.ko.md`를 함께 관리하고, 두 문서 상단의 언어 링크를 서로 연결한다.
- 영문 정본이 있는 각 문서는 같은 주제의 한국어판으로 바로 이동할 수 있어야 한다. 위 표의 링크는 한국어판이며, 각 문서 상단에서 영문을 선택한다.
