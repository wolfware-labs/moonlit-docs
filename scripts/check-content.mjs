// Run from the site root. These checks cover the examples as written, without running the pipelines.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { posix as path } from 'node:path';
import { markdownToMdast, mdxToMdast } from 'satteri';
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseAllDocuments, visit } from 'yaml';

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
  [/\bloader\s+variables?\b/gi, 'Replace "loader variable" with the rule about variables no grant unlocks.'],
  [/targetCommitish|tip\s+of\s+the\s+remote\s+default\s+branch/gi, 'Describe how the pipeline tags the checked-out commit.'],
  [/GCONV_PATH/g, 'Keep GCONV_PATH in the sandbox guide.', file => file === sandbox],
  [/your\s+own\s+access/gi, 'Link to the sandbox guide instead of repeating "your own access".', file => accessPages.has(file)],
  [/ls-remote/g, 'Keep ls-remote in the cookbook recovery section.', file => file === cookbook],
];

function report(file, line, hint) {
  console.error(`${file}:${line}: ${hint}`);
  process.exitCode = 1;
}

function checkMatches(file, text, pattern, hint) {
  for (const match of text.matchAll(pattern)) {
    report(file, text.slice(0, match.index).split('\n').length, hint);
  }
}

function blank(text) {
  return text.replace(/[^\r\n]/g, ' ');
}

function checkPhrases(file, text, pushes) {
  for (const [pattern, hint, allowed] of rules) {
    if (!allowed?.(file)) checkMatches(file, text, pattern, hint);
  }
  if (pushes.some(({ step }) => step === 'dotnet.push')) {
    checkMatches(file, text, /\bas\s+an\s+argument\b|\bother\s+users\s+on\s+the\s+host\b/gi,
      'Explain how the NuGet key reaches dotnet through its environment.');
  }
  if (file === npm) text = text.replace(/`nextVersion`\s+everywhere\s+and\s+never\s+`nextFullVersion`/, blank);
  checkMatches(file, text, /nextFullVersion/g, 'Use nextVersion in release examples.');
}

function checkNotice(file, prose) {
  const notice = /The\s+first-party\s+plugins\s+are\s+not\s+published\s+yet,\s+so\s+pipelines\s+that\s+reference\s+them\s+cannot\s+run\.\s+We\s+have\s+not\s+run\s+the\s+recipes\s+against\s+published\s+plugins\./;
  if (missingNotices.has(file)) {
    if (!notice.test(prose)) return;
    missingNotices.delete(file);
    prose = prose.replace(notice, blank);
  }
  checkMatches(file, prose, /The\s+first-party\s+plugins\s+are\s+not\s+published\s+yet|have\s+not\s+run\s+the\s+recipes/g,
    'Remove the extra plugin availability notice.');
}

const pushSteps = new Set(['git.push', 'dotnet.push', 'nodejs.push', 'docker.build-and-push']);
const github = /^oci:\/\/registry\.moonlit\.rs\/wolfware\/github(?::[\w][\w.-]{0,127}|@sha256:[\da-fA-F]{64})$/;

// Mirrors the release file: stages maps each name to a list of steps, and only a step's own run executes.
function stepRuns(doc) {
  const stages = doc.get('stages');
  if (!isMap(stages)) return [];
  return stages.items.flatMap(({ value: steps }) => isSeq(steps)
    ? steps.items.filter(isMap).map(step => step.get('run'))
    : []);
}

function shellGrants(doc) {
  const allowed = new Set();
  const runs = new Set(stepRuns(doc));
  const plugins = doc.get('plugins');
  if (!isSeq(plugins)) return allowed;
  for (const plugin of plugins.items) {
    if (!isMap(plugin)) continue;
    const name = plugin.get('name');
    const url = plugin.get('url');
    if (typeof name !== 'string' || !name || typeof url !== 'string' || !github.test(url)) continue;
    if (runs.has(`${name}.write-variables`)) allowed.add(plugin.getIn(['permissions', 'exec'], true));
  }
  return allowed;
}

