# Moonlit Documentation

The source for [moonlit.rs](https://moonlit.rs/), the documentation site for
[Moonlit](https://github.com/wolfware-labs/moonlit). Built with [Astro](https://astro.build/) and [Starlight](https://starlight.astro.build/).

This repository holds the prose. The CLI, the engine, and the plugin development kit live in
[`wolfware-labs/moonlit`](https://github.com/wolfware-labs/moonlit); published plugins live in the
[registry](https://registry.moonlit.rs).

## Layout

| Path | Contents |
| --- | --- |
| `src/pages/index.astro` | The landing page, built from `src/components/landing/` |
| `src/content/docs/guide/` | Installation, quick start, concepts, and plugin authoring |
| `src/content/docs/reference/` | CLI, configuration file, plugin system, WIT contract, plugin SDK, and error reference |
| `src/content/docs/cookbook/` | Complete `release.yml` recipes, end to end |
| `src/components/` | `InstallCommand`, `FlowDiagram`, the landing sections, and the Starlight header overrides |
| `src/lib/site.mjs` | Site constants: URLs, the docs sections, and the install commands per platform |
| `src/styles/` | Design tokens, the Starlight theme mapping, and the landing styles |
| `public/` | Static assets served from the site root (logos, `robots.txt`) |
| `astro.config.mjs` | Site config, sidebar, Markdown processing, and SEO |
| `versions.json` | The version list archived doc versions read, copied into the build |
| `Dockerfile`, `nginx.conf` | The container image the site ships in |
| `release.config.mjs` | semantic-release: which commits release and how tags are named |
| `.github/workflows/` | `ci.yml` checks pull requests; `deploy.yml` releases and pushes the image from `main` |
| `scripts/smoke-image.sh` | Runs the built image and checks its routes, redirects and headers |

Per-plugin reference (middlewares, config, outputs, required permissions) is not kept here. The
[registry](https://registry.moonlit.rs) reads it from each plugin package, so the docs link there
instead of maintaining a second copy.

## Working locally

```sh
npm install
npm run dev       # local dev server with hot reload
npm run build     # production build into dist/
npm run preview   # serve the production build
```

After `npm install`, run `node scripts/check-content.mjs` to check the release examples and their
grant instructions. Run this check and `npm run build` before opening a pull request.
`starlight-links-validator` fails the build on a dead internal link, so it catches the mistakes
the dev server lets through.

## Adding a page

1. Create the Markdown file under `src/content/docs/`, in the section it belongs to, with `title`
   and `description` frontmatter. Starlight renders the title as the page heading, so the body
   starts without an `# H1`.
2. Register it in the matching section of `sidebar` in `astro.config.mjs`. A page that is not in the
   sidebar is reachable only by direct URL or search.
3. Link to it from the section index, so readers working through a section in order find it.

Conventions worth knowing:

- Link to other pages by their relative `.md` path (`./configuration.md#syntax`), so the links also
  work when browsing the repository. `src/lib/md-links.mjs` rewrites them to the page's URL at build
  time.
- Callouts use Starlight asides: `:::note`, `:::tip`, `:::caution`, `:::danger`, with an optional
  title as `:::caution[Title]`.
- A page that uses a component is `.mdx` and imports it. `<FlowDiagram>` draws a diagram from a
  `flow` prop in HTML and CSS, so it follows the theme and reflows on a phone.
  `<InstallCommand />` shows the install command for the reader's platform; use it rather than
  hardcoding one platform's command. Its commands live in `src/lib/site.mjs`.
- The sidebar has one top-level group per section. The header shows the sections as tabs, and
  `src/route-middleware.ts` narrows the sidebar to the section the reader is in.

## Keeping pages accurate

The reference pages describe the behaviour of the `moonlit` CLI, the engine, and the `moonlit-pdk`
crate. When one of those changes, update the matching page in the same change:

| Change | Page |
| --- | --- |
| Commands and flags | `reference/cli.md` |
| YAML schema and its diagnostics | `reference/config-file.md`, `reference/error-handling.md` |
| Plugin ABI, and when Moonlit calls each plugin export | `reference/wit-contract.md` |
| PDK surface | `reference/plugin-development.md` |
| Step behavior and time limits | `reference/config-file.md` |
| `$(...)`, defaults and conditions | `guide/concepts/configuration.md` |
| Plugin cache and download checks | `reference/plugin-system.md` |
| Registry credentials | `reference/cli.md` |

Keep the details of a behavior on its page. Another page may name it in one clause with a link.
Describe what a user sees or sets, not how the engine does it.

Example pipelines are held to the same standard as the engine: permissions are deny-by-default, so
every snippet has to grant the `exec`, `network`, `env`, and `filesystem` access its plugins
actually need.

## Versioning

`versions.json` lists the published versions of the site. `current` is the current label, and each
entry in `versions` is a `text`/`link` pair pointing at wherever that version is served. A build
hook in `astro.config.mjs` copies it into the output, where archived versions fetch it at runtime.

## Deployment

`Dockerfile` builds the site and serves it from nginx. `nginx.conf` also redirects the old
`/plugins/*` pages to the registry, `/sitemap.xml` to `/sitemap-index.xml`, and URLs without a
trailing slash to their folder.

The image serves on port 8080 as UID 101, not as root. A deployment points its container port at 8080
and maps whatever outside port it likes to it.

On every pull request, `ci.yml` installs dependencies, tests the content checker and runs it.
It audits production dependencies with `npm audit`, checks types and builds the site. The build
fails on a dead internal link. CI also checks that every `FROM` line in the `Dockerfile` is pinned
by digest, then builds the image and runs `scripts/smoke-image.sh`.

A push to `main` runs `deploy.yml`. Its first job runs
[semantic-release](https://semantic-release.gitbook.io/), which reads the Conventional Commits since
the last `v*` tag and, when one calls for it, tags the commit and opens a GitHub release. Nothing is
committed back to `main`. The second job builds the image from that tagged commit, smoke-tests it,
and pushes `wolfware/moonlit-docs:<version>` and `:latest` to Docker Hub.

Which commits release:

| Commit type | Release |
| --- | --- |
| `feat` | minor |
| `fix`, `perf`, `docs` | patch |
| a breaking change (`!` or `BREAKING CHANGE:`) | major |
| anything else (`chore`, `ci`, `refactor`, `style`, `test`) | none |

`docs` is added to semantic-release's defaults in `release.config.mjs`: here the docs are the
product, so a docs change has to ship. Pull requests are squash-merged, so the pull request title
is the commit that counts.
