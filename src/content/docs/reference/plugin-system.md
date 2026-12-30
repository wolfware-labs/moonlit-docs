---
title: Plugin System Architecture
description: When Moonlit reuses a cached plugin, what a plugin artifact contains, and where Moonlit enforces the permissions a pipeline grants
---

This page says when Moonlit reuses a cached plugin, what a plugin artifact contains and where
permissions are enforced. For the ABI itself, see the [WIT Contract](./wit-contract.md). For the
YAML-facing permissions model, see [Sandboxing](../guide/concepts/sandboxing.md).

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

The [scheme of each `plugins[].url`](./config-file.md#plugin-url-schemes) decides where the plugin
comes from. Moonlit resolves all plugins before any of them runs, and the first failure stops the
pipeline from loading (exit code 3).

## The content cache

| Source | Reuse | Download check |
|---|---|---|
| OCI tag | Moonlit looks up the tag's manifest digest again after 15 minutes. Tags that resolve to the same digest share one cached copy. | The digest is checked. |
| OCI digest pin | Moonlit skips the tag lookup. It still needs to download the plugin if the cache has no copy for that manifest digest. | The digest is checked. |
| HTTP or HTTPS | Moonlit checks the cache for the full URL you specify, before any redirects. Changing the file at that URL does not refresh the cached copy. | Not checked. |
| `file://` | Never cached. Read from disk each time. | Nothing is downloaded. |

A cached copy is not checked again.

`--offline` fails when loading a plugin would need the network. That includes a tag last looked up
more than 15 minutes ago, even if the plugin is cached. For offline runs, pin OCI plugins by digest
and run once online first.

[`moonlit cache`](./cli.md#moonlit-cache) covers the location and the commands.

## OCI artifact format

`oci://` is the default and recommended distribution scheme. It follows the CNCF Wasm OCI Artifact
convention, so it interoperates with `wkg`/`wasm-pkg-tools` and ORAS: `artifactType` is
`application/vnd.wasm.component.v1+wasm`, the config blob has media type
`application/vnd.wasm.config.v0+json` and carries a `moonlit` extension block (the
`moonlit:plugin@0.4.0` world, middleware names, declared permissions and, when available, the
`moonlit-pdk` version in `sdkVersion`). A single layer of media type `application/wasm` holds the component.
`moonlit plugin publish` takes the title, version and any description for the manifest annotations
from the component. It reads the optional repository and license from the crate's `Cargo.toml`
and looks for the PDK version in `Cargo.lock` in the same directory.

On a pull, Moonlit checks the media types of the config and of the first layer, and fails if either
is not the type it expects. It does not check `artifactType`. For the registry credentials a pull
uses, see [`moonlit login`](./cli.md#moonlit-login-host).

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

See [Exports](./wit-contract.md#exports) for when Moonlit calls each plugin export, and
[Step Properties](./config-file.md#step-properties) for the time limit of a call.

## See also

- [WIT Contract](./wit-contract.md), the exact interfaces and types this host implements.
- [Plugin SDK](./plugin-development.md), the Rust crate plugins are built against.
- [Sandboxing](../guide/concepts/sandboxing.md), the `permissions` YAML block from the pipeline
  author's point of view.
- [Publishing a Plugin](../guide/advanced/publishing-plugins.md), pushing a component to an OCI
  registry so it can be pulled via `oci://`.
