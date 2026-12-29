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
const plain = `${docs}/cookbook/plain.md`;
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

function yaml(content) {
  return ['```yaml', content, '```'].join('\n');
}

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
    [npm]: `${warning}\nA program runs with your own access.\n${yaml('baseVersion: $(output:tag:name:)')}`,
    [page]: 'Your arguments go to other users on the machine.\nA prose example of `run: git.push`.',
    'src/sample.ts': 'const shell = "shell";',
  });
});

test('matches loader variables only at word boundaries', (t) => {
  passes(t, { [page]: 'preloader variables and loader variablesque' });
});

for (const text of ['TARGETCOMMITISH', 'Tip of the Remote Default Branch']) {
  test(`recognizes "${text}" regardless of case`, (t) => {
    fails(t, { [page]: text }, page, 1, 'Describe how the pipeline tags');
  });
}

test('checks output names in code blocks', (t) => {
  fails(t, { [page]: yaml('version: $(output:v:nextFullVersion)') }, page, 2, 'Use nextVersion');
});

test('a finding suppresses the success message', (t) => {
  const result = run(t, { ...site, [page]: 'GCONV_PATH' });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, '');
});

for (const [text, hint] of [
  ['GCONV_PATH', 'Keep GCONV_PATH'],
  ['your own access', 'Link to the sandbox guide'],
  ['loader variables', 'Replace "loader variable"'],
  ['targetCommitish', 'Describe how the pipeline tags'],
  ['tip of the remote default branch', 'Describe how the pipeline tags'],
  ['git ls-remote origin', 'Keep ls-remote'],
  ['nextFullVersion', 'Use nextVersion'],
  [warning, 'Use nextVersion'],
]) {
  test(`rejects ${text} on another page`, (t) => {
    fails(t, { [page]: `Intro\r\n${text}` }, page, 2, hint);
  });
}

for (const [text, hint] of [
  ['exec: ["git", "sh"]', 'Use only git, docker, npm, dotnet, some-tool in exec'],
  ['baseVersion: $(output:tag:name)', 'Use $(output:tag:name:)'],
  ['baseVersion: "$(output:tag:name)"  # default', 'Use $(output:tag:name:)'],
]) {
  test(`rejects ${text} on another page`, (t) => {
    fails(t, { [page]: `Intro\r\n${yaml(text)}` }, page, 3, hint);
  });
}

test('accepts repeated nextFullVersion in npm prose', (t) => {
  passes(t, { [npm]: 'Avoid nextFullVersion.\nUse nextVersion instead of nextFullVersion.' });
});

