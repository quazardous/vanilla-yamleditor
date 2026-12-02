import { describe, it, expect, afterEach, vi } from 'vitest'
import { createYamlEditor, mergeSuggestions, schemaSuggestions, type JsonSchema, type YamlEditor, type YamlEditorProps } from '../src/index'

const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    channel: {
      type: 'string',
      description: 'the channel, or a prefix (supplier.*)',
      examples: ['market.amazon'],
      'x-suggestions': ['market.amazon', 'supplier.price', 'supplier.*', 'supplier.price', 7],
    },
    port: { type: 'integer', 'x-suggestions': [80, 443] },
    note: { type: 'string', examples: ['a note'] },
    long: { type: 'string', format: 'textarea', 'x-suggestions': ['x'] },
  },
}

let editor: YamlEditor | null = null
afterEach(() => {
  editor?.destroy()
  editor = null
  document.body.replaceChildren()
})

function mount(props: YamlEditorProps = {}) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  editor = createYamlEditor({ target, props: { content: 'channel: market.amazon\nport: 80\nnote: hi\nlong: text\n', schema: SCHEMA, ...props } })
  return { target, editor }
}

const input = (target: HTMLElement, path: string) => target.querySelector<HTMLInputElement>(`[data-path="${path}"] [data-role="value"]`)!
const options = (target: HTMLElement, field: HTMLElement) =>
  [...target.querySelectorAll<HTMLOptionElement>(`datalist#${field.getAttribute('list')} option`)].map((o) => o.value)

describe('x-suggestions', () => {
  it('offers its values in a datalist, once each; examples, then, only the placeholder', () => {
    const { target } = mount()
    const channel = input(target, 'channel')
    expect(channel.getAttribute('list')).toBeTruthy()
    expect(options(target, channel)).toEqual(['market.amazon', 'supplier.price', 'supplier.*', '7'])
    expect(channel.placeholder).toBe('market.amazon')
  })

  it('keeps the input free', () => {
    const { target, editor } = mount()
    const channel = input(target, 'channel')
    channel.value = 'logistics.dhl'
    channel.dispatchEvent(new Event('change'))
    expect(editor.get()).toContain('channel: logistics.dhl')
  })

  it('works on numbers, in the tree too', () => {
    const { target } = mount({ mode: 'tree' })
    expect(options(target, input(target, 'port'))).toEqual(['80', '443'])
  })

  it('without x-suggestions, examples is offered (and stays the placeholder)', () => {
    const { target } = mount()
    expect(options(target, input(target, 'note'))).toEqual(['a note'])
    expect(input(target, 'note').placeholder).toBe('a note')
    // Nor on a textarea
    expect(input(target, 'long').hasAttribute('list')).toBe(false)
  })

  it('one datalist per field, dropped on redraw', () => {
    const { target, editor } = mount()
    expect(target.querySelectorAll('datalist')).toHaveLength(3)
    editor.update('channel: x\nport: 1\n')
    expect(target.querySelectorAll('datalist')).toHaveLength(2)
    expect(document.getElementById(input(target, 'channel').getAttribute('list')!)).not.toBeNull()
  })
})

