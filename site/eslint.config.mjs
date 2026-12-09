// Made by scripts/sync-shared.mjs from shared/eslint.config.mjs at the top of the repository. Do not edit here:
// change shared/eslint.config.mjs and run `node scripts/sync-shared.mjs`. A test fails when this copy differs.
// Lint for this app (the same file in web/ and site/). It exists mainly to catch a name that is
// used but never defined or imported, like the `savePhone` that broke the No phone page: CI runs
// `npm run lint` on every push and pull request.
import js from '@eslint/js';
import react from 'eslint-plugin-react';
import hooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default [
  { ignores: ['.next/**', 'node_modules/**', 'data/**'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs,jsx}'],
    plugins: { react, 'react-hooks': hooks },
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node },
    },
    settings: { react: { version: 'detect' } },
    rules: {
      'no-undef': 'error',
      'react/jsx-no-undef': 'error',
      'react/jsx-uses-vars': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Round 12: a few more that catch real mistakes, not style (layout is Prettier's job).
      eqeqeq: ['error', 'smart'],
      'no-var': 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
      'no-implicit-coercion': ['error', { boolean: false }],
      'no-throw-literal': 'error',
      'no-return-assign': 'error',
      'react/jsx-key': 'error',
      'react/no-danger-with-children': 'error',
      'react/jsx-no-target-blank': 'error',
    },
  },
];
