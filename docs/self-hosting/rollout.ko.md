# WorkRelay 릴리스 절차

[English](rollout.md) | [한국어](rollout.ko.md)

이 문서는 현재 스킬/패키지 릴리스 검사를 안내합니다. 독립 실행기의 과거 자체 적용 절차는 현재 WorkRelay 릴리스에 포함되지 않습니다. 실행기는 별도 제품입니다. 기존 실행기 설치를 유지할 때만 [고정 보관 안내](../standalone-runner/archive.ko.md)를 참고하세요.

## 패키지 릴리스 전

1. 대상 소스 커밋과 `packages/workrelay/package.json`의 npm 버전을 확인합니다. 스킬 내부 `skills/workrelay/VERSION`은 npm 패키지 버전과 별개입니다.
2. Node.js 22 이상이 설치된 macOS 또는 Linux에서 저장소 루트의 `npm ci --ignore-scripts`와 `npm test`를 차례로 실행합니다. 실행기 빌드와 현재 Node 기반 검사가 이어집니다.
3. 보관된 검증 실행기와의 호환성을 확인할 때는 `standalone-runner-v0.1.0` 원본을 체크아웃하고 실행 파일 경로를 넘겨 별도 검사를 실행합니다.

   ```sh
   RUNNER_DIR="/path/to/standalone-runner-checkout"
   npm run test:runner-compat -- "$RUNNER_DIR/bin/orchestrator"
   ```

   선택형 검사에는 Ruby와 [고정된 호환성 시험 자료](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3)가 필요합니다. 로컬에서 해당 커밋을 참조할 수 있는 상태로 현재 Node 실행기를 빌드한 뒤 검사하세요. 일반 WorkRelay 실행에는 Node.js 22 이상이 필요합니다.
4. 현재 체크아웃에서 `npm run build`를 실행합니다. 빌드 입력이나 스킬·npm 버전이 바뀌면 다시 빌드하세요. 패키징 도구는 운영체제·CPU와 스테이징된 실행 파일을 로컬 빌드 기록(`.candidate/qualification/build.json`)과 대조합니다. 이 기록은 파일 혼합을 탐지하는 용도로만 사용하며 배포물에 포함되지 않습니다. 비어 있는 출력 디렉터리를 지정해 `npm run pack:workrelay -- --out-dir "$WORKRELAY_BUILD_DIR"`로 tarball을 만들고, 빌드한 운영체제와 CPU 아키텍처에서 시험합니다.
5. 별도 승인 후 검토된 정확한 패키지 산출물과 일치하는 Git 태그/커밋만 게시합니다. 기존 npm 버전이나 태그를 덮어쓰지 마세요. 이전 버전을 복귀용으로 보존하고 실행기 상태를 스킬 설치에 복사하지 마세요.

## macOS와 Linux에 함께 배포하기

4단계에서 만든 파일은 빌드한 환경에서만 쓸 수 있습니다. npm에 게시할 때는 같은 커밋을 macOS와 glibc 기반 Linux의 arm64, x64 환경에 각각 준비하세요. 각 환경에서 Node.js 22와 C 컴파일러로 아래 명령을 실행합니다. `NATIVE`에는 빌드 결과를 모을 빈 폴더의 절대 경로를 지정하세요.

```sh
node scripts/build-lock.cjs --prebuild "$NATIVE"
```

네 환경에서 만든 폴더(`darwin-arm64`, `darwin-x64`, `linux-arm64`, `linux-x64`)를 `flock.node`와 `build.json`이 들어 있는 상태로 한곳에 모읍니다. `npm run build`를 마친 환경에서 `NATIVE`를 이 폴더들의 상위 경로로, `OUTPUT`을 비어 있는 별도 폴더로 지정하세요.

```sh
npm run pack:workrelay -- --out-dir "$OUTPUT" --prebuilds "$NATIVE"
```

완성된 파일을 네 환경에 복사하고 SHA-512가 모두 같은지 확인하세요. 아래 예시에서 버전을 맞춘 뒤 각 환경에서 설치, 재설치, 중단 후 복구를 확인합니다. 네 곳에서 모두 통과한 파일을 그대로 게시하세요.

```sh
node tests/qualification/install.test.cjs "$OUTPUT/workrelay-2.0.0.tgz"
```

[GitHub Actions 워크플로](../../.github/workflows/verify-pr.yml)는 필수 검사 **WorkRelay PR verification**의 결과를 보고합니다. 현재 Node 검사와 함께 고정된 Ruby 시험 자료 및 보관 실행기의 검증 근거 호환성을 별도로 확인합니다. 소스·패키지·릴리스의 검증 결과는 해당 릴리스 이슈에 기록하세요. [v1.0.0 릴리스 기록](stable/release.ko.md)은 당시 결과를 담고 있습니다.

이번 소스 변경의 배포 근거는 릴리스 이슈에 함께 기록합니다. 검토한 소스 커밋, 패키지 tarball/무결성, 라이브 npm 버전, Git 태그/Release 대상, 검증 결과를 연결해 보존하세요. 위 v1.0.0 기록은 과거 자료이며 이번 배포의 근거가 아닙니다. 설치 패키지 스모크 테스트는 [설치 안내](../installation/npm.ko.md), 별도 실행기 호환성 경계는 [독립 실행기 보관 안내](../standalone-runner/archive.ko.md)를 참고하세요.
