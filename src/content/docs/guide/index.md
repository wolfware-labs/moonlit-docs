---
title: Introduction to Moonlit
description: "What Moonlit is: a build and release engine written in Rust that reads one YAML file and runs each plugin as a sandboxed WebAssembly component"
---

Moonlit ("Bring light to your release process") is a build and release automation engine written in Rust. A single YAML file declares the **plugins**, **stages**, and **steps** of your release pipeline; a `wasmtime`-based host executes that pipeline, running each plugin as a sandboxed WebAssembly component.

## What is Moonlit?

Moonlit ships as a single native binary, `moonlit`, that reads a YAML configuration file defining:

1. **Plugins**: WebAssembly components, pulled from an OCI registry, that provide the functionality your pipeline needs
2. **Stages**: logical groupings of steps in your release process, executed in the order they're declared
3. **Steps**: individual actions, each invoking a **middleware** exported by a plugin, that can read the outputs of earlier steps through a small expression language

Because plugins are WebAssembly components rather than native code, they run the same way on every platform inside a WASM sandbox, with only the access each plugin's optional `permissions` block grants. A program a plugin runs is the exception: it runs natively with your own access. [Sandboxing](./concepts/sandboxing.md) says what that covers, and [Programs a Plugin Runs](./concepts/sandboxing.md#programs-a-plugin-runs) says what it does not.

## Who it's for

Moonlit is for teams who want to describe a release pipeline once in YAML, covering build, tag, changelog, publish, and notify, then run it the same way locally and in CI without handing the host machine over to arbitrary native plugin code.

## Open Source

Moonlit is open source, dual-licensed under MIT OR Apache-2.0, so you can use it, self-host it, and extend it inside your own products and pipelines.

## Next Steps

- [Installation Guide](./installation.mdx): Install Moonlit and verify the CLI is on your `PATH`
- [Quick Start](./quick-start.md): Write your first `release.yml` and run it
- [Core Concepts](./concepts/how-it-works.mdx): Dive deeper into how Moonlit works