function checkYaml(file, block, pushes) {
  const lineCounter = new LineCounter();
  const line = offset => block.position.start.line + lineCounter.linePos(offset).line;
  for (const doc of parseAllDocuments(block.value, { lineCounter, prettyErrors: false, resolveKnownTags: false })) {
    const error = doc.errors[0];
    if (error) {
      report(file, line(error.pos[0]), `Invalid YAML: ${error.message}`);
      return;
    }
    const grants = [];
    let aliased = false;
    visit(doc, {
      Alias() {
        aliased = true;
      },
      Pair(_, { key, value }) {
        if (isAlias(key)) {
          report(file, line(key.range[0]), 'Unsupported YAML alias for a key. Write the key directly.');
          return;
        }
        if (!isScalar(key) || !['run', 'baseVersion', 'exec'].includes(key.value)) return;
        if (isAlias(value)) {
          report(file, line(value.range[0]), `Unsupported YAML alias for ${key.value}. Use the value directly.`);
        } else if (key.value === 'run' && isScalar(value) && pushSteps.has(value.value)) {
          pushes.push({ step: value.value, line: line(key.range[0]) });
        } else if (key.value === 'baseVersion' && isScalar(value) && value.value === '$(output:tag:name)') {
          report(file, line(key.range[0]), 'Use $(output:tag:name:) for an empty fallback.');
        } else if (key.value === 'exec') {
          grants.push(value);
        }
      },
    });
    // An alias can copy an allowed grant to another plugin, so an example with aliases gets no exception.
    const allowed = aliased ? new Set() : shellGrants(doc);
    for (const grant of grants) {
      for (const item of isSeq(grant) ? grant.items : [grant]) {
        if (isAlias(item)) {
          report(file, line(item.range[0]), 'Unsupported YAML alias in exec. List the program directly.');
        } else if (isScalar(item) && item.value === 'sh' && !allowed.has(grant)) {
          report(file, line(item.range[0]), 'Remove the "sh" grant unless this GitHub plugin runs write-variables in an example without YAML aliases.');
        }
      }
    }
  }
}

function* pageNodes(node) {
  yield node;
  for (const child of node.children ?? []) yield* pageNodes(child);
}

function checkGrantSection(nodes) {
  const title = 'Granting a variable a tool needs';
  const heading = nodes.find(node => node.type === 'heading'
    && node.children.map(child => child.value).join('') === title);
  if (!heading) {
    report(sandbox, 1, `Include the grant section "${title}".`);
    return;
  }
  const missing = new Set(['SSH_AUTH_SOCK', 'GIT_ASKPASS']);
  for (const node of nodes.slice(nodes.indexOf(heading) + 1)) {
    if (node.type === 'heading' && node.depth <= heading.depth) break;
    if (node.type !== 'text' && node.type !== 'inlineCode') continue;
    for (const name of node.value.match(/\b[A-Z_]+\b/g) ?? []) missing.delete(name);
  }
  for (const name of missing) report(sandbox, heading.position.start.line, `Name ${name} in the grant section.`);
}

let pushPages = 0;
let sandboxNodes = [];

function checkSource(file, text) {
  if (!/\.mdx?$/.test(file)) {
    text = text.replace(/<!--[\s\S]*?-->/g, blank);
    if (file.endsWith('.astro')) text = text.replace(/\{\/\*[\s\S]*?\*\/\}/g, blank);
    checkPhrases(file, text, []);
    checkNotice(file, text);
    return;
  }

  let root;
  try {
    root = file.endsWith('.mdx') ? mdxToMdast(text) : markdownToMdast(text);
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const nodes = [...pageNodes(root)];
  if (file === sandbox) sandboxNodes = nodes;
  const pushes = [];
  const definitions = new Map();
  const links = [];
  let prose = text;
  for (const node of nodes) {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    if (node.type === 'link' || node.type === 'linkReference') links.push(node);
    const mdxComment = ['mdxFlowExpression', 'mdxTextExpression'].includes(node.type) && node.value.trim().startsWith('/*');
    if (node.type === 'html' || mdxComment || node.type === 'code') {
      const { start, end } = node.position;
      const content = text.slice(start.offset, end.offset);
      const masked = node.type === 'html' ? content.replace(/<!--[\s\S]*?(?:-->|$)/g, blank) : blank(content);
      const mask = value => value.slice(0, start.offset) + masked + value.slice(end.offset);
      if (node.type !== 'code') text = mask(text);
      prose = mask(prose);
    }
    if (node.type === 'code' && /^ya?ml$/i.test(node.lang)) checkYaml(file, node, pushes);
  }

  checkPhrases(file, text, pushes);
  checkNotice(file, prose);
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
  checkGrantSection(sandboxNodes);
  if (!pushPages) report(docs, 1, 'Found 0 push pages. Check for fenced YAML examples.');
  for (const file of missingNotices) report(file, 1, 'Include the plugin availability notice.');
  if (!process.exitCode) console.log(`ok: checked ${count} source files, ${pushPages} push pages`);
} catch (error) {
  console.error(`Cannot check src: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
}
