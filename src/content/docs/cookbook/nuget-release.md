---
title: NuGet Release Pipeline
description: A complete Moonlit pipeline that tests a .NET project, computes the next version from conventional commits, and packs and publishes it to nuget.org
---

A full pipeline that runs the test suite, computes the next version from conventional commits, builds and packs the project, publishes the package to nuget.org, and tags the release in Git.

A `dotnet.test` stage gates the release on a green test run, and `sr.generate-changelog` writes a changelog alongside the version calculation.

## Prerequisites

- A .NET project you want to package as a NuGet package, plus its test project
- Git, a checkout with the full history and all tags, and permission to push to the `origin` remote. Without the tags, the pipeline treats the run as a first release and computes `1.0.0`. In GitHub Actions, set [`fetch-depth: 0`](../guide/github-actions.md#run-a-release-pipeline).
- A NuGet API key with push permission on the target feed
- .NET SDK 10.0.300 or later where the pipeline runs. `dotnet.push` passes the key in the `NUGET_API_KEY` environment variable. Older SDKs ignore it.
- The `git`, `sr` (Semantic Release), and `dotnet` plugin references below

## `release.yml`

```yaml
name: "NuGet Package Release"

plugins:
  - name: git
    url: "oci://registry.moonlit.rs/wolfware/git:1.0.0"
    permissions:
      exec: ["git"]

  - name: sr
    url: "oci://registry.moonlit.rs/wolfware/semantic-release:1.0.0"

  - name: dotnet
    url: "oci://registry.moonlit.rs/wolfware/dotnet:1.0.0"
    config:
      nugetApiKey: $(NUGET_API_KEY)
    permissions:
      exec: ["dotnet"]
      env: ["NUGET_API_KEY"]
      filesystem: read-write

stages:
  analyze:
    - name: repo
      run: git.repo-context
    - name: tag
      run: git.latest-tag
      config:
        prefix: "v"
    - name: commits
      run: git.commits
    - name: conventionalCommits
      run: sr.analyze
      haltIf: output.conventionalCommits.commitCount == 0
      config:
        commits: $(output:commits:details)

  test:
    - name: test
      run: dotnet.test
      config:
        project: "./tests/MyProject.Tests.csproj"
        configuration: "Release"

  version:
    - name: version
      run: sr.calculate-version
      haltIf: "!output.version.hasNewVersion"
      config:
        branch: $(output:repo:branch)
        baseVersion: $(output:tag:name:)
        commits: $(output:conventionalCommits:commits)
    - name: changelog
      run: sr.generate-changelog
      config:
        commits: $(output:conventionalCommits:commits)

  build:
    - name: build
      run: dotnet.build
      config:
        project: "./src/MyProject.csproj"
        version: $(output:version:nextVersion)
        configuration: "Release"
    - name: pack
      run: dotnet.pack
      config:
        project: "./src/MyProject.csproj"
        version: $(output:version:nextVersion)

  release:
    - name: push
      run: dotnet.push
      config:
        package: $(output:pack:packagePath)
    - name: createTag
      run: git.tag
      config:
        tagName: "v$(output:version:nextVersion)"
    - name: pushTag
      run: git.push
```

## Walkthrough

### Plugins

- Git needs `exec: ["git"]` and permission to push to `origin`. If you use an SSH agent, add `SSH_AUTH_SOCK` to Git's [environment grant](../guide/concepts/sandboxing.md#granting-a-variable-a-tool-needs). For an HTTPS helper that relies on `GIT_ASKPASS`, grant that name instead. The plugin can also read each variable you grant.
- Semantic Release uses the commit data from Git and needs no grants.
- The .NET plugin runs `dotnet` and needs `filesystem: read-write` for test and package output under `.moonlit/`. The `env: ["NUGET_API_KEY"]` grant lets the plugin set the API key on `dotnet`. The `push` step takes its API key from `nugetApiKey` and its source from `nugetSource`, which defaults to nuget.org.

Programs the plugins launch [run natively with your own access](../guide/concepts/sandboxing.md#programs-a-plugin-runs), whatever the plugin's other grants.

### Analyze stage

`git.repo-context` reads the branch and `origin`. `git.latest-tag` finds the newest version tag with the `v` prefix. `git.commits` lists commits after that tag, or the full history if no tag matches.

`sr.analyze` counts every commit here, including messages it classifies as `unknown`. The first `haltIf` stops the pipeline when there are no commits.

### Test stage

`dotnet.test` runs the test project and parses the resulting TRX file for pass/fail/skip counts. A non-zero exit with reported failures fails the step with `"{failed} test(s) failed."`, stopping the pipeline before anything is released. A failing suite never reaches `build` or `release`.

### Version stage

`sr.calculate-version` reads the parsed commits from `sr.analyze`. When no tag matches, `git.latest-tag` returns an [empty tag name](../guide/concepts/configuration.md#default-values), so `sr.calculate-version` uses its initial version. The second `haltIf` stops the pipeline if there is no new version. `sr.generate-changelog` groups the commits into categories.

### Build stage

`dotnet.build` compiles the project with the calculated version baked into its assembly metadata; `dotnet.pack` packs it into a `.nupkg`, emitting `packagePath`.

### Release stage

`dotnet.push` publishes the package to nuget.org. It passes the configured API key to `dotnet` in `NUGET_API_KEY`. `git.tag` tags the checked-out commit. `git.push` pushes `HEAD` to `origin`, then pushes **all local tags**. Check for unrelated tags before running the pipeline.

If the push fails, the message points to the cause.

| Message contains | Fix |
|---|---|
| `setting 'NUGET_API_KEY' for 'dotnet' is not permitted` | Add `env: ["NUGET_API_KEY"]` to the `dotnet` plugin's `permissions` |
| `dotnet did not read the API key` | Install .NET SDK 10.0.300 or later |
| `Authentication error` | Check the key and its push permission |

## Run it

Moonlit fills `$(NUGET_API_KEY)` from the `MOONLIT_NUGET_API_KEY` host variable.

```bash
export MOONLIT_NUGET_API_KEY=your_nuget_api_key

moonlit run
```

If a run fails, read [Recover a failed release](./index.md#recover-a-failed-release) before you run the pipeline again.

:::caution[Use the `MOONLIT_` name]
A plain `export NUGET_API_KEY=...` does not fill `$(NUGET_API_KEY)`. The `env` grant passes that plain variable to every `dotnet` command this plugin runs, including your project's build and test code. A `.env` file next to `release.yml` takes the plain name, but every program the pipeline runs can read it (see [Environment Variables and `.env`](../guide/concepts/configuration.md#environment-variables-and-env)). Use a short-lived key limited to this package.
:::

- [Dotnet Plugin](https://registry.moonlit.rs)
- [Git Plugin](https://registry.moonlit.rs)
- [Semantic Release Plugin](https://registry.moonlit.rs)
- [Sandboxing](../guide/concepts/sandboxing.md)
- [Docker Deployment](./docker-deployment.md)
