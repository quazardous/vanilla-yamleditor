/**
 * Secrets: masked in two YAML texts before any comparison (maskSecrets, in
 * the main entry so that a host with its own diff rendering needs no diff
 * code; createYamlDiff and diffYaml use it), and the masks a secret field
 * shows when it holds a value (secretMasks, resolveSecretMask).
 */
import { locate, parseYaml, pathKey, setValue, toPath, valueAt, type YamlPath } from './model'
import { secretPaths as schemaSecretPaths, type JsonSchema } from './schema'

export const SECRET_HIDDEN = '••••••'
export const SECRET_CHANGED = '•••••• (changed)'

/** Which secrets to mask, and with what (see maskSecrets). */
export interface YamlSecretOptions {
  /** Paths whose values are masked (`a.b[0]` or `['a', 'b', 0]`). */
  secretPaths?: (YamlPath | string)[]
  /** Mask also the secrets this schema marks (`format: 'password'`, `writeOnly`). */
  schema?: JsonSchema
  /** The masks; default the English labels' (`••••••`, `•••••• (changed)`). */
  hidden?: string
  changed?: string
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A text with no reading to place the values: every `key: value` whose key
 * ends a secret path is masked, with the lines under it (a block scalar, a
 * nested value).
 */
function maskLines(text: string, paths: YamlPath[], hidden: string): string {
  const keys = [...new Set(paths.map((path) => path[path.length - 1]).filter((k): k is string => typeof k === 'string'))]
  if (!keys.length) return text
  const re = new RegExp(`^(\\s*(?:-\\s+)?)(["']?)(${keys.map(escapeRe).join('|')})\\2\\s*:(?=\\s|$)`)
  const lines = text.split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i])
    if (!m) {
      out.push(lines[i])
      continue
    }
    out.push(`${m[0]} ${JSON.stringify(hidden)}`)
    // The value's own lines: deeper than the key, or blank
    const indent = m[1].length
    while (i + 1 < lines.length && (lines[i + 1].trim() === '' || lines[i + 1].length - lines[i + 1].trimStart().length > indent)) i++
  }
  return out.join('\n')
}

/**
 * The two texts with their secrets masked: each secret's value replaced by
 * `hidden`, or by `changed` in the text after when it differs from the one
 * before. Comments and layout stay. A side that does not parse is masked
 * line by line: every `key: value` whose key ends a secret path.
 */
export function maskSecrets(original: string, modified: string, options: YamlSecretOptions = {}): { original: string; modified: string } {
  const hidden = options.hidden ?? SECRET_HIDDEN
  const changed = options.changed ?? SECRET_CHANGED
  const a = parseYaml(original)
  const b = parseYaml(modified)
  const list: YamlPath[] = (options.secretPaths ?? []).map((path) => toPath(path))
  if (options.schema) {
    if (!a.errors.length) list.push(...schemaSecretPaths(options.schema, a.value))
    if (!b.errors.length) list.push(...schemaSecretPaths(options.schema, b.value))
  }
  const seen = new Set<string>()
  const paths = list.filter((path) => path.length && !seen.has(pathKey(path)) && seen.add(pathKey(path)))
  if (!paths.length) return { original, modified }

  const same = (path: YamlPath) => !a.errors.length && !b.errors.length && JSON.stringify(valueAt(a.value, path)) === JSON.stringify(valueAt(b.value, path))
  const mask = (text: string, broken: boolean, maskFor: (path: YamlPath) => string): string => {
    if (broken) return maskLines(text, paths, hidden)
    let out = text
    for (const path of paths) {
      if (!locate(parseYaml(out).doc, path)) continue
      try {
        out = setValue(out, path, maskFor(path))
      } catch {
        // Cannot be patched in place: masked by its line
        out = maskLines(out, [path], hidden)
      }
    }
    return out
  }
  return {
    original: mask(original, a.errors.length > 0, () => hidden),
    modified: mask(modified, b.errors.length > 0, (path) => (same(path) ? hidden : changed)),
  }
}

/** What a secret field shows when it holds a value; null: no mask (its help shows). */
export type YamlSecretMaskFn = (value: unknown, path: YamlPath) => string | null

/** A built-in mask by name (see secretMasks), or a function of your own. */
export type YamlSecretMask = keyof typeof secretMasks | YamlSecretMaskFn

/**
 * The `secretMask` prop: one mask for every secret, or masks by path
 * (`'api.token'`, `'stores.*.password'`, `'keys[*]'`: `*` is any key or
 * index). A secret no path matches gets `full`.
 */
export type YamlSecretMaskOption = YamlSecretMask | Record<string, YamlSecretMask>

const DOTS = '••••••••'
const isEmpty = (value: unknown) => value === null || value === undefined || value === ''

/**
 * The built-in masks. Each one gets the value in place and shows only what
 * it says:
 * - `full`: the same dots for any value (the default);
 * - `api`: an API key's prefix, letters only (`foo-`, `sk_live_`), then the
 *   dots: `foo-••••••••`; no prefix, or one that would be most of the value:
 *   the dots;
 * - `none`: no mask, the field shows its help as if empty.
 */
export const secretMasks = {
  full: (value: unknown): string | null => (isEmpty(value) ? null : DOTS),
  api: (value: unknown): string | null => {
    if (isEmpty(value)) return null
    const text = String(value)
    const prefix = /^[a-z]{1,10}[-_](?:[a-z]{1,10}[-_])?/i.exec(text)?.[0] ?? ''
    return (prefix.length * 2 <= text.length ? prefix : '') + DOTS
  },
  none: (): string | null => null,
} satisfies Record<string, YamlSecretMaskFn>

/** A path pattern's segments: `a.*.b`, `a[*]`, `a[0]`. */
const patternOf = (key: string): (string | number)[] => toPath(key.replace(/\[\*\]/g, '.*'))
const matches = (pattern: (string | number)[], path: YamlPath) =>
  pattern.length === path.length && pattern.every((seg, i) => seg === '*' || seg === path[i])

/**
 * The mask a secret at a path gets from the `secretMask` prop: the exact path
 * first, then the pattern with the fewest `*`, then `full`. An unknown name is
 * `full`.
 */
export function resolveSecretMask(option: YamlSecretMaskOption | undefined, path: YamlPath): YamlSecretMaskFn {
  const fn = (mask: YamlSecretMask | undefined): YamlSecretMaskFn =>
    typeof mask === 'function' ? mask : (secretMasks as Record<string, YamlSecretMaskFn>)[mask ?? 'full'] ?? secretMasks.full
  if (option === undefined || typeof option === 'function' || typeof option === 'string') return fn(option)
  let best: { mask: YamlSecretMask; wild: number } | null = null
  for (const [key, mask] of Object.entries(option)) {
    const pattern = patternOf(key)
    if (!matches(pattern, path)) continue
    const wild = pattern.filter((seg) => seg === '*').length
    if (!best || wild < best.wild) best = { mask, wild }
  }
  return fn(best?.mask)
}
