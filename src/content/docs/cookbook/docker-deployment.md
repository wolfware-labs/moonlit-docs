---
title: Docker Deployment
description: A complete Moonlit pipeline that computes the next version, builds a multi-platform Docker image, pushes it to a registry, deploys it over SSH, and tags the release in Git
---

A full pipeline that computes the next version, builds a multi-platform Docker image, pushes it to a registry, deploys it to a remote host with `docker compose`, and tags the release in Git.

The `docker.deploy` step brings the freshly pushed image up on a remote host over SSH. The last stage pushes the version tag that the next run starts from.

## Prerequisites

- A project with a `Dockerfile`
- Git, a checkout of `main` with the full history and all tags, and permission to push to the `origin` remote. Without the tags, the pipeline treats the run as a first release and computes `1.0.0`. In GitHub Actions, set [`fetch-depth: 0`](../guide/github-actions.md#run-a-release-pipeline).
- Access to a Docker registry (Docker Hub, GHCR, etc.) and its credentials
- `docker` (with the `buildx` plugin) available on the machine running Moonlit
- SSH access to the remote Docker daemon and a `docker-compose.yml` in the local pipeline directory that selects the pushed image using `APP_VERSION`
- The `git`, `sr` (Semantic Release), and `docker` plugin references below

## `release.yml`

```yaml
name: "Docker Deployment"

plugins:
  - name: git
    url: "oci://registry.moonlit.rs/wolfware/git:1.0.0"
    permissions:
      exec: ["git"]

  - name: sr
    url: "oci://registry.moonlit.rs/wolfware/semantic-release:1.0.0"

  - name: docker
    url: "oci://registry.moonlit.rs/wolfware/docker:1.0.0"
    permissions:
      exec: ["docker"]
      env: ["APP_VERSION"]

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

  publish:
    - name: login
      run: docker.login
      config:
        registry: "ghcr.io"
        username: $(DOCKER_USERNAME)
        password: $(DOCKER_PASSWORD)
    - name: buildx
      run: docker.setup-buildx
      config:
        platforms: ["linux/amd64", "linux/arm64"]
    - name: buildAndPush
      run: docker.build-and-push
      config:
        builder: $(output:buildx:name)
        tags:
          - "ghcr.io/mycompany/myapp:$(output:version:nextVersion)"
          - "ghcr.io/mycompany/myapp:latest"
        platforms: ["linux/amd64", "linux/arm64"]

  deploy:
    - name: deployToHost
      run: docker.deploy
      condition: $(output:repo:branch) == 'main'
      config:
        host: $(DEPLOY_HOST)
        composeFile: "./docker-compose.yml"
        environment:
          APP_VERSION: $(output:version:nextVersion)

  release:
    - name: createTag
      run: git.tag
      condition: $(output:repo:branch) == 'main'
      config:
        tagName: "v$(output:version:nextVersion)"
    - name: pushTag
      run: git.push
      condition: $(output:repo:branch) == 'main'
```

## Walkthrough

### Plugins

- Git needs `exec: ["git"]` and permission to push to `origin`. If you use an SSH agent, add `SSH_AUTH_SOCK` to Git's [environment grant](../guide/concepts/sandboxing.md#granting-a-variable-a-tool-needs). For an HTTPS helper that relies on `GIT_ASKPASS`, grant that name instead. The plugin can also read each variable you grant.
- Semantic Release uses the commit data from Git and needs no grants.
- Docker runs `docker` and sets `APP_VERSION` for Compose. This pipeline passes the builder name from `setup-buildx` directly to `build-and-push`. If you use an SSH agent, add `SSH_AUTH_SOCK` to the Docker plugin's [environment grant](../guide/concepts/sandboxing.md#granting-a-variable-a-tool-needs). The plugin can read the variables you grant.

Programs the plugins launch [run natively with your own access](../guide/concepts/sandboxing.md#programs-a-plugin-runs), whatever the plugin's other grants.

### Analyze stage

`git.repo-context` reads the branch and `origin`. `git.latest-tag` finds the newest version tag with the `v` prefix. `git.commits` lists commits after that tag, or the full history if no tag matches.

`sr.analyze` counts every commit here, including messages it classifies as `unknown`. The first `haltIf` stops the pipeline when there are no commits.

`sr.calculate-version` reads the parsed commits from `sr.analyze`. The [empty default](../guide/concepts/configuration.md#default-values) selects the initial version when no tag matches. The second `haltIf` stops the pipeline if there is no new version.

### Publish stage

1. `docker.login` authenticates to the registry, feeding the password in over stdin so it never lands on the process argv.
2. `docker.setup-buildx` creates a buildx builder for multi-platform builds and emits its `name`, which the next step picks up.
3. `docker.build-and-push` builds the image for both platforms and pushes it, tagged with the calculated version and `latest`.

### Deploy stage

`condition` limits deployment to `main`. The Docker CLI reads `./docker-compose.yml` locally and connects to the daemon at `host`. With the default `pull: true`, the plugin runs the following command, where `<host>` stands for the configured host.

```text
docker -H <host> compose -f ./docker-compose.yml up -d --pull always
```

- Supply a nonblank `host` and `composeFile`. The plugin rejects `DOCKER_HOST` in `environment`.
- Compose can use `APP_VERSION` to select the image. Each key in `environment` needs an `env` grant.
- The step returns no outputs. Setting `service` fails because the plugin supports Compose only.

### Release stage

`git.tag` tags the checked-out commit. `git.push` pushes `HEAD` to `origin`, then pushes **all local tags**. Check for unrelated tags before running the pipeline. This stage comes last, so after a failed deploy you can run the pipeline again at the same commit.

:::caution[If the tag push fails]
Check whether the tag reached `origin`. Replace `v1.2.3` with the version the run computed:

```bash
git ls-remote --tags origin v1.2.3
```

- If it prints the tag, the release is complete.
- If it prints nothing, fix the cause. In the same checkout, delete the local tag with `git tag -d v1.2.3`; a fresh checkout, such as a new CI job, has no tag to delete. Then run the pipeline again. The rerun pushes and deploys the same version.
:::

Run this pipeline with `main` checked out. A run on another branch still pushes the image but does not deploy or tag it, so a later run can push the same version again. On a detached `HEAD`, as in some CI checkouts, `git.repo-context` returns `HEAD` as the branch, so the run also pushes the image and skips the deploy and the tag.

## Run it

Moonlit fills `$(DOCKER_USERNAME)`, `$(DOCKER_PASSWORD)` and `$(DEPLOY_HOST)` from the `MOONLIT_` host variables:

```bash
export MOONLIT_DOCKER_USERNAME=your_docker_username
export MOONLIT_DOCKER_PASSWORD=your_docker_password
export MOONLIT_DEPLOY_HOST=ssh://deploy@your-host

moonlit run
```

:::caution[Use the `MOONLIT_` names]
A plain `export DOCKER_USERNAME=...` does not fill `$(DOCKER_USERNAME)`. A `.env` file next to `release.yml` takes the plain names, but every program the pipeline runs can read it (see [Environment Variables and `.env`](../guide/concepts/configuration.md#environment-variables-and-env)). `docker.build-and-push` sends that folder to Docker as the build context by default, so list `.env` in `.dockerignore`.
:::

- [Docker Plugin](https://registry.moonlit.rs)
- [Git Plugin](https://registry.moonlit.rs)
- [Semantic Release Plugin](https://registry.moonlit.rs)
- [Sandboxing](../guide/concepts/sandboxing.md)
- [NuGet Release](./nuget-release.md)
