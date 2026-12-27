---
title: Cookbook
description: "Complete release.yml recipes for common Moonlit workflows: Docker images, npm and NuGet packages, GitHub and GitLab releases, and publishing plugins"
---

Practical, end-to-end `release.yml` recipes for common release workflows. Each recipe is a complete pipeline you can adapt directly, with a walkthrough of what every stage and step does.

:::caution[Plugin availability]
The first-party plugins are not published yet, so pipelines that reference them cannot run.
We have not run the recipes against published plugins.
:::

## Recipes

- [Docker Deployment](./docker-deployment.md): version, build a multi-platform image, push it to a registry, and deploy it to a remote host.
- [NuGet Release Pipeline](./nuget-release.md): test, version, build, pack, and publish a NuGet package to nuget.org, then tag the release.
- [Semantic-release to GitHub](./semantic-release-github.md): compute a version and changelog from conventional commits, then publish a GitHub release and notify Slack.
- [npm Release](./npm-release.md): test, version, build, and publish an npm package, then create a GitHub release.
- [GitLab Release](./gitlab-release.md): compute a version and changelog from conventional commits, then publish a GitLab release with merge-request and issue comments.
- [Publish a Plugin](./publish-plugin.md): scaffold, build, inspect, and publish a Moonlit plugin to an OCI registry.

## Recover a failed release

Running the pipeline again after a failure is not always safe. Once a tag exists for the commit, locally or on `origin`, a rerun finds no new commits and stops with success, although the release is unfinished. Once a package version is published, a rerun that computes the same version cannot publish it again.

If the run stopped before it computed a version, it released nothing: fix the cause and run the pipeline again.

Whichever step failed, answer these questions in order. Replace `v1.2.3` with the version the failed run computed, and `<commit>` with the commit it ran on.

1. Is the tag on `origin`?

   ```bash
   git ls-remote origin refs/tags/v1.2.3 'refs/tags/v1.2.3^{}'
   ```

   If the command prints nothing and exits with 0, go to question 2. If it fails, fix the access and ask again.

   For an annotated tag, use the hash on the line ending in `^{}`. The other hash identifies the tag itself. A lightweight tag has just one line. Compare the commit hash with the full hash from `git rev-parse <commit>`.

   - If they match, do not run the pipeline again for this version. Go to [Finish by hand](#finish-by-hand).
   - If they differ, go to [Resolve a version conflict](#resolve-a-version-conflict).

2. Is the package published? This applies only to pipelines that publish an npm or NuGet package. For the others, go to step 3.

   If the publish step succeeded, this run published the package from `<commit>`. Otherwise, check the registry. It can accept a package even if the step reports an error.

   - For npm, run `npm view <package>@1.2.3 version`. It prints the version, or fails with `E404` if the version is not published. Log in first for a private package, since npm also reports `E404` when you have no access.
   - For NuGet, sign in to nuget.org, select **Manage packages** under your account name, and look for the version under both **Published Packages** and **Unlisted Packages**. A new version is [listed as unlisted while nuget.org indexes it](https://learn.microsoft.com/nuget/nuget-org/publish-a-package#package-validation-and-indexing), so search can miss it.

   If the package is not published, go to step 3. If the registry has `1.2.3` but the step did not report success, look for another run that computed the same version. Check the logs of both runs and compare the time of the failed step with the publish time.

   - For npm, find `1.2.3` in the output of `npm view <package> time --json`.
   - For NuGet, use the [`published` field in the package metadata](https://learn.microsoft.com/en-us/nuget/api/registration-base-url-resource) if available. Ignore a date in 1900, which marks an unlisted version.

   A timestamp alone cannot prove which run published the package. If the logs leave any doubt, stop and check with whoever runs the other pipelines.

   If another run published it, do not tag `<commit>`. Follow this procedure for that run and its commit first. Once its tag is on `origin`, return here and [resolve the version conflict](#resolve-a-version-conflict).

   If this run published the package, do not run it again for this version. Push the tag instead.

   - If the checkout has the tag, compare `git rev-parse 'v1.2.3^{commit}'` with `git rev-parse <commit>`. If they differ, delete only the local tag with `git tag -d v1.2.3`. Question 1 established that `origin` has no such tag.
   - If the tag is missing or you just deleted it, create it with `git tag v1.2.3 <commit>`.
   - If `<commit>` is not on `origin` yet, push its branch.
   - Push only this tag with `git push origin v1.2.3`. If the push fails, return to question 1. Once the push succeeds, go to [Finish by hand](#finish-by-hand).

3. With no tag on `origin` and no published package, fix the cause and run the pipeline again. If the checkout has the tag, delete it first with `git tag -d v1.2.3`.

   In the Docker recipe, the image may already be pushed or deployed. The rerun safely pushes and deploys it again. If the publish step reports that the version already exists, the package was published after all, so go back to question 2.

### Finish by hand

Complete the steps that come after the tag and did not finish:

- If the pipeline creates a GitHub or GitLab release, check whether it exists, since the request can succeed and still report an error. If it does not, create it from the tag.
- If the pipeline then sends a notification or passes on the release URL, do that yourself.

The Docker and NuGet recipes have no steps after the tag.

### Resolve a version conflict

Another commit already has `v1.2.3`. Another run may have released it first, or someone may have created the tag by hand. Do not move or delete the tag on `origin` or finish this release by hand. Others may already use that version.

If the failed run published a package as `1.2.3`, the package keeps that version. The registry will not accept it twice. In the Docker recipe, the failed run may have replaced the `1.2.3` image. Rebuild it from the tagged commit if you need the original.

To release your changes under a new version, first check which tag the next run will use.

1. If the checkout has a local `v1.2.3` tag, delete it with `git tag -d v1.2.3`. Then run `git fetch origin --tags`. Continue only if the fetch succeeds.
2. List the tags in the order `git.latest-tag` checks them, newest first by creation date.

   ```bash
   git for-each-ref --sort=-creatordate --format='%(refname:short)' refs/tags
   ```

   Read the first tag that matches the pipeline's prefix and pattern. The recipes use `v` and the default pattern `[0-9]+.[0-9]+.[0-9]+.*`. The match ignores case, so `V1.2.4` counts and `vtest` does not. Each dot can match any character. If no tag matches or you cannot tell which version it represents, stop and check with the release owner.

   - If the first match is `v1.2.3` or a later version, fix the cause of the failure and run the pipeline again on the up-to-date branch. It computes a later version or stops if the tagged release already contains the changes.
   - If the first match is an earlier version, do not run the pipeline. It could compute `1.2.3` again. Find out who created the tag and decide together which commit keeps the version.

## Contributing

Have a useful recipe to share? See the [contribution guidelines](../guide/advanced/contributing.md) for how to propose one.
