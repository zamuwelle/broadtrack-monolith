const fmt = {
    printWidth: 120,
    tabWidth: 4,
    singleQuote: true,
    semi: false,
    trailingComma: 'none' as const,
    ignorePatterns: ['**/*.md', 'resources/views/**', '.agents/**', '.claude/**', 'tools/oxlint/anti-slop/**']
}

export default fmt
