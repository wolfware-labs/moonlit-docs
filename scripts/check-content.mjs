// Run from the site root. These checks cover the examples as written, without running the pipelines.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { posix as path } from 'node:path';

const docs = 'src/content/docs';
const cookbook = `${docs}/cookbook/index.md`;
const sandbox = `${docs}/guide/concepts/sandboxing.md`;
const npm = `${docs}/cookbook/npm-release.md`;
// Remove this check and its tests with the four notices in issue #19.
const missingNotices = new Set([
  'src/components/landing/Registry.astro',
  cookbook,
  `${docs}/guide/concepts/plugins.md`,
  `${docs}/guide/quick-start.md`,
]);
const accessPages = new Set([
  sandbox,
  npm,
  `${docs}/cookbook/docker-deployment.md`,
  `${docs}/cookbook/gitlab-release.md`,
  `${docs}/cookbook/nuget-release.md`,
  `${docs}/cookbook/semantic-release-github.md`,
  `${docs}/guide/index.md`,
  `${docs}/guide/quick-start.md`,
  `${docs}/guide/concepts/configuration.md`,
  `${docs}/guide/concepts/how-it-works.mdx`,
  `${docs}/guide/concepts/middlewares.md`,
  `${docs}/guide/concepts/plugins.md`,
  `${docs}/reference/cli.md`,
  `${docs}/reference/error-handling.md`,
]);

