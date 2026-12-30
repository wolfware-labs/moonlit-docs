---
title: WIT Contract
description: "The moonlit:plugin@0.4.0 WIT types, permission requests, host imports and plugin exports used by Moonlit"
---

Every Moonlit plugin is a WebAssembly component targeting the `plugin` world defined by the
[WIT](https://component-model.bytecodealliance.org/design/wit.html) package `moonlit:plugin@0.4.0`.
WIT (the WebAssembly Interface Type language) describes this contract once, in a format both the
engine (the host) and the Rust plugin development kit (the guest) compile against, so the two
sides can never drift without a build failure. This page is the reference for that contract: the
shared types, the capabilities the host provides, and the functions a plugin must export.

If you're authoring a plugin with the Rust PDK, you won't write WIT by hand. See
[Plugin SDK](./plugin-development.md) for the ergonomic wrapper and
[Authoring a Plugin](../guide/advanced/custom-plugins.md) for the walkthrough. This page documents
what that crate compiles down to, and is the ground truth for anyone targeting the ABI directly,
for example from a non-Rust language with its own component tooling.

## Where it lives

The canonical file is `crates/pdk/wit/moonlit-plugin.wit` in the Moonlit source tree, and the
engine generates its host-side bindings from that same folder. Every plugin component targets the
`plugin` world of package `moonlit:plugin@0.4.0`.

The folder also holds a `plugin-host` world (`crates/pdk/wit/host.wit`) that is identical to
`plugin` minus the `wasi:http` import; it exists only so the host-side bindings can be generated,
and outgoing HTTP is linked at run time instead. Plugin authors never target it.

## ABI versions

| Package version | What changed |
|---|---|
| `0.1.0` | The original contract: `init`, `list-middlewares`, `execute`, and the `host`/`process` interfaces. `describe` and the `wasi:clocks/monotonic-clock` import were both added later, still under `0.1.0`, without a package bump. |
| `0.2.0` | `plugin-metadata` gained an optional `icon`; `middleware-info` gained a config schema. |
| `0.3.0` | Middleware config was split into a typed input and a typed output: `middleware-info` now carries `input-schema` and `output-schema`. |
| `0.4.0` | Plugins declare permissions in `plugin-metadata` through `describe`. `init` returns no metadata on success. |

## Supported versions

A CLI supports its own contract and earlier patch versions of the same minor version. A CLI on
`0.4.2` would load plugins built for `0.4.0`, `0.4.1` and `0.4.2`. Moonlit 6.2.0 has
`moonlit:plugin@0.4.0`, the first patch of its minor version, so `0.4.0` is the only one it loads.

| The plugin's contract | Loads | What to do |
|---|---|---|
| The CLI's own version | Yes | Nothing |
| Earlier patch, same minor version | Yes | Nothing |
| Newer than the CLI's, even by one patch | No | Upgrade the CLI |
| Earlier minor version, such as `0.3.0` | No | [Rebuild the plugin](../guide/advanced/custom-plugins.md#scaffold-a-new-plugin) |

Both `moonlit plugin inspect` and `moonlit plugin publish` check the contract before running plugin
code, and exit with code 2 for one that the CLI does not support. A pipeline containing such a component
fails to load with exit code 3. For a newer contract, the message ends with `upgrade the CLI`.

A patch version of the contract can only add imports:

- a function or a type in an interface that the `plugin` world imports
- another interface that the world imports

Any other change raises the minor version, such as a changed or removed item, a new field or case
on an existing type, a new export or another version of a WASI package. A released version never
changes.

## The JSON boundary

The component model forbids recursive types, which rules out a natural "dynamic value" WIT type
for arbitrarily nested config and output data. Instead, structured values cross the ABI boundary
as UTF-8 JSON text; a `json-value` is just a `string`:

```wit
interface types {
  /// A JSON-encoded dynamic value. The WebAssembly component model forbids
  /// recursive types, so structured config and output values cross the ABI
  /// boundary as UTF-8 JSON text and are (de)serialized to a typed value on
  /// the Rust side (engine host and plugin SDK).
  type json-value = string;
```

Both the engine and the PDK (de)serialize this text with `serde_json` right at the edge, so
plugin authors never see raw JSON strings; the PDK binds `json-value` to real `serde` types.

## `interface types`: shared data types

The rest of `types` defines the records and enums used throughout the contract:

```wit
enum log-level { trace, debug, info, warn, error }

record release-context {
  working-directory: string,
  /// step name currently executing (for log correlation)
  step-name: string,
}

record middleware-result {
  successful: bool,
  error-message: option<string>,
  warnings: list<string>,
  /// step outputs: key -> JSON-encoded value
  output: list<tuple<string, json-value>>,
}

record middleware-info {
  name: string,
  description: string,
  /// JSON Schema (draft 2020-12) for this middleware's INPUT config, as JSON text.
  /// Absent -> "no input documented for this version" (e.g. built against an older ABI).
  input-schema: option<string>,
  /// JSON Schema (draft 2020-12) for this middleware's OUTPUT, as JSON text.
  /// Absent -> "no output documented for this version".
  output-schema: option<string>,
}

enum permission-kind { network, exec, env, filesystem-read, filesystem-write }

record permission-request {
  kind: permission-kind,
  /// hosts (network), programs (exec), env globs (env); empty for filesystem kinds
  values: list<string>,
  reason: string,
  optional: bool,
}

record plugin-metadata {
  name: string,
  version: string,
  description: string,
  /// Embedded icon as a data URI, e.g. "data:image/png;base64,...". Absent for
  /// plugins built against older ABIs; consumers fall back to a default glyph.
  icon: option<string>,
  /// Capabilities the plugin asks the user to grant.
  permissions: list<permission-request>,
}
}
```

- **`release-context`**: the per-step context passed into `execute`: the pipeline's working
  directory and the currently executing step name (used to correlate logs back to a step).
- **`middleware-result`**: what a middleware returns: success/failure, an optional error message,
  accumulated warnings, and a list of `(key, json-value)` output pairs.
- **`middleware-info`**: the name and description returned by `list-middlewares` for discovery,
  plus JSON Schemas describing the middleware's input config and output values. `moonlit plugin
  inspect <path-or-ref> --output json` re-embeds them as objects, and the registry renders them as
  documentation.
- **`permission-request`** names a capability, the values it covers, why the plugin needs it
  and whether it is optional. Filesystem requests have an empty list of values.
- **`plugin-metadata`** contains the name, version, description, optional icon and permission
  requests returned by `describe`. The icon is a `data:` URI (PNG or WebP) embedded at build time.

## `interface host`: host-provided capabilities

`host` is Moonlit's own interface for the capabilities every plugin needs beyond standard WASI:
correlated logging, reading the accumulated pipeline configuration, and reporting live progress.
The fully-qualified path is **`moonlit:plugin/host`**:

```wit
interface host {
  use types.{log-level, json-value};

  /// Structured logging routed to the CLI renderer.
  log: func(level: log-level, message: string);

  /// Read a value from the accumulated configuration visible to this step
  /// (already $()-substituted and permission-filtered). Path uses `:` separators.
  get-config: func(path: string) -> option<json-value>;

  /// Live sub-step progress shown under the step spinner, e.g. "pushing layer 3/7".
  report-progress: func(message: string);
}
```

- **`log`**: structured logging at a severity level, rendered by the CLI's step output.
- **`get-config`**: reads a `:`-separated path out of the accumulated, already `$()`-substituted
  configuration view served to that step. Returns `none` if the path is absent.
- **`report-progress`**: a free-text progress line shown live under the running step's spinner.

## `interface process`: subprocess execution

WASI Preview 2 has no process-spawning API, so Moonlit defines its own as a component-boundary
extension. Every call here is checked against the plugin's `exec` permission allowlist before a
process is spawned. The fully-qualified path is **`moonlit:plugin/process`**:

```wit
interface process {
  record command {
    program: string,
    args: list<string>,
    cwd: option<string>,
    env: list<tuple<string, string>>,
    stdin: option<string>,
  }

  enum stdio-stream { stdout, stderr }

  record output-chunk { %stream: stdio-stream, line: string }

  resource child {
    /// Blocking read of the next output line; none = process exited.
    next-line: func() -> option<output-chunk>;
    /// Wait for exit; returns exit code.
    wait: func() -> s32;
    kill: func();
  }

  /// Spawn; error string if program not found / not permitted.
  spawn: func(cmd: command) -> result<child, string>;

  /// Convenience: run to completion, capturing everything.
  run: func(cmd: command) -> result<tuple<s32, list<output-chunk>>, string>;
}
```

`stream` is a reserved WIT keyword, so the `output-chunk` field that would naturally be named
`stream` is `%`-escaped as `%stream`. It's still the field named `stream` on both the host and
guest sides once bound into Rust.

- **`spawn`**: starts a process and returns a `child` resource for line-by-line streaming reads
  (used for live log output), or an `Err` string if the program isn't found or isn't permitted.
- **`run`**: a convenience wrapper that runs a command to completion and returns the exit code
  plus every captured output line at once.
- **`child`**: a resource (handle) with `next-line` (blocking read, `none` on exit), `wait`
  (block for the exit code), and `kill`.

The `cwd` and `env` fields apply to the spawned OS process, and `stdin` is written to the child
and then closed; a command without `stdin` sees end-of-file immediately.

The engine starts the child with an empty environment, then adds a fixed baseline of host variables
and the ones the plugin's `env` grant matches, then the variables in `env`. A variable in `env` that
the grant does not cover, one that no grant unlocks (`PATH` and the others the Sandboxing page
lists), and a name that is empty or contains `=` or a NUL character refuse the whole call. The child
starts in the working directory, or in a `cwd` inside it; a `cwd` outside it is refused (a folder
that does not exist is an ordinary spawn error), and so is a `program` path with a `..` component
or, on Windows, one that names a drive without a root. Each refusal logs a warning and returns one
of these errors. A denied program returns
`Err("program '<name>' not permitted")`. A program path with a `..` component returns
`Err("program '<name>' not permitted: its path contains '..'")`, and on Windows a program that names
a drive without a root, such as `C:tool.exe`, returns
`Err("program '<name>' not permitted: it names a drive without a root")`. Refused variables return one
`Err("setting '<name>' for '<program>' is not permitted")` that lists every refused name. A refused
folder returns `Err("running '<program>' in '<folder>' is not permitted")`. Handling the error does
not save the call: when it returns, the engine fails it with the refusal, unless the plugin declared
the refused permission optional, and a refusal under a fixed rule fails it in any case.
See [Sandboxing](../guide/concepts/sandboxing.md#programs-a-plugin-runs) for the full rules.

## `world plugin`: imports and exports

The `plugin` world ties the two custom interfaces together with the standard WASI Preview 2
imports a component needs, and declares the four functions every plugin component must export:

```wit
world plugin {
  import host;
  import process;
  import wasi:http/outgoing-handler@0.2.3;
  import wasi:filesystem/types@0.2.3;
  import wasi:filesystem/preopens@0.2.3;
  import wasi:cli/environment@0.2.3;
  import wasi:clocks/wall-clock@0.2.3;
  import wasi:clocks/monotonic-clock@0.2.3;
  import wasi:random/random@0.2.3;

  use types.{json-value, release-context, middleware-result, middleware-info, plugin-metadata};

  /// Static plugin metadata, independent of config. `moonlit plugin inspect`
  /// uses this (plus `list-middlewares`) so it never needs a valid config to
  /// describe a component -- unlike `init`, which validates.
  export describe: func() -> plugin-metadata;

  /// Called once after instantiation with the plugin-level config block (JSON).
  /// Returning err aborts the pipeline with a plugin-load diagnostic (exit 3).
  export init: func(plugin-config: json-value) -> result<_, string>;

  /// Middleware discovery (used by `moonlit plugin inspect` and load-time validation
  /// of every `run:` reference -- unknown middleware fails fast BEFORE running, exit 2).
  export list-middlewares: func() -> list<middleware-info>;

  /// Execute one middleware. `config` is the fully-substituted step config (JSON).
  export execute: func(middleware: string, ctx: release-context, config: json-value) -> middleware-result;
}
```

### Imports

Besides `moonlit:plugin/host` and `moonlit:plugin/process`, a plugin component imports standard
WASI Preview 2 interfaces (all pinned to `@0.2.3`): outgoing HTTP, filesystem types and preopens,
CLI environment, the wall and monotonic clocks, and randomness. These are satisfied by
`wasmtime-wasi`/`wasmtime-wasi-http` on the host side. The engine wraps outgoing HTTP with the
`network` permission allowlist (see [Plugin System Architecture](./plugin-system.md)), filters
the environment through the `env` grant before the component ever sees it, and gates the
filesystem preopen on the `filesystem` grant. A plugin written with the PDK never talks to these
APIs directly, only through the `Context`.

### Exports

| Export | Called | Purpose |
|---|---|---|
| `describe` | During pipeline loading, plugin checks, inspection and publishing | Reports the plugin's identity, description, optional icon and permission requests without needing config. Missing required grants stop pipeline loading before `init` (exit 2). |
| `init` | Once per instance during pipeline loading, after the required grants of every plugin are checked | Validates and binds the plugin's `config:` block. Success carries no value. An error aborts loading (exit 3). |
| `list-middlewares` | After `init` during pipeline loading, or alongside `describe` for plugin checks, inspection and publishing | Lists middlewares and their schemas. An unknown middleware in `run:` aborts loading (exit 2). |
| `execute` | For each step that runs | Runs one middleware with the step's substituted config and returns a `middleware-result`. |

## Interface paths

The two Moonlit-specific interfaces resolve to **`moonlit:plugin/host`** and
**`moonlit:plugin/process`**, under the `moonlit:plugin` package, not a separate `moonlit:host`
package. If you're hand-writing WIT bindings or reading generated Rust module paths, those are the
names to expect; the PDK's generated bindings module mirrors this as
`moonlit_pdk::bindings::moonlit::plugin::{host, process, types}`.

## See also

- [Plugin SDK](./plugin-development.md): the Rust crates that generate this contract's glue code
  for you.
- [Plugin System Architecture](./plugin-system.md): how the engine resolves, sandboxes, and
  instantiates components against this world.
- [Sandboxing](../guide/concepts/sandboxing.md): the `permissions` grant-list that gates `host`,
  `process`, and the WASI imports at run time.
