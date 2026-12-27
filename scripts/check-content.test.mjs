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
const warning = 'This pipeline uses `nextVersion` everywhere and never `nextFullVersion`.';
const push = '```yaml\n  run: git.push\n```';
const recovery = '[Recover](./index.md#recover-a-failed-release)';
const grant = '[Git grants](../guide/concepts/sandboxing.md#granting-a-variable-a-tool-needs)';
const heading = '### Granting a variable a tool needs';
const example = `${docs}/cookbook/docker.md`;
const site = {
  [registry]: notice,
  [cookbook]: `${notice}\n## Recover a failed release\ngit ls-remote origin\n`,
  [`${docs}/guide/concepts/plugins.md`]: notice,
  [`${docs}/guide/quick-start.md`]: notice,
  [sandbox]: ['GCONV_PATH', heading, 'Grant `SSH_AUTH_SOCK` or `GIT_ASKPASS`.'].join('\n'),
  [example]: `${recovery}\n${push.replace('git.push', 'docker.build-and-push')}`,
};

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

test('a tree with only an imported pipeline reports zero push pages', (t) => {
  const result = run(t, { ...site, [example]: '<Code code={pipeline} />', 'src/release.yml': 'run: git.push' });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /0 push pages/);
});

test('counts distinct push pages, including quoted fields and multiple fences', (t) => {
  const result = run(t, {
    ...site,
    [page]: [grant, recovery, push, '~~~yml', '- run: "git.push" # push tags', '~~~'].join('\r\n'),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\b2 push pages\b/);
});

test('a quoted push needs grant advice', (t) => {
  fails(t, { [page]: ['~~~yml', '- run: "git.push" # tags', '~~~', recovery].join('\r\n') }, page, 2, 'Link to the sandbox');
});

test('comments, shell commands and other steps do not count as pushes', (t) => {
  passes(t, { [page]: '```yaml\n# run: git.push\nrun: git.latest-tag\n```\n```sh\nrun: git.push\n```' });
});

test('a link to the grant section is enough without copied instructions', (t) => {
  passes(t, { [page]: `${push}\nSee ${grant}.\n${recovery}` });
});

for (const [name, prose] of [
  ['no link', ''],
  ['names alone', 'SSH_AUTH_SOCK and GIT_ASKPASS'],
  ['wrong grant page', grant.replace('sandboxing.md', 'plugins.md')],
  ['wrong grant section', grant.replace('granting-a-variable-a-tool-needs', 'denied-access')],
  ['comment', `<!-- ${grant} -->`],
  ['image', `!${grant}`],
  ['inline code', '`' + grant + '`'],
  ['indented code', `    ${grant}`],
  ['code span with two backticks', '``' + grant + '``'],
  ['fenced code', ['```text', grant, '```'].join('\n')],
]) {
  test(`git.push needs a grant link in prose: ${name}`, (t) => {
    fails(t, { [page]: `${push}\n${prose}\n${recovery}` }, page, 2, 'Link to the sandbox');
  });
}

test('the sandbox page and the linked heading must exist', (t) => {
  const { [sandbox]: omitted, ...files } = site;
  const result = run(t, files);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(`${sandbox}:1: Include the grant section`), result.stderr);
  fails(t, { [sandbox]: '### Other\nSSH_AUTH_SOCK GIT_ASKPASS' }, sandbox, 1, 'Include the grant section');
});

for (const [missing, other] of [['SSH_AUTH_SOCK', 'GIT_ASKPASS'], ['GIT_ASKPASS', 'SSH_AUTH_SOCK']]) {
  test(`image labels and URLs cannot supply ${missing}`, (t) => {
    const section = [heading, other, `![${missing}](image.png)`, `[more](./${missing})`];
    fails(t, { [sandbox]: section.join('\n') }, sandbox, 1, `Name ${missing}`);
  });
  test(`the grant section must name ${missing} in prose`, (t) => {
    const section = [
      missing, heading, other, `<!-- ${missing} -->`,
      '```yaml', `env: ["${missing}"]`, '```', '## Next', missing,
    ];
    fails(t, { [sandbox]: section.join('\n') }, sandbox, 2, `Name ${missing}`);
    fails(t, { [sandbox]: [heading, other, '### Peer', missing].join('\n') }, sandbox, 1, `Name ${missing}`);
  });
}

for (const phrase of ['as an argument', 'other users on the host']) {
  test(`check "${phrase}" only on dotnet.push pages`, (t) => {
    passes(t, { [page]: phrase });
    const publish = push.replace('git.push', 'dotnet.push');
    fails(t, { [page]: `${phrase}\n${recovery}\n${publish}` }, page, 1, 'Explain how the NuGet key');
  });
}

test('language attributes, comments and neighboring lists are not shell grants', (t) => {
  passes(t, {
    [page]: '<Code lang="sh" />\nUse "sh" as a language.\n# exec: ["sh"]\nexec: ["git"] # "sh"\n'
      + 'exec:\n  - git\n  # - sh\nenv:\n  - "sh"\nexec: ["shell", "bash"]',
  });
});

for (const [list, line] of [
  ['exec: [sh, git]', 1],
  ["exec: ['sh']", 1],
  ['exec: [git,\n  "sh",\n  docker]', 2],
  ['exec:\n  - git\n  - "sh" # shell', 3],
  ['exec:\n  # first item\n  - sh', 3],
]) {
  test(`recognizes a shell grant in ${JSON.stringify(list)}`, (t) => {
    fails(t, { [page]: list }, page, line, 'Remove the "sh" grant');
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
  fails(t, { [page]: `${push}\n${recovery}`, [npm]: grant }, page, 2, 'Link to the sandbox');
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
