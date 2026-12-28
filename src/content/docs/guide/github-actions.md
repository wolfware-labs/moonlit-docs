---
title: GitHub Actions
description: Run Moonlit in GitHub Actions with the setup-moonlit action, which installs the CLI on Linux, macOS and Windows runners and caches plugins
---

The [`setup-moonlit`](https://github.com/wolfware-labs/setup-moonlit) action installs the Moonlit
CLI on Linux, macOS and Windows runners, puts it on `PATH`, and caches the plugin content store
between runs.

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0
- uses: wolfware-labs/setup-moonlit@v1
- run: moonlit run
  env:
    MOONLIT_GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

The `MOONLIT_` prefix is what lets `release.yml` read the token as `$(GITHUB_TOKEN)`: a plain
`GITHUB_TOKEN` in `env` does not [fill it](./concepts/configuration.md#environment-variables-and-env).
Name each secret your pipeline reads the same way, such as `MOONLIT_NPM_TOKEN`.

Works on `ubuntu-*` and `macos-*` runners, and on x86-64 `windows-*` runners. Moonlit does not
publish an ARM Windows build, so `windows-11-arm` is not supported.

## Inputs

| Input | Default | Description |
|---|---|---|
| `version` | `latest` | `latest`, or an exact version such as `1.2.0`. Semver ranges are not supported. If the version actually installed does not match an exact request, the action fails. |
| `cache` | `true` | Cache the Moonlit plugin content directory between runs. |
| `cache-dependency-path` | `release.y*ml` | Glob whose matched files key the plugin cache. |

## Outputs

| Output | Description |
|---|---|
| `version` | The version actually installed. |
| `bin-dir` | The directory added to `PATH`. |
| `cache-dir` | The resolved plugin cache directory for this runner OS. |
| `cache-hit` | `true` on an exact cache key match, `false` on a partial hit against a prefix, or empty when caching was off or skipped. |

## Run a release pipeline

```yaml
name: Release

on:
  push:
    branches: [main]

permissions:
  contents: write
  pull-requests: write
  issues: write

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: wolfware-labs/setup-moonlit@v1
      - run: moonlit run
        env:
          MOONLIT_GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

The [GitHub](../cookbook/semantic-release-github.md) and [npm](../cookbook/npm-release.md) recipes use these `GITHUB_TOKEN` permissions.

- `git.push` needs `contents: write` to push the branch and tags. `gh.create-release` needs it to publish the release.
- `gh.related-items` uses `pull-requests: read` to list pull requests and `issues: read` to look up the issues they close. Each write permission includes read access.
- The recipes pass both lists to `gh.create-release`. The example grants `pull-requests: write` and `issues: write` so it can [comment](https://docs.github.com/en/rest/issues/comments#create-an-issue-comment) on both kinds of items and [add labels](https://docs.github.com/en/rest/issues/labels#add-labels-to-an-issue) if you set `label`.

If you only look up related items, set `pull-requests` and `issues` to `read`. If you skip the lookup and pass neither list to `gh.create-release`, omit both permissions.

`fetch-depth: 0` matters: pipelines that read commit history to decide a version need the full history, and a shallow clone silently gives them the wrong answer.

## Validate the pipeline on pull requests

```yaml
name: Validate pipeline

on:
  pull_request:
    paths: ['release.yml', 'release.yaml']

permissions:
  contents: read

jobs:
  validate:
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: wolfware-labs/setup-moonlit@v1
      - run: moonlit validate
```

:::caution[Why the job skips pull requests from forks]
`moonlit validate` runs the plugins named in the pull request's release file with the permissions that file grants, and any program `exec` allows runs with [the job's own access](./concepts/sandboxing.md#programs-a-plugin-runs). Anyone who can open a pull request from a fork chooses what that file says, so the `if` condition runs the job only for branches in your own repository. GitHub reports a skipped job as successful, so a fork's pull request shows a passing `validate` check although nothing was validated.

The condition does not stop a fork that edits the workflow as well, because a `pull_request` run uses the workflow file from the pull request's merge commit. In a public repository, open **Settings > Actions > General** and, under [**Approval for running fork pull request workflows from contributors**](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository#controlling-changes-from-forks-to-workflows-in-public-repositories), select **Require approval for all external contributors**. Before you approve a run, or run the release file anywhere else, review that file and every change under `.github/workflows/`.

Keep self-hosted runners off public repositories. A program on one can reach whatever the machine can and leave changes behind for later jobs.
:::

## Private plugins

The action does not log in to a registry. Add a step; with no host argument, `moonlit login` targets `registry.moonlit.rs`:

```yaml
- uses: wolfware-labs/setup-moonlit@v1
- run: moonlit login --token "$MOONLIT_TOKEN"
  env:
    MOONLIT_TOKEN: ${{ secrets.MOONLIT_TOKEN }}
```

Pass a host to log in elsewhere, for example `moonlit login ghcr.io --username "$USER" --token "$TOKEN"`.

## How it installs

With the default `version: latest`, the action downloads and runs Moonlit's official installer
script from the latest GitHub release. The installer carries per-target checksums embedded at
release build time and verifies the downloaded archive against them before installing, so the
binary that lands on `PATH` is exactly the one the release produced. Passing an exact `version:`
fetches the installer from that tagged release, which pins the script itself as well, instead of
tracking whatever `latest` resolves to at run time.

## Caching

The plugin content store is cached automatically, keyed on the runner OS and a hash of the files
matched by `cache-dependency-path`. Put `setup-moonlit` **after** `actions/checkout`; before it,
no config file is visible and caching is skipped with a log line saying so.

When the action restores the cache, Moonlit uses the plugin URL scheme to decide
[which files to reuse](../reference/plugin-system.md#the-content-cache).

- For OCI, the key comes from the manifest digest. Moonlit can reuse a restored tag record for
  up to 15 minutes from the original lookup. Pin the digest (`@sha256:...`) to skip that lookup.
- For HTTP and HTTPS, the key comes from the full URL.
  Use a new URL for each version so a restored copy cannot hide an update at the same URL.
- Moonlit reads `file://` plugins directly from disk.

For OCI plugins, Moonlit checks the digest when it downloads the plugin, not when it reuses a
cached copy. Set `cache: 'false'` to turn caching off. Do this for a release job that shares its
cache with jobs that run untrusted code.
