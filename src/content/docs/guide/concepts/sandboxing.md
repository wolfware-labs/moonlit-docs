---
title: Sandboxing
description: How Moonlit runs each plugin as a WebAssembly component with no ambient host access, and how deny-by-default permissions grant what it needs
---

Every Moonlit plugin runs as a WebAssembly component with no ambient access to the host. The engine
decides whether a network call, a subprocess, an environment variable, or a filesystem path is
reachable, and it starts out deciding no to all of them. This page covers the sandbox itself and the
`permissions` grant-list that opens it up.

## The WASM Sandbox

A plugin is a WASI Preview 2 component running inside `wasmtime`, hosted by the engine. It does not
link against the host process, share its memory, or call host APIs directly. Everything it can do
crosses the `moonlit:plugin` component boundary through interfaces the engine implements and
controls: `wasi:http`, `wasi:filesystem`, `wasi:cli`, and the Moonlit-specific `host` and `process`
interfaces.

That boundary is stronger than an in-process plugin model can offer. An in-process plugin is native
code sharing the host's address space and process identity, so in principle it can do anything the
host process can do. A WASM component has none of that reach by construction. Its only capabilities
are the ones the engine wires up at instantiation time, so a misbehaving or compromised plugin has
nowhere to go outside the interfaces it was granted, whatever code runs inside it.

## Deny-by-Default

Every plugin's sandbox starts closed. Each plugin entry takes an optional `permissions` block, and
that block is a grant-list rather than a set of overrides:

- With no `permissions` block, the plugin gets nothing: `network: []`, `exec: []`, `env: []`,
  `filesystem: none`.
- With a `permissions` block, it gets *only* the keys the block names. Anything left out stays
  denied, even though the block is there.

There is no broad-access default to opt out of. A plugin gets exactly the access the pipeline author
wrote down, key by key.

## The Four Capability Keys

```yaml
plugins:
  - name: gh
    url: "oci://registry.moonlit.rs/wolfware/github:1.0.0"
    permissions:
      network: ["api.github.com"]        # allowed hosts for wasi:http
      exec: []                           # allowed programs for moonlit:plugin/process
      env: ["GITHUB_*"]                  # env var glob patterns readable by the plugin
      filesystem: read-write             # none | read-only | read-write (of the working dir)
```

`network` lists allowed hostnames. The engine wraps `wasi:http/outgoing-handler` with a host-side
allowlist filter, and a request to any host not on the list is blocked before it leaves the sandbox.

