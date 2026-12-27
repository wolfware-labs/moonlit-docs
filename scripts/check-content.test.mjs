import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const check = join(import.meta.dirname, 'check-content.mjs');
const notice = 'The first-party plugins are not published yet, so pipelines that reference them cannot run.\n'
  + 'We have not run the recipes against published plugins.';
const docs = 'src/content/docs';
const cookbook = `${docs}/cookbook/index.md`;
const sandbox = `${docs}/guide/concepts/sandboxing.md`;
const npm = `${docs}/cookbook/npm-release.md`;
const page = `${docs}/cookbook/example.mdx`;
const registry = 'src/components/landing/Registry.astro';
const site = {
  [registry]: notice,
  [cookbook]: `${notice}\n## Recover a failed release\ngit ls-remote origin\n`,
  [`${docs}/guide/concepts/plugins.md`]: notice,
  [`${docs}/guide/quick-start.md`]: notice,
  [sandbox]: '### Granting a variable a tool needs\nGCONV_PATH\n',
};
const warning = 'This pipeline uses `nextVersion` everywhere and never `nextFullVersion`.';
const push = '```yaml\n  run: git.push\n```';
const recovery = '[Recover](./index.md#recover-a-failed-release)';
const grant = "If you use an SSH agent, add `SSH_AUTH_SOCK` to Git's [environment grant]"
  + '(../guide/concepts/sandboxing.md#granting-a-variable-a-tool-needs).\n'
  + 'For an HTTPS helper that relies on `GIT_ASKPASS`, grant that name instead.';

