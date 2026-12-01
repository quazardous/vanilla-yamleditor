import { describe, it, expect, afterEach } from 'vitest'
import { createYamlEditor, type JsonSchema, type YamlEditor, type YamlEditorProps } from '../src/index'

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
  it('offers its values in a datalist, once each; examples stays the placeholder', () => {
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

  it('nothing without x-suggestions: examples alone is only a placeholder', () => {
    const { target } = mount()
    expect(input(target, 'note').hasAttribute('list')).toBe(false)
    // Nor on a textarea
    expect(input(target, 'long').hasAttribute('list')).toBe(false)
  })

  it('one datalist per field, dropped on redraw', () => {
    const { target, editor } = mount()
    expect(target.querySelectorAll('datalist')).toHaveLength(2)
    editor.update('channel: x\nport: 1\n')
    expect(target.querySelectorAll('datalist')).toHaveLength(2)
    expect(document.getElementById(input(target, 'channel').getAttribute('list')!)).not.toBeNull()
  })
})