const rules = [
  [/\bloader variables?\b/i, 'Replace "loader variable" with the rule about variables no grant unlocks.'],
  [/targetCommitish|tip of the remote default branch/i, 'Describe how the pipeline tags the checked-out commit.'],
  [/\bbaseVersion:\s*["']?\$\(output:tag:name\)["']?\s*(?:#.*)?$/, 'Use $(output:tag:name:) for an empty fallback.'],
  [/GCONV_PATH/, 'Keep GCONV_PATH in the sandbox guide.', file => file === sandbox],
  [/your own access/i, 'Link to the sandbox guide instead of repeating "your own access".', file => accessPages.has(file)],
  [/ls-remote/, 'Keep ls-remote in the cookbook recovery section.', file => file === cookbook],
];

function report(file, line, hint) {
  console.error(`${file}:${line}: ${hint}`);
  process.exitCode = 1;
}

function checkLine(file, line, number) {
  for (const [pattern, hint, allowed] of rules) {
    if (pattern.test(line) && !allowed?.(file)) report(file, number, hint);
  }
  const text = file === npm ? line.replace('`nextVersion` everywhere and never `nextFullVersion`', '') : line;
  if (text.includes('nextFullVersion')) report(file, number, 'Use nextVersion in release examples.');
}

function checkNotice(file, prose) {
  const notice = /The first-party plugins are not published yet, so pipelines that reference them cannot run\.\s+We have not run the recipes against published plugins\./;
  if (missingNotices.has(file) && notice.test(prose)) {
    missingNotices.delete(file);
    prose = prose.replace(notice, copy => copy.replace(/[^\n]/g, ''));
  }
  const extra = prose.search(/The first-party plugins are not published yet|have not run the recipes/);
  if (extra !== -1 && !missingNotices.has(file)) {
    report(file, prose.slice(0, extra).split('\n').length, 'Remove the extra plugin availability notice.');
  }
}

function checkExec(file, lines) {
  let list;
  for (const [i, line] of lines.entries()) {
    const text = line.replace(/(?:^|\s)#.*$/, '').trim();
    if (!text) continue;
    const key = text.match(/(?:^(?:-\s+)?|`)exec:\s*(.*)$/);
    let items;
    if (key) {
      list = key[1].startsWith('[') ? 'flow' : undefined;
      if (!key[1]) list = 'block';
    }
    if (list === 'flow') {
      const value = key ? key[1].slice(1) : text;
      const end = value.indexOf(']');
      items = (end < 0 ? value : value.slice(0, end)).split(',');
      if (end >= 0) list = undefined;
    } else if (list === 'block') {
      if (key) continue;
      if (!text.startsWith('- ')) list = undefined;
      else items = [text.slice(2)];
    }
    if (items?.some(item => /^(["']?)sh\1$/.test(item.trim()))) {
      report(file, i + 1, 'Remove the "sh" grant from the release example.');
    }
  }
}

function checkGrantSection(prose) {
  const heading = prose.findIndex(line => /^#{1,6}\s+Granting a variable a tool needs\s*$/.test(line));
  if (heading < 0) {
    report(sandbox, 1, 'Include the grant section "Granting a variable a tool needs".');
    return;
  }
  const missing = new Set(['SSH_AUTH_SOCK', 'GIT_ASKPASS']);
  for (const line of prose.slice(heading + 1)) {
    if (/^#{1,6}\s/.test(line)) break;
    const text = line.replace(/!\[[^\]]*\]\([^)]*\)|\]\([^)]*\)/g, '');
    for (const name of text.match(/\b[A-Z_]+\b/g) ?? []) missing.delete(name);
  }
  for (const name of missing) report(sandbox, heading + 1, `Name ${name} in the grant section.`);
}

let pushPages = 0;
let sandboxProse = [];

// Match the block-style run fields used in YAML examples. A code block cannot serve as grant advice.
function checkSource(file, text) {
  const page = /\.mdx?$/.test(file);
  const pushes = [];
  let fence;
  const lines = text.replace(/<!--[\s\S]*?-->/g, comment => comment.replace(/[^\n]/g, '')).split(/\r?\n/);
  const prose = Array(lines.length).fill('');
  for (const [i, line] of lines.entries()) {
    checkLine(file, line, i + 1);
    const marker = line.trim().match(/^(`{3,}|~{3,})(.*)$/);
    if (!fence) {
      if (marker) fence = { delimiter: marker[1], yaml: /^ya?ml(?:\s|$)/i.test(marker[2].trim()) };
      else if (!page || !/^(?: {4}|\t)/.test(line)) prose[i] = line;
    } else if (marker && marker[1].startsWith(fence.delimiter) && !marker[2].trim()) {
      fence = undefined;
    } else if (fence.yaml) {
      const step = line.match(/^\s*(?:-\s+)?run:\s*(["']?)((?:git|dotnet|nodejs)\.push|docker\.build-and-push)\1\s*(?:#.*)?$/);
      if (step) pushes.push({ step: step[2], line: i + 1 });
    }
  }

  const body = prose.join('\n');
  checkNotice(file, body);
  checkExec(file, lines);
  if (file === sandbox) sandboxProse = prose;
  if (!page || !pushes.length) return;
  pushPages++;

  if (pushes.some(({ step }) => step === 'dotnet.push')) {
    for (const [i, line] of lines.entries()) {
      if (/\bas an argument\b|\bother users on the host\b/i.test(line)) {
        report(file, i + 1, 'Explain how the NuGet key reaches dotnet through its environment.');
      }
    }
  }

  const links = [...body.replace(/`+[^`\n]*`+/g, '').matchAll(/(?<!!)\[[^\]\n]+\]\(([^)\s]+)\)/g)];
  const hasLink = target => links.some(([, link]) => !path.isAbsolute(link) && path.join(path.dirname(file), link) === target);
  if (!hasLink(`${cookbook}#recover-a-failed-release`)) {
    report(file, pushes[0].line, 'Link to the cookbook section "Recover a failed release".');
  }
  const git = pushes.find(({ step }) => step === 'git.push');
  if (git && !hasLink(`${sandbox}#granting-a-variable-a-tool-needs`)) {
    report(file, git.line, 'Link to the sandbox guide section "Granting a variable a tool needs".');
  }
}

function sources(dir) {
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) count += sources(file);
    else if (!entry.isFile()) throw new Error(`expected a regular file at ${file}`);
    else if (!/\.(png|jpe?g|webp|gif|ico|woff2?|ttf)$/i.test(file)) {
      checkSource(file, readFileSync(file, 'utf8'));
      count++;
    }
  }
  return count;
}

try {
  if (!lstatSync('src').isDirectory()) throw new Error('expected a source directory');
  const count = sources('src');
  checkGrantSection(sandboxProse);
  if (!pushPages) report(docs, 1, 'Found 0 push pages. Check for fenced YAML examples.');
  for (const file of missingNotices) report(file, 1, 'Include the plugin availability notice.');
  if (!process.exitCode) console.log(`ok: checked ${count} source files, ${pushPages} push pages`);
} catch (error) {
  console.error(`Cannot check src: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
}
