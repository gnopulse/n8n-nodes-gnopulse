import eslint from '@eslint/js';
import { n8nCommunityNodesPlugin } from '@n8n/eslint-plugin-community-nodes';
import stylistic from '@stylistic/eslint-plugin';
import n8nNodesBase from 'eslint-plugin-n8n-nodes-base';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import tseslint from 'typescript-eslint';

export default tseslint.config([
  {
    ignores: ['dist/**'],
  },
  {
    files: ['**/*.{cjs,mjs,ts}'],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.recommended,
      stylistic.configs.customize({
        semi: true,
      }),
    ],
    plugins: {
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      '@stylistic/object-curly-newline': ['error', { multiline: true, consistent: true }],
      '@stylistic/quote-props': ['error', 'as-needed'],
      '@typescript-eslint/explicit-function-return-type': 'error',
      curly: ['error', 'all'],
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
    },
  },
  // The rules n8n applies when it verifies a package.
  {
    files: ['{credentials,lib,nodes}/**/*.ts', 'package.json'],
    extends: [n8nCommunityNodesPlugin.configs.recommended],
    plugins: { 'n8n-nodes-base': n8nNodesBase },
  },
  {
    files: ['package.json'],
    languageOptions: { parser: tseslint.parser, parserOptions: { extraFileExtensions: ['.json'] } },
    rules: n8nNodesBase.configs.community.rules,
  },
  {
    files: ['credentials/**/*.ts'],
    rules: {
      ...n8nNodesBase.configs.credentials.rules,
      'n8n-nodes-base/cred-class-field-documentation-url-miscased': 'off',
      'n8n-nodes-base/cred-class-field-type-options-password-missing': 'off',
    },
  },
  {
    files: ['nodes/**/*.ts'],
    rules: {
      ...n8nNodesBase.configs.nodes.rules,
      'n8n-nodes-base/node-class-description-inputs-wrong-regular-node': 'off',
      'n8n-nodes-base/node-class-description-outputs-wrong': 'off',
      'n8n-nodes-base/node-param-type-options-max-value-present': 'off',
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      globals: { __dirname: 'readonly', Buffer: 'readonly', module: 'readonly', require: 'readonly', URL: 'readonly' },
    },
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
]);