describe('x-suggest: sources of the host', () => {
  const DYN: JsonSchema = {
    type: 'object',
    properties: {
      channel: { type: 'string', 'x-suggest': 'channels', 'x-suggestions': ['market.amazon'] },
      kind: { type: 'string', 'x-suggest': 'kinds', examples: ['legacy_fusion'] },
      plain: { type: 'string', 'x-suggest': 'none' },
    },
  }
  const CONTENT = 'channel: market\nkind: k\nplain: p\n'
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const labels = (target: HTMLElement, field: HTMLElement) =>
    [...target.querySelectorAll<HTMLOptionElement>(`datalist#${field.getAttribute('list')} option`)].map((o) => o.label)

  it('asks on focus with the path, the prefix and the whole document; merged after the schema list, once each', async () => {
    const suggest = vi.fn(async (source: string) => (source === 'channels' ? ['market.amazon', { value: 'product.match', label: 'Product match', description: 'from LegacyLog' }, 7] : []))
    const { target } = mount({ content: CONTENT, schema: DYN, suggest })
    const channel = input(target, 'channel')
    channel.dispatchEvent(new Event('focus'))
    await wait(0)
    expect(suggest).toHaveBeenCalledWith('channels', { path: ['channel'], prefix: 'market', document: { channel: 'market', kind: 'k', plain: 'p' } })
    expect(options(target, channel)).toEqual(['market.amazon', 'product.match', '7'])
    expect(labels(target, channel)[1]).toBe('Product match')
  })

  it('examples first when x-suggestions is absent; a field with only x-suggest still gets a list', async () => {
    const suggest = vi.fn(async (source: string) => (source === 'kinds' ? ['view_handler'] : ['x']))
    const { target } = mount({ content: CONTENT, schema: DYN, suggest })
    const kind = input(target, 'kind')
    expect(options(target, kind)).toEqual(['legacy_fusion'])
    kind.dispatchEvent(new Event('focus'))
    await wait(0)
    expect(options(target, kind)).toEqual(['legacy_fusion', 'view_handler'])
    const plain = input(target, 'plain')
    expect(plain.getAttribute('list')).toBeTruthy()
    plain.dispatchEvent(new Event('focus'))
    await wait(0)
    expect(options(target, plain)).toEqual(['x'])
  })

  it('as one types, after a pause; a late answer is dropped, the last one counts', async () => {
    const answers: Record<string, number> = { a: 80, x: 80 }
    const suggest = vi.fn(async (_source: string, { prefix }: { prefix: string }) => {
      await wait(answers[prefix] ?? 0)
      return [`${prefix}-1`]
    })
    const { target } = mount({ content: CONTENT, schema: DYN, suggest })
    const channel = input(target, 'channel')
    channel.value = 'a'
    channel.dispatchEvent(new Event('input'))
    channel.value = 'ab'
    channel.dispatchEvent(new Event('input'))
    await wait(250)
    // Debounced: one question, the last prefix
    expect(suggest).toHaveBeenCalledTimes(1)
    expect(options(target, channel)).toEqual(['market.amazon', 'ab-1'])
    // A slow answer overtaken by a newer question does not count
    channel.value = 'x'
    channel.dispatchEvent(new Event('input'))
    await wait(220) // asked for 'x' (answers in 80 ms)
    channel.value = 'y'
    channel.dispatchEvent(new Event('input'))
    await wait(100) // 'x' answered meanwhile: dropped
    expect(options(target, channel)).toEqual(['market.amazon', 'ab-1'])
    await wait(200)
    expect(options(target, channel)).toEqual(['market.amazon', 'y-1'])
  })

  it('a failing source: no host suggestions, onError, typing goes on', async () => {
    const onError = vi.fn()
    const { target, editor } = mount({ content: CONTENT, schema: DYN, onError, suggest: async () => { throw new Error('down') } })
    const channel = input(target, 'channel')
    channel.dispatchEvent(new Event('focus'))
    await wait(0)
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'down' }))
    expect(options(target, channel)).toEqual(['market.amazon'])
    channel.value = 'free'
    channel.dispatchEvent(new Event('change'))
    expect(editor.get()).toContain('channel: free')
  })

  it('without the suggest prop, x-suggest alone offers nothing', () => {
    const { target } = mount({ content: CONTENT, schema: DYN })
    expect(input(target, 'plain').hasAttribute('list')).toBe(false)
  })
})

describe('mergeSuggestions', () => {
  it('x-suggestions else examples, then the host; once each as text, the first kept; no objects', () => {
    expect(schemaSuggestions({ 'x-suggestions': ['a'], examples: ['b'] })).toEqual(['a'])
    expect(schemaSuggestions({ examples: ['b'] })).toEqual(['b'])
    expect(schemaSuggestions({ 'x-suggestions': [], examples: ['b'] })).toEqual([])
    const merged = mergeSuggestions(['a', 1, null, { x: 1 }], [{ value: 'a', label: 'A' }, { value: '1' }, true, { value: { o: 1 } }])
    expect(merged.map((i) => i.text)).toEqual(['a', '1', 'true'])
    expect(merged[0].label).toBeUndefined()
  })
})
