# 자체 적용·릴리스 실행 체크리스트

[진행 순서](rollout.md)의 단계 번호를 따른다. 아래 항목은 앞으로 실행할 작업이며, 문서를 작성했다는 이유로 완료 표시하지 않는다. 확인한 항목만 `[x]`로 바꾸고 옆에 **PR URL, 커밋 SHA, 테스트 결과 또는 릴리스 링크** 중 해당 근거를 적는다. 미확인·차단은 빈칸으로 두고 이유와 다음 행동을 적는다.

## 0. 업로드 전 기준선

- [x] 원격 소유자·저장소명·기본 브랜치와 전용 Project 이름, 각각의 공개 범위와 게시 권한을 확정했다.
- [x] [이슈·PR 운영 방식](../github-project/workflow.md)에 따라 저장소·Project를 연결하고 기준선 이슈를 등록했다. 작업을 시작할 때 카드를 In Progress로 옮겼다.
- [x] 실행기, 테스트, 배포 템플릿, 정제한 예제·설계 문서로 반입 대상을 한정했다. 무시 목록뿐 아니라 커밋 예정 diff를 확인해 개인 경로·인증정보·원본 작업 로그·worktree·OS 파일이 없는지 검토했다.
- [x] 프로젝트 루트에서 `npm run test:orchestrator`와 `npm run test:orchestration-config`를 각각 실행하고 결과와 환경을 기록했다. 실패를 해소하거나 기존 한계를 명시해 기준선으로 삼을지 결정했다.

기준선 확인 결과: 공개 저장소·비공개 보드의 기준선 이슈 #1에서 작업을 시작했다. 공개 대상 목록으로 만든 별도 복사본에서 위 두 테스트 묶음이 모두 종료 코드 0이었다. PR 제출 이후의 상태와 검증 커밋은 이슈 #1에 연결된 PR에서 확인한다.

## 1. 최초 등록과 기준 태그

- [x] 기본 브랜치를 준비하고 기준선 이슈와 연결된 반입 PR을 열어 원격 URL, 대상 브랜치, HEAD를 확인하고 이슈 카드를 In Review로 옮겼다.
- [x] 승인 후 실제 병합·이슈 종료를 확인해 카드를 Done으로 옮겼다. 병합한 커밋에 기준 태그를 만들고, 원격 태그가 의도한 SHA를 가리키는지 확인했다.
- [x] 깨끗한 clone에서 기준 태그의 테스트 두 묶음을 다시 실행해 반입 누락이 없음을 확인했다.

근거: 기준선 이슈 #1과 PR #12. 원격 태그 `baseline-worktree`는 첫 반입 커밋 `a41d91e`를 가리킨다. 태그를 새로 clone해 테스트 두 묶음이 종료 코드 0인 것을 확인했다.

## 2. 첫 실제 작업: 중단 후 재개

- [x] 기존 실행기 `1f9fec3`로 이슈 #2의 작업 `feature-issue-2-resume-session`을 시작했다.
- [x] [작업 재개 인수 기준](../task-resume/acceptance.md)에 따라 후보 버전을 시험하고, 중단 전후 브랜치·작업 ID·열린 PR 수를 비교했다.
- [x] 첫 개선 PR에 실제 원격 결과와 자동·수동 단계의 구분을 남겼다. 자체 개발 PR은 필수 검사 통과와 검증 SHA 일치를 확인한 뒤 추가 승인 없이 병합했다.

