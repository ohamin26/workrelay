# 프로젝트 문서

[English](README.md) | **한국어**

처음 사용한다면 [설치와 첫 요청](../README.ko.md#1-설치)부터 시작하세요. 이미 설치했다면 [설치 확인과 문제 해결](installation/quickstart.ko.md)에서 제대로 설치됐는지 확인할 수 있습니다.

**작업이 중간에 멈췄나요?** [중단한 작업 이어가기](task-resume/usage.ko.md)에서 대화만 끝났을 때와 WorkRelay도 함께 종료됐을 때 각각 어떻게 이어가는지 확인하세요.

## WorkRelay 사용하기

| 하고 싶은 일 | 참고할 문서 |
|---|---|
| 설치하거나 이전 버전으로 돌아가기 | [설치와 업데이트](installation/npm.ko.md) |
| 작업할 폴더와 검증 기준 정하기 | [프로필을 만들고 채팅이나 파일로 요청하기](portable-intake/usage.ko.md) |
| 작업을 맡길 도구 선택하기 | [현재 에이전트로 작업하거나 pstack 사용하기](execution-routing/usage.ko.md) · [기존 `orchestrator` 세션 계속 쓰기](standalone-runner/archive.ko.md) |
| 중단된 작업을 자동으로 복구하고 결과 확인하기 | [자동 복구와 독립 검증 설정](../skills/workrelay/references/supervision.ko.md) · [검증 계획과 결과 기록](verification-evidence/usage.ko.md) |
| PR을 열고 머지 결과 확인하기 | [검증한 커밋으로 PR 열기](pr-handoff/usage.ko.md) · [머지를 별도로 승인하고 결과 확인하기](verified-merge/usage.ko.md) |

## 벤치마크 결과와 재현 방법

| 비교 항목 | 실험 기록 |
|---|---|
| 작업 품질과 사용자 개입 | [짧은 작업과 PR 제출](benchmark/comparison.ko.md) · [실제 npm 패키지에서 세 가지 방식 비교](benchmark/projects.ko.md) · [장기 작업 중 복구와 수정, PR 제출](benchmark/long.ko.md) · [사용자 역할을 맡은 에이전트가 개입한 횟수와 시간](benchmark/operator.ko.md) |
| 자동 복구와 검증 | [자동 복구 도입 전후](benchmark/supervised.ko.md) · [작업 관리 자동화와 검증 신뢰성](benchmark/efficient.ko.md) · [검증 실패 후 수정을 돕는 기능별 효과](benchmark/repair.ko.md) · [작업 도중 검증 결과를 전달한 효과](benchmark/live.ko.md) · [기존 테스트와 커밋을 재사용한 효과](benchmark/recovery.ko.md) |
| 시간과 비용 | [검증 실패부터 PR 확인까지 걸린 시간](benchmark/segments.ko.md) · [실행 순서를 바꿔 가며 여섯 번 측정한 시간과 캐시 영향](benchmark/balanced.ko.md) |

## 개발과 배포

- **설계** — [PR을 여는 과정과 역할 분담](pr-workflow/design.ko.md) · [아키텍처 리뷰와 LangGraph 도입 검토](architecture/review.ko.md) · [단계별 리팩터링 계획](architecture/roadmap.ko.md)
- **기여 방법** — [이슈와 PR 관리](github-project/workflow.ko.md) · [브랜치 이름](github-project/branch-naming.ko.md)
- **배포** — [릴리스 절차](self-hosting/rollout.ko.md) · [체크리스트](self-hosting/checklist.ko.md) · [v1.0.0 당시의 릴리스 기록](self-hosting/stable/release.ko.md)

## 문서를 추가할 때

- 새 문서는 저장소 루트의 `docs/<기능명>/`에 둔다. 폴더와 파일 이름에는 영문 소문자와 하이픈을 쓰고, 이 목차에 상대 경로로 링크를 추가한다.
- 설계 문서에는 목표와 결정 이유를, 사용 가이드에는 실제 사용법을, 체크리스트에는 확인 결과와 근거를 적는다. 같은 내용을 여러 곳에 복사하지 말고 원문으로 연결한다.
- 개인 프롬프트, 실행 로그, 인증 정보, 개인 컴퓨터의 절대 경로는 문서에 넣지 않는다.
- 사용자 문서는 영문판(`.md`)과 한국어판(`.ko.md`)을 함께 관리한다. 두 문서 상단에 서로 오갈 수 있는 링크를 넣는다. 이 목차에서는 한국어판으로 연결한다.
