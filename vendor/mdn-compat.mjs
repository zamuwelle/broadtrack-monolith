import { parse } from "@babel/parser"
import traverse from "@babel/traverse"
import bcd from "@mdn/browser-compat-data"
import { parse as parseCSS, walk } from "css-tree"
import { file as bunFile, Glob, version } from "bun"
import { parse as html } from "parse5"
import { minVersion, coerce, compare, gte, lt } from "semver"
import { readdirSync } from "node:fs"
import { getCompatibleVersions } from "baseline-browser-mapping"
import { features } from "web-features"

const settings = '[{"":{"web":true,"node":null,"browser":true}},["bootstrap/ssr","public/build","storage/framework","target"]]'
const [projects, excluded] = JSON.parse(settings)

const baseline = new Map(
    Object.values(features).flatMap((feature) => Object.entries(feature.status?.by_compat_key ?? {}))
)

const minimums = getCompatibleVersions()
const releases = bcd.browsers.nodejs.releases
const currentNode = Object.keys(releases).find((key) => releases[key].status === "current")
const root = await bunFile("package.json").json()
const overrides = Object.entries(root.mdnTargets ?? {}).map(([glob, target]) => [new Glob(glob), target])
const hasWeb = Object.values(projects).some((p) => p.web)
const seen = new Set()
const unrated = new Set()
let files = 0

function supports(entry, target) {
    const start = coerce(entry?.version_added)
    const end = coerce(entry?.version_removed)

    return (
        target &&
        start &&
        gte(target, start) &&
        (!entry.version_removed || (end && lt(target, end))) &&
        !entry.partial_implementation &&
        !entry.prefix &&
        !entry.alternative_name &&
        !entry.flags?.length
    )
}

function meetsMinimums(data) {
    return minimums.every(({ browser, version: minimum }) =>
        [data.support[browser]].flat().some((entry) => supports(entry, coerce(minimum)))
    )
}

function reporter(file, ids, versions, browser) {
    const targets = ids.map((id) => [id, coerce(versions[id])])

    return (path, line) => {
        const data = path.split(".").reduce((obj, key) => obj?.[key], bcd)?.__compat
        const status = baseline.get(path)?.baseline

        if (!data && status === undefined) {
            return
        }

        const missing = []

        if (browser && status === undefined && !unrated.has(path) && !meetsMinimums(data)) {
            unrated.add(path)
            process.stderr.write(
                `${file}:${line} ${path} — unrated and missing confirmed support across Baseline minimums, review manually\n`
            )
        }

        if (browser && (status === "low" || status === false)) {
            missing.push(status === "low" ? "Baseline Newly Available" : "Limited Availability")
        }

        for (const [id, target] of targets) {
            if (![data?.support[id]].flat().some((entry) => supports(entry, target))) {
                missing.push(`no confirmed support in ${id} ${versions[id]}`)
            }
        }

        const key = `${file}:${line} ${path}`

        if (!missing.length || seen.has(key)) {
            return
        }

        seen.add(key)
        process.stderr.write(`${key} — ${missing.join(", ")}\n`)
        process.exitCode = 1
    }
}

function styles(text, report, line = 1, context = "stylesheet") {
    walk(parseCSS(text, { positions: true, line, context }), function (node) {
        const at = node.loc.start.line

        switch (node.type) {
            case "Declaration":
                report(`css.properties.${node.property}`, at)
                break
            case "Identifier":
                if (this.declaration) {
                    report(`css.properties.${this.declaration.property}.${node.name}`, at)
                }

                break
            case "Atrule":
                report(`css.at-rules.${node.name}`, at)
                break
            case "Dimension":
                report(`css.types.length.${node.unit}`, at)
                break
            case "Function":
                report(`css.types.${node.name}`, at)
                break
            case "PseudoClassSelector":
            case "PseudoElementSelector":
                report(`css.selectors.${node.name}`, at)
        }
    })
}

