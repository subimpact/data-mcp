// ESLint flat config written by trust-kit (do not edit: re-run `trust-kit init` to update it).
// Named rules only, never a whole preset. Units, globals and ignores come from tools/trust/trust.json.
// The plugins load from the kit's pinned toolchain (host file toolchain_node), so the repo needs no install.
// Old findings live in tools/lint/eslint-suppressions.json (never hand-edit it; shrink with trust-kit record).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { hostPath } from '../trust/lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const trust = JSON.parse(readFileSync(join(ROOT, 'tools/trust/trust.json'), 'utf8'));
const TOOLCHAIN = hostPath('toolchain_node'); // env TRUST_NODE_TOOLCHAIN wins (BRIEF-K6 item 1)
const req = createRequire(join(TOOLCHAIN, 'package.json'));
const load = async (name) => {
  const mod = await import(pathToFileURL(req.resolve(name)).href);
  return mod.default ?? mod;
};

const globals = await load('globals');
const eslintComments = await load('@eslint-community/eslint-plugin-eslint-comments');
const tseslint = await load('typescript-eslint');

const JS_STACKS = new Set(['node-ts', 'node-js', 'astro', 'static']);
const units = trust.units.filter((u) => JS_STACKS.has(u.stack));
// A unit folder is a literal path: its glob characters are escaped (BRIEF-K4 item 6).
const at = (dir, pattern) => (dir === '.' ? pattern : `${dir.replace(/[[\]*?{}()!\\]/g, '\\$&')}/${pattern}`);
const envGlobals = (env = []) => Object.assign({}, ...env.map((e) => ({
  browser: globals.browser,
  node: globals.node,
  worker: globals.serviceworker,
}[e] ?? {})));

const CORE = {
  'no-undef': 'error',
  'no-unused-vars': ['error', { args: 'none' }],
  'no-redeclare': 'error',
  'no-dupe-keys': 'error',
  'no-unreachable': 'error',
  'no-fallthrough': 'error',
  'no-self-assign': 'error',
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-empty': ['error', { allowEmptyCatch: true }],
  '@eslint-community/eslint-comments/require-description': 'error',
  '@eslint-community/eslint-comments/no-unlimited-disable': 'error',
};

const configs = [
  {
    name: 'trust-kit/ignores',
    ignores: [
      '**/node_modules/**', '**/dist/**', '**/.astro/**', '**/.venv/**', '**/vendor/**', '**/*.min.js',
      'tools/trust/**', 'tools/lint/**',
      ...(trust.lint?.ignore ?? []),
    ],
  },
];

for (const u of units) {
  const js = [at(u.dir, '**/*.js'), at(u.dir, '**/*.mjs'), at(u.dir, '**/*.cjs'), at(u.dir, '**/*.jsx')];
  const ts = [at(u.dir, '**/*.ts'), at(u.dir, '**/*.tsx'), at(u.dir, '**/*.mts'), at(u.dir, '**/*.cts')];
  configs.push({
    name: `trust-kit/${u.dir}/all`,
    files: [...js, ...ts],
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: envGlobals(u.env) },
    plugins: { '@eslint-community/eslint-comments': eslintComments },
    rules: CORE,
  });
  configs.push({
    name: `trust-kit/${u.dir}/commonjs`,
    files: [at(u.dir, '**/*.cjs')],
    languageOptions: { sourceType: 'commonjs', globals: { ...envGlobals(u.env), ...globals.commonjs } },
  });
  // Browser code inside a Node or Worker unit (static assets, e2e page scripts) also gets browser globals.
  configs.push({
    name: `trust-kit/${u.dir}/browser-folders`,
    files: ['public', 'static', 'assets', 'www', 'e2e'].map((d) => at(u.dir, `**/${d}/**/*.{js,mjs,cjs,jsx,ts,tsx}`)),
    languageOptions: { globals: { ...envGlobals(u.env), ...globals.browser } },
  });
  if (u.stack !== 'node-ts' && u.stack !== 'astro') {
    // A JavaScript unit (node-js, static) with TypeScript files (reference copies, a config file): they are
    // parsed with the TypeScript parser without type information, like lint.untyped (BRIEF-K2 item 2).
    configs.push({
      name: `trust-kit/${u.dir}/ts-plain`,
      files: ts,
      languageOptions: { parser: tseslint.parser },
      plugins: { '@typescript-eslint': tseslint.plugin },
      rules: { 'no-undef': 'off', 'no-redeclare': 'off' },
    });
  }
  if (u.stack === 'node-ts' || u.stack === 'astro') {
    // TypeScript files outside every tsconfig (trust.json lint.untyped, found at init) get the parser without
    // type information, so they are linted without the typed rules instead of failing to parse.
    const untyped = trust.lint?.untyped ?? [];
    if (untyped.length) {
      configs.push({
        name: `trust-kit/${u.dir}/ts-untyped`,
        files: untyped,
        languageOptions: { parser: tseslint.parser },
        plugins: { '@typescript-eslint': tseslint.plugin },
        rules: { 'no-undef': 'off', 'no-redeclare': 'off' },
      });
    }
    configs.push({
      name: `trust-kit/${u.dir}/ts`,
      files: ts,
      ignores: untyped,
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { projectService: { allowDefaultProject: [] }, tsconfigRootDir: resolve(ROOT, u.dir) },
      },
      plugins: { '@typescript-eslint': tseslint.plugin },
      rules: {
        // TypeScript checks names itself; core no-undef and no-redeclare give false hits on types.
        'no-undef': 'off',
        'no-redeclare': 'off',
        '@typescript-eslint/no-floating-promises': 'error',
        '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
        '@typescript-eslint/await-thenable': 'error',
        '@typescript-eslint/ban-ts-comment': ['error', {
          'ts-expect-error': 'allow-with-description', 'ts-ignore': true, 'ts-nocheck': true, 'ts-check': false,
        }],
      },
    });
  }
}