test('checks nextFullVersion inside a fence on the npm page', (t) => {
  fails(t, { [npm]: yaml('a: 1\nversion: $(output:v:nextFullVersion)') }, npm, 3, 'Use nextVersion');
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

test('reports a repeated notice phrase at its own line', (t) => {
  fails(t, { [cookbook]: `${notice}\nWe have not run the recipes.` }, cookbook, 3, 'Remove the extra plugin availability notice');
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
    const file = name === 'comment' || name === 'indented code' ? example : page;
    fails(t, { [file]: `${push}\n${prose}\n${recovery}` }, file, 2, 'Link to the sandbox');
  });
}

for (const [missing, other] of [['SSH_AUTH_SOCK', 'GIT_ASKPASS'], ['GIT_ASKPASS', 'SSH_AUTH_SOCK']]) {
  test(`the sandbox guide must name ${missing} even when another page does`, (t) => {
    fails(t, { [sandbox]: other, [plain]: missing }, sandbox, 1, `Name ${missing}`);
  });
}

test('a missing sandbox guide reports both names', (t) => {
  const { [sandbox]: omitted, ...files } = site;
  const result = run(t, files);
  assert.equal(result.status, 1, result.stderr);
  for (const name of ['SSH_AUTH_SOCK', 'GIT_ASKPASS']) {
    assert.ok(result.stderr.includes(`${sandbox}:1: Name ${name}`), result.stderr);
  }
});

for (const phrase of ['as an argument', 'other users on the host']) {
  test(`check "${phrase}" only on dotnet.push pages`, (t) => {
    passes(t, { [page]: phrase });
    const publish = push.replace('git.push', 'dotnet.push');
    fails(t, { [page]: `${phrase}\n${recovery}\n${publish}` }, page, 1, 'Explain how the NuGet key');
  });
}

test('NuGet advice matches whole words on a dotnet.push page', (t) => {
  const text = [
    recovery, yaml('run: dotnet.push'), 'has an argument', 'as an arguments list',
    'another users on the host', 'other users on the hosts',
  ];
  passes(t, { [example]: text.join('\n') });
});

test('a nodejs.push step alone does not trigger the NuGet advice', (t) => {
  passes(t, { [example]: [recovery, yaml('run: nodejs.push'), 'as an argument'].join('\n') });
});

for (const content of [
  'exec: git',
  'exec: []',
  'exec: [git, docker, npm, dotnet, some-tool]',
  'exec:\n  - git\n  # - sh',
]) {
  test(`accepts ${JSON.stringify(content)}`, (t) => {
    passes(t, { [page]: yaml(content) });
  });
}

for (const [content, line] of [
  ['exec: ["shell"]', 2],
  ['exec: ["*"]', 2],
  ['exec: [/bin/sh]', 2],
  ['exec: [GIT]', 2],
  ['exec:', 2],
  ['- { exec }', 2],
  ['exec: { git: true }', 2],
  ['exec:\n  - git\n  - [git]', 4],
]) {
  test(`refuses ${JSON.stringify(content)}`, (t) => {
    fails(t, { [page]: yaml(content) }, page, line, 'Use only');
  });
}

test('refuses sh even for the GitHub write-variables step', (t) => {
  const content = [
    'plugins:',
    '  - name: gh',
    '    url: oci://registry.moonlit.rs/wolfware/github:1.0.0',
    '    permissions:',
    '      exec: ["sh"]',
    'stages:',
    '  release:',
    '    - run: gh.write-variables',
  ];
  fails(t, { [page]: yaml(content.join('\n')) }, page, 6, 'Use only');
});

for (const [list, line] of [
  ['exec: [sh, git]', 1],
  ["exec: ['sh']", 1],
  ['exec: [git,\n  "sh",\n  docker]', 2],
  ['exec:\n  - git\n  - "sh" # shell', 3],
  ['exec:\n  # first item\n  - sh', 3],
]) {
  test(`recognizes a shell grant in ${JSON.stringify(list)}`, (t) => {
    fails(t, { [page]: yaml(list) }, page, line + 1, 'Use only git, docker, npm, dotnet, some-tool in exec');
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

test('reports the path of a symbolic link in the source tree', (t) => {
  const result = run(t, { ...site, [page]: null });
  assert.equal(result.status, 2, result.stderr);
  assert.ok(result.stderr.includes(`expected a regular file at ${page}`), result.stderr);
});

test('only Markdown and MDX extensions trigger page parsing', (t) => {
  const block = yaml('exec: ["sh"]');
  passes(t, { 'src/sample.md.ts': block, 'src/samplemd': block });
});

test('skips image and font files regardless of extension case', (t) => {
  const files = {};
  for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'woff', 'woff2', 'ttf', 'PNG']) {
    files[`src/assets/a.${ext}`] = 'nextFullVersion';
  }
  passes(t, files);
});

for (const file of ['src/apng', 'src/a.png.ts']) {
  test(`checks ${file} as text`, (t) => {
    fails(t, { [file]: 'nextFullVersion' }, file, 1, 'Use nextVersion');
  });
}

for (const [name, link] of [
  ['wrapped label', grant.replace('Git grants', 'Git\ngrants')],
  ['title', grant.replace(')', ' "Git")')],
  ['reference', '[Git][grant]\n\n[grant]: ../guide/concepts/sandboxing.md#granting-a-variable-a-tool-needs'],
  ['inline code label', grant.replace('Git grants', '`git`')],
  ['nested list', `1.  Push\n\n    ${grant}`],
  ['after a wrapped code span', 'Use `git\npush` with ' + grant + ' and `pull`.'],
]) {
  test(`accepts a grant link: ${name}`, (t) => {
    passes(t, { [example]: [push, recovery, '', link].join('\n') });
  });
}

test('the first definition sets the grant link destination', (t) => {
  const link = '[Git][grant]\n\n[grant]: ./other.md\n[grant]: ../guide/concepts/sandboxing.md#granting-a-variable-a-tool-needs';
  fails(t, { [example]: [push, recovery, '', link].join('\n') }, example, 2, 'Link to the sandbox');
});

for (const [name, block, line] of [
  ['flow map', yaml('- { name: push, run: git.push }'), 2],
  ['quoted key', yaml('- "run": git.push'), 2],
  ['blockquote', '> ```YML\n> - run: git.push\n> ```', 2],
  ['list item', '1.  Example\n\n    ~~~YaMl\n    run: git.push\n    ~~~', 4],
]) {
  test(`requires recovery instructions for a push in a ${name}`, (t) => {
    fails(t, { [page]: block }, page, line, 'Link to the cookbook');
  });
}

test('reports a second YAML document at its separator', (t) => {
  fails(t, { [page]: yaml('name: first\n---\n"run": git.push') }, page, 3, 'Invalid YAML');
});

for (const [text, line] of [
  ['permissions: { exec: ["sh"] }', 2],
  ['"exec": ["sh"]', 2],
  ['exec:\n  ["sh"]', 3],
]) {
  test(`detects a grant in ${JSON.stringify(text)}`, (t) => {
    fails(t, { [page]: yaml(text) }, page, line, 'Use only git, docker, npm, dotnet, some-tool in exec');
  });
}

test('checks the version fallback inside a flow map', (t) => {
  fails(t, { [page]: yaml('config: { baseVersion: $(output:tag:name) }') }, page, 2, 'Use $(output:tag:name:)');
});

test('ignores keys in prose, inline code, other languages and scripts', (t) => {
  passes(t, {
    [page]: 'exec: ["sh"]\n`exec: ["sh"]`\nbaseVersion: $(output:tag:name)\n```text\nexec: ["sh"]\n```',
    'src/example.mjs': 'exec: ["sh"]',
  });
});

test('reports the first YAML error at the page line', (t) => {
  fails(t, { [page]: 'Intro\n' + yaml('name: step\nrun: [extra, }') }, page, 4, 'Invalid YAML: Flow sequence');
});

test('reports only the first YAML error and skips grants in that block', (t) => {
  const block = yaml('exec: ["sh"]\na: [x, }\nb: [y, }');
  const result = run(t, { ...site, [page]: block });
  assert.equal(result.status, 1, result.stderr);
  const reports = result.stderr.split('\n').filter(line => line.startsWith(`${page}:`));
  assert.equal(reports.length, 1, result.stderr);
  assert.ok(reports[0].startsWith(`${page}:3: Invalid YAML`), result.stderr);
});

for (const content of ['name: git.push', 'baseVersion: git.push', 'run: moonlit run']) {
  test(`${content} needs no push links`, (t) => {
    passes(t, { [page]: yaml(content) });
  });
}

for (const content of ['run: [git.push]', 'run: 5', 'run:', '- { run }']) {
  test(`requires text in ${content}`, (t) => {
    fails(t, { [page]: yaml(content) }, page, 2, 'Write run as one text value');
  });
}

for (const text of ['version: $(output:tag:name)', '# $(output:tag:name)']) {
  test(`checks the fallback in ${text}`, (t) => {
    fails(t, { [page]: yaml(`name: x\n${text}`) }, page, 3, 'Use $(output:tag:name:)');
  });
}

for (const text of ['a: &x one', 'haltIf: !output:tag:found', '!!str exec: [git]']) {
  test(`requires the value in full for ${text}`, (t) => {
    fails(t, { [page]: yaml(text) }, page, 2, 'Write the value out');
  });
}

test('reports both the anchor and the alias in a URL example', (t) => {
  const result = run(t, { ...site, [page]: yaml('a: &x one\nurl: *x') });
  assert.equal(result.status, 1, result.stderr);
  for (const line of [2, 3]) {
    assert.ok(result.stderr.includes(`${page}:${line}: Write the value out`), result.stderr);
  }
});

test('the entire fence language must match YAML', (t) => {
  passes(t, { [page]: '~~~notyaml\nexec: ["sh"]\n~~~\n~~~yamlx\nexec: ["sh"]\n~~~' });
});

for (const field of ['run: *item', 'exec: *item', 'baseVersion: *item', 'exec: [*item]']) {
  test(`rejects an alias in ${field}`, (t) => {
    fails(t, { [page]: yaml(`value: &item sh\n${field}`) }, page, 3, 'Write the value out');
  });
}

test('names the invalid MDX page and exits 2', (t) => {
  const result = run(t, { ...site, [page]: '<Broken' });
  assert.equal(result.status, 2);
  assert.ok(result.stderr.includes(page), result.stderr);
});

const phrases = [
  ['your own access', 'Link to the sandbox guide'],
  ['loader variables', 'Replace "loader variable"'],
  ['tip of the remote default branch', 'Describe how the pipeline tags'],
  ['as an argument', 'Explain how the NuGet key'],
  ['other users on the host', 'Explain how the NuGet key'],
  ['The first-party plugins are not published yet', 'Remove the extra plugin availability notice'],
  ['have not run the recipes', 'Remove the extra plugin availability notice'],
];

for (const [ending, newline] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  for (const [phrase, hint] of phrases) {
    test(`reports a wrapped "${phrase}" with ${ending} at the first word`, (t) => {
      const text = ['Intro', phrase.replace(' ', newline), recovery, '```yaml', 'run: dotnet.push', '```'];
      fails(t, { [page]: text.join(newline) }, page, 2, hint);
    });
  }

  test(`accepts a rewrapped notice with ${ending}`, (t) => {
    passes(t, { [cookbook]: notice.replace('\n', ' ').replace('published yet', `published${newline}yet`) });
  });
}

for (const [phrase, hint] of phrases) {
  if (phrase.split(' ').length < 3) continue;
  test(`reports the first line of "${phrase}" with one word per line`, (t) => {
    const text = ['Intro', phrase.replaceAll(' ', '\n'), recovery, yaml('run: dotnet.push')];
    fails(t, { [plain]: text.join('\n') }, plain, 2, hint);
  });
}

test('reports every occurrence, including two on the same line', (t) => {
  const result = run(t, { ...site, [page]: 'loader variable and loader variables\nloader variable' });
  assert.equal(result.status, 1);
  assert.deepEqual([...result.stderr.matchAll(/:(\d+): Replace "loader variable"/g)].map(match => match[1]), ['1', '1', '2']);
});

for (const [file, text] of [[plain, '<!-- loader variable -->'], [page, '{/* loader variable */}']]) {
  test(`checks a banned phrase inside a comment in ${file}`, (t) => {
    fails(t, { [file]: `Intro\n${text}` }, file, 2, 'Replace "loader variable"');
  });
}

test('counts the registry notice inside a comment', (t) => {
  passes(t, { [registry]: `{/* ${notice} */}` });
});

test('an MDX comment cannot grant a push', (t) => {
  fails(t, { [page]: [push, recovery, `{/* ${grant} */}`].join('\n') }, page, 2, 'Link to the sandbox');
});

for (const [content, line] of [
  ['exec: sh', 2],
  ['permissions:\n  exec: "sh"', 3],
]) {
  test(`refuses a scalar sh grant on line ${line}`, (t) => {
    fails(t, { [page]: yaml(content) }, page, line, 'Use only git, docker, npm, dotnet, some-tool in exec');
  });
}

for (const [key, field] of [
  ['exec', 'permissions: { *key : ["sh"] }'],
  ['exec', '*key : sh'],
  ['run', '*key : git.push'],
]) {
  test(`refuses a key alias in ${field}`, (t) => {
    fails(t, { [page]: yaml(`name: &key ${key}\n${field}`) }, page, 3, 'Write the value out');
  });
}

for (const field of ['exec: [!!binary sh]', '!!binary exec: ["sh"]', 'exec: !!binary sh', 'exec: !!omap [sh]']) {
  test(`refuses a tagged shell grant in ${field}`, (t) => {
    fails(t, { [page]: yaml(field) }, page, 2, 'Write the value out');
  });
}

for (const [phrase, hint] of [
  ['Loader Variable', 'Replace "loader variable"'],
  ['Your Own Access', 'Link to the sandbox guide'],
  ['As an Argument', 'Explain how the NuGet key'],
  ['Other Users on the Host', 'Explain how the NuGet key'],
]) {
  test(`recognizes capitalized "${phrase}"`, (t) => {
    fails(t, { [page]: [phrase, recovery, yaml('run: dotnet.push')].join('\n') }, page, 1, hint);
  });
}

test('a regular file cannot serve as the src directory', (t) => {
  const result = run(t, { src: 'file' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /expected a source directory/);
});
