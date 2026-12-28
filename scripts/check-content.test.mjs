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
  ['exec: ["git", "sh"]', 'Remove the "sh" grant'],
  ['baseVersion: $(output:tag:name)', 'Use $(output:tag:name:)'],
  ['baseVersion: "$(output:tag:name)"  # default', 'Use $(output:tag:name:)'],
]) {
  test(`rejects ${text} on another page`, (t) => {
    fails(t, { [page]: `Intro\r\n${yaml(text)}` }, page, 3, hint);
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
    const file = name === 'comment' || name === 'indented code' ? example : page;
    fails(t, { [file]: `${push}\n${prose}\n${recovery}` }, file, 2, 'Link to the sandbox');
  });
}

test('the sandbox page and the linked heading must exist', (t) => {
  const { [sandbox]: omitted, ...files } = site;
  const result = run(t, files);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(`${sandbox}:1: Include the grant section`), result.stderr);
  fails(t, { [sandbox]: '### Other\nSSH_AUTH_SOCK GIT_ASKPASS' }, sandbox, 1, 'Include the grant section');
});

test('a paragraph with the grant title cannot replace the heading', (t) => {
  const text = 'Granting a variable a tool needs\n\nSSH_AUTH_SOCK GIT_ASKPASS';
  fails(t, { [sandbox]: text }, sandbox, 1, 'Include the grant section');
});

for (const name of ['xGIT_ASKPASS', 'GIT_ASKPASSx']) {
  test(`${name} cannot stand in for GIT_ASKPASS`, (t) => {
    fails(t, { [sandbox]: `${heading}\nSSH_AUTH_SOCK ${name}` }, sandbox, 1, 'Name GIT_ASKPASS');
  });
}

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