근거: [PR #16의 실제 중단·재개 결과](https://github.com/ohamin26/workrelay/pull/16#issuecomment-7270393315)와 [병합 커밋 `1dd508d`](https://github.com/ohamin26/workrelay/commit/1dd508dacd486f6d10ec8b10e6cb124bdce2e57b).

## 3. 전체 기능과 자체 적용

- [x] 요청 출처·작업 공간·기록 경로·검증 방법은 프로필로, PR 목적지는 작업별 명시적 선택으로 분리했다. [이슈 #3](https://github.com/ohamin26/workrelay/issues/3)의 실제 채팅 접수에서 `workrelay 0.1.0`·`workrelay-self-host 1.0.0`을 기록하고 저장본과 출력을 대조했다. 이 기록만으로 게시 권한이 생기지 않는다.
- [x] [이슈 #6](https://github.com/ohamin26/workrelay/issues/6)에서 기본 에이전트는 Git·OMX 없는 폴더에서 인용 보고서를 작성했고, 별도 요청은 실제 pstack `0.9.160`의 TDD 절차로 실패를 재현한 뒤 수정해 통과시켰다. 알파 실행기의 기존 세션에서는 재연결 전후 프롬프트·요약·등록 파일의 해시와 worktree 목록이 같았다.
- [x] [이슈 #4](https://github.com/ohamin26/workrelay/issues/4)에서 직전 스킬 `0.1.0`의 실제 접수로 동작·범위 조건을 고정했다. 스킬 `0.2.0`으로 두 종류의 미확인 사유를 기록했고, 같은 관찰로 `completed`를 요청하면 거부되고 완료 파일이 생기지 않음을 확인했다. [검증 기록 사용법](../verification-evidence/usage.md)
- [x] [이슈 #5](https://github.com/ohamin26/workrelay/issues/5)의 실제 [기능 PR](https://github.com/ohamin26/workrelay/pull/19)에서 푸시만 된 상태는 미완료로 남았다. 접수·검증 스킬 `0.2.0`의 기록으로 인계 스킬 `0.3.0`이 PR을 열었고, 같은 작업을 다시 조회해 동일 URL·대상·검증 SHA를 확인했다. [사용법](../pr-handoff/usage.md)
- [x] [이슈 #7](https://github.com/ohamin26/workrelay/issues/7)에서 승인 없음·검사 실패·미해결 리뷰·검증 후 HEAD 변경 시 머지 요청이 없음을 회귀 검사로 확인했다. [직전 PR #20](https://github.com/ohamin26/workrelay/pull/20)의 실제 원격 병합 상태와 SHA `dda4f93`도 새 조회기로 대조했다. 자체 개발 사전 승인은 해당 저장소의 조건을 만족할 때만 적용한다.
- [x] [이슈 #8](https://github.com/ohamin26/workrelay/issues/8)에서는 #7 병합본 `93c6043`(스킬 `0.5.0`)과 [프로필 `workrelay-self-host@1.5.0`](beta/profile.json)로 별도 후보를 검증했다. 첫 프로세스를 종료한 뒤 새 셸에서 기존 접수·실행 ID만으로 [PR #22](https://github.com/ohamin26/workrelay/pull/22)의 동일한 [후보 `de0ffe9`](https://github.com/ohamin26/workrelay/commit/de0ffe9150ce601f7a37e4c6261e0a4813a3f7c6)를 다시 찾았다. 해당 브랜치의 원격 PR은 1개였고 비공개 기록의 개수·내용과 worktree 목록도 그대로였다. [재현 절차·한계](beta/rehearsal.md)

베타 발행의 별도 근거는 [`v1.0.0-beta.1` GitHub Pre-release](https://github.com/ohamin26/workrelay/releases/tag/v1.0.0-beta.1)다. 위 체크는 자체 적용을 뜻하며, 발행 여부는 릴리스에서 최종 후보·실제 병합·태그 SHA와 검증 결과를 확인한다.

## 4. 범용성 검증

- [ ] 기존 개발 프로젝트에서 같은 릴리스와 해당 프로필로 기존 작업·기록 방식을 유지해 기능 PR을 제출했다.
- [ ] 같은 릴리스로 Git 없는 폴더에서 시작해 원본을 보존하고, 검토 근거가 담긴 보고서를 지정 저장소에 PR로 제출했다.
- [ ] 두 결과의 버전·프로필·PR을 비교해 공통 코드 수정이 필요 없었음을 확인했다.

## 5. 안정판

- [ ] 배포 대상 전체 기능에 인수 근거가 있다. 남은 제한, 기존 사용자의 변경 사항, 업그레이드 및 직전 검증 버전으로 돌아가는 절차를 릴리스 노트에 썼다.
- [ ] 새 환경에서 태그 기준 설치·재개를 확인했다. 게시 승인 후 안정판 태그·GitHub Release·커밋 SHA가 일치하는지 원격에서 확인했다.
