# 프로젝트 문서

[English](README.md) | **한국어**

**WorkRelay 2.0.0** · [설치와 첫 요청](../README.ko.md#1-설치) · [설치 확인과 문제 해결](installation/quickstart.ko.md) · [업데이트와 복원](installation/npm.ko.md#이전-npm-설치본-업그레이드) · [이전 버전](#previous-versions)

## WorkRelay 사용하기

| 하고 싶은 일 | 참고할 문서 |
|---|---|
| 채팅이나 파일로 작업 요청하기 | [작업 폴더와 완료 조건 정하기](portable-intake/usage.ko.md) · [작업을 맡길 도구 고르기](execution-routing/usage.ko.md) |
| 작업이 멈춘 곳부터 이어가기 | [상황별 복구 방법](task-resume/usage.ko.md) · [자동 복구 설정](../skills/workrelay/references/supervision.ko.md) |
| 결과를 검증하고 PR 열기 | [검증 계획과 결과 기록](verification-evidence/usage.ko.md) · [검증한 커밋으로 PR 열기](pr-handoff/usage.ko.md) · [머지 승인과 확인](verified-merge/usage.ko.md) |

## 개발과 배포

- [아키텍처 리뷰](architecture/review.ko.md) · [리팩터링 계획](architecture/roadmap.ko.md) · [PR 처리 과정](pr-workflow/design.ko.md)
- [이슈와 PR 관리](github-project/workflow.ko.md) · [브랜치 이름](github-project/branch-naming.ko.md)
- [소스에서 빌드](installation/npm.ko.md#소스에서-빌드하고-설치) · [릴리스 절차](self-hosting/rollout.ko.md)

## 벤치마크 결과와 재현 방법

각 실험은 당시 버전과 설정을 기준으로 진행했습니다.

- **작업 품질** · [짧은 작업](benchmark/comparison.ko.md) · [실제 npm 프로젝트](benchmark/projects.ko.md) · [장기 작업](benchmark/long.ko.md) · [사용자 개입](benchmark/operator.ko.md)
- **검증과 복구** · [자동 복구](benchmark/supervised.ko.md) · [검증 신뢰성](benchmark/efficient.ko.md) · [수정 안내](benchmark/repair.ko.md) · [작업 중 결과 전달](benchmark/live.ko.md) · [테스트와 커밋 재사용](benchmark/recovery.ko.md)
- **시간과 비용** · [구간별 시간](benchmark/segments.ko.md) · [실행 순서와 캐시 영향](benchmark/balanced.ko.md)

<a id="previous-versions"></a>

## 이전 버전과 호환성

| 사용 중인 버전이나 도구 | 참고할 문서 |
|---|---|
| Ruby로 실행하는 WorkRelay 1.2.0 | [1.2.0 설치](https://github.com/ohamin26/workrelay/blob/v1.2.0/docs/installation/npm.ko.md) · [설치 확인](https://github.com/ohamin26/workrelay/blob/v1.2.0/docs/installation/quickstart.ko.md) · [체크포인트](https://github.com/ohamin26/workrelay/blob/v1.2.0/skills/workrelay/references/execution.ko.md#task-checkpoints) |
| 별도로 설치한 `orchestrator` | [기존 세션과 검증 기록 사용하기](standalone-runner/archive.ko.md) |
| 초기 배포 기록 | [베타 테스트](self-hosting/beta/rehearsal.ko.md) · [당시 체크리스트](self-hosting/checklist.ko.md) · [1.0.0 릴리스](self-hosting/stable/release.ko.md) |

## 문서를 추가할 때

`docs/<기능명>/`에 영문판(`.md`)과 한국어판(`.ko.md`)을 만들고 두 문서 상단과 이 목차에 상대 경로로 연결하세요. 폴더와 파일 이름에는 영문 소문자와 하이픈을 쓰세요. 설계, 사용법, 검증 기록은 각각 한 곳에만 적고 개인 프롬프트, 인증 정보, 실행 로그와 로컬 경로는 공개하지 마세요.
