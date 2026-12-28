---
title: Publishing a Plugin
description: "Push a built Moonlit plugin to any OCI registry, the same way as a container image, then reference it from a pipeline with an oci:// source"
---

Moonlit distributes plugins as [OCI](https://opencontainers.org/) artifacts, using the same registries and tooling as container images. Once a plugin component is [built](./custom-plugins.md#building), publishing it makes it pullable from any pipeline through an `oci://` reference, with no files to hand around.

## Log In to a Registry

```bash
moonlit login
```

With no arguments this signs in to Moonlit's own registry, `registry.moonlit.rs`, through your browser: the CLI prints a one-time code, opens the registry's approval page, and stores the token the registry issues once you approve. Pass a host to sign in elsewhere.

For CI, or for a registry that doesn't offer the browser flow (GitHub Container Registry, for example), pass the credential directly and no browser is involved:

```bash
moonlit login --token "$MOONLIT_TOKEN"
moonlit login ghcr.io --username my-user --token "$GHCR_TOKEN"
```

Moonlit saves credentials by host in `~/.config/moonlit/credentials.toml` (mode `0600` on Unix). With `--token` alone, a terminal prompts for a username. Leave it blank to save a token-only credential, or enter a username for Basic auth. In CI with noninteractive stdin, omitting `--username` saves a token-only credential without prompting.

For both pulls and pushes, Moonlit checks for inline credentials for the host in `~/.docker/config.json` before trying its own file. If Docker stores credentials only in a helper, use `moonlit login`.

`moonlit logout [host]` tries to revoke any token-only credential before removing it locally, even if you supplied it manually. `--local` skips revocation. Basic credentials are only removed locally. See the [CLI reference](../../reference/cli.md#moonlit-login-host) for login options.

## Build and Publish

Publish your release build as a single-layer OCI artifact. Moonlit reads the name, version, description, middleware list and permissions from the component. It adds repository and license annotations if the crate's `Cargo.toml` supplies them. If `Cargo.lock` in that directory lists `moonlit-pdk`, the artifact config includes its version in `moonlit.sdkVersion`.

```bash
moonlit plugin build --release
moonlit plugin publish oci://ghcr.io/acme/my-plugin:1.0.0
```

By default `publish` looks for the crate's release artifact (the same path `moonlit plugin build --release` produces); pass `--file <path>` to publish an explicit component instead, or `--manifest-path <dir>` to publish a crate that isn't the current directory:

```bash
moonlit plugin publish oci://ghcr.io/acme/my-plugin:1.0.0 \
  --file target/wasm32-wasip2/release/my_plugin.wasm
```

You can omit `oci://` and use `ghcr.io/acme/my-plugin:1.0.0`. On success, `publish` prints the reference, manifest digest and component size in bytes. It prints `unknown` for the digest if the registry leaves it out of the manifest URL.

## Reference Syntax

```
oci://<host>[:port]/<namespace>/<name>:<tag>
oci://<host>[:port]/<namespace>/<name>@sha256:<digest>
```

Examples:

- `oci://ghcr.io/acme/my-plugin:1.0.0`
- `oci://registry.moonlit.rs/wolfware/git:1.0.0`
- `oci://ghcr.io/acme/my-plugin@sha256:ab12...` pins by digest. Worth preferring in CI, since it skips the tag-resolution round trip entirely

## Consuming a Published Plugin

Reference the published artifact from a pipeline's `plugins` section exactly like a first-party plugin:

```yaml
plugins:
  - name: my-plugin
    url: "oci://ghcr.io/acme/my-plugin:1.0.0"
```

Moonlit [caches OCI plugins](../../reference/plugin-system.md#the-content-cache) by manifest digest. It remembers which digest a tag points to for 15 minutes. Pin the manifest digest to skip the tag lookup and reuse the cached plugin even after that window. Moonlit checks the digest when it downloads the plugin, not when it reuses the cached copy. With `--offline`, `moonlit run` fails on a cache miss.

## Next Steps

- [Authoring a Plugin](./custom-plugins.md) if you haven't built one yet
- [Plugins System](../concepts/plugins.md) for the full set of plugin URL schemes (`oci://`, `file://`, `http(s)://`) and how permissions apply to a loaded plugin
