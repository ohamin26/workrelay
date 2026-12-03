# WorkRelay 자체 적용: 베타 후보 검증과 재개

[English](rehearsal.md) | [한국어](rehearsal.ko.md)


이 절차는 **WorkRelay 저장소 자체**의 베타 검증용이다. 배포된 스킬 사용자에게 GitHub 이슈·보드나 릴리스까지 요구하지 않는다. 이번 [이슈 #8](https://github.com/ohamin26/workrelay/issues/8)의 기준본은 [#7 병합 커밋 `93c6043`](https://github.com/ohamin26/workrelay/commit/93c6043193733a23db9e1b1b15c0cf988c62993c)(스킬 `0.5.0`)이다. 이 기준본은 직전 **검증본**이며, 직전 **배포 태그** `v1.0.0-alpha.1`과 다르다.

## 준비

서로 다른 역할을 세 경로에 둔다.

| 경로 | 용도 |
|---|---|
| `baseline/` | 기준 커밋을 고정한 깨끗한 체크아웃. 접수·검증 기록·PR 인계·승인 머지 도우미는 여기서만 실행한다. |
| `candidate/` | 기준 커밋에서 분기한 별도 worktree. 문서와 예제를 수정하고, 후보 테스트는 여기서 실행한다. |
| `private/` | `profile.json`, `criteria.json`, 요청 원문, `records/`. 두 체크아웃 밖에 두고 디렉터리 권한은 `0700`으로 제한한다. |

[프로필](profile.json)과 [작업별 기준](criteria.json)을 검토한 뒤 복사해 쓴다. 프로필의 `../candidate`와 `records`는 셸의 현재 디렉터리가 아니라 **복사한 프로필 파일의 위치**를 기준으로 해석된다. 공개 예제에는 목적지·승인·비공개 영수증이 없다.

## 실행과 관찰

1. 접수 시 이 작업의 제출처 `ohamin26/workrelay:main`을 별도로 선택한다. [접수·검증·실행 경로 절차](../../../skills/workrelay/SKILL.ko.md)에 따라 작업 ID 하나에 원본 지문, 스킬·프로필 버전, 조건, 담당자를 고정한다. 통합 담당자는 구현 담당자와 별개 권한으로 원격 작업을 한다.
2. 후보를 커밋한 뒤 깨끗한 상태에서 다음 두 검사를 실행한다. 결과가 가리키는 **40자리 후보 HEAD**를 알아낸 후 `verify.rb record`에 기록한다. 이 시점에는 아직 생성하지 않은 PR을 검증했다고 쓰지 않는다.

   ```sh
   (cd "$CANDIDATE" && npm run test:orchestrator && npm run test:orchestration-config)
   git -C "$CANDIDATE" status --porcelain
   git -C "$CANDIDATE" rev-parse HEAD
   ```

3. 게시를 위임받은 담당자가 해당 SHA를 작업 브랜치에 일반 푸시하고 [PR 인계](../../../skills/workrelay/SKILL.ko.md)를 실행한다. 실제 반환된 PR URL·브랜치·HEAD를 GitHub와 대조하고 첫 프로세스를 끝낸다. **재개할 때는 새 작업이나 검증 기록을 만들지 않는다.** 새 셸에서 원래 로컬 경로·작업 ID·검증 실행 ID만 지정한다. PR 번호는 입력하지 않는다.

   ```sh
   ruby "$BASELINE/skills/workrelay/scripts/route.rb" --intake "$INTAKE"
   ruby "$BASELINE/skills/workrelay/scripts/handoff.rb" --intake "$INTAKE" \
     --run "$RUN" --checkout "$CANDIDATE" --branch "$BRANCH"
   ```

   같은 담당자·작업 폴더·PR URL·HEAD가 나오고, 기존 작업 브랜치의 전체 상태 PR 개수가 1개인지 확인한다. 로컬 기록만으로 성공을 선언하지 않는다. 커밋이 추가됐다면 예전 통과 결과를 재사용하지 말고 **새 실행 ID로 검증한 후 같은 PR에** 다시 인계한다.
4. [자체 개발 머지 조건](../../github-project/workflow.ko.md)과 [별도 승인 절차](../../../skills/workrelay/references/merge.ko.md)를 적용한다. GitHub의 실제 squash 커밋은 작업 HEAD와 다를 수 있다. 둘의 **Git 트리**를 비교하고 실제 병합 SHA를 기록한다.
5. 별도 발행 요청이 있을 때만 검증한 병합 SHA에 새 태그와 GitHub **Pre-release**를 만든다. 깨끗한 clone에서 원격 태그가 가리키는 커밋과 테스트 결과를 다시 확인한다. 이전 태그를 이동하거나 안정판·패키지를 발행하지 않는다.

## 결과와 한계

검증 후보 SHA·최종 병합 SHA·PR URL은 커밋 안에 자기 자신의 SHA를 넣는 대신 [이슈 #8](https://github.com/ohamin26/workrelay/issues/8)의 원격 검증 근거와 [GitHub Releases](https://github.com/ohamin26/workrelay/releases)에 남긴다. 자세한 로컬 기록과 원본 요청은 공개하지 않는다.

이 검증의 재개는 **프로세스 종료 후 기존 비공개 기록으로 복귀**하는 경우다. 기록 유실·다른 장비로의 복구를 증명하지 않는다. 머지 도우미는 같은 GitHub.com 저장소의 지원되는 보호 규칙과 squash만 처리한다. GitHub가 머지 시 원자적으로 비교하는 것은 HEAD이므로, 대상 브랜치·보호 정책의 동시 변경을 조율할 수 없으면 조회까지만 한다. 베타는 외부 적용을 시작하기 위한 버전이며, Git 없는 문서 작업과 기존 개발 프로젝트의 검증은 각각 [#9](https://github.com/ohamin26/workrelay/issues/9)·[#10](https://github.com/ohamin26/workrelay/issues/10)에 남긴다.