test('language attributes, comments and neighboring lists are not shell grants', (t) => {
  passes(t, {
    [page]: [
      '<Code lang="sh" />', 'Use "sh" as a language.',
      yaml('# exec: ["sh"]\nexec: ["git"] # "sh"'),
      yaml('exec:\n  - git\n  # - sh\nenv:\n  - "sh"'),
      yaml('exec: ["shell", "bash"]'),
    ].join('\n'),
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
    fails(t, { [page]: yaml(list) }, page, line + 1, 'Remove the "sh" grant');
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

test('a deeper heading stays in the grant section', (t) => {
  passes(t, { [sandbox]: [heading, 'SSH_AUTH_SOCK', '#### HTTPS', '`GIT_ASKPASS`'].join('\n') });
});

test('HTML attributes cannot supply a variable in the grant section', (t) => {
  fails(t, { [sandbox]: [heading, 'SSH_AUTH_SOCK', '<div id="GIT_ASKPASS"></div>'].join('\n') },
    sandbox, 1, 'Name GIT_ASKPASS');
});

for (const [name, block, line] of [
  ['flow map', yaml('- { name: push, run: git.push }'), 2],
  ['quoted key', yaml('- "run": git.push'), 2],
  ['blockquote', '> ```YML\n> - run: git.push\n> ```', 2],
  ['list item', '1.  Example\n\n    ~~~YaMl\n    run: git.push\n    ~~~', 4],
  ['second document', yaml('name: first\n---\n"run": git.push'), 4],
]) {
  test(`requires recovery instructions for a push in a ${name}`, (t) => {
    fails(t, { [page]: block }, page, line, 'Link to the cookbook');
  });
}

for (const [text, line] of [
  ['permissions: { exec: ["sh"] }', 2],
  ['"exec": ["sh"]', 2],
  ['exec:\n  ["sh"]', 3],
]) {
  test(`detects a grant in ${JSON.stringify(text)}`, (t) => {
    fails(t, { [page]: yaml(text) }, page, line, 'Remove the "sh" grant');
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

for (const [name, content] of [
  ['a plugin name outside a mapping', 'plugins: [gh]'],
  ['an alias in a URL', 'a: &x one\nurl: *x'],
  ['keys without values', '- { run }\n- { baseVersion }\n- { exec }\n- run:\n- exec:\n- baseVersion:'],
  ['push step names in exec and baseVersion', '- exec: git.push\n- baseVersion: git.push'],
  ['a run list and scalar exec values', '- run: ["sh"]\n- exec: git\n- exec: $(output:tag:name)'],
]) {
  test(`ignores ${name} in YAML`, (t) => {
    passes(t, { [page]: yaml(content) });
  });
}

test('the entire fence language must match YAML', (t) => {
  passes(t, { [page]: '~~~notyaml\nexec: ["sh"]\n~~~\n~~~yamlx\nexec: ["sh"]\n~~~' });
});

for (const field of ['run: *item', 'exec: *item', 'baseVersion: *item', 'exec: [*item]']) {
  test(`rejects an alias in ${field}`, (t) => {
    fails(t, { [page]: yaml(`value: &item sh\n${field}`) }, page, 3, 'Unsupported YAML alias');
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

  test(`accepts the wrapped npm warning with ${ending} but flags a repeat`, (t) => {
    const wrapped = warning.replace('and never', `and${newline}never`);
    passes(t, { [npm]: wrapped });
    fails(t, { [npm]: `${wrapped}${newline}nextFullVersion` }, npm, 3, 'Use nextVersion');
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

test('a notice inside a code block is missing', (t) => {
  fails(t, { [cookbook]: ['```text', notice, '```'].join('\n') }, cookbook, 1, 'Include the plugin availability notice');
});

const comments = `${docs}/cookbook/comments.md`;

for (const [where, text, line] of [
  ['after a comment', '<!-- x --> loader variable', 1],
  ['after a multiline comment', '<!-- a\nb --> loader variable', 2],
  ['between comments', '<!-- a --> loader variable <!-- b -->', 1],
]) {
  test(`checks visible text ${where}`, (t) => {
    fails(t, { [comments]: text }, comments, line, 'Replace "loader variable"');
  });
}

for (const [where, text] of [
  ['twice inside a div', '<div><!-- loader variable --> x <!-- loader variable --></div>'],
  ['inside a div', '<div>\n<!-- loader variable -->\n</div>'],
  ['on its own', '<!-- loader variable -->'],
  ['without a closing marker', '<!-- loader variable'],
]) {
  test(`ignores an HTML comment ${where}`, (t) => {
    passes(t, { [comments]: text });
  });
}

test('a commented notice inside a div is missing', (t) => {
  fails(t, { [cookbook]: `<div>\n<!-- ${notice} -->\n</div>` }, cookbook, 1, 'Include the plugin availability notice');
});

test('a notice after an HTML comment is visible', (t) => {
  passes(t, { [cookbook]: `<!-- x --> ${notice.replace('\n', ' ')}` });
});

test('checks strings in MDX expressions', (t) => {
  fails(t, { [page]: '{"loader variable"}' }, page, 1, 'Replace "loader variable"');
});

test('ignores an inline MDX comment', (t) => {
  passes(t, { [page]: 'Text {/* loader variable */} more.' });
});

test('ignores spaces inside the braces of an MDX comment', (t) => {
  passes(t, { [page]: '{ /* loader variable */ }' });
});

test('checks inline code that looks like an MDX comment', (t) => {
  fails(t, { [page]: 'Read `/* loader variable */` here.' }, page, 1, 'Replace "loader variable"');
});

test('ignores repeated HTML and JSX comments in Astro', (t) => {
  const html = '<!-- loader variable -->';
  const jsx = '{/* loader variable */}';
  passes(t, { [registry]: [notice, html, html, jsx, jsx].join('\n') });
});

for (const text of ['<!-- a --> loader variable <!-- b -->', '{/* a */} loader variable {/* b */}']) {
  test(`checks visible Astro text between comments in ${text}`, (t) => {
    fails(t, { [registry]: `${notice}\n${text}` }, registry, 3, 'Replace "loader variable"');
  });
}

test('checks JSX comment syntax in TypeScript files', (t) => {
  fails(t, { 'src/sample.ts': '{/* loader variable */}' }, 'src/sample.ts', 1, 'Replace "loader variable"');
});

test('an MDX comment cannot grant a push', (t) => {
  fails(t, { [page]: [push, recovery, `{/* ${grant} */}`].join('\n') }, page, 2, 'Link to the sandbox');
});

test('the registry notice must be visible', (t) => {
  fails(t, { [registry]: `{/* ${notice} */}` }, registry, 1, 'Include the plugin availability notice');
});

test('ignore commented phrases in MDX and Astro and keep the next line number', (t) => {
  const text = '{/* loader variable\nand your own access */}';
  passes(t, { [page]: text, [registry]: `${notice}\n${text}` });
  fails(t, { [page]: `${text}\nloader variable` }, page, 3, 'Replace "loader variable"');
});

test('Markdown displays JSX comment syntax as text', (t) => {
  fails(t, { [example]: '{/* loader variable */}' }, example, 1, 'Replace "loader variable"');
});

const github = 'oci://registry.moonlit.rs/wolfware/github';
function plugin(name, url, step) {
  return [
    'plugins:', `  - name: ${name}`, `    url: ${url}`, '    permissions:', '      exec: ["sh"]',
    'stages:', '  release:', `    - run: ${step}`,
  ].join('\n');
}

for (const [name, suffix] of [['gh', ':1.0.0'], ['exporter', '@sha256:' + 'a1'.repeat(32)]]) {
  test(`allows sh for ${name}.write-variables`, (t) => {
    passes(t, { [page]: yaml(plugin(name, github + suffix, `${name}.write-variables`)) });
  });
}

for (const [reason, url, step] of [
  ['no write step', github + ':1.0.0', 'gh.create-release'],
  ['different plugin name', github + ':1.0.0', 'other.write-variables'],
  ['a binary URL', '!!binary ' + Buffer.from(github + ':1.0.0').toString('base64'), 'gh.write-variables'],
  ['different plugin', 'oci://registry.moonlit.rs/wolfware/git:1.0.0', 'gh.write-variables'],
  ['different registry', 'oci://example.org/wolfware/github:1.0.0', 'gh.write-variables'],
  ['extra suffix', github + '-extra:1.0.0', 'gh.write-variables'],
  ['longer path', 'oci://registry.moonlit.rs/more/wolfware/github:1.0.0', 'gh.write-variables'],
  ['a prefix before the URL', 'x' + github + ':1.0.0', 'gh.write-variables'],
  ['a path after the tag', github + ':1.0.0/other', 'gh.write-variables'],
  ['a missing dot after registry', 'oci://registryxmoonlit.rs/wolfware/github:1.0.0', 'gh.write-variables'],
  ['a missing dot before rs', 'oci://registry.moonlitxrs/wolfware/github:1.0.0', 'gh.write-variables'],
  ['a tag starting with a dot', github + ':.1', 'gh.write-variables'],
  ['a 129-character tag', github + ':' + 'a'.repeat(129), 'gh.write-variables'],
  ['a nonhexadecimal digest', github + '@sha256:' + 'g'.repeat(64), 'gh.write-variables'],
  ['short digest', github + '@sha256:' + 'a'.repeat(63), 'gh.write-variables'],
  ['a long digest', github + '@sha256:' + 'a'.repeat(65), 'gh.write-variables'],
]) {
  test(`refuses sh with ${reason}`, (t) => {
    fails(t, { [page]: yaml(plugin('gh', url, step)) }, page, 6, 'Remove the "sh" grant');
  });
}

for (const [name, suffix] of [
  ['a 128-character tag', ':' + 'a'.repeat(128)],
  ['an uppercase digest', '@sha256:' + 'A'.repeat(64)],
]) {
  test(`allows sh for gh.write-variables with ${name}`, (t) => {
    passes(t, { [page]: yaml(plugin('gh', github + suffix, 'gh.write-variables')) });
  });
}

for (const [name, step] of [['5', '5.write-variables'], ["''", '.write-variables']]) {
  test(`refuses sh for plugin name ${name}`, (t) => {
    fails(t, { [page]: yaml(plugin(name, github + ':1.0.0', step)) }, page, 6, 'Remove the "sh" grant');
  });
}

const githubPlugin = [
  'plugins:',
  '  - name: gh',
  '    url: ' + github + ':1.0.0',
  '    permissions:',
  '      exec: ["sh"]',
];
const release = ['stages:', '  release:'];
const otherStep = [...release, '    - run: gh.create-release'];

for (const [reason, lines] of [
  ['a run in plugin config', ['    config:', '      run: gh.write-variables', ...otherStep]],
  ['a run in step config', [...otherStep, '      config:', '        run: gh.write-variables']],
  ['a step list in step config', [...otherStep, '      config:', '        steps:', '          - run: gh.write-variables']],
  ['a run in variables', [...otherStep, 'variables:', '  run: gh.write-variables']],
  ['a mapping instead of a step list', [...release, '    run: gh.write-variables']],
  ['a list instead of a stage mapping', ['stages:', '  - run: gh.write-variables']],
  ['a run directly under stages', ['stages:', '  run: gh.write-variables']],
  ['an alias for a write step', ['shared: &step', '  run: gh.write-variables', ...release, '    - *step']],
  ['a string instead of a step', [...release, '    - gh.write-variables']],
  ['a list instead of a middleware name', [...release, '    - run: [gh.write-variables]']],
  ['a write step name alone', [...release, '    - name: gh.write-variables', '      run: gh.create-release']],
  ['no stages key', []],
  ['no value for stages', ['stages:']],
  ['no value for the release stage', release],
]) {
  test(`refuses sh with ${reason}`, (t) => {
    fails(t, { [page]: yaml([...githubPlugin, ...lines].join('\n')) }, page, 6, 'Remove the "sh" grant');
  });
}

const writeStages = [
  'stages:',
  '  prepare: []',
  '  build:',
  '    - run: gh.create-release',
  '  release:',
  '    - run: gh.create-release',
  '    - name: export',
  '      condition: "true"',
  '      config: {}',
  '      run: gh.write-variables',
];

for (const [where, lines] of [
  ['after', [...githubPlugin, ...writeStages]],
  ['before', [...writeStages, ...githubPlugin]],
]) {
  test(`allows sh for a later write step when stages come ${where} plugins`, (t) => {
    passes(t, { [page]: yaml(lines.join('\n')) });
  });
}

for (const [content, line] of [
  ['exec: sh', 2],
  ['permissions:\n  exec: "sh"', 3],
  [plugin('gh', github + ':1.0.0', 'gh.create-release').replace('["sh"]', 'sh'), 6],
]) {
  test(`refuses a scalar sh grant on line ${line} without a write step`, (t) => {
    fails(t, { [page]: yaml(content) }, page, line, 'Remove the "sh" grant');
  });
}

test('allows a scalar sh grant for gh.write-variables', (t) => {
  const content = plugin('gh', github + ':1.0.0', 'gh.write-variables').replace('["sh"]', 'sh');
  passes(t, { [page]: yaml(content) });
});

const githubBlock = githubPlugin.join('\n');
const anchoredPermissions = githubBlock.replace('permissions:', 'permissions: &p');
const anchoredPlugin = githubBlock.replace('- name: gh', '- &gh\n    name: gh');
const otherUrl = '    url: oci://registry.moonlit.rs/wolfware/git:1.0.0';
const otherPlugin = ['  - name: other', otherUrl];
const writeRelease = [...release, '    - run: gh.write-variables'];

for (const [where, lines, line] of [
  ['permissions', [anchoredPermissions, ...otherPlugin, '    permissions: *p'], 6],
  ['a plugin', [anchoredPlugin, '  - *gh'], 7],
  ['the plugin list', [githubBlock.replace('plugins:', 'plugins: &all'), 'copy: *all'], 6],
  ['merged permissions', [anchoredPermissions, ...otherPlugin, '    permissions:', '      <<: *p'], 6],
  ['a merged plugin', [anchoredPlugin, '  - <<: *gh', '    name: other', otherUrl], 7],
]) {
  test(`refuses sh when an alias copies ${where}`, (t) => {
    fails(t, { [page]: yaml([...lines, ...writeRelease].join('\n')) }, page, line, 'Remove the "sh" grant');
  });
}

for (const [original, alias, hint] of [
  ['&e ["sh"]', '*e', 'Unsupported YAML alias for exec'],
  ['[&s sh]', '[*s]', 'Unsupported YAML alias in exec'],
]) {
  test(`reports the alias in another plugin's exec: ${alias}`, (t) => {
    const lines = [
      githubBlock.replace('["sh"]', original),
      ...otherPlugin,
      '    permissions:',
      `      exec: ${alias}`,
      ...writeRelease,
    ];
    fails(t, { [page]: yaml(lines.join('\n')) }, page, 10, hint);
  });
}

test('allows an anchor without an alias on the GitHub permissions', (t) => {
  passes(t, { [page]: yaml([anchoredPermissions, ...writeRelease].join('\n')) });
});

test('an alias in an earlier YAML document does not affect a shell grant', (t) => {
  const lines = ['a: &x one', 'b: *x', '---', ...githubPlugin, ...writeRelease];
  passes(t, { [page]: yaml(lines.join('\n')) });
});

for (const [key, field] of [
  ['exec', 'permissions: { *key : ["sh"] }'],
  ['exec', '*key : sh'],
  ['run', '*key : git.push'],
]) {
  test(`refuses a key alias in ${field}`, (t) => {
    fails(t, { [page]: yaml(`name: &key ${key}\n${field}`) }, page, 3, 'Unsupported YAML alias for a key');
  });
}

for (const field of ['exec: [!!binary sh]', '!!binary exec: ["sh"]', 'exec: !!binary sh', 'exec: !!omap [sh]']) {
  test(`refuses a tagged shell grant in ${field}`, (t) => {
    fails(t, { [page]: yaml(field) }, page, 2, 'Remove the "sh" grant');
  });
}

test('write-variables cannot authorize a neighboring exec list', (t) => {
  const own = plugin('gh', github + ':1.0.0', 'gh.write-variables');
  fails(t, { [page]: yaml(own + '\nother:\n  exec: ["sh"]') }, page, 11, 'Remove the "sh" grant');
});

test('a write step in another block cannot authorize the grant', (t) => {
  const own = plugin('gh', github + ':1.0.0', 'gh.create-release');
  fails(t, { [page]: yaml(own) + '\n' + yaml('run: gh.write-variables') }, page, 6, 'Remove the "sh" grant');
});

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