`exec` lists allowed program names. The check lives in the engine's implementation of
`moonlit:plugin/process`, so only programs named here can be spawned through the plugin's
`process.spawn` and `process.run` calls. A grant matches the program exactly as the plugin names
it: `git` covers `git` and not `/usr/bin/git`, and `/usr/bin/*` covers the programs directly in
that folder. `*` and `?` never match a path separator, so `*` does not cover a program given by
path. A `[!...]` class, or a range that spans `/`, can match a path separator, so leave classes out
of `exec` patterns. The program itself runs outside the sandbox, with your own access, as
[Programs a Plugin Runs](#programs-a-plugin-runs) explains.

`env` lists glob patterns, `"GITHUB_*"` for example, matched against environment variable names.
The engine applies the filter when it materializes the plugin's view of the accumulated
configuration and environment, so variables that do not match are invisible to the plugin. The
same patterns decide which host variables a program the plugin runs can see, and which variables
the plugin may set on it. [Programs a Plugin Runs](#programs-a-plugin-runs) has the details.

`filesystem` takes `none`, `read-only`, or `read-write` (`readonly` and `readwrite` also work) and
controls the WASI preopen of the working directory. With `none`, no directory is preopened, so the
plugin holds no filesystem handle whatever it asks for. If the `permissions` block is present but
this key is missing, it defaults to `none`.

The three list keys accept glob patterns, so `*.github.com` covers every GitHub subdomain. In
all three, `*` and `?` stop at a path separator (`/`, and on Windows also `\`), and `**` means the
same as `*`. This matters for `exec`, where a path has separators; host and variable names rarely
do. Any key inside `permissions` other than these four is a configuration error, which keeps a typo
from silently widening or narrowing a grant.

## Programs a Plugin Runs

A program started through `process.spawn` or `process.run` is a native operating-system process,
and the WebAssembly sandbox ends where it starts. It runs with your own access: the plugin's
`filesystem` and `network` permissions do not apply to it, so a program the plugin may run can read
and write any file you can and open any connection you can. The engine only decides what environment
it gets and which folder it starts in. A program can change folders itself, so the working
directory is a starting point and not a containment boundary. Grant `exec` only to programs you
trust with that access.

What the engine does control:

- **Its environment starts empty.** The host's variables are not inherited. The child gets a fixed
  baseline copied from the host: on Linux and macOS `PATH`, `HOME`, `TMPDIR`, `LANG`, `TZ`, `USER`,
  `LOGNAME`, and every `LC_*` variable; on Windows the system variables a program needs to start,
  such as `PATH`, `PATHEXT`, `COMSPEC`, `SYSTEMROOT`, `TEMP`, `USERPROFILE`, and `APPDATA`. On top
  of that it gets every host variable that matches `permissions.env`.
- **The plugin may set a variable only if `env` covers its name.** A variable the plugin sets
  replaces a host variable of the same name. A name outside the grant refuses the whole spawn,
  with the usual denial naming `permissions.env`, so `GIT_AUTHOR_NAME` set by a plugin needs
  `env: ["GIT_AUTHOR_NAME"]`. Grant exact names, since a pattern such as `GIT_*` also covers
  `GIT_SSH_COMMAND`, which makes `git` run another program. The check looks at variable names only,
  not at the program's arguments, which the plugin chooses freely.
- **Some variables no grant unlocks.** A plugin may never set `PATH`, `GCONV_PATH`, `LOCPATH`,
  `LD_*`, or `DYLD_*` (on Windows also `PATHEXT` and `COMSPEC`, and names compare without regard
  to case there), even when `env` is `["*"]`. A name that is empty or contains `=` or a NUL
  character is refused too.
  Otherwise a grant to read `PATH`, or a broad pattern, would let a plugin choose which program
  runs.
- **It starts inside the working directory.** With no `cwd`, the program starts in the working
  directory. A `cwd` that resolves to that folder or one inside it is accepted. Any other folder
  is refused, whatever the plugin was granted. A program path with a `..` component is refused too,
  and so is, on Windows, a program that names a drive without a root, such as `C:tool.exe`.
  A folder that does not exist fails the spawn with an ordinary error and no denial. The rule
  sets where the program starts. It does not stop the program from changing folders.

### Granting a variable a tool needs

A tool that finds something through the environment cannot use it when the variable is missing.
`git` over SSH, for example, reaches the SSH agent through `SSH_AUTH_SOCK`, which is not in the
baseline. The engine logs no warning for a host variable the grant leaves out, since nothing was
refused: the tool runs without it and fails in its own way. Grant it by name:

```yaml
plugins:
  - name: git
    url: "oci://registry.moonlit.rs/wolfware/git:1.0.0"
    permissions:
      exec: ["git"]
      env: ["SSH_AUTH_SOCK"]
```

The engine does not check a program's arguments, and many programs run other commands when told
to: `git` through `-c` options, aliases, and hooks, `docker` through `run -v`, `dotnet` through
build tasks, `npm` through scripts, and any shell or interpreter (`sh`, `python`, `node`) by
design. An `exec` grant therefore gives the plugin roughly what that program can do with your
access, which for these is close to full trust. Keep these grants narrow. A grant is not limited
to the program: the plugin itself can read every variable the pattern matches, and can set it on
any program it is allowed to run, except the variables that can never be set (listed above). Grant
`SSH_AUTH_SOCK` and not `SSH_*`, and never `*` unless you trust the plugin with the whole host
environment.

## Denied Access

When a plugin reaches for a host or program it was not granted, or sets a variable on a program
that its `env` grant does not cover, the engine blocks the call and puts a warning in the run
output. The warning names the blocked target and the `permissions` key that would allow it, so the
fix is a one-line YAML edit instead of a debugging session:

```
warn  blocked from connecting to 'uploads.github.com' (add it to permissions.network)
warn  blocked from running 'docker' (add it to permissions.exec)
warn  blocked from using 'GIT_AUTHOR_NAME' (add it to permissions.env)
```

The examples show the key to add in parentheses. The engine separates it from the target with a dash
instead, so the exact text differs slightly.

A refusal also fails the call, with the same text in the error, unless the plugin declared that
permission as optional, which a plugin does for something it can work without. For an optional
permission the engine does not fail the call and the warning stays, but the plugin still gets the
refusal as an error from the host call, so the step carries on only if the plugin handles that
error and does not return it. A program given by path adds a reminder that a wildcard in a grant does
not match a path separator.

Some refusals come from the rules above and not from a missing grant, such as setting `PATH` or
running a program outside the working directory. No `permissions` entry would allow them, so the
warning does not name one, and they fail the call even for an optional permission.

The engine records each distinct refusal once per call, so a plugin that retries in a loop does not
flood the output. After 100 distinct refusals, the first one past the limit is still logged, so the log
names what crossed it. The later ones are not listed, and the call fails.

## A Realistic Example

A pipeline that tags a release, pushes it to GitHub, and runs `dotnet pack` needs these grants and
nothing more:

```yaml
plugins:
  - name: git
    url: "oci://registry.moonlit.rs/wolfware/git:1.0.0"
    permissions:
      exec: ["git"]
      env: ["SSH_AUTH_SOCK"]        # for an SSH remote

  - name: gh
    url: "oci://registry.moonlit.rs/wolfware/github:1.0.0"
    config:
      token: $(GITHUB_TOKEN)
    permissions:
      network: ["api.github.com", "uploads.github.com"]
      exec: ["git"]
      env: ["GITHUB_*"]

  - name: dotnet
    url: "oci://registry.moonlit.rs/wolfware/dotnet:1.0.0"
    permissions:
      exec: ["dotnet"]
      filesystem: read-write
```

`git` can run the `git` binary, and reaches your SSH agent for an SSH remote through
`SSH_AUTH_SOCK`. The spawned `git` process starts in the working directory with the baseline
environment plus that variable, independent of the plugin's own WASI preopen, so the plugin itself
gets no filesystem grant. The process still runs with your access.

`gh` can reach GitHub's API and upload hosts, read `GITHUB_`-prefixed environment variables, and
spawn `git` to resolve the repository from the `origin` remote. It has no filesystem access of its
own.

`dotnet` can run the `dotnet` CLI and read and write the working directory, with no network access
and no environment variables of its own. The `dotnet` process it starts is an ordinary process: it can
reach the network with your access, as a package restore during `dotnet pack` does, and it sees only
the baseline environment. Grant each plugin only what its job needs, and treat each
`exec` entry as trust in that program.

## Why This Matters

Enforcement happens at the engine boundary, not inside plugin code, so it does not depend on a
plugin author remembering to check permissions before making a call. The plugin's own
WebAssembly code has no path to an ungranted host, program, or variable in the first place. Each
`exec` entry extends that reach to what the program can do with your access. Review stays cheap
all the same: reading a pipeline's `permissions` blocks tells you which hosts, variables, and
programs a plugin gets, and which programs deserve your trust, without reading the plugin's source
or taking its documentation on faith.

## Next Steps

- Review the [Plugins System](./plugins.md) for how `permissions` fits into a plugin entry
- Learn how [Middlewares](./middlewares.md) call host-mediated interfaces
- See the [Configuration File Reference](../../reference/config-file.md) for the full `permissions` schema
