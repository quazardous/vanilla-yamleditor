import { describe, it, expect, afterEach, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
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
})
