# 보관된 세션 재개 안내

[English](usage.md) | [한국어](usage.ko.md)

현행 스킬은 [작업 체크포인트](../../skills/workrelay/references/execution.ko.md#task-checkpoints)로 결정·실패·마지막 검사·다음 행동을 이어받습니다. 프로세스가 아닌 작업 맥락만 복구합니다.

이 경로는 기존 북마크를 위해 유지합니다. 과거 `resume-session` 절차는 현재 WorkRelay 스킬이 아니라 독립 실행기에 속합니다. WorkRelay는 실행기 세션을 만들거나 재개하지 않습니다. 과거 동작은 [고정 태그의 원래 안내](https://github.com/ohamin26/workrelay/blob/standalone-runner-v0.1.0/docs/task-resume/usage.ko.md)를 참고하고, 이미 사용하는 프로젝트는 등록된 linked worktree·프롬프트·로그를 유지하며 [보관·호환성 안내](../standalone-runner/archive.ko.md)를 따르세요.
