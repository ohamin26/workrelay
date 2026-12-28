# 프로젝트 문서

[English](README.md) | **한국어**

처음이라면 [설치와 첫 요청](../README.ko.md#1-설치)부터 시작하세요. 설치한 버전이 헷갈리면 [설치 확인과 문제 해결](installation/quickstart.ko.md)을 참고하세요.

**작업이 중간에 멈췄나요?** [중단한 작업 이어가기](task-resume/usage.ko.md)에서 대화를 다시 시작할 때와 WorkRelay까지 종료됐을 때의 차이를 확인하세요.

| 기능 폴더 | 문서 | 용도 |
|---|---|---|
| `architecture/` | [아키텍처 리뷰와 실행 엔진 결정](architecture/review.ko.md) · [단계별 리팩터링 계획](architecture/roadmap.ko.md) | 실행 구조, 장애 복구, LangGraph 재평가, 단계별 검증·복귀 기준 |
| `installation/` | [설치 확인과 문제 해결](installation/quickstart.ko.md) · [설치와 업데이트](installation/npm.ko.md) | Codex·Claude Code 사용자 설치, 호출, 업그레이드, 환경별 제한 |
| `standalone-runner/` | [보관된 실행기 사용·업그레이드](standalone-runner/archive.ko.md) | 과거 독립 실행기의 기존 설치와 세션 호환성 |
| `pr-workflow/` | [범용 PR 작업 스킬 설계](pr-workflow/design.ko.md) | 프로필, 수행·검증 역할, PR 필수·머지 별도 승인 원칙 |
| `portable-intake/` | [범용 스킬 설치·프로필·접수](portable-intake/usage.ko.md) | 채팅·파일 입력, 로컬 기록, 제출 대상과 권한의 분리 |
| `execution-routing/` | [구현 방식 선택과 기존 세션 연결](execution-routing/usage.ko.md) | 현재 에이전트로 작업하거나 pstack 사용, 기존 worktree와 로그 유지 |
| `task-resume/` | [중단한 작업 이어가기](task-resume/usage.ko.md) · [자동 복구와 독립 검증 설정](../skills/workrelay/references/supervision.ko.md) | 체크포인트, 작업 상태 확인, 재시작과 자동 수정 |
| `verification-evidence/` | [검증 계획과 결과 기록](verification-evidence/usage.ko.md) | 동작·범위별 판정, 검증 상태, 비공개 근거와 공개용 요약 |
| `pr-handoff/` | [검증한 커밋으로 PR 열기](pr-handoff/usage.ko.md) | 기존 PR 조회, 새 PR 생성, PR 주소와 검증한 커밋 확인 |
| `verified-merge/` | [별도 승인과 머지 결과 확인](verified-merge/usage.ko.md) | 승인한 PR·HEAD만 병합, 재개 시 원격 결과 확인 |
| `benchmark/` | [여섯 회차의 순서·캐시·처리 시간 비교](benchmark/balanced.ko.md) · [검증 실패부터 PR 확인까지의 구간별 시간](benchmark/segments.ko.md) · [기존 테스트와 커밋 재사용 효과](benchmark/recovery.ko.md) · [실행 중 검증 결과 전달 효과](benchmark/live.ko.md) · [수정 지원 기능별 효과와 전체 작업 시간](benchmark/repair.ko.md) · [관리 자동화와 검증 신뢰성](benchmark/efficient.ko.md) · [자동 복구 도입 전후 비교](benchmark/supervised.ko.md) · [대리 사용자 개입과 소요 시간](benchmark/operator.ko.md) · [장기 작업의 복구·수정·PR 인계](benchmark/long.ko.md) · [실제 npm 패키지 세 조건 비교](benchmark/projects.ko.md) · [PR 제출과 짧은 작업](benchmark/comparison.ko.md) | 작업 품질, 시간, 토큰 사용량과 재현 절차 |
| `github-project/` | [이슈·PR 운영 방식](github-project/workflow.ko.md) · [브랜치 이름](github-project/branch-naming.ko.md) | 저장소 자체 개발용 보드 설정, 상태 전환, 이슈·PR 연결 |
| `self-hosting/` | [진행 순서](self-hosting/rollout.ko.md) · [체크리스트](self-hosting/checklist.ko.md) · [과거 v1.0.0 릴리스 기록](self-hosting/stable/release.ko.md) | 릴리스 검사와 과거 근거 구분 |

## 문서를 추가할 때

- 정본은 프로젝트 루트의 `docs/<기능명>/`에 둔다. 폴더·파일 이름은 영문 소문자와 하이픈을 쓰고, 새 기능 문서는 이 목차에 상대 링크로 등록한다.
- 설계 문서는 목표와 판단 근거를, 사용법은 실제 지원 동작을, 체크리스트는 완료 여부와 근거를 담는다. 같은 내용을 여러 경로에서 따로 갱신하지 않는다.
- 개인 작업 프롬프트, 실행 로그, 인증정보, 로컬 절대 경로도 이 문서 트리에 넣지 않는다.
- 사용자 문서는 기본 영문 `.md`와 한국어 `.ko.md`를 함께 관리하고, 두 문서 상단의 언어 링크를 서로 연결한다.
- 영문 정본이 있는 각 문서는 같은 주제의 한국어판으로 바로 이동할 수 있어야 한다. 위 표의 링크는 한국어판이며, 각 문서 상단에서 영문을 선택한다.
