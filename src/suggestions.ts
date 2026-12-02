/**
 * Suggestions: values offered while typing, the input stays free. From the
 * schema (`x-suggestions`, else `examples`) and from the host (`x-suggest`
 * names a source, the `suggest` prop answers it, asynchronously).
 *
 * The merge, the same in every view: the schema's list first (`x-suggestions`
 * when present, else `examples`), then the host's answer; each value once
 * (compared as text), the first one kept.
 */
import type { JsonSchema } from './schema'
import type { YamlPath } from './model'

/** A value offered: the value, or with a label (what the list shows) and a description. */
export type YamlSuggestion = string | number | boolean | { value: unknown; label?: string; description?: string }

export interface YamlSuggestContext {
  /** The field's path. */
  path: YamlPath
  /** What is typed in it so far. */
  prefix: string
  /** The whole document's value (its last valid reading), so a source may depend on another field. */
  document: unknown
}

/** The host's sources: `x-suggest: "<source>"` on a field asks `suggest(source, ctx)`. */
export type YamlSuggestFn = (source: string, ctx: YamlSuggestContext) => Promise<YamlSuggestion[]> | YamlSuggestion[]

export interface SuggestionItem {
  value: unknown
  /** The value as text (what an input gets). */
  text: string
  label?: string
  description?: string
}

/** One suggestion as an item; null for what cannot be offered (null, objects, arrays). */
function itemOf(s: unknown): SuggestionItem | null {
  if (s !== null && typeof s === 'object' && !Array.isArray(s) && 'value' in s) {
    const { value, label, description } = s as { value: unknown; label?: unknown; description?: unknown }
    const item = itemOf(value)
    if (!item) return null
    if (typeof label === 'string' && label) item.label = label
    if (typeof description === 'string' && description) item.description = description
    return item
  }
  if (s === null || s === undefined || typeof s === 'object' || typeof s === 'function') return null
  return { value: s, text: String(s) }
}

/** The schema's own list: `x-suggestions` when present, else `examples`. */
export function schemaSuggestions(schema: JsonSchema | undefined): unknown[] {
  if (!schema) return []
  if (Array.isArray(schema['x-suggestions'])) return schema['x-suggestions']
  return Array.isArray(schema.examples) ? schema.examples : []
}

/** The lists merged in order, each value once (compared as text), the first kept. */
export function mergeSuggestions(...lists: unknown[][]): SuggestionItem[] {
  const out: SuggestionItem[] = []
  const seen = new Set<string>()
  for (const list of lists)
    for (const s of list) {
      const item = itemOf(s)
      if (!item || seen.has(item.text)) continue
      seen.add(item.text)
      out.push(item)
    }
  return out
}

/** The source a field asks the host for, if any. */
export function suggestSource(schema: JsonSchema | undefined): string | null {
  const source = schema?.['x-suggest']
  return typeof source === 'string' && source ? source : null
}

/**
 * Asks the host after a pause in the typing; only the answer to the last
 * question counts (a late one is dropped). A failure gives no suggestions and
 * goes to `onError`; it never stops the typing.
 */
export class SuggestRequest {
  private timer: ReturnType<typeof setTimeout> | undefined
  private seq = 0

  constructor(private readonly delay = 200) {}

  ask(question: () => Promise<YamlSuggestion[]> | YamlSuggestion[], answer: (list: YamlSuggestion[]) => void, onError: (error: Error) => void, now = false): void {
    if (this.timer) clearTimeout(this.timer)
    const seq = ++this.seq
    const run = async () => {
      this.timer = undefined
      let list: YamlSuggestion[]
      try {
        const got = await question()
        list = Array.isArray(got) ? got : []
      } catch (err) {
        if (seq === this.seq) {
          answer([])
          onError(err instanceof Error ? err : new Error(String(err)))
        }
        return
      }
      if (seq === this.seq) answer(list)
    }
    if (now) void run()
    else this.timer = setTimeout(run, this.delay)
  }

  /** Forget the question asked: its answer will not count. */
  cancel(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.seq++
  }
}
