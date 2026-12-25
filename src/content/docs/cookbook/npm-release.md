---
title: npm Release
description: A complete Moonlit pipeline that tests a Node.js project, computes the next version, publishes the package to npm, and creates a GitHub release
---

A full pipeline that installs and tests a Node.js project, computes the next version from conventional commits, builds and packs the package, publishes it to an npm registry, and creates a GitHub release.

## Prerequisites

- A Node.js project with a `package.json`, `test` script, and `build` script
- A Git repository with an `origin` remote pointing at `github.com`, using conventional commit messages. The checkout needs the full history and all tags. Without the tags, the pipeline treats the run as a first release and computes `1.0.0`. In GitHub Actions, set [`fetch-depth: 0`](../guide/github-actions.md#run-a-release-pipeline).
- An npm access token with publish permission on the target package
- A GitHub token with permission to create releases and comment on pull requests and issues
- The `git`, `sr` (Semantic Release), `nodejs`, and `gh` (GitHub) plugin references below

## `release.yml`

```yaml
name: "npm Package Release"

plugins:
  - name: git
    url: "oci://registry.moonlit.rs/wolfware/git:1.0.0"
    permissions:
      exec: ["git"]

  - name: sr
    url: "oci://registry.moonlit.rs/wolfware/semantic-release:1.0.0"

  - name: nodejs
    url: "oci://registry.moonlit.rs/wolfware/nodejs:1.0.0"
    config:
      token: $(NPM_TOKEN)
    permissions:
      exec: ["npm"]
      filesystem: read-write

  - name: gh
    url: "oci://registry.moonlit.rs/wolfware/github:1.0.0"
    config:
      token: $(GITHUB_TOKEN)
    permissions:
      network: ["api.github.com"]
      exec: ["git"]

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
    - name: install
      run: nodejs.install
    - name: test
      run: nodejs.test
    - name: build
      run: nodejs.build
      config:
        version: $(output:version:nextVersion)

  publish:
    - name: pack
      run: nodejs.pack
      config:
        version: $(output:version:nextVersion)
    - name: push
      run: nodejs.push
      config:
        package: $(output:pack:packagePath)
        access: "public"

  release:
    - name: related
      run: gh.related-items
      config:
        commits: $(output:commits:details)
    - name: gitTag
      run: git.tag
      config:
        tagName: "v$(output:version:nextVersion)"
    - name: pushTag
      run: git.push
    - name: release
      run: gh.create-release
      config:
        name: "v$(output:version:nextVersion)"
        tag: "v$(output:version:nextVersion)"
        changelog: $(output:changelog:categories)
        prerelease: $(output:version:isPrerelease)
        pullRequests: $(output:related:pullRequests)
        issues: $(output:related:issues)
```

## Walkthrough

### Plugins

- Git needs `exec: ["git"]` and permission to push to `origin`. If you use an SSH agent, add `SSH_AUTH_SOCK` to Git's [environment grant](../guide/concepts/sandboxing.md#granting-a-variable-a-tool-needs). For an HTTPS helper that relies on `GIT_ASKPASS`, grant that name instead. The plugin can also read each variable you grant.
- Semantic Release uses the commit data from Git and needs no grants.
- Node.js runs `npm` and needs `filesystem: read-write` to work with the tarball and the temporary npm configuration.
- GitHub runs `git` to read `origin` and calls `api.github.com` with the configured token. The two GitHub steps need no `sh` or `env` grant.

Programs the plugins launch [run natively with your own access](../guide/concepts/sandboxing.md#programs-a-plugin-runs), whatever the plugin's other grants.

### Analyze stage

`git.repo-context` reads the branch and `origin`. `git.latest-tag` finds the newest version tag with the `v` prefix. `git.commits` lists commits after that tag, or the full history if no tag matches.

`sr.analyze` counts every commit here, including messages it classifies as `unknown`. The first `haltIf` stops the pipeline when there are no commits.

`sr.calculate-version` reads the parsed commits from `sr.analyze`. The [empty default](../guide/concepts/configuration.md#default-values) selects the initial version when no tag matches. The second `haltIf` stops the pipeline if there is no new version. `sr.generate-changelog` groups the commits into categories.

### Build stage

`nodejs.install` runs `npm ci` (or `npm install`, depending on lockfile detection). `nodejs.test` runs the `test` script. A non-zero exit fails the step, which stops the pipeline before anything is published. `nodejs.build` bumps the version with `npm version` and then runs the `build` script.

### Publish stage

`nodejs.pack` sets the same version again with `--allow-same-version`, then packs the package into a `.tgz`. It returns the path as `packagePath`. `nodejs.push` runs `npm publish` on that tarball.

:::caution[Protect the npm token]
The plugin writes the token to `.moonlit/npm-push/.npmrc`. The file gets the permissions your umask allows, so other users on the machine may be able to read it. On a shared machine, run Moonlit with `umask 077`. The plugin attempts cleanup after publishing, but a failed cleanup can leave the file behind.
:::

**npm semver has no build-metadata segment**, so this pipeline uses `nextVersion` everywhere and never `nextFullVersion`: for `nodejs.build`, for `nodejs.pack`, for the Git tag, and for the GitHub release tag.

### Release stage

1. `gh.related-items` uses the commit details from `git.commits` to find merged pull requests and the issues they close.
2. `git.tag` tags the checked-out commit. `git.push` pushes `HEAD` to `origin`, then pushes **all local tags**. Check for unrelated tags before running the pipeline.
3. `gh.create-release` publishes the GitHub release for the pushed tag. It tries to comment on each supplied pull request and issue. If one of those requests fails, the plugin logs a warning and continues.

:::caution[If the tag push or the release fails]
Check whether the tag reached `origin`. Replace `v1.2.3` with the version the run computed:

```bash
git ls-remote --tags origin v1.2.3
```

- If it prints the tag, do not run the pipeline again, since it finds no new commits and stops. Create the GitHub release by hand from that tag. The package is already published.
- If it prints nothing, do not run the pipeline again, since the package is already published. Fix the cause and run `git push origin v1.2.3`, then create the GitHub release by hand. In a fresh checkout, such as a new CI job, first create the tag on the commit the failed run released: `git tag v1.2.3 <commit>`.
:::

## Run it

Moonlit fills `$(NPM_TOKEN)` and `$(GITHUB_TOKEN)` from the `MOONLIT_` host variables:

```bash
export MOONLIT_NPM_TOKEN=your_npm_token
export MOONLIT_GITHUB_TOKEN=your_github_token

moonlit run
```

:::caution[Use the `MOONLIT_` names]
A plain `export NPM_TOKEN=...` does not fill `$(NPM_TOKEN)`. A `.env` file next to `release.yml` takes the plain names, but every program the pipeline runs can read it (see [Environment Variables and `.env`](../guide/concepts/configuration.md#environment-variables-and-env)). `npm pack` also packs that folder, so keep `.env` in `.gitignore` (or in `.npmignore`, if you have one) and check with `npm pack --dry-run`.
:::

- [NodeJs Plugin](https://registry.moonlit.rs)
- [Git Plugin](https://registry.moonlit.rs)
- [Semantic Release Plugin](https://registry.moonlit.rs)
- [GitHub Plugin](https://registry.moonlit.rs)
- [Sandboxing](../guide/concepts/sandboxing.md)
- [Semantic-release → GitHub](./semantic-release-github.md)
