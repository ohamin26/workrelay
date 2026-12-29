<a id="workrelay-v100-installation-upgrade-and-rollback"></a>

# WorkRelay v1.0.0 release record

[English](release.md) | [한국어](release.ko.md)

**For current WorkRelay**, follow the [npm installation and upgrade guide](../../installation/npm.md) or the [release workflow](../rollout.md). If you still use the separate `orchestrator`, see the [compatibility guide](../../standalone-runner/archive.md).

<a id="workrelay-v100-설치업그레이드복귀"></a>
<a id="what-changes"></a>
<a id="무엇이-달라지는가"></a>
<a id="clean-installation"></a>
<a id="깨끗한-설치"></a>
<a id="existing-installation-upgrade-and-rollback"></a>
<a id="이미-설치한-경우-교체와-복귀"></a>
<a id="release-owner-checks"></a>
<a id="릴리스-담당자-확인"></a>

## What v1.0.0 verified

On macOS, the release tests verified that tasks could resume with their original requests and verification plans, that earlier installations could be restored and used for tasks started on those versions, and that two projects using the same beta could open PRs. The tests used separate home folders. See the [v1.0.0 release issue](https://github.com/ohamin26/workrelay/issues/11) and [full historical record, including the original commands](https://github.com/ohamin26/workrelay/blob/47a0c46a4cf0bc701c07882190c92de1acc6f9db/docs/self-hosting/stable/release.md).

- [GitHub Release v1.0.0](https://github.com/ohamin26/workrelay/releases/tag/v1.0.0)
- [npm workrelay@1.0.0](https://www.npmjs.com/package/workrelay/v/1.0.0)