function element(tag, attrs, report, line) {
    const path = `html.elements.${tag}`
    report(path, line)

    for (const [name, value] of attrs) {
        const attr = bcd.html.elements[tag]?.[name] ? `${path}.${name}` : `html.global_attributes.${name}`
        report(attr, line)

        if (!value) {
            continue
        }

        if (name === "style") {
            styles(value, report, line, "declarationList")
        }

        if (tag === "input" && name === "type") {
            report(`${path}.type_${value.toLowerCase()}`, line)
        }

        if (bcd.html.elements[tag]?.[name]?.[value] || bcd.html.global_attributes[name]?.[value]) {
            report(`${attr}.${value}`, line)
        }
    }
}

const globals = {
    document: "Document",
    window: "Window",
    navigator: "Navigator",
    location: "Location",
    history: "History",
    localStorage: "Storage",
    sessionStorage: "Storage",
    performance: "Performance",
    crypto: "Crypto"
}

function builtin(name) {
    if (Object.hasOwn(bcd.javascript.builtins, name)) {
        return `javascript.builtins.${name}`
    }

    if (Object.hasOwn(globals, name)) {
        return `api.${globals[name]}`
    }

    if (Object.hasOwn(bcd.api, name)) {
        return `api.${name}`
    }
}

function javascript(text, report, startLine = 1, jsx = false, typescript = false) {
    const plugins = ["decorators-legacy"]

    if (jsx) {
        plugins.push("jsx")
    }

    if (typescript) {
        plugins.push("typescript")
    }

    const ast = parse(text, {
        plugins,
        sourceType: "unambiguous",
        startLine,
        startIndex: 0,
        startColumn: 0,
        allowReturnOutsideFunction: true
    })

    traverse(ast, {
        ReferencedIdentifier(path) {
            const { name, loc } = path.node

            if (path.isIdentifier() && !path.scope.getBinding(name) && builtin(name)) {
                report(builtin(name), loc.start.line)
            }
        },
        "MemberExpression|OptionalMemberExpression"({ node, scope }) {
            const { object, property, computed, loc } = node
            const name = computed ? property.value : property.name
            const line = loc.start.line

            if (node.optional) {
                report("javascript.operators.optional_chaining", line)
            }

            if (computed ? property.type !== "StringLiteral" : property.type !== "Identifier") {
                return
            }

            let base

            if (object.type === "Identifier" && !scope.getBinding(object.name)) {
                base = builtin(object.name)
            }

            if (object.type === "ArrayExpression") {
                base = "javascript.builtins.Array"
            }

            if (object.type === "StringLiteral") {
                base = "javascript.builtins.String"
            }

            if (
                object.type === "NewExpression" &&
                object.callee.type === "Identifier" &&
                !scope.getBinding(object.callee.name)
            ) {
                base = builtin(object.callee.name)
            }

            if (base) {
                report(`${base}.${name}`, line)
                report(`${base}.${name}_static`, line)
            }

            if (["window", "globalThis"].includes(object.name) && !scope.getBinding(object.name) && builtin(name)) {
                report(builtin(name), line)
            }
        },
        LogicalExpression({ node }) {
            if (node.operator === "??") {
                report("javascript.operators.nullish_coalescing", node.loc.start.line)
            }
        },
        JSXOpeningElement({ node }) {
            if (!/^[a-z]/.test(node.name.name ?? "")) {
                return
            }

            const attrs = node.attributes.flatMap((a) => (a.name ? [[a.name.name, a.value?.value]] : []))
            element(node.name.name, attrs, report, node.loc.start.line)
        }
    })
}

