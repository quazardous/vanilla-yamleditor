import { describe, it, expect, vi, afterEach } from 'vitest'
import { EditorView } from '@codemirror/view'
import { undo } from '@codemirror/commands'
import { createYamlEditor, type YamlDecoration, type YamlEditor, type YamlEditorProps } from '../src/index'
import { decorationField } from '../src/text-mode'

const CONTENT = `# conf
api:
  url: https://example.test
  password: hunter2
list:
  - a
  - b
`

let editor: YamlEditor | null = null
afterEach(() => {
  editor?.destroy()
  editor = null
  document.body.replaceChildren()
})

function mount(props: YamlEditorProps = {}) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  editor = createYamlEditor({ target, props: { content: CONTENT, ...props } })
  return { target, editor }
}

const decos = (target: HTMLElement, path: string) => [...target.querySelectorAll<HTMLElement>(`[data-path="${path}"] > .vye-entry-head [data-role="decoration"]`)]
const cmOf = (target: HTMLElement) => EditorView.findFromDOM(target.querySelector('.vye-text .cm-editor') as HTMLElement)!
/** The text view's decorations: line number → their tooltips. */
function lines(target: HTMLElement): Record<number, string[]> {
  const cm = cmOf(target)
  const out: Record<number, string[]> = {}
  cm.state.field(decorationField).between(0, cm.state.doc.length, (from, _to, marker) => {
    out[cm.state.doc.lineAt(from).number] = (marker as unknown as { decorations: YamlDecoration[] }).decorations.map((d) => d.tooltip ?? '')
  })
  return out
}

const PR: YamlDecoration = { path: ['api', 'password'], icon: 'pi pi-github', severity: 'info', tooltip: 'PR en cours (1)' }

describe('decorations in the tree and the form', () => {
  it('an icon after the key, its tooltip, its severity class; the form too', () => {
    const { target, editor } = mount({ mode: 'tree', decorations: [PR] })
    let d = decos(target, 'api.password')
    expect(d).toHaveLength(1)
    expect(d[0].title).toBe('PR en cours (1)')
    expect(d[0].className).toContain('vye-deco-info')
    expect(d[0].querySelector('i')?.className).toBe('vye-deco-icon pi pi-github')
    // After the key
    expect(d[0].closest('.vye-decos')?.previousElementSibling?.className).toBe('vye-colon')
    editor.setMode('form')
    d = decos(target, 'api.password')
    expect(d).toHaveLength(1)
    expect(d[0].closest('.vye-decos')?.previousElementSibling?.classList.contains('vye-key')).toBe(true)
  })

  it('a click calls onClick with the path, and opens nothing', () => {
    const onClick = vi.fn()
    const { target } = mount({ mode: 'tree', decorations: [{ path: ['api'], text: 'PR', severity: 'warn', onClick }] })
    const row = target.querySelector('[data-path="api"]')!
    const open = row.getAttribute('aria-expanded')
    const [d] = decos(target, 'api')
    expect(d.tagName).toBe('BUTTON')
    expect(d.textContent).toBe('PR')
    d.click()
    expect(onClick).toHaveBeenCalledWith(['api'])
    expect(target.querySelector('[data-path="api"]')!.getAttribute('aria-expanded')).toBe(open)
  })

  it('several on one path, an element from the host, a missing path skipped', () => {
    const own = () => Object.assign(document.createElement('b'), { textContent: '!' })
    const { target } = mount({
      mode: 'tree',
      decorations: [PR, { path: ['api', 'password'], icon: own, severity: 'danger' }, { path: ['nope', 'x'], text: 'x' }, { path: ['list', 1], text: '•' }],
    })
    const d = decos(target, 'api.password')
    expect(d).toHaveLength(2)
    expect(d[1].querySelector('b')?.textContent).toBe('!')
    expect(d[1].tagName).toBe('SPAN')
    expect(decos(target, 'list[1]')).toHaveLength(1)
    expect(target.querySelectorAll('.vye-tree [data-role="decoration"]')).toHaveLength(3)
  })

  it('updateProps replaces them, without onChange or a change of the text', () => {
    const onChange = vi.fn()
    const { target, editor } = mount({ mode: 'tree', decorations: [PR], onChange })
    editor.updateProps({ decorations: [{ path: ['api', 'url'], text: '●' }] })
    expect(decos(target, 'api.password')).toHaveLength(0)
    expect(decos(target, 'api.url')).toHaveLength(1)
    editor.updateProps({ decorations: [] })
    expect(target.querySelectorAll('.vye-tree [data-role="decoration"]')).toHaveLength(0)
    expect(onChange).not.toHaveBeenCalled()
    expect(editor.get()).toBe(CONTENT)
  })
})

