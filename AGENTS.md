# WorkRelay 기여 규칙

- 브랜치를 만들기 **전에** [브랜치 규칙](docs/github-project/branch-naming.ko.md)을 따른다. 에이전트 이름을 접두사로 쓰지 않는다.
- 새 커밋의 첫 줄과 PR 제목은 [Conventional Commits 규칙](docs/github-project/branch-naming.ko.md#commit-titles)에 따라 `feat: 작업 재개 기능 추가`, `fix(cli): 입력 오류 수정`처럼 쓴다. 병합 직전에 PR 제목을 다시 확인하고 squash 커밋에도 같은 제목과 PR 번호를 쓴다.
- 이 저장소에 맡겨진 자체 개발 작업은 이슈 → 검증된 PR → squash merge → 보드 Done까지 진행한다. PR 생성 후 별도 머지 확인을 기다리지 않는다.
- [자체 개발 머지 조건](docs/github-project/workflow.ko.md)을 모두 충족한 **같은 HEAD**만 병합한다. 검사·리뷰를 우회하지 않는다. 다른 프로젝트나 외부 기여 PR에 대한 포괄 승인, 태그·릴리스·배포 권한은 아니다.

- 배포 후 검증까지 맡긴 이슈는 구현 PR에 `Refs #번호`를 사용한다. 머지 시점에 이슈를 닫지 않고, 요청한 npm·GitHub Release와 게시본 설치를 확인한 뒤에만 종료하고 보드를 Done으로 옮긴다.
