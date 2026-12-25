---
title: Semantic-release to GitHub
description: A complete Moonlit pipeline that computes a version from conventional commits, tags it, publishes a GitHub release, and posts a Slack notification
---

This pipeline computes a version and changelog from conventional commits, pushes a Git tag, publishes a GitHub release and posts a Slack notification.

## Prerequisites

- A Git repository with an `origin` remote pointing at `github.com`, using [conventional commit](https://www.conventionalcommits.org/) messages. The checkout needs the full history and all tags. Without the tags, the pipeline treats the run as a first release and computes `1.0.0`. In GitHub Actions, set [`fetch-depth: 0`](../guide/github-actions.md#run-a-release-pipeline).
- A GitHub personal access token (or a `GITHUB_TOKEN` from Actions) with permission to create releases and comment on pull requests and issues
- A Slack bot token with permission to post to the target channel
- The `git`, `sr` (Semantic Release), `gh` (GitHub), and `slack` plugin references below

## `release.yml`

```yaml
name: "Semantic Release to GitHub"

plugins:
  - name: git
    url: "oci://registry.moonlit.rs/wolfware/git:1.0.0"
    permissions:
      exec: ["git"]

  - name: sr
    url: "oci://registry.moonlit.rs/wolfware/semantic-release:1.0.0"

  - name: gh
    url: "oci://registry.moonlit.rs/wolfware/github:1.0.0"
    config:
      token: $(GITHUB_TOKEN)
    permissions:
      network: ["api.github.com"]
      exec: ["git"]

  - name: slack
    url: "oci://registry.moonlit.rs/wolfware/slack:1.0.0"
    config:
      token: $(SLACK_TOKEN)
    permissions:
      network: ["slack.com"]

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

  notify:
    - name: announce
      run: slack.send-notification
      config:
        channel: "#releases"
        message: "Released v$(output:version:nextVersion): $(output:release:url)"
```

## Walkthrough

### Plugins

- Git needs `exec: ["git"]` and permission to push to `origin`. If you use an SSH agent, add `SSH_AUTH_SOCK` to Git's [environment grant](../guide/concepts/sandboxing.md#granting-a-variable-a-tool-needs). For an HTTPS helper that relies on `GIT_ASKPASS`, grant that name instead. The plugin can also read each variable you grant.
- Semantic Release uses the commit data from Git and needs no grants.
- GitHub runs `git` to read `origin` and calls `api.github.com` with the configured token. The two GitHub steps need no `sh` or `env` grant.
- Slack sends the notification to `slack.com`.

Programs the plugins launch [run natively with your own access](../guide/concepts/sandboxing.md#programs-a-plugin-runs), whatever the plugin's other grants.

### Analyze stage

`git.repo-context` reads the branch and `origin`. `git.latest-tag` finds the newest version tag with the `v` prefix. `git.commits` lists commits after that tag, or the full history if no tag matches.

`sr.analyze` counts every commit here, including messages it classifies as `unknown`. The first `haltIf` stops the pipeline when there are no commits.

`sr.calculate-version` reads the parsed commits from `sr.analyze`. The [empty default](../guide/concepts/configuration.md#default-values) selects the initial version when no tag matches. The second `haltIf` stops the pipeline if there is no new version. `sr.generate-changelog` groups the commits into categories.

### Release stage

1. `gh.related-items` uses the commit details from `git.commits` to find merged pull requests and the issues they close.
2. `git.tag` tags the checked-out commit. `git.push` pushes `HEAD` to `origin`, then pushes **all local tags**. Check for unrelated tags before running the pipeline.
3. `gh.create-release` publishes the GitHub release for the pushed tag. It tries to comment on each supplied pull request and issue. If one of those requests fails, the plugin logs a warning and continues.

:::caution[If the tag push or the release fails]
Check whether the tag reached `origin`. Replace `v1.2.3` with the version the run computed:

```bash
git ls-remote --tags origin v1.2.3
```

- If it prints the tag, do not run the pipeline again, since it finds no new commits and stops. Create the GitHub release by hand from that tag.
- If it prints nothing, fix the cause. In the same checkout, delete the local tag with `git tag -d v1.2.3`; a fresh checkout, such as a new CI job, has no tag to delete. Then run the pipeline again.
:::

### Notify stage

`slack.send-notification` posts the release URL to `#releases`.

## Run it

Moonlit fills `$(GITHUB_TOKEN)` and `$(SLACK_TOKEN)` from the `MOONLIT_` host variables:

```bash
export MOONLIT_GITHUB_TOKEN=your_github_token
export MOONLIT_SLACK_TOKEN=your_slack_token

moonlit run
```

In GitHub Actions, set them in the step's `env` under the same `MOONLIT_` names (see [GitHub Actions](../guide/github-actions.md)).

:::caution[Use the `MOONLIT_` names]
A plain `export GITHUB_TOKEN=...` does not fill `$(GITHUB_TOKEN)`. A `.env` file next to `release.yml` takes the plain names, but every program the pipeline runs can read it (see [Environment Variables and `.env`](../guide/concepts/configuration.md#environment-variables-and-env)).
:::

- [Git Plugin](https://registry.moonlit.rs)
- [Semantic Release Plugin](https://registry.moonlit.rs)
- [GitHub Plugin](https://registry.moonlit.rs)
- [Slack Plugin](https://registry.moonlit.rs)
- [Sandboxing](../guide/concepts/sandboxing.md)
- [npm Release](./npm-release.md)
- [GitLab Release](./gitlab-release.md)