describe('decorations in the text view', () => {
  it('in the gutter, on the key line; several paths on their lines', () => {
    const { target } = mount({ mode: 'text', decorations: [PR, { path: ['list', 1], tooltip: 'item' }, { path: ['missing'], tooltip: 'no' }] })
    expect(lines(target)).toEqual({ 4: ['PR en cours (1)'], 7: ['item'] })
    const shown = target.querySelectorAll('.vye-deco-gutter [data-role="decoration"]')
    expect(shown).toHaveLength(2)
  })

  it('follows the key when the text changes above it, and is recomputed from the path', () => {
    const { target, editor } = mount({ mode: 'text', decorations: [PR] })
    const cm = cmOf(target)
    cm.dispatch({ changes: { from: 0, insert: 'top: 1\n\n' } })
    expect(lines(target)).toEqual({ 6: ['PR en cours (1)'] })
    expect(editor.get().split('\n')[5]).toBe('  password: hunter2')
    // The key moved by the text: the line comes from the path
    const text = editor.get()
    const at = text.indexOf('  password')
    const line = text.slice(at, text.indexOf('\n', at) + 1)
    cm.dispatch({ changes: [{ from: at, to: at + line.length }, { from: text.indexOf('api:\n') + 5, insert: line }] })
    expect(editor.get()).toContain('api:\n  password: hunter2\n  url:')
    expect(lines(target)).toEqual({ 5: ['PR en cours (1)'] })
  })

  it('stays while the text does not parse; gone with its key', () => {
    const { target, editor } = mount({ mode: 'text', decorations: [PR] })
    const cm = cmOf(target)
    cm.dispatch({ changes: { from: 0, insert: 'bad: [\n' } })
    expect(editor.status().syntaxErrors.length).toBeGreaterThan(0)
    expect(lines(target)).toEqual({ 5: ['PR en cours (1)'] })
    cm.dispatch({ changes: { from: 0, to: 7 } })
    const text = editor.get()
    const at = text.indexOf('  password')
    cm.dispatch({ changes: { from: at, to: text.indexOf('\n', at) + 1 } })
    expect(lines(target)).toEqual({})
  })

  it('a click calls onClick; nothing enters the text, the undo or onChange', () => {
    const onClick = vi.fn()
    const onChange = vi.fn()
    const { target, editor } = mount({ mode: 'text', onChange })
    editor.updateProps({ decorations: [{ ...PR, onClick }] })
    const d = target.querySelector<HTMLElement>('.vye-deco-gutter [data-role="decoration"]')!
    d.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    d.click()
    expect(onClick).toHaveBeenCalledWith(['api', 'password'])
    expect(onChange).not.toHaveBeenCalled()
    const cm = cmOf(target)
    expect(undo(cm)).toBe(false)
    expect(editor.get()).toBe(CONTENT)
  })

  it('two paths on one line share its gutter cell', () => {
    const { target } = mount({ mode: 'text', content: 'a: {b: 1, c: 2}\n', decorations: [{ path: ['a', 'b'], tooltip: 'b' }, { path: ['a', 'c'], tooltip: 'c' }] })
    expect(lines(target)).toEqual({ 1: ['b', 'c'] })
  })
})
