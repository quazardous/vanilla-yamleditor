/**
 * Completion in the text view, from the schema: at a key's place the
 * properties the object does not have yet (the required first); at a value's
 * place the enum, the consts of a oneOf, the suggestions (`x-suggestions`,
 * else `examples`, then the host's `x-suggest` source).
 *
 * The text is often invalid while one types, so the path at the cursor is
 * read from the text itself (indentation, `- ` items), and the schema's
 * variants are picked from the text without the line being typed, else from
 * the document's last valid value.
 */
import { parse } from 'yaml'
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete'
import { startCompletion } from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import { scalarText, type YamlPath } from './model'
import { choicesOf, effective, namedKeys, schemaAt, typesOf, type JsonSchema } from './schema'
import { mergeSuggestions, schemaSuggestions, suggestSource, type SuggestionItem, type YamlSuggestFn } from './suggestions'

/** Where the cursor is: a key's place (in the object at `path`) or a value's (of the entry at `path`). */
export interface YamlCursorContext {
  kind: 'key' | 'value'
  path: YamlPath
  /** What is typed so far, and where it starts. */
  prefix: string
  from: number
  /** The key's column (key place), for the lines an insert opens. */
  column: number
  /** Key place: the keys the object has already (above and below). */
  siblings: Set<string>
  /** Key place: the line starts a list item (`- `), so a plain value fits as well. */
  item: boolean
}

interface Frame {
  col: number
  seg: string | number | null
  kind: 'root' | 'key' | 'item'
  count: number
  keys: Set<string>
}

const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"[\]{},:][^#]*?)\s*:(?=\s|$)/

function unquote(key: string): string {
  if (key.startsWith('"')) {
    try {
      return JSON.parse(key)
    } catch {
      return key.slice(1, -1)
    }
  }
  if (key.startsWith("'")) return key.slice(1, -1).replace(/''/g, "'")
  return key
}

interface Line {
  /** Columns of the `- ` items, then the key's column, its name and what follows its colon. */
  items: number[]
  keyCol: number
  key: string | null
  inline: string
  rest: string
}

