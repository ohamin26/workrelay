# 전환 전 기록과의 호환 검사 · #125

`npm test`는 Node 22와 Git, C 컴파일러와 Node 헤더로 실행한다. 현재 CLI와 감독기는 Ruby를 요구하지 않는다. 기본 CI는 `ruby` 호출을 가로채고 한 번이라도 호출되면 실패한다. 외부 검증기로 Ruby 프로그램을 선택할 때는 해당 인터프리터를 별도로 준비한다.

## 보관한 구현과의 비교

[전환 직전 커밋](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3)이 로컬 Git 객체로 있어야 한다. 얕은 복제본에서는 아래 첫 줄로 가져온다. 이 검사에는 Ruby가 필요하다.

```sh
git fetch --no-tags --depth=1 https://github.com/ohamin26/workrelay.git 6e75e1d7fe92a3b34138709376ff8e40301644f3
npm ci --ignore-scripts
npm run build
npm run build:comparison
npm run test:legacy
```

[검사 도구](legacy.cjs)가 고정한 커밋을 임시 디렉터리에 풀고, 현재 트리의 빌드 결과와 장애 주입에 쓸 소스를 연결한다. 원본 20개 묶음을 실행하고, 이전 실행기와 현재 CLI의 잠금·기록·프롬프트·검증·원격 인계 호환성을 대조한다. [혼용 검사](publication.cjs)는 모의 GitHub에서 PR 생성 응답 유실과 목록 지연을 겹치고, 어느 쪽이 먼저 실행해도 재전송 없이 인계하는지 확인한다. 과거 구현을 사용자 홈에 설치하지 않는다.

#137 이후 감독기 비교의 호환 검사는 임시 복사본에서 실행 대상 목록 세 곳을 자체 감독기(TS)로 제한한다. Git에 보존한 고정 커밋은 그대로 두고, 각 목록에서 예상한 변경 횟수와 다르면 검사 도구가 실패한다. Ruby와 TS 사이의 검사 입력·판정은 기존 시험을 사용한다. LangGraph까지 포함된 두 후보의 원본 비교는 [당시 체크아웃 재현 절차](../comparison/README.ko.md#121-비교-재현)를 따른다.

## 보관한 증거 생산자

[보관 실행기](../../docs/standalone-runner/archive.ko.md)의 고정 커밋 `9e6631f90e9f2d15bdaf795be2c0362c1798d733`을 별도 Git 저장소에 준비한 후 아래 검사를 실행한다. 이전 소비자와 현재 Node 소비자가 같은 생산자의 증거를 확인한다. 변경된 로그나 다른 커밋의 증거는 거부해야 한다.

```sh
npm run test:runner-compat -- "$ARCHIVE/bin/orchestrator"
```

macOS와 Linux의 기본 검사와 보관 구현 비교, Linux의 증거 생산자 검사를 모두 통과해야 필수 PR 검사가 성공한다.
