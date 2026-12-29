# WorkRelay 릴리스 절차

[English](rollout.md) | [한국어](rollout.ko.md)

## 패키지 릴리스 전

1. 배포할 소스 커밋과 `packages/workrelay/package.json`의 npm 버전을 확인하세요. 스킬 버전은 `skills/workrelay/VERSION`에서 따로 관리합니다.
2. Node.js 22 이상이 설치된 macOS나 Linux에서 저장소 루트의 `npm ci --ignore-scripts`, `npm test`, `npm run build`를 차례로 실행하세요. 빌드에 쓰는 파일이나 두 버전 중 하나가 바뀌면 다시 빌드하세요.
3. 로컬에서 쓸 패키지는 빈 출력 폴더를 지정해 `npm run pack:workrelay -- --out-dir "$WORKRELAY_BUILD_DIR"`로 만든 뒤, 빌드한 운영체제와 CPU에서 테스트하세요. 패키지를 만들 때 빌드 기록(`.candidate/qualification/build.json`)을 읽어 다른 빌드의 파일이 섞이지 않았는지 확인합니다. 이 기록은 배포 파일에 포함되지 않습니다.

## macOS와 Linux에 함께 배포하기

1. macOS와 glibc 기반 Linux의 arm64·x64 환경에서 같은 커밋을 빌드하세요. 네 환경에서 각각 `NATIVE`를 비어 있는 폴더의 절대 경로로 지정한 뒤, Node.js 22와 C 컴파일러로 아래 명령을 실행하세요.

   ```sh
   node scripts/build-lock.cjs --prebuild "$NATIVE"
   ```

2. `darwin-arm64`, `darwin-x64`, `linux-arm64`, `linux-x64` 폴더를 각각 `flock.node`와 `build.json`이 든 상태로 한곳에 모으세요. `npm run build`를 실행한 환경에서 `NATIVE`는 이 폴더들의 상위 경로로, `OUTPUT`은 별도의 빈 폴더로 지정하세요.

   ```sh
   npm run pack:workrelay -- --out-dir "$OUTPUT" --prebuilds "$NATIVE"
   ```

3. 같은 압축 파일을 네 환경으로 복사하고 SHA-512가 일치하는지 확인하세요. 아래 예시에서 버전을 맞춘 뒤 각 환경에서 설치, 재설치, 중단 후 복구를 테스트하세요.

   ```sh
   node tests/qualification/install.test.cjs "$OUTPUT/workrelay-2.0.0.tgz"
   ```

4. 검증한 파일과 그 파일을 빌드한 커밋의 Git 태그는 별도로 승인받은 뒤 게시하세요. 이전 버전으로 돌아갈 수 있도록 기존 버전과 태그는 보존하세요. 릴리스 이슈에 소스 커밋, 패키지 파일과 무결성 값, npm에 게시된 버전, GitHub Release의 태그와 대상 커밋, 테스트 결과를 기록하세요. [설치 안내](../installation/npm.ko.md)에 따라 게시본을 확인하세요.

## 호환성 확인

필수 검사 [WorkRelay PR verification](../../.github/workflows/verify-pr.yml)에서는 현재 Node.js 동작과 함께 Ruby 테스트 자료, 보관된 `orchestrator`의 검증 결과와 호환되는지 확인합니다. 도구 호환성을 로컬에서 확인하려면 WorkRelay를 먼저 빌드하고 Ruby와 [지정된 테스트 커밋](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3)을 준비하세요. 아래 명령에 `standalone-runner-v0.1.0`에서 체크아웃한 실행 파일의 경로를 넘기세요.

```sh
RUNNER_DIR="/path/to/standalone-runner-checkout"
npm run test:runner-compat -- "$RUNNER_DIR/bin/orchestrator"
```

기존 `orchestrator` 설치를 유지하는 경우 [별도 호환성 안내](../standalone-runner/archive.ko.md)를 참고하세요. 도구의 작업 기록은 스킬 설치 폴더 밖에 두세요.
