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
   git ls-remote --tags origin refs/tags/v1.2.3
   ```

   The command prints the tag, or prints nothing and exits with 0. If it fails, fix the access and ask again.

   - If the tag is there, do not run the pipeline again for this version. Go to [Finish by hand](#finish-by-hand).
   - If it is not, go to question 2.

2. Is the package published? This applies only to pipelines that publish an npm or NuGet package. For the others, go to step 3.

   If the publish step succeeded, the package is published. If it failed, or you cannot tell, ask the registry, since a publish can be accepted and still report an error:

   - For npm, run `npm view <package>@1.2.3 version`. It prints the version, or fails with `E404` if the version is not published. Log in first for a private package, since npm also reports `E404` when you have no access.
   - For NuGet, sign in to nuget.org, select **Manage packages** under your account name, and look for the version under both **Published Packages** and **Unlisted Packages**. A new version is [listed as unlisted while nuget.org indexes it](https://learn.microsoft.com/nuget/nuget-org/publish-a-package#package-validation-and-indexing), so search can miss it.

   If the package is not published, go to step 3. If it is, do not run the pipeline again for this version. Push the tag instead:

   - If the checkout does not have the tag, create it with `git tag v1.2.3 <commit>`. A fresh checkout never has it.
   - If `<commit>` is not on `origin` yet, push its branch.
   - Push only this tag with `git push origin v1.2.3`, then go to [Finish by hand](#finish-by-hand).

3. With no tag on `origin` and no published package, fix the cause and run the pipeline again. If the checkout has the tag, delete it first with `git tag -d v1.2.3`.

   In the Docker recipe, the image may already be pushed or deployed. The rerun safely pushes and deploys it again. If the publish step reports that the version already exists, the package was published after all, so go back to question 2.

### Finish by hand

Complete the steps that come after the tag and did not finish:

- If the pipeline creates a GitHub or GitLab release, check whether it exists, since the request can succeed and still report an error. If it does not, create it from the tag.
- If the pipeline then sends a notification or passes on the release URL, do that yourself.

The Docker and NuGet recipes have no steps after the tag.

## Contributing

Have a useful recipe to share? See the [contribution guidelines](../guide/advanced/contributing.md) for how to propose one.
