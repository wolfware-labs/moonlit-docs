---
title: Publish a Plugin
description: Scaffold a Rust plugin crate, build it into a WASI Preview 2 component, inspect the result, and publish it to an OCI registry with the moonlit CLI
---

A step-by-step CLI workflow that scaffolds a Rust plugin crate, builds it into a WASI Preview 2 component, inspects the result, and publishes it to an OCI registry so it can be referenced from a `release.yml` anywhere.

## Prerequisites

- A Rust toolchain
- The WASI Preview 2 target: `rustup target add wasm32-wasip2`
- Git, to check out the PDK source
- An OCI registry you can push to (e.g. `ghcr.io`) and credentials for it

## 1. Scaffold

Scaffolding is optional, since you can start from an existing crate instead, but it is the fastest way to get a working plugin skeleton.

:::caution[Moonlit 6.0.1 needs the PDK source]
The published `moonlit-pdk` versions target an older contract than Moonlit 6.0.1 accepts. Until 0.3.0 is published, the scaffold has to use the PDK source from the release tag. [Authoring a Plugin](../guide/advanced/custom-plugins.md#scaffold-a-new-plugin) has the details.
:::

```bash
git clone --depth 1 --branch moonlit-v6.0.1 https://github.com/wolfware-labs/moonlit
moonlit plugin new my-plugin --namespace acme --license "MIT OR Apache-2.0" \
  --pdk-path "$PWD/moonlit/crates/pdk"
cd my-plugin
```

The scaffold depends on `moonlit-pdk` and exports the `greet` middleware through `moonlit_plugin!`. The scaffold writes the license to `moonlit-plugin.toml`. Set `license` and `description` under `[package]` in `Cargo.toml` before building to include them in the published artifact. See the [Plugin SDK](../reference/plugin-development.md) for how to write middlewares and declare permissions.

## 2. Build

```bash
moonlit plugin build --release
```

This compiles the crate to a WASI Preview 2 component via `cargo build --target wasm32-wasip2`, producing `target/wasm32-wasip2/release/my_plugin.wasm` (hyphens in the crate name become underscores in the artifact).

## 3. Inspect

Verify the component before publishing it:

```bash
moonlit plugin inspect target/wasm32-wasip2/release/my_plugin.wasm
```

Moonlit runs the component's metadata exports with no capability grants. It prints the name, version, any description and the exported middlewares. Add `--output json` to see the schemas and permission requests.

## 4. Log in

Moonlit tries inline Docker credentials for the target host first. If you have none or use a Docker credential helper, sign in with Moonlit.

```bash
moonlit login ghcr.io --username my-user --token "$GHCR_TOKEN"
```

This writes the credential to `~/.config/moonlit/credentials.toml` with `0600` permissions. Run `moonlit login` with no arguments to sign in to `registry.moonlit.rs` through your browser instead.

## 5. Publish

```bash
moonlit plugin publish oci://ghcr.io/acme/my-plugin:1.0.0
```

Moonlit pushes the component with its name, version and any description. It adds the repository and license from `Cargo.toml` when available. If the crate's `Cargo.lock` lists `moonlit-pdk`, its version goes in the artifact config.

## Use it in a pipeline

The generated `greet` middleware logs a greeting and returns it as an output. It needs no grants.

```yaml
plugins:
  - name: my-plugin
    url: "oci://ghcr.io/acme/my-plugin:1.0.0"

stages:
  build:
    - name: run
      run: my-plugin.greet
```

Moonlit is deny-by-default: an omitted or empty `permissions:` block gets zero capabilities, so grant exactly what the plugin calls out to and nothing more. See [Sandboxing](../guide/concepts/sandboxing.md) for the full permission model.

- [Plugin SDK](../reference/plugin-development.md)
- [Plugin System](../reference/plugin-system.md)
- [CLI Reference](../reference/cli.md)
