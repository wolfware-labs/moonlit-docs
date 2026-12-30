---
title: Command Line Interface
description: "Run and validate pipelines, find and manage plugins, and sign in to registries with the Moonlit CLI"
---

Use `moonlit` to run a pipeline, check a release file or manage the plugins it uses.

## Synopsis

```bash
moonlit [--output <pretty|json|plain>] [-v|--verbose] <command> [<args>]
```

With no command, `moonlit` prints its help text. Use [`moonlit version`](#moonlit-version) to see the version banner.

## Global Flags

You can pass these flags before or after the command. Their effect depends on the command.

| Flag | Description |
|---|---|
| `--output <pretty\|json\|plain>` | Defaults to `pretty` when stderr is a terminal and `plain` otherwise. Select `json` explicitly for structured output from `run`, `validate`, `search`, `plugin inspect`, `plugin publish` or `cache ls`. For `add`, `update` and `doctor`, the mode controls consent screen styling. Other commands ignore it. |
| `-v`, `--verbose` | Show `DEBUG` and `TRACE` step logs in pretty and plain output. Plugin versions and step names already appear without this flag. It leaves error reports and JSON events unchanged. |

`moonlit --help` and `moonlit <command> --help` print usage for any command.

## `moonlit run`

Runs a release pipeline.

```text
moonlit run [-f|--file-path <path>] [-s|--stages <name>]... [-a|--arg <key=value>]... [--offline] [--step-timeout <duration>] [--dry-run]
```

| Flag | Description |
|---|---|
| `-f`, `--file-path <path>` | File to run. Moonlit looks for `release.yml` in the current directory, then `release.yaml`. An explicit path can have any extension or none. Relative paths start in the current directory. The pipeline runs in the file's parent directory. |
| `-s`, `--stages <name>` | Run only the named stage(s). Repeatable and/or comma-separated (`-s build,test` and `-s build -s test` are equivalent). Stage names are matched case-insensitively. Default: all stages. |
| `-a`, `--arg <key=value>` | Set a pipeline argument, overriding the same key under the YAML's `arguments:` section. Repeatable. Split on the first `=`, so the value may itself contain `=`. An entry without an `=`, or with an empty key, is rejected at argument-parsing time with `expected key=value, got '<value>'`. |
| `--offline` | Fail when [loading a plugin](./plugin-system.md#the-content-cache) would need the network. |
| `--step-timeout <duration>` | Limit elapsed time for each step, including waits. Use [humantime](https://docs.rs/humantime) syntax such as `300s` or `1m30s`. By default there is no elapsed time limit. If this timeout expires, [the run stops](./config-file.md#step-properties) even with `continueOnError: true`. |
| `--dry-run` | Load and validate the pipeline, resolving plugins and verifying middleware references, without executing any step. It runs the same plugin code as [`moonlit validate`](#moonlit-validate). |

For the CPU time limit of a plugin call and the `cpuTimeLimit` field, see [Step Properties](./config-file.md#step-properties).

Examples:

```bash
# Run every stage using ./release.yml
moonlit run

# Run specific stages from a named file
moonlit run -f ./ci/release.yml -s build,test

# Override a pipeline argument and cap each step at 5 minutes
moonlit run -a configuration=Release --step-timeout 5m
```

## `moonlit validate`

Loads the pipeline as `moonlit run --dry-run` does. Moonlit resolves the plugins, runs their `describe`, `init` and `list-middlewares` exports and verifies each `run:` reference. It skips step execution and prints a confirmation to stderr on success.

This plugin code runs with the permissions the release file grants, including any programs `exec` allows, and those programs run with [your own access](../guide/concepts/sandboxing.md#programs-a-plugin-runs). Review the file's plugins and permissions before you run `moonlit validate` or `moonlit run --dry-run`.

```text
moonlit validate [-f|--file-path <path>]
```

| Flag | Description |
|---|---|
| `-f`, `--file-path <path>` | File to validate. Uses the same path rules as `moonlit run`. |

On success, prints `✔ Configuration valid` and exits `0`. On failure, it prints the same diagnostics `run` would (see [Error Handling](./error-handling.md)) and exits with the matching code.

## `moonlit search`

Search the registry by keyword. Results show the latest version of each match, its verification status and the middlewares it exports. If that version targets a [plugin contract the CLI does not support](./wit-contract.md#supported-versions), `search` flags it. [`moonlit add`](#moonlit-add) can pick an older, compatible version.

```text
moonlit search <query> [--limit <count>] [--registry <host-or-url>]
```

| Flag | Description |
|---|---|
| `--limit <count>` | Maximum number of matches. Defaults to 10. |
| `--registry <host-or-url>` | Registry to search. Defaults to `registry.moonlit.rs`. |

```bash
moonlit search greeting --limit 5
```

The command writes results to stdout and leaves the release file alone. It never prompts. Use `--output json` for an array of matches. With no matches, the array is empty and the command succeeds. Here is an illustrative result in plain mode for an empty registry.

```text
No plugins match 'greeting'.
```

## `moonlit add`

Add one entry to the `plugins` list in an existing release file. Use `org/name` for the newest compatible stable version, `org/name@version` for a specific version, or a direct `oci://`, `file://`, `http://` or `https://` URL. For a registry package, Moonlit writes an OCI URL with the selected version tag.

```text
moonlit add <plugin> [-f|--file-path <path>] [--name <name>] [-y|--yes] [--with-optional] [--registry <host-or-url>]
```

| Flag | Description |
|---|---|
| `-f`, `--file-path <path>` | File to edit. Defaults to `release.yml`, then `release.yaml`. |
| `--name <name>` | Alias for use in `run:`. Defaults to the last part of the plugin's name after any `/`. |
| `-y`, `--yes` | Add the plugin and grant its required permissions without prompting. |
| `--with-optional` | Grant every optional permission too, even with `--yes`. |
| `--registry <host-or-url>` | Registry for package names. Defaults to `registry.moonlit.rs`. Direct URLs keep their own host. |

The example uses a fictional package. Substitute a package available in your registry.

```bash
moonlit add acme/greeting --name hello
```

Moonlit shows the permissions the plugin requests, asks which optional ones to grant, then shows the file changes for confirmation. If stdin is not a terminal, `add` requires `--yes` even when the plugin requests no permissions. With `--yes` alone it skips all optional grants.

:::caution[What runs before you approve a change]
`add`, `update` and `doctor` can fetch and cache a component before any prompt. `update` asks only when a plugin needs new required permissions. To read its requests, Moonlit runs the plugin's `describe` and `list-middlewares` exports with no network, program, environment or working directory grants. When reading plugin metadata, here and in `plugin inspect` and `plugin publish`, Moonlit allows five seconds per call, waits included. Declining an edit does not undo a download. Review the proposed grants before running the pipeline. A program you allow the plugin to start runs with [your own access](../guide/concepts/sandboxing.md#programs-a-plugin-runs).
:::

## `moonlit update`

Look for newer compatible versions of plugins from Moonlit registries. Pass the name from the release file to select one entry, or omit it to check all registry entries. Moonlit skips digest pins and tags that aren't semantic versions.

```text
moonlit update [<plugin>] [-f|--file-path <path>] [-y|--yes] [--major] [--pre]
```

| Flag | Description |
|---|---|
| `-f`, `--file-path <path>` | File to edit. Defaults to `release.yml`, then `release.yaml`. |
| `-y`, `--yes` | Accept new required grants without prompting. New optional permissions stay ungranted. |
| `--major` | Allow a newer major version. |
| `--pre` | Consider prereleases. Moonlit already considers them for an entry pinned to a prerelease. |

```bash
moonlit update hello
```

As with [`add`](#moonlit-add), Moonlit runs the candidate's metadata exports with no grants before asking for consent. It writes new version tags and keeps existing grants. Moonlit prompts once per plugin that needs new required permissions. You can decline one update and still apply others.

Moonlit writes updates that need no new grants without asking, with or without a terminal. Without a terminal, if any update needs a new grant, it refuses the entire edit unless you pass `--yes`.

## `moonlit doctor`

Check that each plugin resolves, targets a [contract the CLI supports](./wit-contract.md#supported-versions) and has the required grants. Moonlit can grant missing permissions and move incompatible registry plugins to compatible versions. It leaves digest pins in place.

```text
moonlit doctor [-f|--file-path <path>] [-y|--yes] [--major]
```

| Flag | Description |
|---|---|
| `-f`, `--file-path <path>` | File to check and repair. Defaults to `release.yml`, then `release.yaml`. |
| `-y`, `--yes` | Apply all proposed fixes without asking. Grant only missing required permissions. |
| `--major` | Allow a fix to cross major versions if the current major has no compatible version. |

```bash
moonlit doctor -f ./ci/release.yml
```

As with [`add`](#moonlit-add), Moonlit runs plugin code with no grants to read the metadata before consent. On a terminal it shows the combined changes and asks once before writing. Without a terminal it applies version-only fixes automatically. If any fix needs new grants, Moonlit writes nothing unless you pass `--yes`. Even after a successful edit, check the report for problems that need a manual fix.

## `moonlit plugin`

Scaffold, build, inspect, and publish plugins.

### `moonlit plugin new <name>`

Creates a plugin crate in a new `<name>/` directory. Start the name with an ASCII letter. Use only ASCII letters, digits, `-` and `_` after that. The command refuses to overwrite an existing directory.

```bash
moonlit plugin new <name> [--namespace <org>] [--description <text>] [--license <spdx-id>] [--pdk-path <path>]
```

| Flag | Description |
|---|---|
| `--namespace <org>` | Publish namespace. On a TTY, prompted with your `git config user.name` (or `my-org`) as the default; used as-is without a prompt when passed. |
| `--description <text>` | One-line description in `moonlit-plugin.toml`. Prompted on a TTY and empty by default. |
| `--license <spdx-id>` | SPDX license expression. On a TTY, a menu offers `MIT OR Apache-2.0` (recommended), `Apache-2.0`, `MIT`, and `Elastic-2.0`; any expression can be passed directly. Defaults to `MIT OR Apache-2.0`. |
| `--pdk-path <path>` | Emit a local `path = ...` dependency on `moonlit-pdk` instead of a published crates.io version, for developing the PDK and a plugin together. Use an absolute path. [Authoring a Plugin](../guide/advanced/custom-plugins.md#scaffold-a-new-plugin) says when you need it. |

Interactive prompts only appear when both stdin and stderr are a TTY; otherwise every unset flag falls back to its default.

The scaffold contains `Cargo.toml` (a `cdylib` crate depending on `moonlit-pdk`, `serde`, `serde_json`, and `schemars`), `src/lib.rs` with a sample `greet` middleware and its unit test, `moonlit-plugin.toml` with the name, namespace, description and license, a `README.md`, and a `.gitignore`. Set `package.description` and `package.license` in `Cargo.toml` before building if you want them in the published artifact. See [Authoring a Plugin](../guide/advanced/custom-plugins.md).

### `moonlit plugin build`

Builds the plugin in the current directory (or `--manifest-path`) to a WASI Preview 2 component, via `cargo build --target wasm32-wasip2`.

```bash
moonlit plugin build [--release] [--manifest-path <dir>]
```

| Flag | Description |
|---|---|
| `--release` | Build in release mode (optimized, smaller component). |
| `--manifest-path <dir>` | Directory containing the plugin crate's `Cargo.toml`. Default: the current directory. |

The build asks `cargo metadata` where the artifact lands, so a crate inside a workspace (which writes to the workspace's `target/`) and a crate whose `[lib] name` differs from its package name both resolve correctly. After building, the command verifies the output is a component rather than a core wasm module and prints its path.

Host toolchain settings are not inherited by the wasm build: `RUSTFLAGS`, `CARGO_ENCODED_RUSTFLAGS`, `CARGO_BUILD_RUSTFLAGS`, `RUSTC_WRAPPER`, and `RUSTC_WORKSPACE_WRAPPER` are cleared for the nested `cargo build`, because flags meant for the host (coverage instrumentation, for example) break the `wasm32-wasip2` target. Put component-specific flags in the plugin crate's own `.cargo/config.toml` instead.

Fails with exit code `2` if the crate isn't a plugin crate (`[lib] crate-type = ["cdylib"]`) or the `wasm32-wasip2` target isn't installed (`rustup target add wasm32-wasip2`), and `4` if `cargo build` itself fails.

### `moonlit plugin inspect <PATH|REF>`

Prints a component's metadata (name, version, description) and the middlewares it exports, by instantiating it with zero capability grants. Because it calls the component's `describe` export rather than `init`, a plugin that requires configuration still inspects cleanly.

```bash
moonlit plugin inspect <path|ref>
```

`<path|ref>` accepts either a path to a built `.wasm` component or a plugin reference (`oci://...`, `file://...`, `http(s)://...`); see [plugin URL schemes](./config-file.md#plugin-url-schemes). A reference is resolved (and pulled if not cached) the same way the engine resolves plugins for a run.

Pretty output shows a table and plain output lists one middleware per line. Both list declared permissions when present. `--output json` prints an object with `name`, `version`, `description`, `icon` (a data URI or `null`), `world`, `permissions` and `middlewares`. Each middleware has `name`, `description`, `inputSchema` and `outputSchema`. A missing schema appears as `null`.

### `moonlit plugin publish <REF>`

Publishes a built component to an OCI registry.

```bash
moonlit plugin publish <ref> [--file <path>] [--manifest-path <dir>]
```

| Flag | Description |
|---|---|
| `<ref>` | Target reference, for example `oci://ghcr.io/acme/plugin:1.0.0` or `ghcr.io/acme/plugin:1.0.0` (the `oci://` scheme is optional here). |
| `--file <path>` | Component file to publish. Default: the crate's release build output, located the same way `moonlit plugin build --release` locates it. |
| `--manifest-path <dir>` | Directory containing the plugin crate's `Cargo.toml`. Default: the current directory. |

Moonlit reads the name, version, description, permissions and middleware names from the component. It adds the repository and license if available in the crate's `Cargo.toml`, and the resolved PDK version if it finds it in `Cargo.lock` in that directory.

For the credentials a private registry needs, see [`moonlit login`](#moonlit-login-host). On success, it prints the reference, manifest digest and component size in bytes. The digest is `unknown` if the registry omits it from the manifest URL. Use `--output json` for a JSON object.

## `moonlit version`

Prints the Moonlit logo, the CLI version, slogan, author, and license. On a wide, truecolor terminal the logo is rendered in color; elsewhere a plain text banner is used so piped output stays clean.

```bash
moonlit version
```

`moonlit --version` prints a single line, `moonlit <version>`.

## `moonlit login [host]`

Stores credentials for an OCI registry, used by `plugin publish` and by plugin resolution for private `oci://` references.

```bash
moonlit login [<host>] [--username <name>] [--token <token>]
```

| Flag | Description |
|---|---|
| `<host>` | Registry host, for example `registry.moonlit.rs`, `ghcr.io`, or `localhost:5185`. Defaults to `registry.moonlit.rs` when omitted. |
| `--username <name>` | Registry username for Basic auth. Passing this (or `--token`) selects the manual path described below. |
| `--token <token>` | Registry token or password. Required for manual login when stdin is not a terminal. With neither flag, Moonlit starts device login even with redirected stdin. |

With neither flag, `login` runs the browser-based device-authorization flow (RFC 8628) against the registry: it requests a device code, prints a one-time code, opens the registry's approval page in your browser, and polls until the registry mints a token, which is stored as a token-only credential. Plain `http` is only used for loopback hosts; every other host is contacted over `https`. The flow times out if the code is not approved in time; run `moonlit login` again.

With `--username` and/or `--token`, no browser is involved and the CLI stores exactly what you supply. This is the path for CI and for registries that don't implement the device flow (GitHub Container Registry, for example). On a TTY, whichever of the two you left out is prompted for; leave the username blank to store a token-only credential, or supply one to store Basic auth.

Credentials are written to `~/.config/moonlit/credentials.toml` with `0600` permissions on Unix, keyed by host. Entries for other hosts are preserved.

To pull or publish, Moonlit looks for the registry host's credentials in this order:

1. An inline `auth` entry in `~/.docker/config.json`. Docker credential helpers and `credsStore` are not read.
2. The credential `moonlit login` saved.
3. With neither, the request is anonymous.

## `moonlit logout [host]`

Removes the stored credential for a registry.

```bash
moonlit logout [<host>] [--local]
```

| Flag | Description |
|---|---|
| `<host>` | Registry host. Defaults to `registry.moonlit.rs` when omitted. |
| `--local` | Only remove the local credential; do not contact the registry. |

For any token-only credential, including one saved manually, `logout` first asks the registry to revoke the token, then removes it locally. If the registry can't be reached, the local credential is still removed, with a warning that the token should be revoked in the registry's portal. Basic credentials are removed locally only. Logging out of a host with no stored credential succeeds with `Not logged in to <host>.`

## `moonlit cache`

Inspects or clears the plugin content cache (`~/.cache/moonlit` on Linux, the platform's cache directory elsewhere).

### `moonlit cache ls`

Lists cached plugin artifacts: source reference, digest, size, and middleware count. Respects `--output`: `pretty` renders a table, `plain` renders one line per entry, `json` renders an array of objects with `source`, `digest`, `size`, `pulledAt`, and `middlewares`. An empty cache prints `[]` in JSON mode and `cache is empty` in pretty and plain modes.

### `moonlit cache clean`

Removes cached plugins and tag references. If an earlier release left an `oci` folder in the cache, `moonlit cache clean` removes it too and includes its size in the bytes freed.

```text
Removed 4 plugins, 3 refs; freed 18874368 bytes.
```

## Exit Codes

See [Error Handling](./error-handling.md#exit-codes) for exit codes from `run`, `validate`, `search`, `add`, `update` and `doctor`, and for examples of diagnostic output.

## Next Steps

- [Configuration File Reference](./config-file.md) for the pipeline YAML schema
- [Error Handling](./error-handling.md) for exit codes and diagnostic output
- [Plugin System](./plugin-system.md) for how plugins are resolved, cached, and sandboxed