// trust.json lint.browser (BRIEF-K4 item 9): repo-relative globs of browser code (public/**, the src/** of a Vite app).
// Those JS and TS files get the browser globals and NOT the node or worker globals, so `document` is defined and
// `process` is a finding. init fills the list from evidence; an update keeps a hand-set list.
const browser = trust.lint?.browser ?? [];
if (browser.length) {
  const nodeOnly = Object.keys({ ...globals.node, ...globals.nodeBuiltin, ...globals.serviceworker }).filter((k) => !(k in globals.browser));
  configs.push({
    name: 'trust-kit/browser',
    files: browser.map((g) => [g, '**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}']),
    languageOptions: { globals: { ...Object.fromEntries(nodeOnly.map((k) => [k, 'off'])), ...globals.browser } },
  });
}

// trust.json lint.global_return (BRIEF-K4 item 14): repo-relative globs of JS files that are function BODIES, such as
// n8n Code node files that a build injects into a workflow: they parse as scripts with a top-level return. init does
// not set it (the owner does).
const globalReturn = trust.lint?.global_return ?? [];
if (globalReturn.length) {
  configs.push({
    name: 'trust-kit/global-return',
    files: globalReturn.map((g) => [g, '**/*.{js,cjs,jsx}']),
    languageOptions: { sourceType: 'script', parserOptions: { ecmaFeatures: { globalReturn: true } } },
  });
}

// trust.json lint.n8n (BRIEF-K11 item 9): globs of n8n Code node files: function bodies (a top-level return, as
// lint.global_return) that also get the globals of the n8n Code node, so the n8n API itself is no no-undef finding.
// lint.global_return stays as it is (no n8n globals). Set by the owner, never by init.
export const N8N_GLOBALS = ['$', '$input', '$json', '$binary', '$node', '$items', '$item', '$now', '$today', '$execution', '$workflow',
  '$prevNode', '$runIndex', '$env', '$vars', '$parameter', '$position', '$jmespath', '$getWorkflowStaticData', '$fromAI',
  '$evaluateExpression', '$ifEmpty', '$min', '$max', '$mode', '$nodeVersion', 'DateTime', 'Duration', 'Interval', 'items', 'item'];
const n8n = trust.lint?.n8n ?? [];
if (n8n.length) {
  configs.push({
    name: 'trust-kit/n8n',
    files: n8n.map((g) => [g, '**/*.{js,cjs,jsx}']),
    languageOptions: { sourceType: 'script', parserOptions: { ecmaFeatures: { globalReturn: true } }, globals: Object.fromEntries(N8N_GLOBALS.map((k) => [k, 'readonly'])) },
  });
}

export default configs.map((c) => ({ basePath: ROOT, ...c }));