function run(t, files) {
  const cwd = mkdtempSync(join(tmpdir(), 'check-content-'));
  t.after(() => rmSync(cwd, { recursive: true }));
  for (const [file, content] of Object.entries(files)) {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    if (content === null) symlinkSync('missing', path);
    else writeFileSync(path, content);
  }
  const result = spawnSync(process.execPath, [check], { cwd, encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

function passes(t, files) {
  const result = run(t, { ...site, ...files });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^ok: checked [1-9]\d* source files/);
}

function fails(t, files, file, line, hint) {
  const result = run(t, { ...site, ...files });
  assert.equal(result.status, 1, result.stderr);
  assert.ok(result.stderr.includes(`${file}:${line}: ${hint}`), result.stderr);
}

test('the approved exceptions, fallback and nearby words pass', (t) => {
  passes(t, {
    [npm]: `${warning}\nA program runs with your own access.\nbaseVersion: $(output:tag:name:)`,
    [page]: 'Your arguments go to other users on the machine.\nA prose example of `run: git.push`.',
    'src/sample.ts': 'const shell = "shell";',
  });
});

for (const [text, hint] of [
  ['GCONV_PATH', 'Keep GCONV_PATH'],
  ['your own access', 'Link to the sandbox guide'],
  ['loader variables', 'Replace "loader variable"'],
  ['as an argument', 'Explain how the NuGet key'],
  ['other users on the host', 'Explain how the NuGet key'],
  ['targetCommitish', 'Describe how the pipeline tags'],
  ['tip of the remote default branch', 'Describe how the pipeline tags'],
  ['exec: ["git", "sh"]', 'Remove the "sh" grant'],
  ['baseVersion: $(output:tag:name)', 'Use $(output:tag:name:)'],
  ['baseVersion: "$(output:tag:name)"  # default', 'Use $(output:tag:name:)'],
  ['git ls-remote origin', 'Keep ls-remote'],
  ['nextFullVersion', 'Use nextVersion'],
  [warning, 'Use nextVersion'],
]) {
  test(`rejects ${text} on another page`, (t) => {
    fails(t, { [page]: `Intro\r\n${text}` }, page, 2, hint);
  });
}

test('the npm warning does not excuse another use on the same line', (t) => {
  fails(t, { [npm]: `${warning} Push nextFullVersion.` }, npm, 1, 'Use nextVersion');
});

test('reports all offending source files, including scripts', (t) => {
  const result = run(t, { ...site, 'src/a.ts': 'targetCommitish', 'src/b.mjs': 'nextFullVersion' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /src\/a\.ts:1: Describe how the pipeline tags/);
  assert.match(result.stderr, /src\/b\.mjs:1: Use nextVersion/);
});

for (const file of [registry, cookbook, `${docs}/guide/concepts/plugins.md`, `${docs}/guide/quick-start.md`]) {
  test(`requires the complete notice in ${file}`, (t) => {
    fails(t, { [file]: 'We have not run the recipes against published plugins.' }, file, 1, 'Include the plugin availability notice');
  });
}

test('detects a fifth copy of the notice', (t) => {
  fails(t, { [page]: `Intro\n${notice}` }, page, 2, 'Remove the extra plugin availability notice');
  fails(t, { [page]: 'We have not run the recipes against published plugins.' }, page, 1, 'Remove the extra plugin availability notice');
});

test('reports the second notice on a required page', (t) => {
  fails(t, { [registry]: `${notice}\n${notice}` }, registry, 3, 'Remove the extra plugin availability notice');
});

test('a missing notice file fails even when the other copies remain', (t) => {
  const { [registry]: omitted, ...files } = site;
  const result = run(t, files);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(`${registry}:1: Include the plugin availability notice`), result.stderr);
});

test('a quoted push and a wrapped grant with both real links pass', (t) => {
  passes(t, { [page]: [grant, recovery, '~~~yml', '- run: "git.push" # push tags', '~~~'].join('\r\n') });
});

test('comments, shell commands and other steps do not count as pushes', (t) => {
  passes(t, { [page]: '```yaml\n# run: git.push\nrun: git.latest-tag\n```\n```sh\nrun: git.push\n```' });
});

for (const [name, prose] of [
  ['no explanation', ''],
  ['SSH only', grant.split('\n')[0]],
  ['HTTPS only', grant.split('\n')[1]],
  ['Docker grant', grant.replace("Git's", "Docker's")],
  ['unrelated names', 'SSH_AUTH_SOCK and GIT_ASKPASS'],
  ['wrong grant page', grant.replace('sandboxing.md', 'plugins.md')],
  ['comment', `<!-- ${grant} -->`],
  ['code only', ['```text', grant, '```'].join('\n')],
]) {
  test(`git.push needs the Git grant in prose: ${name}`, (t) => {
    fails(t, { [page]: `${push}\n${prose}\n${recovery}` }, page, 2, 'Explain the Git environment grant');
  });
}

for (const step of ['git.push', 'dotnet.push', 'nodejs.push', 'docker.build-and-push']) {
  test(`${step} needs the cookbook recovery link`, (t) => {
    const example = push.replace('git.push', step);
    fails(t, { [page]: `${example}\n${grant}\n[Recover](elsewhere.md#recover-a-failed-release)` }, page, 2, 'Link to the cookbook');
    passes(t, { [page]: `${recovery}\n${grant}\n${example}` });
  });
}

test('a grant on a different page cannot satisfy a push', (t) => {
  fails(t, { [page]: `${push}\n${recovery}`, [npm]: grant }, page, 2, 'Explain the Git environment grant');
});

test('a root-relative link cannot point to the adjacent cookbook index', (t) => {
  const wrong = recovery.replace('./index.md', '/index.md');
  fails(t, { [page]: `${push}\n${grant}\n${wrong}` }, page, 2, 'Link to the cookbook');
});

test('code and images are not recovery links', (t) => {
  const prose = [push, grant, '`' + recovery + '`', '!' + recovery].join('\n');
  fails(t, { [page]: prose }, page, 2, 'Link to the cookbook');
});

for (const [name, files] of [['missing src', {}], ['unreadable link', { ...site, [page]: null }]]) {
  test(`a source error exits 2: ${name}`, (t) => {
    const result = run(t, files);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Cannot check src/);
  });
}
