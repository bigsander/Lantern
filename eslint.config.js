// Lint rules for the app (src), the Vercel functions and server code, scripts and tests.
// `npm run lint` checks everything; `npm run lint -- --fix` applies the safe automatic fixes.
// TypeScript itself (`npm run typecheck`) still does the type checking: these rules catch what the
// compiler doesn't, like broken hook calls and missing effect dependencies.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist/**', 'target/**', 'node_modules/**', '.anchor/**', '.vercel/**', 'test-ledger/**',
      'programs/**', 'crates/**', 'keeper/out/**', 'keeper/cache/**',
      'playwright-report/**', 'test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // `_name` marks a value that is unused on purpose (a skipped tuple slot, a required parameter).
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true,
      }],
      // Off: the code gives variables a safe starting value before the branches that set them (the
      // trade panel's quote rows, for one), which this rule would have us remove.
      'no-useless-assignment': 'off',
    },
  },
  {
    // The Anchor client and the devnet scripts read accounts and events through Anchor's untyped
    // interface, so `any` is how those values arrive. Everywhere else it stays an error.
    files: ['src/protocol/devnet/**', 'scripts/**'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    // The share replay updates both sides in one statement, e.g. `(cur.yes += q), (cur.no += q)`.
    // That's on-chain read code, left as it is rather than rewritten for style.
    files: ['src/protocol/devnet/lantern.ts'],
    rules: { '@typescript-eslint/no-unused-expressions': 'off' },
  },
  {
    // The web app: runs in the browser.
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // The local admin panel's page (npm run admin): browser code, like the app.
    files: ['admin/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // The admin panel's local server: its Vite config and endpoints run in Node.
    files: ['admin/server/**', 'admin/vite.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    // Node: Vercel functions, server code, scripts, the keeper, tests and tool configs.
    files: [
      'api/**', 'server/**', 'scripts/**', 'keeper/**', 'tests/**', 'e2e/**',
      '*.config.{js,ts,mjs}',
    ],
    languageOptions: { globals: globals.node },
  },
);
