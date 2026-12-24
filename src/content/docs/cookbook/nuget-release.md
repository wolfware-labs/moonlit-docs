---
title: NuGet Release Pipeline
description: A complete Moonlit pipeline that tests a .NET project, computes the next version from conventional commits, and packs and publishes it to nuget.org
---

For .NET maintainers who publish to nuget.org: you end up with a `release.yml` that runs your tests, computes the next version from conventional commits, builds and packs the project, publishes the package and tags the release in Git.

A `dotnet.test` stage gates the release on a green test run, and `sr.generate-changelog` writes a changelog alongside the version calculation.

## Prerequisites

- A .NET project you want to package as a NuGet package, plus its test project
- A Git repository
- A NuGet API key with push permission on the target feed
- .NET SDK 10.0.300 or later where the pipeline runs: `dotnet.push` passes the key to `dotnet` in the `NUGET_API_KEY` environment variable, which NuGet reads from that SDK on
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
        baseVersion: $(output:tag:name)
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
        version: $(output:version:nextFullVersion)
        configuration: "Release"
    - name: pack
      run: dotnet.pack
      config:
        project: "./src/MyProject.csproj"
        version: $(output:version:nextFullVersion)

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

| Plugin and use | Permissions |
|---|---|
| `git`: repository context, tagging, pushing | `exec: ["git"]` |
| `sr` (Semantic Release): commit parsing, version, changelog | None, it works from the commit data it is given |
| `dotnet`: test, build, pack, push | `exec: ["dotnet"]`<br>`env: ["NUGET_API_KEY"]`<br>`filesystem: read-write` |

`dotnet` needs `filesystem: read-write` because `pack` and `test` write their output into a `.moonlit/` directory under the working directory. The `env` grant lets the plugin set the API key on the `dotnet` process. Its `nugetApiKey` config is the key `dotnet.push` uses. See [Sandboxing](../guide/concepts/sandboxing.md) for the full permission model.

### Analyze stage

`git.repo-context`, `git.latest-tag`, and `git.commits` establish the current branch, the last release tag, and the commits since it. `sr.analyze` parses those commits as conventional commits, halting the pipeline (via `haltIf`) when none match.

### Test stage

`dotnet.test` runs the test project and parses the resulting TRX file for pass/fail/skip counts. A non-zero exit with reported failures fails the step with `"{failed} test(s) failed."`, stopping the pipeline before anything is released. A failing suite never reaches `build` or `release`.

### Version stage

`sr.calculate-version` computes the next version from the parsed commits and halts cleanly when there's nothing to release. `sr.generate-changelog` groups the same commits into categories such as Features and Bug Fixes, ready for a release notification or a release page.

### Build stage

`dotnet.build` compiles the project with the calculated version baked into its assembly metadata; `dotnet.pack` packs it into a `.nupkg`, emitting `packagePath`.

### Release stage

`dotnet.push` publishes the package to nuget.org (the default `nugetSource`) using the plugin-level `nugetApiKey`. The key reaches `dotnet` in `NUGET_API_KEY`, not on the command line. `git.tag` then records the release as a Git tag, and `git.push` pushes the branch and the new tag to `origin`.

If the push fails, the message points to the cause:

| Message contains | Fix |
|---|---|
| `setting 'NUGET_API_KEY' for 'dotnet' is not permitted` | Add `env: ["NUGET_API_KEY"]` to the `dotnet` plugin's `permissions` |
| `dotnet did not read the API key` | Install .NET SDK 10.0.300 or later |
| `Authentication error` | Check the key and its push permission |

## Run it

Moonlit fills `$(NUGET_API_KEY)` from the host variable `MOONLIT_NUGET_API_KEY`, or from `NUGET_API_KEY` in a `.env` file in the working directory. When both are set, the host variable wins.

```bash
export MOONLIT_NUGET_API_KEY=your_key

moonlit run
```

To use a `.env` file, put `NUGET_API_KEY=your_key` in it, keep the file out of Git and run `moonlit run`.

:::caution[Your project code and the key]
Do not export a plain `NUGET_API_KEY`. Moonlit does not fill `$(NUGET_API_KEY)` from it, and the `env` grant would put it in the environment of every `dotnet` command this plugin runs.

That only keeps the key out of those environments. The programs `dotnet` runs have your own access, so project code, such as a test dependency or an MSBuild task, can still read a `.env` file in the working directory ([Programs a Plugin Runs](../guide/concepts/sandboxing.md#programs-a-plugin-runs)). Use a nuget.org key limited to this package and to push, with a short expiry.
:::

- [Dotnet Plugin](https://registry.moonlit.rs)
- [Git Plugin](https://registry.moonlit.rs)
- [Semantic Release Plugin](https://registry.moonlit.rs)
- [Sandboxing](../guide/concepts/sandboxing.md)
- [Docker Deployment](./docker-deployment.md)
