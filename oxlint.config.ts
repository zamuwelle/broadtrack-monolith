import cloudflare from '@cloudflare/oxlint-config'
import type { OxlintConfig } from 'vite-plus/lint'

const lint = {
    extends: [{ ...cloudflare, rules: { ...cloudflare.rules, '@typescript-eslint/await-thenable': 'error' } }],
    env: cloudflare.env,
    ignorePatterns: [
        '**/.agent/**',
        '**/.agents/**',
        '**/.claude/**',
        '**/.codex/**',
        '**/.continue/**',
        '**/.cursor/**',
        '**/.gemini/**',
        '**/.opencode/**',
        '**/.pi/**',
        '**/.roo/**',
        '**/.windsurf/**',
        '**/coverage/**',
        '**/dist/**',
        '**/vendor/**',
        'public/build/**',
        'target/**',
        'bootstrap/ssr/**',
        'storage/framework/**',
        'public/**',
        'storage/**',
        ...cloudflare.ignorePatterns
    ],
    options: { denyWarnings: true, typeAware: true, typeCheck: true },
    jsPlugins: [{ name: 'anti-slop', specifier: './vendor/anti-slop/index.ts' }],
    rules: {
        'oxc/no-accumulating-spread': 'error',
        'anti-slop/no-array-filter-map': 'error',
        'anti-slop/no-reduce-accumulator-copy': 'error',
        'anti-slop/no-chained-type-assertions': 'error',
        'anti-slop/no-conditional-empty-object-spread': 'error',
        'anti-slop/no-known-value-widening': 'error',
        'anti-slop/no-module-mocking': 'error',
        'anti-slop/no-object-parameters': 'error',
        'anti-slop/no-reflect-apply': 'error',
        'anti-slop/no-reflect-get': 'error',
        'anti-slop/no-runtime-typeof': 'error',
        'anti-slop/no-shape-in-symbol-names': 'error',
        'anti-slop/no-unknown-parameters': 'error',
        'anti-slop/no-unknown-returns': 'error',
        'anti-slop/no-unknown-type-aliases': 'error',
        'anti-slop/no-unsafe-dictionary-type': 'error',
        'anti-slop/no-widen-then-assert': 'error',
        'anti-slop/require-readable-spacing': 'error',
        'anti-slop/require-safety-comment-for-type-assertion': 'error'
    }
} satisfies OxlintConfig

export default lint
