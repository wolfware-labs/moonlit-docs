---
title: Plugin System Architecture
description: How Moonlit resolves each plugin a pipeline lists, pulls it over OCI, caches it on disk, and sandboxes and instantiates the WebAssembly component
---

This page follows a `plugins:` entry in a pipeline YAML file all the way to a running, sandboxed
WebAssembly component: how the source is resolved, what the on-disk cache holds, how the OCI pull
works, and where capability enforcement actually sits. For the ABI itself, see the
[WIT Contract](./wit-contract.md). For the YAML-facing permissions model, see
[Sandboxing](../guide/concepts/sandboxing.md).

## The component model, briefly

Every plugin is a `wasm32-wasip2` WebAssembly component, meaning WASI Preview 2 and the component
model rather than a core wasm module, and it targets the `moonlit:plugin@0.4.0` world. The engine
hosts components with [`wasmtime`](https://wasmtime.dev/), using `wasmtime-wasi` for the standard
WASI imports and `wasmtime-wasi-http` for outgoing HTTP.

Each plugin gets one component instance per pipeline run, created when the pipeline loads and kept
alive until it finishes. That choice buys something specific: a plugin can hold in-memory state
across its own middlewares within a run, so `git.latest-tag` can stash a resolved tag that
`git.commits` reads later, and the host needs no session machinery to make it work.

## Resolving a plugin source

Each `plugins[].url` is parsed into a `PluginSource` by scheme (`crates/engine/src/plugin/resolver/model.rs`):

```rust
pub enum PluginSource {
    Oci(String),    // host/namespace/name:tag or ...@sha256:...
    File(PathBuf),  // absolute local path to a component file
    Http(String),   // full http/https URL to a component file
}
```

- `oci://...` is the default distribution path, resolved against a registry as described below.
- `file:///abs/path/plugin.wasm` is a direct local path for the plugin dev loop. Nothing is cached:
  the file is validated and its path returned as-is, so rebuilding the `.wasm` and re-running picks
  up the change immediately.
- `http(s)://.../plugin.wasm` uses a [cache key](#the-content-cache) based on the full URL.
  Moonlit downloads the component only on a cache miss.
- Any other scheme raises `UnsupportedScheme` and names the schemes that do work. A URL with no
  scheme at all raises `InvalidReference`. A release file with either one fails earlier, at parse
  time, with `Invalid plugin url` (exit code 2).

Resolution returns a path to the component on disk and reports whether it came from cache. For
OCI sources it also returns the manifest digest. The engine resolves all declared plugins in
parallel without instantiating them. The first failure stops the pipeline from loading with a
plugin-load diagnostic (exit code 3).

## The content cache

Resolved plugins live under a single OS-appropriate cache root, `~/.cache/moonlit` on Linux/XDG and
the platform equivalent on macOS and Windows, laid out like this:

```
<cache-root>/moonlit/
├── plugins/<key>/          # a resolved plugin: plugin.wasm + meta.json
│   ├── plugin.wasm
│   └── meta.json
└── refs/<hash>.json        # OCI tag -> digest resolution, with a timestamp for the TTL
```

Moonlit trims surrounding whitespace from the plugin URL. The scheme determines how Moonlit
looks up the plugin.

- **OCI** uses the manifest digest with a hyphen in place of the colon. For example,
  `sha256:<hex>` becomes `sha256-<hex>`. Two tags that resolve to the same manifest share a plugin.
- **HTTP and HTTPS** use `url-<hex>`. Moonlit computes the lowercase SHA-256 hex string from the
  full URL, including the scheme and query string, before following any redirects. If you replace
  the file at the same URL, Moonlit keeps using the cached copy. The key is not a content check:
  unlike an OCI pull, an HTTP or HTTPS download gets no digest verification.
- **Local files** (`file://`) load directly from disk without a cache entry.

For an OCI tag, Moonlit saves the manifest digest and resolution time separately in
`refs/<hash>.json`. The hash is the lowercase SHA-256 hex string of the reference without
`oci://`. For `oci://ghcr.io/acme/my-plugin:1.0.0`, Moonlit hashes `ghcr.io/acme/my-plugin:1.0.0`.
A digest pin skips this lookup.
Moonlit does not check the digest again when it reuses a cached copy.

`meta.json` records the source reference, size and pull time. For OCI it also includes the manifest
and layer digests and any middleware names from the config. `moonlit cache ls` reads these records.
Even on a cache hit, `moonlit plugin inspect` instantiates the component and runs `describe` and
`list-middlewares` with no capability grants.

## OCI resolution and pull

`oci://` is the default and recommended distribution scheme. It follows the CNCF Wasm OCI Artifact
convention, so it interoperates with `wkg`/`wasm-pkg-tools` and ORAS: `artifactType` is
`application/vnd.wasm.component.v1+wasm`, the config blob has media type
`application/vnd.wasm.config.v0+json` and carries a `moonlit` extension block (the
`moonlit:plugin@0.4.0` world, middleware names, declared permissions and, when available, the
`moonlit-pdk` version in `sdkVersion`). A single layer of media type `application/wasm` holds the component.
`moonlit plugin publish` takes the title, version and any description for the manifest annotations
from the component. It reads the optional repository and license from the crate's `Cargo.toml`
and looks for the PDK version in `Cargo.lock` in the same directory.

Resolution proceeds:

1. Parse the reference (`host[:port]/namespace/name:tag` or `...@sha256:<digest>`).
2. Look up the plugin by its pinned manifest digest or by the digest in a tag record up to
   15 minutes old. If Moonlit finds `plugin.wasm` under that key, it skips the network
   and does not check the digest again.
   With `--offline`, `moonlit run` fails on a cache miss.
3. On a cache miss, pull the OCI image manifest and
   verify that its config and layer media types match the Moonlit plugin convention above.
   `artifactType` is set by `moonlit plugin publish` at publish time but is not re-checked on pull.
4. Pull the single component layer and verify its content digest against the manifest.
5. Write the component directly to `plugins/<key>/plugin.wasm` using the manifest digest as the
   key. Store the source reference, manifest and layer digests, size and pull time in `meta.json`
   alongside it.

Authentication follows Docker-style credential resolution. `~/.docker/config.json` is consulted
first, inline `auth` entries only, since credential helpers and `credsStore` are not read. A Docker
login stored inline in that file therefore works with no separate step. After that comes
Moonlit's own `~/.config/moonlit/credentials.toml`, written by `moonlit login`, where an entry holds
either a `token` (what
the device flow stores), sent as Basic `token:<token>`, or a `username`/`password` pair. With
nothing stored for the host, the pull is anonymous.

## Capability enforcement at the host boundary

A resolved, cached component is instantiated with no ambient access at all. The engine wires each
capability the component imports into that instance's `Linker`, gated by the plugin's `permissions`
grant. A program the plugin starts is not covered once it runs; see
[Programs a Plugin Runs](../guide/concepts/sandboxing.md#programs-a-plugin-runs). Omit the block and
every grant defaults to empty, or to `none` for the filesystem. Enforcement lives at four points, each
sitting at the boundary where the corresponding WASI or `moonlit:plugin` import is satisfied:

| Grant | Enforced in | Mechanism |
|---|---|---|
| `network` | `crates/engine/src/plugin/host/net.rs` (`AllowlistHooks`) | Wraps the `send_request` hook of `wasi:http/outgoing-handler`. The request's host, without a port, is matched against a `GlobSet` built from `permissions.network`. A miss is denied and logged as a warning naming the blocked host and the `permissions` key to add, and the request never leaves the sandbox. |
| `exec` | `crates/engine/src/plugin/host/state.rs` (`ProcessHost::spawn`/`run`), `child_process.rs` | The `moonlit:plugin/process` implementation checks `cmd.program` against a `GlobSet` built from `permissions.exec` before spawning anything, and a miss is denied and logged the same way. `*` and `?` in the grant never match a path separator (a `[!...]` class or a range that spans `/` can, so leave classes out), and a program path with a `..` component, or on Windows one that names a drive without a root, is refused. What does get spawned is an ordinary operating-system process, started with the environment and folder that [Programs a Plugin Runs](../guide/concepts/sandboxing.md#programs-a-plugin-runs) describes. Its stdout and stderr are streamed back line by line. |
| `env` | `crates/engine/src/plugin/host/auth.rs` (`filter_env`) | The process env snapshot is glob-filtered against `permissions.env` *before* it reaches `WasiCtxBuilder`. Non-matching variables are never visible inside the sandbox, not merely hidden by convention. The same filter picks the host variables a spawned program inherits. |
| `filesystem` | `crates/engine/src/plugin/host/auth.rs` (`filesystem_perms`) | Maps the `none \| read-only \| read-write` grant to WASI `FsPerms`, then either preopens the working directory or, for `none`, skips the preopen entirely. A denied plugin holds no filesystem handle at all, whatever it asks for. |

All four come together in `Plugin::instantiate` (`crates/engine/src/plugin/mod.rs`), which builds the
`Linker` (WASI p2, WASI-HTTP, `moonlit:plugin/host`, and `moonlit:plugin/process`), constructs the
per-instance `WasiCtx` from the permission mappings above, and instantiates the component against it.
None of this varies by plugin source: components resolved from `oci://`, `file://`, and
`http(s)://` all take the identical sandboxing path.

## Instance lifecycle

Once instantiated, a `PluginInstance` is driven through the WIT exports in a fixed order for the life
of the pipeline run:

1. The engine calls `describe` to read metadata and permission requests. It checks every plugin's
   required permissions against its grants before initializing any plugin. Missing grants stop the
   load with exit code 2. Inspection and publishing also call `describe` and `list-middlewares`
   without calling `init`.
2. After those checks, `init` validates and binds the plugin's `config:` block. It returns no value
   on success. An `Err` stops the load with exit code 3.
3. `list-middlewares` is read at pipeline *build* time, before any step runs, to validate every
   step's `run:` reference. An undeclared plugin alias or a missing middleware fails with exit
   code 2.
4. `execute` is called once for each step that targets this plugin and runs, in step order.

Instantiation and each export call have a CPU time limit of 15 minutes by default. It counts the
time Moonlit spends running the call, measured on the clock. Waits for a program, the network or a
timer are left out. It is not process CPU time, so a delay while the call is running, such as the
system running other work, counts too.

A step can change the limit for its own `execute` call with [`cpuTimeLimit`](./config-file.md#step-properties). If the plugin traps or reaches its
CPU time limit, later steps that use that instance fail even if `continueOnError` lets the run
proceed.

When the CLI reads component metadata for `add`, `update`, `doctor`, `plugin inspect` or
`plugin publish`, it also limits elapsed time. Instantiation, `describe` and `list-middlewares`
each get five seconds, including waits.

## See also

- [WIT Contract](./wit-contract.md), the exact interfaces and types this host implements.
- [Plugin SDK](./plugin-development.md), the Rust crate plugins are built against.
- [Sandboxing](../guide/concepts/sandboxing.md), the `permissions` YAML block from the pipeline
  author's point of view.
- [Publishing a Plugin](../guide/advanced/publishing-plugins.md), pushing a component to an OCI
  registry so it can be pulled via `oci://`.
