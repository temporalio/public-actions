# Set up mise

Install mise and the tools defined by the repository. The action retries setup
twice if installation fails.

Use this action on disposable runners. It removes preinstalled .NET, Android,
and Haskell toolchains from standard runner paths to free disk space. On Linux
with `apt-get`, it also updates the system CA certificates.

```yaml
steps:
  - uses: temporalio/public-actions/mise/setup@<commit-sha>
```

| Input | Default | Description |
| --- | --- | --- |
| `version` | `2026.12.0` | Mise version to install. |
| `cache` | `true` | Cache mise and the tools it installs. |
| `app-id` | Empty | GitHub App client ID used to mint an installation token. |
| `private-key` | Empty | GitHub App private key used with `app-id`. Pass it as a secret. |

When both GitHub App inputs are set, the action requests an installation token
with read access to repository contents.