function readLine(text: string): Line | null {
  if (/^\s*(#.*)?$/.test(text)) return null
  let pos = text.match(/^ */)![0].length
  const items: number[] = []
  while (text[pos] === '-' && (text[pos + 1] === ' ' || pos + 1 === text.length)) {
    items.push(pos)
    pos++
    while (text[pos] === ' ') pos++
  }
  const rest = text.slice(pos)
  const m = rest.match(KEY)
  return { items, keyCol: pos, key: m ? unquote(m[1].trim()) : null, inline: m ? rest.slice(m[0].length).trim() : '', rest }
}

class Walker {
  readonly frames: Frame[] = [{ col: -1, seg: null, kind: 'root', count: 0, keys: new Set() }]
  /** A block scalar (`|`, `>`) runs while its lines are deeper than this column. */
  block = -1

  get top(): Frame {
    return this.frames[this.frames.length - 1]
  }

  path(): YamlPath {
    return this.frames.slice(1).map((f) => f.seg as string | number)
  }

  popForKey(col: number): void {
    while (this.top.kind !== 'root' && this.top.col >= col) this.frames.pop()
  }

  popForItem(col: number): void {
    // A key at the item's column keeps it: `key:` then `- a` at the same indent
    while (this.top.kind !== 'root' && (this.top.col > col || (this.top.col === col && this.top.kind === 'item'))) this.frames.pop()
  }

  pushItems(items: number[]): void {
    for (const col of items) {
      this.popForItem(col)
      const parent = this.top
      this.frames.push({ col, seg: parent.count++, kind: 'item', count: 0, keys: new Set() })
    }
  }

  /** A whole line above or below the cursor. */
  line(text: string): void {
    const indent = text.match(/^ */)![0].length
    if (this.block >= 0) {
      if (/^\s*$/.test(text) || indent > this.block) return
      this.block = -1
    }
    const line = readLine(text)
    if (!line) return
    this.pushItems(line.items)
    if (line.key === null) return
    this.popForKey(line.keyCol)
    this.top.keys.add(line.key)
    this.frames.push({ col: line.keyCol, seg: line.key, kind: 'key', count: 0, keys: new Set() })
    if (/^[|>]/.test(line.inline)) this.block = line.keyCol
  }
}

/** The cursor's place in a YAML text, or null where nothing is to offer (a comment, a flow collection, a block scalar…). */
export function cursorContext(text: string, pos: number): YamlCursorContext | null {
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1
  let lineEnd = text.indexOf('\n', pos)
  if (lineEnd < 0) lineEnd = text.length
  const before = text.slice(lineStart, pos)
  if (/(^|\s)#/.test(before)) return null
  const lines = text.slice(0, lineStart).split('\n')
  lines.pop()
  const walker = new Walker()
  for (const line of lines) walker.line(line)
  // Inside a block scalar of a line above
  if (walker.block >= 0 && before.match(/^ */)![0].length > walker.block) return null

  // The line up to the cursor: its items, then a key (and a value) or a word
  let at = before.match(/^ */)![0].length
  const items: number[] = []
  while (before[at] === '-' && before[at + 1] === ' ') {
    items.push(at)
    at++
    while (before[at] === ' ') at++
  }
  const rest = before.slice(at)
  walker.pushItems(items)
  const m = rest.match(KEY)
  if (m) {
    const value = rest.slice(m[0].length).replace(/^\s+/, '')
    // `key:` with no space yet, or a flow collection, a block scalar, an anchor, a tag: nothing to offer
    if ((value === '' && !/\s$/.test(rest)) || /^[[{|>&*!]/.test(value)) return null
    walker.popForKey(at)
    return { kind: 'value', path: [...walker.path(), unquote(m[1].trim())], prefix: value, from: pos - value.length, column: at, siblings: new Set(), item: false }
  }
  if (!/^[^\s#'"[\]{},:]*$/.test(rest)) return null
  walker.popForKey(at)
  const parent = walker.top
  const path = walker.path()
  // The keys below, until the object ends
  const after = text.slice(lineEnd + 1).split('\n')
  for (const line of after) {
    walker.line(line)
    if (!walker.frames.includes(parent)) break
  }
  return { kind: 'key', path, prefix: rest, from: pos - rest.length, column: at, siblings: parent.keys, item: items.length > 0 }
}

export interface CompletionOptions {
  schema: () => JsonSchema | undefined
  /** The document's last valid value. */
  value: () => unknown
  suggest?: () => YamlSuggestFn | undefined
  onError?: (error: Error) => void
}

/** The value the schema's variants are picked from: the text without the line being typed, else the last valid one. */
function valueFor(text: string, pos: number, fallback: unknown): unknown {
  const start = text.lastIndexOf('\n', pos - 1) + 1
  let end = text.indexOf('\n', pos)
  if (end < 0) end = text.length
  try {
    return parse(text.slice(0, start) + text.slice(end + 1)) ?? fallback
  } catch {
    return fallback
  }
}

const kindOf = (schema: JsonSchema | undefined): 'object' | 'array' | 'scalar' => {
  const types = typesOf(schema)
  if (types.includes('object') || (!types.length && schema?.properties)) return 'object'
  if (types.includes('array') || (!types.length && schema?.items)) return 'array'
  return 'scalar'
}

const keyText = (key: string) => (/^[A-Za-z_][\w.-]*$/.test(key) ? key : scalarText(key))

function valueOptions(items: SuggestionItem[]): Completion[] {
  return items.map((item) => ({
    label: item.text,
    displayLabel: item.label,
    detail: item.label && item.label !== item.text ? item.text : undefined,
    info: item.description,
    type: 'constant',
    apply: scalarText(item.value),
  }))
}

/** The completion source of the text view. */
export function yamlCompletion(options: CompletionOptions): CompletionSource {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const root = options.schema()
    if (!root) return null
    const text = context.state.doc.toString()
    const at = cursorContext(text, context.pos)
    if (!at) return null
    const value = valueFor(text, context.pos, options.value())

    if (at.kind === 'key') {
      if (!context.explicit && !at.prefix) return null
      const schema = schemaAt(root, at.path, value)
      if (!schema) return null
      const keys = kindOf(schema) === 'object' || schema.propertyNames ? namedKeys(schema, root, at.siblings) : []
      if (!keys.length) {
        // A list item with a plain value: offer the values
        return at.item && kindOf(schema) !== 'object' ? valuesAt(at.path, schema, at, context, value, options) : null
      }
      const required = new Set(schema.required ?? [])
      const props: Completion[] = []
      for (const { key, schema: prop, title, description } of keys) {
        const child = effective(prop, undefined, root)
        const kind = kindOf(child)
        const pad = ' '.repeat(at.column + 2)
        const insert = kind === 'object' ? `${keyText(key)}:\n${pad}` : kind === 'array' ? `${keyText(key)}:\n${pad}- ` : `${keyText(key)}: `
        props.push({
          label: key,
          detail: title ?? child?.title,
          info: description ?? child?.description,
          type: 'property',
          boost: required.has(key) ? 50 : 0,
          section: required.has(key) ? { name: 'required', rank: 0 } : undefined,
          apply: (view: EditorView, _c: Completion, from: number, to: number) => {
            view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.complete' })
            // Its values, right away
            if (kind === 'scalar') setTimeout(() => startCompletion(view), 0)
          },
        })
      }
      if (!props.length) return null
      return { from: at.from, options: props, validFor: /^[^\s#:'"[\]{},]*$/ }
    }
    if (!context.explicit && !at.prefix && !/:\s$/.test(text.slice(Math.max(0, context.pos - 2), context.pos))) return null
    const schema = schemaAt(root, at.path, value)
    return schema ? valuesAt(at.path, schema, at, context, value, options) : null
  }
}

async function valuesAt(path: YamlPath, schema: JsonSchema, at: YamlCursorContext, context: CompletionContext, document: unknown, options: CompletionOptions): Promise<CompletionResult | null> {
  if (kindOf(schema) !== 'scalar') return null
  const choices = choicesOf(schema)
  const own: unknown[] = choices ? choices.map((c) => ({ value: c.value, label: c.title, description: c.description })) : []
  if (!choices && typesOf(schema).includes('boolean')) own.push(true, false)
  own.push(...schemaSuggestions(schema))
  let theirs: unknown[] = []
  const source = suggestSource(schema)
  const suggest = options.suggest?.()
  if (source && suggest) {
    try {
      const got = await suggest(source, { path, prefix: at.prefix, document })
      theirs = Array.isArray(got) ? got : []
    } catch (err) {
      ;(options.onError ?? console.warn)(err instanceof Error ? err : new Error(String(err)))
    }
    if (context.aborted) return null
  }
  const items = mergeSuggestions(own, theirs)
  if (!items.length) return null
  // A host source answers for a prefix: asked again as one types
  return { from: at.from, options: valueOptions(items), validFor: source && suggest ? undefined : /^[^\s#]*$/ }
}
