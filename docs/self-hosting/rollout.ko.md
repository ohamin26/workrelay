# WorkRelay 릴리스 절차

[English](rollout.md) | [한국어](rollout.ko.md)

이 문서는 WorkRelay 스킬과 npm 패키지를 배포하기 전에 확인할 내용을 안내합니다. 과거에 별도로 사용하던 `orchestrator` 설치를 유지할 때는 [보관 안내](../standalone-runner/archive.ko.md)를 참고하세요.

## 패키지 릴리스 전

1. 대상 소스 커밋과 `packages/workrelay/package.json`의 npm 버전을 확인합니다. 스킬 내부 `skills/workrelay/VERSION`은 npm 패키지 버전과 별개입니다.
2. Node.js 22 이상이 설치된 macOS 또는 Linux에서 저장소 루트의 `npm ci --ignore-scripts`와 `npm test`를 차례로 실행합니다. 이 과정에서 Node.js용 WorkRelay를 빌드하고 테스트합니다.
3. 보관된 `orchestrator`가 남긴 검증 결과와 호환되는지 확인하려면 `standalone-runner-v0.1.0` 원본을 체크아웃하세요. 그다음 아래처럼 실행 파일 경로를 지정합니다.

   ```sh
   RUNNER_DIR="/path/to/standalone-runner-checkout"
   npm run test:runner-compat -- "$RUNNER_DIR/bin/orchestrator"
   ```

   이 검사를 하려면 Ruby와 [지정된 커밋의 테스트 자료](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3)가 필요합니다. 로컬에서 해당 커밋을 참조할 수 있는지 확인하고, Node.js용 WorkRelay를 빌드한 뒤 검사하세요. 일반 WorkRelay 실행에는 Node.js 22 이상이 필요합니다.
4. 현재 체크아웃에서 `npm run build`를 실행합니다. 빌드 입력이나 스킬·npm 버전이 바뀌면 다시 빌드하세요. 패키지를 만들 때 운영체제와 CPU, 패키지에 넣을 실행 파일이 빌드 기록(`.candidate/qualification/build.json`)과 맞는지 확인합니다. 이 기록은 서로 다른 빌드의 파일이 섞였는지 확인하는 데만 쓰고 배포 파일에는 넣지 않습니다. 비어 있는 출력 폴더를 지정해 `npm run pack:workrelay -- --out-dir "$WORKRELAY_BUILD_DIR"`로 압축 파일을 만든 뒤, 빌드에 사용한 운영체제와 CPU 아키텍처에서 테스트합니다.
5. 배포는 별도로 승인받은 뒤 진행합니다. 검토한 패키지 파일을 그대로 게시하고, Git 태그가 그 패키지를 빌드한 커밋을 가리키는지 확인하세요. 문제가 생기면 이전 버전으로 돌아갈 수 있도록 기존 npm 버전과 태그를 보존하세요. 작업 진행 기록은 스킬 설치 폴더 밖에 두세요.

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

필수 검사 **WorkRelay PR verification**은 [GitHub Actions 워크플로](../../.github/workflows/verify-pr.yml)에서 결과를 확인할 수 있습니다. 현재 Node.js 테스트를 실행한 뒤, 지정된 Ruby 테스트 자료와 보관된 `orchestrator`의 검증 결과를 사용해 호환성을 별도로 확인합니다. 소스와 패키지, 릴리스를 확인한 결과는 해당 릴리스 이슈에 남기세요. [v1.0.0 릴리스 기록](stable/release.ko.md)은 당시 결과를 담고 있습니다.

릴리스 이슈에는 검토한 소스 커밋과 패키지 파일의 무결성 값, npm에 실제로 게시된 버전, GitHub Release의 태그와 대상 커밋을 검증 결과와 함께 남기세요. 위 v1.0.0 기록은 당시 배포에만 해당합니다. 설치 직후 기본 동작을 확인하는 방법은 [설치 안내](../installation/npm.ko.md), 이전 `orchestrator`와의 호환 범위는 [보관 안내](../standalone-runner/archive.ko.md)를 참고하세요.
