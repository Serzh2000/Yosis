import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      '.server-dist/**',
      'node_modules/**',
      '.tools/**',
      '.physical/**',
      '.builds/**',
      '.simulations/**',
      'hardware/**',
      'public/**',
      // Chat worktrees and the reports of browser runs are not the project's sources.
      '.claude/**',
      'playwright-output/**',
      'test-results/**',
      // One-off scripts that shoot the textbook's screenshots inside a browser.
      'textbook/tools/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { module: 'readonly', process: 'readonly', __dirname: 'readonly' },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'server/**/*.ts', 'shared/**/*.ts', 'tests/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'warn' },
  },
  {
    // Слои: lib и hooks не знают о компонентах; shared не знает ни о клиенте, ни о сервере.
    files: ['src/lib/**/*.{ts,tsx}', 'src/hooks/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // Сцена лаборатории (components/lab/reference) — самостоятельный слой без React: ему можно.
              regex: '/components/(?!lab/reference/)',
              message: 'lib и hooks не импортируют components: вынесите общие типы в src/lib.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/src/**', '**/server/**'],
              message: 'shared не зависит от клиента и сервера.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['server/**/*.{ts,mjs}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/src/**'],
              message: 'Сервер не зависит от клиента. Вынесите общий код в shared.',
            },
          ],
        },
      ],
    },
  },
  {
    // Все запросы к серверу идут через src/lib/api.ts: он ждёт установления гостевой сессии.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/api.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name='fetch']",
          message: 'Используйте request/requestVoid/requestRaw/download из lib/api.',
        },
      ],
    },
  },
  {
    // Хранилище браузера открыто только через src/lib/storage.ts: там собраны ключи и версии.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/storage.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'localStorage',
          message: 'Используйте localStore и STORAGE_KEYS из lib/storage.',
        },
        {
          name: 'sessionStorage',
          message: 'Используйте sessionStore и STORAGE_KEYS из lib/storage.',
        },
      ],
    },
  },
  {
    // Симулятор лаборатории не знает о браузере: его можно будет вынести в Web Worker.
    files: ['src/lib/lab/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'document', message: 'src/lib/lab не обращается к DOM.' },
        { name: 'window', message: 'src/lib/lab не обращается к window.' },
        { name: 'localStorage', message: 'Используйте localStore и STORAGE_KEYS из lib/storage.' },
        {
          name: 'sessionStorage',
          message: 'Используйте sessionStore и STORAGE_KEYS из lib/storage.',
        },
      ],
    },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        fetch: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        URL: 'readonly',
        performance: 'readonly',
        TextEncoder: 'readonly',
        TextDecoder: 'readonly',
        structuredClone: 'readonly',
        AbortSignal: 'readonly',
      },
    },
  },
);
