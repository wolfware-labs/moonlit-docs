---
title: GitLab Release
description: A complete Moonlit pipeline that computes the next version and changelog from conventional commits, tags it in Git, and publishes a GitLab release
---

This pipeline computes a version and changelog from conventional commits, pushes a Git tag and publishes a GitLab release. It then tries to comment on and label the related merge requests and issues.

## Prerequisites

- A Git repository with an `origin` remote pointing at `gitlab.com` (or a self-hosted instance), using conventional commit messages. The checkout needs the full history and all tags. Without the tags, the pipeline treats the run as a first release and computes `1.0.0`. In GitLab CI, set [`GIT_DEPTH: "0"`](#gitlab-ci).
- A GitLab access token with permission to create releases and comment/label on merge requests and issues
- The `git`, `sr` (Semantic Release), and `gitlab` plugin references below

## `release.yml`

```yaml
name: "GitLab Release"

plugins:
  - name: git
    url: "oci://registry.moonlit.rs/wolfware/git:1.0.0"
    permissions:
      exec: ["git"]

  - name: sr
    url: "oci://registry.moonlit.rs/wolfware/semantic-release:1.0.0"

  - name: gitlab
    url: "oci://registry.moonlit.rs/wolfware/gitlab:1.0.0"
    config:
      token: $(GITLAB_TOKEN)
    permissions:
      network: ["gitlab.com"]
      exec: ["git"]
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
      run: gitlab.related-items
      config:
        commits: $(output:commits:details)
    - name: gitTag
      run: git.tag
      config:
        tagName: "v$(output:version:nextVersion)"
    - name: pushTag
      run: git.push
    - name: release
      run: gitlab.create-release
      config:
        name: "v$(output:version:nextVersion)"
        tag: "v$(output:version:nextVersion)"
        changelog: $(output:changelog:categories)
        prerelease: $(output:version:isPrerelease)
        label: "released"
        mergeRequests: $(output:related:mrs)
        issues: $(output:related:issues)
    - name: exportVars
      run: gitlab.write-variables
      config:
        output:
          RELEASE_URL: $(output:release:url)
```

## Walkthrough

### Plugins

- Git needs `exec: ["git"]` and permission to push to `origin`. If you use an SSH agent, add `SSH_AUTH_SOCK` to Git's [environment grant](../guide/concepts/sandboxing.md#granting-a-variable-a-tool-needs). For an HTTPS helper that relies on `GIT_ASKPASS`, grant that name instead. The plugin can also read each variable you grant.
- Semantic Release uses the commit data from Git and needs no grants.
- GitLab runs `git` to resolve the project from `origin`, calls the API at `gitlab.com` and needs `filesystem: read-write` to append to `moonlit.env`.

Programs the plugins launch [run natively with your own access](../guide/concepts/sandboxing.md#programs-a-plugin-runs), whatever the plugin's other grants.

### Analyze stage

`git.repo-context` reads the branch and `origin`. `git.latest-tag` finds the newest version tag with the `v` prefix. `git.commits` lists commits after that tag, or the full history if no tag matches.

`sr.analyze` counts every commit here, including messages it classifies as `unknown`. The first `haltIf` stops the pipeline when there are no commits.

`sr.calculate-version` reads the parsed commits from `sr.analyze`. The [empty default](../guide/concepts/configuration.md#default-values) selects the initial version when no tag matches. The second `haltIf` stops the pipeline if there is no new version. `sr.generate-changelog` groups the commits into categories.

### Release stage

1. `gitlab.related-items` matches the SHAs from `git.commits` against merge and squash commits, then looks up the issues those merge requests close.
2. `git.tag` tags the checked-out commit. `git.push` pushes `HEAD` to `origin`, then pushes **all local tags**. Check for unrelated tags before running the pipeline.
3. `gitlab.create-release` publishes the GitLab release for the pushed tag. For each supplied merge request and issue, it tries to post a comment and add the `released` label. If one of those requests fails, the plugin logs a warning and continues.
4. `gitlab.write-variables` appends `RELEASE_URL` to `moonlit.env`. Use that file with GitLab CI's `artifacts:reports:dotenv` to pass the URL to later jobs.

:::caution[If the tag push or the release fails]
Check whether the tag reached `origin`. Replace `v1.2.3` with the version the run computed:

```bash
git ls-remote --tags origin v1.2.3
```

- If it prints the tag, do not run the pipeline again, since it finds no new commits and stops. Create the GitLab release by hand from that tag.
- If it prints nothing, fix the cause. In the same checkout, delete the local tag with `git tag -d v1.2.3`; a fresh checkout, such as a new CI job, has no tag to delete. Then run the pipeline again.
:::

GitLab uses `mrs` (merge requests) where GitHub uses `pullRequests`; each related item's `iid` also accepts `number`, so pipelines written against the GitHub plugin's `{number}` shape carry over unchanged. Against a self-hosted GitLab instance, set the `gitlab` plugin's `baseUrl` config and add its host to `network` alongside (or instead of) `gitlab.com`.

## Run it

Moonlit fills `$(GITLAB_TOKEN)` from the `MOONLIT_` host variable:

```bash
export MOONLIT_GITLAB_TOKEN=your_gitlab_token

moonlit run
```

:::caution[Use the `MOONLIT_` names]
A plain `export GITLAB_TOKEN=...` does not fill `$(GITLAB_TOKEN)`. A `.env` file next to `release.yml` takes the plain names, but every program the pipeline runs can read it (see [Environment Variables and `.env`](../guide/concepts/configuration.md#environment-variables-and-env)).
:::

### GitLab CI

Run the release in a branch pipeline, on a runner that has `moonlit` and `git` on its `PATH`:

```yaml
release:
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  variables:
    GIT_DEPTH: "0"
  script:
    - git checkout -B "$CI_COMMIT_BRANCH"
    - moonlit run
```

- `GIT_DEPTH: "0"` fetches the full history of all branches and tags.
- GitLab checks out a commit on a detached `HEAD`, where `git.push` fails and `git.repo-context` returns `HEAD` as the branch. `git checkout -B` puts the commit on a local branch with the right name.
- The rule limits the job to the default branch. GitLab does not set `CI_COMMIT_BRANCH` in merge request and tag pipelines, so the job does not run there.

Name the CI/CD variable `MOONLIT_GITLAB_TOKEN`, mark it masked and protected, and keep the default branch protected. GitLab gives a protected variable only to pipelines on protected branches and tags.

`origin` needs credentials that can push. The CI/CD job token cannot push unless a maintainer turns on [Allow Git push requests to the repository](https://docs.gitlab.com/ci/jobs/ci_job_token/#allow-git-push-requests-to-your-project-repository) for the project. A push with the job token starts no pipelines, so pipelines you run for new tags do not start.

- [GitLab Plugin](https://registry.moonlit.rs)
- [Git Plugin](https://registry.moonlit.rs)
- [Semantic Release Plugin](https://registry.moonlit.rs)
- [Sandboxing](../guide/concepts/sandboxing.md)
- [Semantic-release → GitHub](./semantic-release-github.md)
