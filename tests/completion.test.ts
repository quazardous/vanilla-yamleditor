import { describe, it, expect, afterEach, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { forEachDiagnostic } from '@codemirror/lint'
import { CompletionContext, completionStatus, currentCompletions, startCompletion, type Completion, type CompletionResult } from '@codemirror/autocomplete'
import { createYamlEditor, cursorContext, yamlCompletion, type JsonSchema, type YamlEditor, type YamlEditorProps, type YamlSuggestFn } from '../src/index'

const SCHEMA: JsonSchema = {
  type: 'object',
  required: ['rules'],
  properties: {
    name: { type: 'string', title: 'Name', description: 'What it is called' },
    level: { enum: ['debug', 'info', 'warn'], 'x-enumLabels': ['Debug', 'Info', 'Warn'] },
    enabled: { type: 'boolean' },
    channel: { type: 'string', 'x-suggest': 'channels', 'x-suggestions': ['product.match'] },
    rules: {
      type: 'array',
      items: {
        oneOf: [
          { title: 'Fusion', type: 'object', required: ['type', 'into'], properties: { type: { const: 'legacy_fusion' }, into: { type: 'string' }, keep: { type: 'integer' } } },
          { title: 'View', type: 'object', properties: { type: { const: 'view' }, handler: { type: 'string', enum: ['a', 'b'] } } },
        ],
        discriminator: { propertyName: 'type' },
      },
    },
    tags: { type: 'array', items: { type: 'string', enum: ['x', 'y'] } },
    meta: { type: 'object', properties: { owner: { type: 'string' } } },
  },
}

/** The text with its last `|` as the cursor. */
function at(marked: string): { text: string; pos: number } {
  const pos = marked.lastIndexOf('|')
  return { text: marked.slice(0, pos) + marked.slice(pos + 1), pos }
}

async function complete(marked: string, opts: { explicit?: boolean; suggest?: YamlSuggestFn; last?: unknown; schema?: JsonSchema | undefined } = {}): Promise<CompletionResult | null> {
  const { text, pos } = at(marked)
  const state = EditorState.create({ doc: text })
  const source = yamlCompletion({ schema: () => ('schema' in opts ? opts.schema : SCHEMA), value: () => opts.last, suggest: () => opts.suggest })
  return source(new CompletionContext(state, pos, opts.explicit ?? true))
}
const labels = (r: CompletionResult | null) => r?.options.map((o) => o.label) ?? null

describe('cursorContext', () => {
  it('a key place: the object, the keys it has above and below', () => {
    const { text, pos } = at('a: 1\nb:\n  c: 2\n  |\n  d: 3\ne: 4\n')
    const c = cursorContext(text, pos)!
    expect(c.kind).toBe('key')
    expect(c.path).toEqual(['b'])
    expect([...c.siblings]).toEqual(['c', 'd'])
  })

  it('list items counted, the compact form (`key:` then `- ` at its indent), a value place', () => {
    let c = cursorContext(...Object.values(at('rules:\n- type: a\n- type: b\n  in|')) as [string, number])!
    expect(c).toMatchObject({ kind: 'key', path: ['rules', 1], prefix: 'in' })
    c = cursorContext(...Object.values(at('x:\n  rules:\n    - a: 1\n    - b: |')) as [string, number])!
    expect(c).toMatchObject({ kind: 'value', path: ['x', 'rules', 1, 'b'], prefix: '' })
    c = cursorContext(...Object.values(at('rules:\n  - |')) as [string, number])!
    expect(c).toMatchObject({ kind: 'key', path: ['rules', 0], item: true })
  })

  it('nothing in a comment, a block scalar, a flow collection, or right after the colon', () => {
    const none = (m: string) => cursorContext(...(Object.values(at(m)) as [string, number]))
    expect(none('a: 1 # no|')).toBeNull()
    expect(none('note: |\n  some te|')).toBeNull()
    expect(none('tags: [x, |')).toBeNull()
    expect(none('name:|')).toBeNull()
    // After a block scalar, keys again
    expect(none('note: |\n  text\n|')).toMatchObject({ kind: 'key', path: [] })
  })
})

describe('keys', () => {
  it('the properties not there yet, the required first, with title and help', async () => {
    const r = await complete('name: a\n|')
    expect(labels(r)).not.toContain('name')
    expect(labels(r)).toEqual(expect.arrayContaining(['rules', 'level', 'enabled', 'channel', 'tags', 'meta']))
    const rules = r!.options.find((o) => o.label === 'rules')!
    expect(rules.boost).toBeGreaterThan(0)
    expect(r!.options.find((o) => o.label === 'level')!.boost).toBe(0)
    const name = (await complete('|'))!.options.find((o) => o.label === 'name')!
    expect(name.detail).toBe('Name')
    expect(name.info).toBe('What it is called')
  })

  it('in a list item, the keys of the variant its discriminator names', async () => {
    expect(labels(await complete('rules:\n  - type: legacy_fusion\n    |'))).toEqual(['into', 'keep'])
    expect(labels(await complete('rules:\n  - type: view\n    |'))).toEqual(['handler'])
    // The same in an item after others, with invalid text elsewhere: the last valid value
    const last = { rules: [{ type: 'view' }, { type: 'legacy_fusion' }] }
    expect(labels(await complete('rules:\n  - type: view\n  - type: legacy_fusion\n    |\nbad: [', { last }))).toEqual(['into', 'keep'])
  })

  it('opens by itself on a typed word only; nothing outside the schema, nor without one', async () => {
    expect(await complete('|', { explicit: false })).toBeNull()
    expect(labels(await complete('le|', { explicit: false }))).toContain('level')
    expect(await complete('other:\n  |')).toBeNull()
    expect(await complete('meta:\n  owner: x\n  |')).toBeNull()
    expect(await complete('|', { schema: undefined })).toBeNull()
  })
})

describe('values', () => {
  it('the enum with its labels, the variants of a discriminator, booleans', async () => {
    const level = await complete('level: |')
    expect(labels(level)).toEqual(['debug', 'info', 'warn'])
    expect(level!.options.map((o) => o.displayLabel)).toEqual(['Debug', 'Info', 'Warn'])
    expect(labels(await complete('rules:\n  - type: |'))).toEqual(['legacy_fusion', 'view'])
    expect(labels(await complete('enabled: |'))).toEqual(['true', 'false'])
    expect(labels(await complete('rules:\n  - type: view\n    handler: |'))).toEqual(['a', 'b'])
  })

  it('a list item of scalars', async () => {
    expect(labels(await complete('tags:\n  - |'))).toEqual(['x', 'y'])
  })

  it('opens by itself after `: `, or on a typed word', async () => {
    expect(labels(await complete('level: |', { explicit: false }))).toEqual(['debug', 'info', 'warn'])
    expect(labels(await complete('level: in|', { explicit: false }))).toEqual(['debug', 'info', 'warn'])
    expect(await complete('name: |', { explicit: true })).toBeNull()
  })

  it('the schema suggestions, then the host source, with the path, the prefix and the document', async () => {
    const suggest = vi.fn(async () => ['product.view', 'product.match'])
    const r = await complete('name: a\nchannel: pro|', { suggest })
    expect(labels(r)).toEqual(['product.match', 'product.view'])
    expect(suggest).toHaveBeenCalledWith('channels', { path: ['channel'], prefix: 'pro', document: { name: 'a' } })
    // Asked again as one types
    expect(r!.validFor).toBeUndefined()
  })

  it('a failing source: the schema list, the error to onError', async () => {
    const onError = vi.fn()
    const { text, pos } = at('channel: |')
    const source = yamlCompletion({ schema: () => SCHEMA, value: () => undefined, suggest: () => async () => { throw new Error('down') }, onError })
    const r = await source(new CompletionContext(EditorState.create({ doc: text }), pos, true))
    expect(labels(r)).toEqual(['product.match'])
    expect(onError).toHaveBeenCalled()
  })
})

/** A table: keys from a closed list (propertyNames), any of them a string. */
const TABLE: JsonSchema = {
  type: 'object',
  properties: { chronopost: { type: 'string' }, dpd: { type: 'string' } },
  additionalProperties: { type: 'string', enum: ['A', 'B'] },
  propertyNames: { enum: ['ahg', 'autre', 'calberson', 'cchezvous', 'chronopost', 'dpd', 'ups'] },
}

describe('keys from propertyNames', () => {
  it('offers the properties and the propertyNames enum still absent, the prefix filters', async () => {
    expect(labels(await complete('dpd: x\n|', { schema: TABLE }))).toEqual(['chronopost', 'ahg', 'autre', 'calberson', 'cchezvous', 'ups'])
    // While typing (not explicit): the list opens on a prefix; CodeMirror filters by it
    const typed = await complete('dpd: x\nca|', { schema: TABLE, explicit: false })
    expect(typed!.from).toBe(7)
    expect(labels(typed)).toContain('calberson')
    // A key from the list: its value from additionalProperties
    expect(labels(await complete('ups: |', { schema: TABLE }))).toEqual(['A', 'B'])
  })

  it('in a nested table, without properties', async () => {
    const schema: JsonSchema = { type: 'object', properties: { carrier: { type: 'object', additionalProperties: { type: 'string' }, propertyNames: { enum: ['dpd', 'ups'] } } } }
    expect(labels(await complete('carrier:\n  ups: x\n  |', { schema }))).toEqual(['dpd'])
  })
})

describe('in the editor', () => {
  let editor: YamlEditor | null = null
  afterEach(() => {
    editor?.destroy()
    editor = null
    document.body.replaceChildren()
  })
  function mount(props: YamlEditorProps = {}) {
    const target = document.createElement('div')
    document.body.appendChild(target)
    editor = createYamlEditor({ target, props: { content: 'name: a\n', schema: SCHEMA, mode: 'text', ...props } })
    const cm = EditorView.findFromDOM(target.querySelector('.vye-text .cm-editor') as HTMLElement)!
    return { target, editor, cm }
  }
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  /** Until the list is open (the source is asynchronous), at most a second. */
  const opened = async (cm: EditorView) => {
    for (let i = 0; i < 50 && !currentCompletions(cm.state).length; i++) await wait(20)
  }
  const apply = (cm: EditorView, option: Completion, from: number) => (option.apply as (v: EditorView, c: Completion, f: number, t: number) => void)(cm, option, from, cm.state.selection.main.head)

  it('Ctrl+Space lists the keys; a pick writes the key and opens the lines it needs', async () => {
    const { cm, editor } = mount()
    cm.dispatch({ selection: { anchor: cm.state.doc.length } })
    startCompletion(cm)
    await opened(cm)
    expect(completionStatus(cm.state)).toBe('active')
    const options = currentCompletions(cm.state)
    expect(options.map((o) => o.label)).toContain('rules')
    const end = cm.state.doc.length
    apply(cm, options.find((o) => o.label === 'rules')!, end)
    expect(editor.get()).toBe('name: a\nrules:\n  - ')
    cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: 'name: a\n' }, selection: { anchor: 8 } })
    apply(cm, options.find((o) => o.label === 'meta')!, 8)
    expect(editor.get()).toBe('name: a\nmeta:\n  ')
    cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: 'name: a\n' }, selection: { anchor: 8 } })
    apply(cm, options.find((o) => o.label === 'level')!, 8)
    expect(editor.get()).toBe('name: a\nlevel: ')
    // Its values open right away
    await opened(cm)
    const values = currentCompletions(cm.state)
    expect(values.map((o) => o.label)).toEqual(['debug', 'info', 'warn'])
  })

  it('completion: false turns it off; no schema, none', async () => {
    const { cm, editor } = mount({ completion: false })
    cm.dispatch({ selection: { anchor: cm.state.doc.length } })
    startCompletion(cm)
    await wait(150)
    expect(completionStatus(cm.state)).toBeNull()
    editor.updateProps({ completion: true })
    startCompletion(cm)
    await opened(cm)
    expect(completionStatus(cm.state)).toBe('active')
  })

  it('the line being typed holds its syntax error: until the cursor leaves the line, or 2 s without typing', () => {
    vi.useFakeTimers()
    try {
      const { cm, target, editor } = mount({ content: 'dpd: x\n', schema: TABLE })
      const errors = () => {
        let n = 0
        forEachDiagnostic(cm.state, (d) => void (d.severity === 'error' && n++))
        return n
      }
      const bar = () => target.querySelector('.vye-status')!.textContent
      const type = (insert: string) => cm.dispatch({ changes: { from: cm.state.doc.length, insert }, selection: { anchor: cm.state.doc.length + insert.length } })
      type('c')
      type('a')
      // The text does not parse, the host knows; the view waits
      expect(editor.status().syntaxErrors.length).toBeGreaterThan(0)
      expect(errors()).toBe(0)
      expect(bar()).toBe('')
      vi.advanceTimersByTime(1500)
      type('l')
      vi.advanceTimersByTime(1500)
      expect(errors()).toBe(0)
      // A pause: shown
      vi.advanceTimersByTime(600)
      expect(errors()).toBe(1)
      expect(bar()).toContain('syntax error')
      // Finished on the same line: nothing more; a name outside the list is a schema error on the key
      type('berson: A')
      expect(errors()).toBe(0)
      cm.dispatch({ changes: { from: 7, to: 16, insert: 'cal' } })
      expect(editor.status().syntaxErrors).toEqual([])
      expect(editor.status().problems.map((p) => p.message)).toEqual(['"cal" is not an allowed name here'])
      cm.dispatch({ changes: { from: 7, to: 10, insert: 'calberson' } })
      // Typing again on a line that broke: held again; leaving the line shows it
      type('\nfoo')
      expect(errors()).toBe(0)
      cm.dispatch({ selection: { anchor: 0 } })
      expect(errors()).toBe(1)
      expect(bar()).toContain('syntax error')
    } finally {
      vi.useRealTimers()
    }
  })

  it('a text already broken elsewhere: errors are shown while typing', () => {
    const { cm } = mount({ content: 'a: [\nb: 1\n', schema: TABLE })
    cm.dispatch({ changes: { from: cm.state.doc.length, insert: 'c' }, selection: { anchor: cm.state.doc.length + 1 } })
    let n = 0
    forEachDiagnostic(cm.state, (d) => void (d.severity === 'error' && n++))
    expect(n).toBeGreaterThan(0)
  })
})
