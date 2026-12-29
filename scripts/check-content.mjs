// Run from the site root. These checks cover the examples as written, without running the pipelines.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { posix as path } from 'node:path';
import { markdownToMdast, mdxToMdast } from 'satteri';
import { isAlias, isSeq, LineCounter, parseDocument, visit } from 'yaml';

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

const missingNames = new Set(['SSH_AUTH_SOCK', 'GIT_ASKPASS']);
const programs = new Set(['git', 'docker', 'npm', 'dotnet', 'some-tool']);
const pushSteps = new Set(['git.push', 'dotnet.push', 'nodejs.push', 'docker.build-and-push']);
const versionRule = [/nextFullVersion/g, 'Use nextVersion in release examples.'];
const yamlRules = [
  versionRule,
  [/\$\(output:tag:name\)/g, 'Use $(output:tag:name:) for an empty fallback.'],
];
const rules = [
  [/\bloader\s+variables?\b/gi, 'Replace "loader variable" with the rule about variables no grant unlocks.'],
  [/targetCommitish|tip\s+of\s+the\s+remote\s+default\s+branch/gi, 'Describe how the pipeline tags the checked-out commit.'],
  [/GCONV_PATH/g, 'Keep GCONV_PATH in the sandbox guide.', file => file === sandbox],
  [/your\s+own\s+access/gi, 'Link to the sandbox guide instead of repeating "your own access".', file => accessPages.has(file)],
  [/ls-remote/g, 'Keep ls-remote in the cookbook recovery section.', file => file === cookbook],
  [...versionRule, file => file === npm],
];

function report(file, line, hint) {
  console.error(`${file}:${line}: ${hint}`);
  process.exitCode = 1;
}

function checkText(file, text, checks, offset = 0) {
  for (const [pattern, hint, allowed] of checks) {
    if (allowed?.(file)) continue;
    for (const match of text.matchAll(pattern)) {
      report(file, offset + text.slice(0, match.index).split('\n').length, hint);
    }
  }
}

function checkNotice(file, text) {
  const notice = /The\s+first-party\s+plugins\s+are\s+not\s+published\s+yet,\s+so\s+pipelines\s+that\s+reference\s+them\s+cannot\s+run\.\s+We\s+have\s+not\s+run\s+the\s+recipes\s+against\s+published\s+plugins\./;
  if (missingNotices.has(file)) {
    if (!notice.test(text)) return;
    missingNotices.delete(file);
    text = text.replace(notice, match => match.replace(/[^\r\n]/g, ' '));
  }
  checkText(file, text, [
    [/The\s+first-party\s+plugins\s+are\s+not\s+published\s+yet|have\s+not\s+run\s+the\s+recipes/g,
      'Remove the extra plugin availability notice.'],
  ]);
}

function checkYaml(file, block, pushes) {
  const lineCounter = new LineCounter();
  const line = offset => block.position.start.line + lineCounter.linePos(offset).line;
  const doc = parseDocument(block.value, { lineCounter, prettyErrors: false, resolveKnownTags: false });
  const error = doc.errors[0];
  if (error) {
    report(file, line(error.pos[0]), `Invalid YAML: ${error.message}`);
    return;
  }
  checkText(file, block.value, yamlRules, block.position.start.line);
  visit(doc, {
    Node(_, node) {
      if (isAlias(node) || node.anchor || node.tag) {
        report(file, line(node.range[0]), 'Write the value out without an alias, anchor or tag.');
      }
    },
    Pair(_, { key, value }) {
      if (key?.value === 'exec') {
        for (const item of isSeq(value) ? value.items : [value]) {
          if (!programs.has(item?.value)) {
            report(file, line((item ?? key).range[0]),
              `Use only ${[...programs].join(', ')} in exec. Add any new program to scripts/check-content.mjs.`);
          }
        }
      }
      if (key?.value === 'run') {
        if (typeof value?.value !== 'string') {
          report(file, line((value ?? key).range[0]), 'Write run as one text value.');
        } else if (pushSteps.has(value.value)) {
          pushes.push({ step: value.value, line: line(key.range[0]) });
        }
      }
    },
  });
}

function* pageNodes(node) {
  yield node;
  for (const child of node.children ?? []) yield* pageNodes(child);
}

let pushPages = 0;

function checkPage(file, text) {
  let root;
  try {
    root = file.endsWith('.mdx') ? mdxToMdast(text) : markdownToMdast(text);
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const pushes = [];
  const definitions = new Map();
  const links = [];
  for (const node of pageNodes(root)) {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    if (node.type === 'link' || node.type === 'linkReference') links.push(node);
    if (node.type === 'code' && /^ya?ml$/i.test(node.lang)) checkYaml(file, node, pushes);
  }

  if (pushes.some(({ step }) => step === 'dotnet.push')) {
    checkText(file, text, [
      [/\bas\s+an\s+argument\b|\bother\s+users\s+on\s+the\s+host\b/gi,
        'Explain how the NuGet key reaches dotnet through its environment.'],
    ]);
  }
  if (!pushes.length) return;
  pushPages++;
  const hasLink = target => links.some(node => {
    const link = node.url ?? definitions.get(node.identifier);
    return link && !path.isAbsolute(link) && path.join(path.dirname(file), link) === target;
  });
  if (!hasLink(`${cookbook}#recover-a-failed-release`)) {
    report(file, pushes[0].line, 'Link to the cookbook section "Recover a failed release".');
  }
  const git = pushes.find(({ step }) => step === 'git.push');
  if (git && !hasLink(`${sandbox}#granting-a-variable-a-tool-needs`)) {
    report(file, git.line, 'Link to the sandbox guide section "Granting a variable a tool needs".');
  }
}

function checkSource(file, text) {
  checkText(file, text, rules);
  checkNotice(file, text);
  if (file === sandbox) {
    for (const name of missingNames) {
      if (text.includes(name)) missingNames.delete(name);
    }
  }
  if (/\.mdx?$/.test(file)) checkPage(file, text);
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
  for (const name of missingNames) report(sandbox, 1, `Name ${name} in the grant section.`);
  if (!pushPages) report(docs, 1, 'Found 0 push pages. Check for fenced YAML examples.');
  for (const file of missingNotices) report(file, 1, 'Include the plugin availability notice.');
  if (!process.exitCode) console.log(`ok: checked ${count} source files, ${pushPages} push pages`);
} catch (error) {
  console.error(`Cannot check src: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
}
