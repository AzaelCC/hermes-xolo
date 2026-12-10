// Lint for the whole workspace. `pnpm lint` runs it with --max-warnings 0, so every finding fails.
import { builtinModules } from 'node:module'
import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const PLATFORM_FREE = 'Packages are platform-free: take what the platform provides through an adapter.'
const COLOR_LITERAL = String.raw`(?<![\w#])#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})(?![\w-])|\b(?:rgba?|hsla?)\(`

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/',
      '**/build/',
      '**/dist/',
      '**/.expo/',
      'apps/app/android/',
      'apps/app/ios/',
      // Hermes Agent's files, copied unchanged (ADR 0006): not ours to lint.
      'packages/hermes-vendored/src/',
      'plugin/',
      'relay/'
    ]
  },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Metro's web minifier bound a shadowed parameter to the wrong variable (ADR 0005, spike item 8).
      'no-shadow': 'off',
      '@typescript-eslint/no-shadow': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }]
    }
  },
  {
    files: ['scripts/**', 'apps/desktop/**', '**/*.config.{js,cjs,mjs}'],
    languageOptions: { globals: globals.node }
  },
  {
    // Metro loads its config as CommonJS.
    files: ['**/metro.config.js'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' }
  },
  {
    // Expo loads config plugins as CommonJS in Node.
    files: ['apps/app/plugins/**/*.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
    rules: { '@typescript-eslint/no-require-imports': 'off' }
  },
  {
    files: ['apps/app/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser }
  },
  {
    files: ['apps/app/**/*.{js,jsx,cjs,mjs,ts,tsx,cts,mts}'],
    ignores: [
      'apps/app/src/design/**',
      'apps/app/src/screens/hosts.tsx', // #42 replaces Phase 0 styles.
      // #43 replaces Phase 0 styles in the shared controls and sessions screens.
      'apps/app/src/screens/components.tsx',
      'apps/app/src/screens/connection-banner.tsx',
      'apps/app/src/screens/sessions-layout.tsx',
      'apps/app/src/screens/sessions.tsx',
      'apps/app/src/screens/transcript.tsx'
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: `Literal[value=/${COLOR_LITERAL}/i], TemplateElement[value.cooked=/${COLOR_LITERAL}/i]`,
          message: 'Use a colour role from the Xolo theme.'
        }
      ]
    }
  },
  {
    // Packages are platform-free and never import from an app (AGENTS.md, Rules).
    files: ['packages/**/*.{ts,tsx,js,mjs,cjs}'],
    rules: {
      // Regexes are anchored and paths are exact, so a package's own relative imports ('./util',
      // './react-thing') never match: gitignore-style groups would match those names at any depth.
      'no-restricted-imports': [
        'error',
        {
          paths: builtinModules.map(name => ({ name, message: PLATFORM_FREE })),
          patterns: [
            { regex: '^(react|react-[^/]+|expo|expo-[^/]+|@expo/[^/]+|electron)(/.*)?$', message: PLATFORM_FREE },
            { regex: '^node:', message: PLATFORM_FREE },
            { regex: '^@xolo/(app|desktop)(/.*)?$', message: 'A package never imports from an app.' }
          ]
        }
      ]
    }
  }
)
