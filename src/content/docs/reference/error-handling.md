---
title: Error Handling and Troubleshooting
description: The exit codes moonlit returns, how diagnostics render in pretty, json and plain output, and the messages behind the most common failures
---

This page documents how `moonlit` reports failures: the exit codes it returns, how diagnostics render in each output mode, and the messages behind the most common problems.

## Exit Codes

### Running and validating pipelines

| Code | Meaning |
|---|---|
| `0` | Success. |
| `1` | General or unexpected error (an internal engine failure, an I/O error unrelated to configuration, a missing home directory). |
| `2` | Configuration error: an invalid or missing pipeline file, a YAML validation failure, an unknown plugin/middleware reference, a missing required grant or a bad CLI argument. |
| `3` | Plugin load error: a plugin failed to resolve, download, verify, instantiate, or initialize, or targets a [contract the CLI does not support](./wit-contract.md#supported-versions). |
| `4` | Pipeline execution error: a step without `continueOnError: true` failed, a step timed out, or the run was cancelled. A failure that `continueOnError` lets the run pass leaves the exit code unchanged, but the summary marks the run unsuccessful. |

Both `run` and `validate` can exit with 1 if the engine fails to start. Validation skips the execution phase, so it can return 0, 1, 2 or 3.

### Finding and managing plugins

All four commands return 0 on success, including a search with no matches. Invalid arguments and file errors return 2.

| Command | Other exit codes |
|---|---|
| `search` | 2 for a plain `http://` registry address that is not on this machine. 3 if the address is malformed, the registry cannot be reached or the query fails. |
| `add` | 1 if you decline. 2 for a duplicate entry or a missing `--yes` without a terminal. 3 if a registry lookup, download or component check fails. |
| `update` | 1 if you decline an update or a plugin check fails. Other updates can still apply. 2 for an unknown name or invalid target. 3 if the registry is unreachable or the network fails during a download. |
| `doctor` | 1 if you decline a repair or problems remain, even if other fixes succeed. 3 if Moonlit cannot reach the registry to check or plan repairs. |

Interrupting a prompt returns 1. Other prompt errors return 2. Without a terminal, `update` and `doctor` can still write version-only changes. If a change needs new grants and you omit `--yes`, they exit with 2 and leave the file alone. Exit 3 also leaves the file unchanged.

## How Errors Render

### Pretty and Plain Modes

Configuration and plugin-load errors are rendered as [miette](https://docs.rs/miette) diagnostics: a human-readable message, a labeled span into the offending YAML when the error can be located in the source, and a help footer where one applies (an unsupported plugin URL scheme lists the supported ones, for example). An unresolved plugin alias in a step's `run:` produces:

```
No plugin is declared with the alias 'gh'.
```

The diagnostic code is `moonlit::config::unknown_plugin`. The span points at the `run:` line in the file Moonlit read. A missing pipeline file has code `moonlit::pipeline::manifest` and no span.

`-v`/`--verbose` shows debug and trace step logs in pretty and plain modes. The flag leaves the diagnostic report unchanged.

### JSON Mode

With `--output json`, `run` and `validate` print a top-level diagnostic to stdout as one JSON object. When a diagnostic has a code, the object includes `code`. A contract mismatch also includes a `plugins` array. Each entry has the plugin's `name` and `url`, the contract it was `built_for`, and in `supports` the CLI's own contract, the newest one it [loads](./wit-contract.md#supported-versions). Argument parsing happens before the command runs, and other commands such as `plugin inspect` can report errors on stderr.

```json
{"type":"error","message":"No plugin is declared with the alias 'gh'.","exit_code":2,"code":"moonlit::config::unknown_plugin"}
```

During a run, `--output json` also emits one JSON object per line for every pipeline event as it happens, each tagged with a `type` field: `plugin_resolving`, `plugin_pull_progress`, `plugin_ready`, `step_started`, `step_log`, `step_progress`, `step_skipped`, `step_finished`, `pipeline_halted`, and `pipeline_finished`. For example:

```json
{"type":"step_log","step":"build","level":"info","message":"Restoring packages..."}
{"type":"step_finished","step":"build","result":{"name":"build","successful":true,"skipped":false,"duration_ms":210,"error_message":null,"warnings":[]}}
```

Durations are integer milliseconds. This makes `--output json` suitable for CI systems and other tooling that wants to consume the run as a structured event stream rather than parse human-readable output.

## Common Issues

### Pipeline File Not Found

Moonlit reports `No pipeline file found in '<dir>' (looked for release.yml, release.yaml).` or `Pipeline file '<path>' does not exist.`

Pass the path with `-f` or `--file-path`, or use `moonlit run` or `moonlit validate` from the directory containing `release.yml` or `release.yaml`. Bare `moonlit` prints help. A file you name explicitly can have any extension.

### Invalid `run:` Format

**Symptom**: `'<value>' is not a valid run reference; use the format 'plugin.middleware'.`

**Fix**: A step's `run:` must be exactly `pluginName.middlewareName`, split on the first `.`, with both halves non-empty. See [Step Properties](./config-file.md#step-properties).

### Invalid CPU time limit

`Invalid cpuTimeLimit value: 0s. Expected a duration above zero, such as '90s' or '10m'.` is a configuration error (exit 2). Use a positive duration with a unit. Omit the field to use the 15-minute default.

### Unknown Plugin or Middleware

**Symptom**: `No plugin is declared with the alias '<name>'.` or `The plugin does not export a middleware named '<name>'.`

**Fix**: Check that the plugin's `name:` in `plugins:` matches the alias used before the `.` in `run:`, and that the middleware name after the `.` is one the plugin actually exports. `moonlit plugin inspect <ref>` lists a plugin's middlewares.

### Unknown, Duplicate, or Misspelled Keys

**Symptom**: `Unknown configuration key 'pluigns'.`, `Unknown step key 'contineOnError'.`, `Unknown permissions key 'netwrok'.`, or `Duplicate key 'name'.`

**Fix**: Schema keys are case-sensitive and must be spelled exactly as documented in the [Configuration File Reference](./config-file.md). The diagnostic points at the offending key. Keys inside a `config:` block are free-form and never trigger this.

### Missing Values

**Symptom**: `Key 'plugins' expects a sequence of plugins, but has no value.`, `Key 'build' expects a sequence of steps, but has no value.`, `Key 'build' expects a sequence of steps, but has a mapping.`, or `Expected a mapping for a step.`

**Fix**: Every schema key that is present must carry a value of the right shape. A stage must contain a list of steps, a step must be a mapping, and `plugins` must be a list of plugin mappings.

### Unsupported Plugin URL Scheme

**Symptom**: `Invalid plugin url: <value>. Expected an absolute URL with scheme 'oci', 'file', 'http', or 'https'.`

**Fix**: Use one of `oci://`, `file://`, `http://`, or `https://`. See [Plugin URL Schemes](./config-file.md#plugin-url-schemes). Package-manager references from older Moonlit releases (such as `nuget://`) are not supported.

### No Stages or No Plugins

**Symptom**: `No stages defined. A pipeline needs at least one stage.` or `No plugins declared. Every step runs a middleware from a plugin, so at least one is required.`

**Fix**: A pipeline must declare at least one stage under `stages:`, and at least one entry under `plugins:`.

### Missing Required Permissions

If a plugin asks for required permissions the file doesn't grant, `run` and `validate` stop with `release file does not grant what its plugins need` (exit 2). Review the missing permissions with [`moonlit doctor`](./cli.md#moonlit-doctor). Grant only the access you intend. A program the plugin can start runs with your own access.

### Denied Capability at Run Time

**Symptom**: A step logs a warning such as `blocked from connecting to 'uploads.github.com'`, `blocked from running 'docker'`, or `blocked from using 'GIT_AUTHOR_NAME'`, each followed by the `permissions` key to add, and the step then fails, unless the plugin declared that permission optional and handles the error the refused call returns.

**Fix**: Grant the capability in the plugin's `permissions:` block. The warning names the exact host, program, or variable and the key that allows it. A program given by path, such as `/usr/bin/git`, is not covered by `git`: grant the path, or a pattern for its folder like `/usr/bin/*`. Some refusals name no key, because no grant allows them: setting a variable no grant unlocks, such as `PATH`, `LD_*`, or `DYLD_*`, for a program, setting a name that is not a valid variable name, starting a program outside the working directory, a program path with a `..` component, and, on Windows, a program that names a drive without a root. A program that fails because a host variable it needs is missing, such as `SSH_AUTH_SOCK` for `git` over SSH, logs no warning, since nothing was refused: add the variable to `env`. See [Sandboxing](../guide/concepts/sandboxing.md#programs-a-plugin-runs).

### Plugin Failed to Load

**Symptom**: The plugin-resolution phase reports `failed to load plugin '<name>': ...` and the run stops with exit code `3`. The message says why: the plugin couldn't be pulled (`plugin not found`, `network error while resolving plugin`), its content digest didn't match, authentication failed (`authentication failed for registry`), the artifact isn't a Moonlit plugin (`not a Moonlit/wasm plugin artifact`), it failed to instantiate, or its `init` rejected the plugin-level `config:` (for example `GitHub token is not configured.`).

A plugin built for a [contract the CLI does not support](./wit-contract.md#supported-versions) also causes exit 3. Moonlit reports all such plugins before it instantiates any. What to do depends on the plugin:

- Built for a newer contract: upgrade the CLI.
- From a registry: use the version the report suggests. [`moonlit doctor`](./cli.md#moonlit-doctor) can move to it.
- Your own, built for an earlier minor version: [rebuild it](../guide/advanced/custom-plugins.md#scaffold-a-new-plugin).

**Fix**: Check registry credentials (`moonlit login <host>`), network access to the registry, that the referenced tag or digest exists, and that the plugin's `config:` block carries what it requires. With `--offline`, `offline: no cached plugin for <ref>` means that loading the plugin needed the network, which includes [a cached plugin whose tag was looked up too long ago](./plugin-system.md#the-content-cache).

### Step Failed

**Symptom**: `An error occurred while executing middleware <middleware>: <message>` and exit code `4`.

**Fix**: In pretty or plain output, look for the failure reason next to the failed step. With `--output json`, check `result.error_message` in that step's `step_finished` event. Set `continueOnError: true` on the step if the pipeline should carry on past it.

### Step Timed Out or Plugin Unavailable

- `it reached its CPU time limit of <duration>` names the limit that applied. Check for a loop. If the step needs more time, set [`cpuTimeLimit: 20m`](./config-file.md#step-properties) alongside `run`. If the message is part of a `failed to load plugin '<name>'` error (exit 3), no step setting changes the limit, so fix the plugin or report it to its author.
- `Step '<name>' timed out after <duration>` means the elapsed time ran out. Check the program or service the step was waiting for, and adjust [`--step-timeout`](./config-file.md#step-properties) if needed.
- `Plugin '<name>' unavailable after an earlier failure in this run.` means [the plugin can no longer be used](./config-file.md#step-properties). Look for an earlier trap or CPU time limit error.

### Duplicate Output Key

**Symptom**: `Key '<key>' already exists`

**Fix**: A middleware returned the same output key twice. This is a plugin bug; report it to the plugin's author.

## Next Steps

- [CLI Reference](./cli.md) for `--output`, `-v`, and the commands that can return these codes
- [Configuration File Reference](./config-file.md) for the schema errors are validated against
- [Sandboxing](../guide/concepts/sandboxing.md) for the permissions model behind denied-capability warnings
