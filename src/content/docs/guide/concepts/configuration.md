---
title: Configuration
description: How Moonlit layers pipeline configuration from several sources, substitutes values with $(...), and uses variables, arguments and conditions
---

Moonlit pipelines are YAML files. Most of what makes them dynamic comes from four pieces: the
accumulator that layers configuration from several sources, `$(...)` value substitution,
`condition` and `haltIf` expressions, and scalar coercion. This page covers all four. For the full
property-by-property schema, see the
[Configuration File Reference](../../reference/config-file.md).

## Configuration File Structure

```yaml
name: "My Pipeline"

plugins:
  - name: plugin1
    url: "oci://registry.example.com/namespace/plugin1:1.0.0"
    config: {} # Plugin settings

stages:
  stage1:
    - name: step1
      run: "plugin1.middleware1"
      config: {} # Step settings
```

- `name` is the pipeline's name.
- `plugins` lists the plugins the pipeline uses (see [Plugins System](./plugins.md)).
- `stages` is an ordered map of stage name to a list of steps (see
  [Stages and Steps](./stages-steps.md)).
- `config` holds settings for a plugin or step. If there are no settings, use `config: {}` or omit
  the key. A comment alone leaves the value empty.
- `variables` holds values you can reference throughout the pipeline.
- `arguments` holds values that can be overridden from the command line.

## The Accumulator: Configuration Layering

Moonlit builds configuration as an ordered stack of layers. Later layers win:

