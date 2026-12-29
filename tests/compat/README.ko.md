# 전환 전 기록과의 호환 검사 · #125

`npm test`를 실행하려면 Node 22, Git, C 컴파일러, Node 헤더가 필요하다. 현재 WorkRelay는 CLI 실행과 자동 복구 모두 Ruby 없이 동작한다. 기본 CI는 `ruby` 호출을 가로채고 한 번이라도 호출되면 실패한다. 별도 검증에 Ruby 프로그램을 사용할 때는 Ruby 인터프리터를 설치한다.

## 보관한 구현과의 비교

[전환 직전 커밋](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3)이 로컬 Git 객체로 있어야 한다. 얕은 복제본에서는 아래 첫 줄로 가져온다. 이 검사에는 Ruby가 필요하다.

```sh
git fetch --no-tags --depth=1 https://github.com/ohamin26/workrelay.git 6e75e1d7fe92a3b34138709376ff8e40301644f3
npm ci --ignore-scripts
npm run build
npm run build:comparison
npm run test:legacy
```

[검사 도구](legacy.cjs)는 지정된 커밋을 임시 폴더에 풀고 현재 코드의 빌드 결과와 오류를 재현할 소스를 연결한다. 기존 테스트 20개 묶음을 실행해 이전 Ruby 버전과 현재 CLI의 잠금 방식, 기록, 프롬프트, 검증과 PR 처리 동작이 호환되는지 확인한다. [혼용 검사](publication.cjs)에서는 모의 GitHub가 PR 생성 응답을 잃고 목록도 늦게 갱신되는 상황을 만든다. 어느 버전이 먼저 실행돼도 요청을 다시 보내지 않고 기존 PR을 확인하는지 검사한다. 과거 구현을 사용자 홈에 설치하지 않는다.

#137 이후에는 비교 테스트의 임시 복사본에서 실행 대상 목록 세 곳에 WorkRelay의 자체 TypeScript 구현(TS)만 남긴다. Git에 보존한 고정 커밋은 그대로 두고, 각 목록에서 예상한 변경 횟수와 다르면 검사 도구가 실패한다. Ruby와 TS 사이의 검사 입력·판정은 기존 시험을 사용한다. LangGraph까지 포함된 두 후보의 원본 비교는 [당시 체크아웃 재현 절차](../comparison/README.ko.md#121-비교-재현)를 따른다.

<a id="보관한-증거-생산자"></a>

## 이전 도구의 검증 기록 읽기

[별도로 보관한 CLI](../../docs/standalone-runner/archive.ko.md)의 고정 커밋 `9e6631f90e9f2d15bdaf795be2c0362c1798d733`을 별도 Git 저장소에 준비한 후 아래 검사를 실행한다. 이전 버전과 현재 Node 버전이 이 CLI에서 남긴 같은 검증 기록을 읽는다. 로그가 바뀌었거나 다른 커밋의 기록이면 거부해야 한다.

```sh
npm run test:runner-compat -- "$ARCHIVE/bin/orchestrator"
```

필수 PR 검사는 macOS와 Linux에서 기본 테스트와 이전 버전 호환성 테스트를 실행한다. Linux에서는 이전 CLI가 남긴 검증 기록도 확인한다. 모든 테스트에 통과해야 한다.