function markup(text, report, component) {
    function visit(node) {
        const tag = node.tagName
        const loc = node.sourceCodeLocation

        if (tag && loc) {
            const attrs = node.attrs.map((a) => [a.name, a.value])

            if (!component || tag !== "template") {
                element(tag, attrs, report, loc.startLine)
            }

            if (tag === "style" || tag === "script") {
                const { type, lang } = Object.fromEntries(attrs)
                const body = text.slice(loc.startTag.endOffset, loc.endTag?.startOffset)
                const line = loc.startTag.endLine

                if (tag === "style") {
                    styles(body, report, line)
                } else if (!type || /^(module|(text|application)\/(java|ecma)script)$/.test(type)) {
                    javascript(body, report, line, lang?.endsWith("x"), component || lang === "ts")
                }
            }
        }

        for (const child of node.content?.childNodes ?? node.childNodes ?? []) {
            visit(child)
        }
    }

    visit(html(text, { sourceCodeLocationInfo: true }))
}

function fileTargets(file, project, markupFile) {
    const override = overrides.find(([glob]) => glob.match(file))?.[1]

    if (override) {
        return override
    }

    if (markupFile) {
        return "browser"
    }

    if (project.browser && project.runtimes) {
        return "shared"
    }

    if (hasWeb && /(^|\/)shared\/|\.shared\./.test(file)) {
        return "shared"
    }

    if (/(^|\/)(server|cli|api|scripts|backend)\/|\.server\.|(^|\/)(server|ssr)\.[cm]?[jt]sx?$/.test(file)) {
        return "runtime"
    }

    if (project.browser || /(^|\/)(client|frontend|browser)\/|\.client\./.test(file)) {
        return "browser"
    }

    return "runtime"
}

function forFile(file, project, markupFile) {
    const target = fileTargets(file, project, markupFile)

    if (target === "browser") {
        return reporter(file, [], {}, true)
    }

    if (!["runtime", "shared", "bun", "nodejs"].includes(target)) {
        throw Error(`Invalid mdnTargets value for ${file}`)
    }

    const ranges = project.runtimes ?? [project.node]

    const nodes = ranges.flatMap((range) => {
        if (!range) {
            return []
        }

        const minimum = minVersion(range)?.version

        if (!minimum) {
            throw Error(`Review Node version range: ${range}`)
        }

        return [minimum]
    })

    const nodejs = nodes.toSorted(compare)[0] ?? currentNode
    const ids = []

    if (target === "bun" || target === "nodejs") {
        ids.push(target)
    } else {
        if (ranges.includes(null)) {
            ids.push("bun")
        }

        if (nodes.length) {
            ids.push("nodejs")
        }
    }

    return reporter(file, ids, { bun: version, nodejs }, target === "shared")
}

async function scan(folder = "", project) {
    const current = Object.hasOwn(projects, folder) ? projects[folder] : project

    for (const entry of readdirSync(folder || ".", { withFileTypes: true })) {
        const file = folder ? `${folder}/${entry.name}` : entry.name

        if (entry.name.startsWith(".") || excluded.includes(file)) {
            continue
        }

        if (entry.isDirectory()) {
            if (!["node_modules", "vendor", "dist", "coverage"].includes(entry.name)) {
                await scan(file, current)
            }

            continue
        }

        if (
            !entry.isFile() ||
            !/\.(?:[cm]?[jt]sx?|css|html?|vue|svelte)$/.test(file) ||
            /(?:\.config|\.d)\.[cm]?[jt]s$/.test(file)
        ) {
            continue
        }

        const markupFile = /\.(?:html?|vue|svelte)$/.test(file)
        const cssFile = file.endsWith(".css")
        const report = forFile(file, current, markupFile || cssFile)
        const text = await bunFile(file).text()
        files++

        try {
            if (cssFile) {
                styles(text, report)
            } else if (markupFile) {
                markup(text, report, /\.(vue|svelte)$/.test(file))
            } else {
                javascript(text, report, 1, /\.[jt]sx?$/.test(file) && !file.endsWith(".ts"), /\.[cm]?tsx?$/.test(file))
            }
        } catch (error) {
            throw Error(`${file}: ${error.message}`, { cause: error })
        }
    }
}

await scan()

process.stdout.write(`MDN compatibility: ${files} files, ${seen.size} findings, ${unrated.size} unrated\n`)

if (!files) {
    process.stderr.write("Review MDN source paths. No supported source files found.\n")
}