1. The base layer: a `.env` file in the folder that holds the release file, plus host environment
   variables prefixed `MOONLIT_` with the prefix stripped (see
   [Environment Variables and `.env`](#environment-variables-and-env)).
2. The release layer: `vars:<name>` and `args:<name>` from the YAML's `variables` and `arguments`
   sections. A CLI `--arg key=value` entry overrides the YAML `arguments`.
3. The plugin layer, one per plugin at load time: the plugin's `config:` block, `$(...)`-substituted
   against layers 1 and 2.
4. The step layers, during the run: the `config:` of each step that runs, substituted against
   everything accumulated so far.
5. The output layers: when a step's middleware succeeds, its outputs are flattened into the
   accumulator under `output:<stepName>:<key>`. Nested structures flatten with `:`, and arrays use
   numeric indices, so you get paths like `output:commits:details:0:sha`.

This layering is what lets a later step read an earlier step's output, and what lets a step override
plugin-level config for its own call.

## Environment Variables and `.env`

`$(NAME)` does not read your shell's environment as it is. To give it a value, use one of these:

| You set | What `$(GITHUB_TOKEN)` gets |
|---|---|
| `MOONLIT_GITHUB_TOKEN` on the host | That value |
| `GITHUB_TOKEN=...` in `.env` | That value |
| Both of the above | The host variable's value |
| `GITHUB_TOKEN` on the host, without the prefix | Nothing from that variable |

The `.env` file goes in the same folder as the pipeline file you run: `release.yml` or `release.yaml` by default, or the file you pass with `-f`. [`permissions.env`](./sandboxing.md) is a different
control: it sets which host variables a plugin and its programs can see, and does not fill `$(...)`.

:::caution[Secrets and the programs a pipeline runs]
A `MOONLIT_` variable is not passed to the programs a pipeline runs unless `permissions.env` covers its name. They still run as your user and may be able to read it from the `moonlit` process, so use narrow, short-lived tokens.

Every program the pipeline runs can read a `.env` file in that folder, such as a test script or a build tool, because it [runs with your own access](./sandboxing.md#programs-a-plugin-runs). Keep the file out of Git and out of what you publish: list it in `.dockerignore` if you build an image from that folder, and check `npm pack --dry-run` if you publish an npm package from it.
:::

## `$(...)` Value Substitution

In `config:` blocks and in `condition` and `haltIf`, `$(...)` resolves a path against the accumulator described above. The inner text can't contain a `)`.

There are two substitution modes for `config:` values. [Conditions](#conditions-condition-and-haltif) insert each value as a literal instead.

Whole-string substitution happens when the entire value is a single `$(...)` expression, as in
`commits: $(output:commits:details)`. The expression is replaced by the *resolved value itself*,
which may be a string, a map, or a list. That is how maps and lists, and not only strings, travel
between steps.

Embedded substitution happens when `$(...)` appears inside a larger string, as in
`"v$(output:version:nextVersion)"`. Each occurrence is replaced by the value's string form.
[Default Values](#default-values) says what a missing path gives.

An empty or whitespace-only input resolves to `null`. A string containing no `$(...)` at all comes
back unchanged.

### Default Values

A missing path with no colon gives this:

| Where `$(...)` is | Result |
|---|---|
| A whole `config:` value | `null` |
| Inside a longer string | An empty string |
| A `condition` or `haltIf`, even as the whole expression | An empty string |

With a colon, Moonlit first looks up the entire path inside `$(...)`. If that fails, it splits at the last colon, looks up the part on the left and uses the text on the right as a literal default if that lookup fails too. If the left part is found, its value is the result, which can be a whole map.

For example, `$(output:tag:name)` returns the tag name when `git.latest-tag` finds a match and an empty string when it finds none. The `name` key exists in both cases.

The recipes use `$(output:tag:name:)` for `baseVersion`. If the `tag` step publishes no outputs, the trailing colon supplies an empty default. Without that colon, both lookups would fail and Moonlit would use the word `name`. With an empty `baseVersion`, `sr.calculate-version` uses its initial version, `1.0.0` by default. A checkout without tags looks the same as a first release, so fetch the full history and all tags before you run a release pipeline.

```yaml
config:
  configuration: $(BUILD_CONFIGURATION:Release)
```

If neither `MOONLIT_BUILD_CONFIGURATION` on the host nor `BUILD_CONFIGURATION` in `.env` is set, this resolves to `Release`.

### Common Examples

```yaml
config:
  token: $(GITHUB_TOKEN)                    # MOONLIT_GITHUB_TOKEN, or GITHUB_TOKEN in .env
  branch: $(output:repo:branch)             # output from an earlier step
  version: $(vars:versionPrefix)$(output:version:nextVersion)  # embedded, mixed sources
```

## Variables and Arguments

### Variables

`variables` defines values you can reference throughout the pipeline via `$(vars:name)`:

```yaml
variables:
  projectName: "MyProject"
  buildConfiguration: "Release"
```

```yaml
config:
  project: "./src/$(vars:projectName).csproj"
  configuration: $(vars:buildConfiguration)
```

### Arguments

`arguments` defines values that can be overridden from the command line, referenced via `$(args:name)`:

```yaml
arguments:
  environment: "production"
  skipTests: false
```

```yaml
config:
  environment: $(args:environment)
```

Command-line `--arg key=value` entries take precedence over the values declared in `arguments`.

## Conditions (`condition` and `haltIf`)

Steps can carry a `condition`, which decides whether the step runs, and a `haltIf`, which can stop the pipeline after it. [Step Properties](../../reference/config-file.md#step-properties) gives the effect of each. Both are expressions evaluated with an embedded expression engine, exposing a single variable, `output`, built from the accumulated `output:` section:

```yaml
condition: $(output:repo:branch) == 'main'
haltIf: "!output.version.hasNewVersion"
```

A few things to know about how these are evaluated:

- Supported operators: `==`, `!=`, `>`, `<`, `>=`, `<=`, `&&`, `||`, `!`, parentheses, string literals (single or double quotes), and numeric literals.
- Both dot-notation (`output.version.hasNewVersion`) and `$(...)` substitution
  (`$(output:version:hasNewVersion)`) work. Substitution runs over the condition string *before*
  evaluation, inlining a resolved value as a boolean, a number, or a quoted string, and a
  [missing path with no colon](#default-values) as an empty string. Identifier resolution is
  case-insensitive.
- Values are coerced before comparison, so `output.version.isPrerelease == true` compares booleans and `output.test.failed > 0` compares numbers. Datetime-shaped strings compare as datetimes.
- Expressions run in a bounded evaluator with no access to the filesystem, network, or environment; only `output` is in scope.
- Anything other than a boolean `true` result is treated as `false`.
- [Step Properties](../../reference/config-file.md#step-properties) says what an evaluation error does.

## Scalar Coercion

Configuration values are parsed as raw strings and only coerced to a typed value when a middleware binds them, or when building a condition's `output` scope. The coercion order is fixed: `bool` first (`true` or `false`, case-insensitive), then integer, then floating point, then datetime, and `string` if nothing else matched. Datetimes are recognized in RFC 3339 form with an offset, as `YYYY-MM-DDTHH:MM:SS` or `YYYY-MM-DD HH:MM:SS` (taken as UTC), or as a bare `YYYY-MM-DD` date.

## Example: Complete Configuration

Set `MOONLIT_GITHUB_TOKEN` on the host. Check out an up-to-date branch by name. You need permission to push it to `origin`. If you use an SSH agent, add `SSH_AUTH_SOCK` to Git's [environment grant](./sandboxing.md#granting-a-variable-a-tool-needs). For an HTTPS helper that relies on `GIT_ASKPASS`, grant that name instead. The plugin can also read each variable you grant. With a detached `HEAD`, `git push origin HEAD` has no branch to push to. The checkout needs the full history and all tags. Without the tags, the run computes `1.0.0` as if it were the first release.

The run tags the checked-out commit and pushes it before it creates the GitHub release. The `git.push` step pushes `HEAD` to `origin`, then pushes **all local tags**. Check for unrelated tags before running the pipeline. If a run fails, read [Recover a failed release](../../cookbook/index.md#recover-a-failed-release) before you run the pipeline again.

```yaml
name: "Package Release"

variables:
  projectPath: "./src/MyProject.csproj"
  versionPrefix: "v"

arguments:
  configuration: "Release"
  skipPush: false

plugins:
  - name: git
    url: "oci://registry.moonlit.rs/wolfware/git:1.0.0"
    permissions:
      exec: ["git"]
  - name: gh
    url: "oci://registry.moonlit.rs/wolfware/github:1.0.0"
    config:
      token: $(GITHUB_TOKEN)
    permissions:
      network: ["api.github.com"]
      exec: ["git"]
  - name: sr
    url: "oci://registry.moonlit.rs/wolfware/semantic-release:1.0.0"
  - name: dotnet
    url: "oci://registry.moonlit.rs/wolfware/dotnet:1.0.0"
    permissions:
      exec: ["dotnet"]
      filesystem: read-write

stages:
  analyze:
    - name: repo
      run: git.repo-context
    - name: tag
      run: git.latest-tag
      config:
        prefix: $(vars:versionPrefix)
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
    - name: changelog
      run: sr.generate-changelog

  build:
    - name: build
      run: dotnet.build
      config:
        project: $(vars:projectPath)
        version: $(output:version:nextVersion)
        configuration: $(args:configuration)
    - name: pack
      run: dotnet.pack
      config:
        project: $(vars:projectPath)
        version: $(output:version:nextVersion)

  release:
    - name: gitTag
      run: git.tag
      condition: $(args:skipPush) == false
      config:
        tagName: "$(vars:versionPrefix)$(output:version:nextVersion)"
    - name: pushTag
      run: git.push
      condition: $(args:skipPush) == false
    - name: createRelease
      run: gh.create-release
      condition: $(args:skipPush) == false
      config:
        name: "Release $(output:version:nextVersion)"
        tag: "$(vars:versionPrefix)$(output:version:nextVersion)"
        changelog: $(output:changelog:categories)
        prerelease: $(output:version:isPrerelease)
```

## Using the Configuration File

By default, `moonlit run` looks for `release.yml` in the current directory, then `release.yaml`. Point it at a different file with `-f`:

```bash
moonlit run -f ./path/to/release.yml
```

See the [CLI Reference](../../reference/cli.md) for `--file-path` and the other command-line options. The pipeline runs in the directory containing the file.

## Next Steps

- Explore the [CLI Reference](../../reference/cli.md) for command-line options
- Learn about [creating custom plugins](../advanced/custom-plugins.md)
- See the [Configuration File Reference](../../reference/config-file.md) for all configuration options
