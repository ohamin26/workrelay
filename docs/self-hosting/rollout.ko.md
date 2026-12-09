# WorkRelay 릴리스 절차

[English](rollout.md) | [한국어](rollout.ko.md)

이 문서는 현재 스킬/패키지 릴리스 검사를 안내합니다. 독립 실행기의 과거 자체 적용 절차는 현재 WorkRelay 릴리스에 포함되지 않습니다. 실행기는 별도 제품입니다. 기존 실행기 설치를 유지할 때만 [고정 보관 안내](../standalone-runner/archive.ko.md)를 참고하세요.

## 패키지 릴리스 전

1. 대상 소스 커밋과 `packages/workrelay/package.json`의 npm 버전을 확인합니다. 스킬 내부 `skills/workrelay/VERSION`은 npm 패키지 버전과 별개입니다.
2. 저장소 루트에서 `npm test`를 실행합니다. `test:docs`, `test:workrelay`, `test:workrelay-package`를 실행합니다.
3. 보관된 검증 실행기와의 호환성을 확인할 때는 `standalone-runner-v0.1.0` 원본을 체크아웃하고 실행 파일 경로를 넘겨 별도 검사를 실행합니다.

   ```sh
   RUNNER_DIR="/path/to/standalone-runner-checkout"
   npm run test:runner-compat -- "$RUNNER_DIR/bin/orchestrator"
   ```

   선택형 소스 호환성 검사이며 일반 WorkRelay 사용에는 필요하지 않습니다. 독립 실행기를 복원하거나 게시하는 절차도 아닙니다.
4. `npm run pack:workrelay -- --out-dir <임시-디렉터리>`로 tarball을 검사하고 생성된 아카이브를 시험합니다. 패키징은 게시가 아닙니다.
5. 별도 승인 후 검토된 정확한 패키지 산출물과 일치하는 Git 태그/커밋만 게시합니다. 기존 npm 버전이나 태그를 덮어쓰지 마세요. 이전 버전을 복귀용으로 보존하고 실행기 상태를 스킬 설치에 복사하지 마세요.

GitHub Actions workflow는 `.github/workflows/verify-pr.yml`이며 검사 이름은 **WorkRelay PR verification**으로 유지됩니다. `npm test`와 보관된 실행기 호환성 검사를 각각 실행합니다. 과거 `v1.0.0` 근거는 [보관된 릴리스 기록](stable/release.ko.md)을 참고하세요. 현재 소스·패키지·릴리스 검증은 해당 릴리스 이슈에 기록하며 과거 기록만으로 추론하지 않습니다.

이번 소스 변경의 배포 근거는 릴리스 이슈에 함께 기록합니다. 검토한 소스 커밋, 패키지 tarball/무결성, 라이브 npm 버전, Git 태그/Release 대상, 검증 결과를 연결해 보존하세요. 위 v1.0.0 기록은 과거 자료이며 이번 배포의 근거가 아닙니다. 설치 패키지 스모크 테스트는 [설치 안내](../installation/npm.ko.md), 별도 실행기 호환성 경계는 [독립 실행기 보관 안내](../standalone-runner/archive.ko.md)를 참고하세요.
