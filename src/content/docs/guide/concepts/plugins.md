---
title: Plugins System
description: What a Moonlit plugin is, how the engine loads it as a WebAssembly component, and why almost everything a pipeline does at build time comes from one
---

Almost everything Moonlit does at build time comes from a plugin. The engine itself only orders the
work and passes values around. This page covers what a plugin is, how it gets loaded, and what the
sandbox around it allows.

:::caution[Plugin availability]
The first-party plugins are not published yet, so pipelines that reference them cannot run.
We have not run the recipes against published plugins.
:::

## What Are Plugins?

A Moonlit plugin is a WebAssembly component built for WASI Preview 2 and the component model, and it
implements the `moonlit:plugin` world. Every plugin exports four functions:

- `describe` returns the plugin's name, version, description, optional icon and permission
  requests. It needs no configuration, so `moonlit plugin inspect` can call it without a pipeline.
- `init` runs once during pipeline loading, after Moonlit checks the required grants. It receives
  the plugin's global `config` block and returns no value on success. An error stops the load.
- `list-middlewares` returns the middlewares the plugin provides, each with a name, a description,
  and JSON Schemas for its config and its outputs. This drives discovery in `moonlit plugin inspect`,
  and it also lets the engine validate every `run:` reference in your pipeline before anything
  executes.
- `execute` runs one named middleware against a step's fully-substituted configuration. It reports
  success or failure, any warnings, and the output values.

A plugin never reaches the network or the filesystem on its own. It imports a small set of host
capabilities instead: structured logging, reads of the accumulated configuration, progress
reporting, and a permission-gated subprocess API, alongside the standard `wasi:http`,
`wasi:filesystem`, and `wasi:cli` interfaces. [Sandboxing](./sandboxing.md) says what the grants
cover; a program the plugin starts keeps your own access.

## Plugin URL Schemes

You reference a plugin by URL, and the scheme decides how it gets resolved:

| Scheme | Meaning | Resolution |
|---|---|---|
| `oci://<registry-host>/<namespace>/<name>:<tag>` | An OCI artifact, the usual way to distribute a plugin | Cached by manifest digest, with a separate record for the tag |
| `file:///abs/path/plugin.wasm` | A local component file | Loaded straight from disk, which is what you want while developing a plugin |
| `http(s)://.../plugin.wasm` | A remote component file | [Cached by its full URL](../../reference/plugin-system.md#the-content-cache) |

Package-manager-style references, the kind older non-WASM plugin ecosystems use, will not work.
Moonlit plugins ship as WASM components. A release file with an unrecognized scheme fails when
Moonlit parses it, with `Invalid plugin url` and the list of supported schemes.

## Plugin Registration

Plugins go in the `plugins` section of your pipeline configuration:

```yaml
plugins:
  - name: git
    url: "oci://registry.moonlit.rs/wolfware/git:1.0.0"
    permissions:
      exec: ["git"]
  - name: gh
    url: "oci://registry.moonlit.rs/wolfware/github:1.0.0"
    config:
      token: $(GITHUB_TOKEN)
```

Each entry takes:

- `name`, the alias you use to reach this plugin's middlewares from `run:`
- `url`, where to resolve the plugin from, using one of the schemes above
- `config`, optional, applied once at load time
- `permissions`, optional, the plugin's sandbox grant-list, covered below

## Plugin Loading and Lifecycle

Moonlit resolves each plugin and checks the component contract before instantiation. An incompatible
contract stops the load with exit code 3. Moonlit then reads the permission requests from `describe`.
If any required grant is missing, it stops with exit code 2 before calling `init` on any plugin.
A grant lets the plugin use the requested capability. For example, a program you allow the plugin
to start runs with [your own access](./sandboxing.md#programs-a-plugin-runs).

A plugin is instantiated once and kept for the whole run, so middlewares on the same plugin can
share in-memory state from one step to the next. [How Moonlit Works](./how-it-works.mdx) has the full
execution model.

## Using Plugin Middlewares

With a plugin loaded, steps call its middlewares:

```yaml
stages:
  analyze:
    - name: repo
      run: git.repo-context
    - name: tag
      run: git.latest-tag
```

`run` takes the form `pluginName.middlewareName`, split on the *first* `.`. A plugin or middleware
name that does not exist is caught before the pipeline runs, not halfway through it.

## Plugin Sandbox and Permissions

Every plugin runs sandboxed, and everything is denied until you say otherwise. The optional
`permissions` block is a grant-list rather than a set of overrides. Leave it out and the plugin gets
no network, no subprocess execution, no environment variables, and no filesystem access. Include it
and you grant exactly the keys you name; anything you leave out stays denied.

```yaml
permissions:
  network: ["api.github.com"]   # allowed HTTP hosts
  exec: []                      # allowed programs
  env: ["GITHUB_*"]             # example of a variable name pattern
  filesystem: read-write        # none | read-only | read-write
```

If the block is present but `filesystem` is missing, it defaults to `none`. A key the block does not
recognize is a configuration error. When a plugin tries to use something it was not granted, an
ungranted host or program for instance, the run output names the blocked target and the
`permissions` key that would have allowed it. A few refusals come from fixed rules instead and name
no key, because no grant allows them; they always fail the call.

A program a plugin runs is outside the sandbox: it runs natively, with your own access and the
arguments the plugin chooses. [Programs a Plugin Runs](./sandboxing.md#programs-a-plugin-runs) has the
rules for its environment and folder, and why an `exec` grant is trust in that program.

## Plugin Configuration

Configuration reaches a plugin at two levels:

1. The `config` block on the plugin entry, applied once when the plugin loads.
2. The `config` block on a step, applied to that single middleware call.

Both go through `$(...)` substitution against the configuration accumulated up to that point. See
[Configuration](./configuration.md) for the full layering model.

## Official Plugins

The [moonlit-plugins repository](https://github.com/wolfware-labs/moonlit-plugins) contains the
source for Moonlit's first-party plugins, including Git, GitHub, GitLab, semantic versioning,
.NET, Node.js, Docker, and Slack. For each published plugin, the
[plugin registry](https://registry.moonlit.rs) reads the middlewares, config, and outputs from
the plugin package.

## Next Steps

- Learn about [Stages and Steps](./stages-steps.md) in more detail
- Explore the [Configuration](./configuration.md) options
- See how to [create your own plugins](../advanced/custom-plugins.md)
