import { describe, it, expect, vi, afterEach } from 'vitest'
import { createYamlEditor, isSecret, maskSecrets as maskFromMain, resolveSecretMask, secretMasks, secretPaths, type JsonSchema, type YamlEditor, type YamlEditorProps } from '../src/index'
import { createYamlDiff, diffYaml, maskSecrets, type YamlDiff } from '../src/diff'

const CONTENT = `# the api
api:
  url: https://example.test
  token: «secret»   # set by the server
  client_secret: s3cr3t-old
`

const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    api: {
      type: 'object',
      properties: {
        url: { type: 'string', title: 'URL' },
        token: { type: 'string', format: 'password', title: 'Token', 'x-placeholder': 'set on 2026-11-20; unchanged if empty' },
        client_secret: { type: 'string', writeOnly: true, description: 'The client secret' },
      },
    },
  },
}

let editor: YamlEditor | null = null
let diff: YamlDiff | null = null
afterEach(() => {
  editor?.destroy()
  diff?.destroy()
  editor = diff = null
  document.body.replaceChildren()
  vi.useRealTimers()
})

function mount(props: YamlEditorProps = {}) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  editor = createYamlEditor({ target, props: { content: CONTENT, schema: SCHEMA, ...props } })
  return { target, editor }
}

const field = (target: HTMLElement, path: string) => target.querySelector<HTMLInputElement>(`[data-path="${path}"] [data-role="value"]`)!
const toggle = (target: HTMLElement, path: string) => target.querySelector<HTMLButtonElement>(`[data-path="${path}"] [data-role="secret-toggle"]`)
function change(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input'))
  input.dispatchEvent(new Event('change'))
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('isSecret / secretPaths', () => {
  it('marks format: password and writeOnly', () => {
    expect(isSecret({ type: 'string', format: 'password' })).toBe(true)
    expect(isSecret({ type: 'string', writeOnly: true })).toBe(true)
    expect(isSecret({ type: 'string', format: 'textarea' })).toBe(false)
    expect(isSecret(undefined)).toBe(false)
  })

  it('lists the secret paths of a value', () => {
    expect(secretPaths(SCHEMA, { api: { url: 'u', token: 't', client_secret: 'c' } })).toEqual([
      ['api', 'token'],
      ['api', 'client_secret'],
    ])
    expect(secretPaths(undefined, { a: 1 })).toEqual([])
  })
})

describe('secret masks', () => {
  it('full: the same dots for any value, nothing for an empty one', () => {
    expect(secretMasks.full('x')).toBe('••••••••')
    expect(secretMasks.full('a much longer secret')).toBe('••••••••')
    expect(secretMasks.full('')).toBeNull()
    expect(secretMasks.full(null)).toBeNull()
  })

  it('api: a letters-only prefix, never most of the value', () => {
    expect(secretMasks.api('foo-a1b2c3d4')).toBe('foo-••••••••')
    expect(secretMasks.api('sk_live_9f8e7d6c5b4a')).toBe('sk_live_••••••••')
    expect(secretMasks.api('a1b2c3d4')).toBe('••••••••')
    expect(secretMasks.api('abc-de')).toBe('••••••••')
    expect(secretMasks.api('')).toBeNull()
  })

  it('by path: the exact path first, then the fewest wildcards, else full', () => {
    const option = { 'stores.*.password': 'none', 'stores.paris.password': 'api', 'keys[*]': 'api' } as const
    expect(resolveSecretMask(option, ['stores', 'paris', 'password'])).toBe(secretMasks.api)
    expect(resolveSecretMask(option, ['stores', 'lyon', 'password'])).toBe(secretMasks.none)
    expect(resolveSecretMask(option, ['keys', 3])).toBe(secretMasks.api)
    expect(resolveSecretMask(option, ['other'])).toBe(secretMasks.full)
    expect(resolveSecretMask(undefined, ['x'])).toBe(secretMasks.full)
    expect(resolveSecretMask('api', ['x'])).toBe(secretMasks.api)
  })
})

const shown = (target: HTMLElement, path: string) => target.querySelector<HTMLElement>(`[data-path="${path}"] [data-role="secret-shown"]`)
const role = (target: HTMLElement, path: string, r: string) => target.querySelector<HTMLButtonElement>(`[data-path="${path}"] [data-role="${r}"]`)
const state = (target: HTMLElement, path: string) => target.querySelector(`[data-path="${path}"] [data-secret]`)!.getAttribute('data-secret')

describe('a secret field', () => {
  it('set: a line with the lock, the mask and its state, never the value, nor an input', () => {
    const { target } = mount()
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 ••••••••')
    expect(role(target, 'api.token', 'secret-state')!.textContent).toBe('set')
    expect(state(target, 'api.token')).toBe('set')
    expect(target.querySelector('[data-path="api.token"] input')).toBeNull()
    // The form's help keeps the x-placeholder
    expect(target.querySelector('[data-path="api.token"] .vye-hint')!.textContent).toContain('set on 2026-11-20; unchanged if empty')
    expect(shown(target, 'api.client_secret')!.textContent).toBe('🔒 ••••••••')
    expect(target.querySelector('.vye-tree')!.innerHTML).not.toContain('s3cr3t-old')
    // An ordinary field stays in clear
    expect(field(target, 'api.url').type).toBe('text')
  })

  it('empty: a masked input that starts empty, with its help, the default one when the schema gives none', () => {
    const schema: JsonSchema = { type: 'object', properties: { pw: { type: 'string', format: 'password' }, key: { type: 'string', writeOnly: true, 'x-placeholder': 'not set yet' } } }
    const { target } = mount({ schema, content: 'pw:\nkey: ""\n' })
    expect(field(target, 'pw').type).toBe('password')
    expect(field(target, 'pw').getAttribute('autocomplete')).toBe('new-password')
    expect(field(target, 'pw').placeholder).toBe('Unchanged if left empty')
    expect(field(target, 'key').placeholder).toBe('not set yet')
    expect(state(target, 'pw')).toBe('empty')
    expect(role(target, 'pw', 'secret-replace')).toBeNull()
  })

  it('takes the host mask: an API key shows its prefix, never the rest', () => {
    const secretMask = (value: unknown) => {
      if (typeof value !== 'string' || !value) return null
      const prefix = /^[a-z]+-/.exec(value)?.[0] ?? ''
      return `${prefix}••••••••`
    }
    const { target } = mount({ content: 'api:\n  token: foo-a1b2c3d4\n  client_secret: plain\n', secretMask })
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 foo-••••••••')
    expect(shown(target, 'api.client_secret')!.textContent).toBe('🔒 ••••••••')
    expect(target.querySelector('.vye-tree')!.innerHTML).not.toContain('a1b2c3d4')
  })

  it('takes a built-in mask by name, or masks by path', () => {
    const content = 'api:\n  url: u\n  token: foo-a1b2c3d4\n  client_secret: sk_live_9f8e7d6c5b4a\n'
    let { target } = mount({ content, secretMask: 'api' })
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 foo-••••••••')
    expect(shown(target, 'api.client_secret')!.textContent).toBe('🔒 sk_live_••••••••')
    editor!.destroy()
    ;({ target } = mount({ content, secretMask: { 'api.token': 'api', 'api.*': 'none' } }))
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 foo-••••••••')
    // 'none': the lock alone, still set
    expect(shown(target, 'api.client_secret')!.textContent).toBe('🔒')
    expect(state(target, 'api.client_secret')).toBe('set')
    editor!.destroy()
    ;({ target } = mount({ content, secretMask: { 'other.path': 'api' } }))
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 ••••••••')
    expect(target.querySelector('.vye-tree')!.innerHTML).not.toMatch(/a1b2c3d4|9f8e7d6c5b4a/)
  })

  it('a host mask that throws falls back to the dots', () => {
    const { target } = mount({
      secretMask: () => {
        throw new Error('x')
      },
    })
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 ••••••••')
  })

  it('Replace opens an empty masked input; left empty, the document does not change', () => {
    const onChange = vi.fn()
    const { target, editor } = mount({ onChange })
    role(target, 'api.token', 'secret-replace')!.click()
    const input = field(target, 'api.token')
    expect(input.type).toBe('password')
    expect(input.value).toBe('')
    expect(input.placeholder).toBe('New value (unchanged if empty)')
    expect(state(target, 'api.token')).toBe('replacing')
    expect(role(target, 'api.token', 'secret-note')!.hidden).toBe(true)
    change(input, '')
    expect(onChange).not.toHaveBeenCalled()
    expect(editor.get()).toBe(CONTENT)
    // Cancel: the line again
    role(target, 'api.token', 'secret-cancel')!.click()
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 ••••••••')
  })

  it('typed, sets the new value, says it will replace the secret, and Cancel puts the old one back', () => {
    const onChange = vi.fn()
    const { target, editor } = mount({ onChange })
    role(target, 'api.token', 'secret-replace')!.click()
    change(field(target, 'api.token'), 'n3w-t0ken')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(editor.get()).toContain('  token: n3w-t0ken   # set by the server\n')
    // Redrawn: still the input, with what was typed, masked
    const token = field(target, 'api.token')
    expect(token.type).toBe('password')
    expect(token.value).toBe('n3w-t0ken')
    expect(role(target, 'api.token', 'secret-note')!.hidden).toBe(false)
    expect(role(target, 'api.token', 'secret-note')!.textContent).toBe('Will replace the current secret')
    // Shown in clear on demand: what the user typed
    toggle(target, 'api.token')!.click()
    expect(field(target, 'api.token').type).toBe('text')
    role(target, 'api.token', 'secret-cancel')!.click()
    expect(editor.get()).toBe(CONTENT)
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 ••••••••')
  })

  it('in the tree too, the help as the tooltip', () => {
    const { target } = mount({ mode: 'tree' })
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 ••••••••')
    expect(target.querySelector<HTMLElement>('[data-path="api.token"] .vye-secret')!.title).toBe('set on 2026-11-20; unchanged if empty')
  })

  it('read only: the line, no Replace', () => {
    const { target } = mount({ readOnly: true })
    expect(shown(target, 'api.token')).not.toBeNull()
    expect(role(target, 'api.token', 'secret-replace')).toBeNull()
  })

  it('without canReveal, offers no way to see the value in place', () => {
    const { target } = mount()
    expect(toggle(target, 'api.token')).toBeNull()
  })

  it('with canReveal, shows the current value in place of the mask, for a while, outside the document', async () => {
    const revealSecret = vi.fn(async () => 's3cr3t-old')
    const onReveal = vi.fn()
    const onChange = vi.fn()
    const { target, editor } = mount({ canReveal: true, revealSecret, onReveal, onChange, revealTimeout: 50 })
    toggle(target, 'api.client_secret')!.click()
    await flush()
    expect(revealSecret).toHaveBeenCalledWith(['api', 'client_secret'])
    expect(onReveal).toHaveBeenCalledWith(['api', 'client_secret'])
    expect(shown(target, 'api.client_secret')!.textContent).toBe('s3cr3t-old')
    // One secret at a time: the other stays masked
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 ••••••••')
    expect(onChange).not.toHaveBeenCalled()
    expect(editor.get()).toBe(CONTENT)
    // Masked again after the timeout
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(shown(target, 'api.client_secret')!.textContent).toBe('🔒 ••••••••')
  })

  it('in the tree, a long revealed value is shown whole (no input sized to the mask)', async () => {
    const long = 'Atzr|' + 'x'.repeat(400)
    const { target } = mount({ mode: 'tree', canReveal: true, revealSecret: async () => long, secretMask: () => 'Atzr|IwEBIBqN…' })
    toggle(target, 'api.token')!.click()
    await flush()
    const el = shown(target, 'api.token')!
    expect(el.textContent).toBe(long)
    expect(el.closest('.vye-secret')!.classList.contains('vye-secret-revealed')).toBe(true)
    expect(target.querySelector('[data-path="api.token"] input')).toBeNull()
  })

  it('hides a revealed value on the next click', async () => {
    const { target } = mount({ canReveal: true, revealSecret: async () => 'v' })
    toggle(target, 'api.token')!.click()
    await flush()
    expect(shown(target, 'api.token')!.textContent).toBe('v')
    toggle(target, 'api.token')!.click()
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 ••••••••')
  })

  it('a refused reveal shows nothing and logs nothing', async () => {
    const onReveal = vi.fn()
    const { target } = mount({
      canReveal: true,
      revealSecret: async () => {
        throw new Error('403')
      },
      onReveal,
    })
    toggle(target, 'api.token')!.click()
    await flush()
    expect(shown(target, 'api.token')!.textContent).toBe('🔒 ••••••••')
    expect(onReveal).not.toHaveBeenCalled()
  })
})

const BEFORE = `api:
  url: https://a.test
  token: old-token   # rotated
  key: |
    line-one-secret
    line-two-secret
`
const AFTER = `api:
  url: https://b.test
  token: new-token   # rotated
  key: |
    line-one-secret
    line-two-secret
`

describe('secrets in the diff', () => {
  it('is in the main entry too, for a host with its own diff', () => {
    expect(maskFromMain).toBe(maskSecrets)
  })

  it('masks nothing unless asked', () => {
    expect(maskSecrets(BEFORE, AFTER)).toEqual({ original: BEFORE, modified: AFTER })
  })

  it('masks the secretPaths on both sides; a changed one says so', () => {
    const { original, modified } = maskSecrets(BEFORE, AFTER, { secretPaths: ['api.token', ['api', 'key']] })
    for (const text of [original, modified]) {
      expect(text).not.toMatch(/old-token|new-token|line-one-secret|line-two-secret/)
      expect(text).toContain('https://')
      expect(text).toContain('# rotated')
    }
    expect(original).toContain('token: ••••••')
    expect(modified).toContain('token: •••••• (changed)')
    // Unchanged: the same mask on both sides
    expect(original).toMatch(/key: ••••••\n$/)
    expect(modified).toMatch(/key: ••••••\n$/)
  })

  it('masks the schema secrets when a schema is given', () => {
    const schema: JsonSchema = { type: 'object', properties: { api: { type: 'object', properties: { token: { type: 'string', writeOnly: true } } } } }
    const { original, modified } = maskSecrets(BEFORE, AFTER, { schema })
    expect(original + modified).not.toMatch(/old-token|new-token/)
  })

  it('masks a side that does not parse line by line, block values included', () => {
    const broken = `${AFTER}bad: [\n`
    const { modified } = maskSecrets(BEFORE, broken, { secretPaths: ['api.token', 'api.key'] })
    expect(modified).not.toMatch(/new-token|line-one-secret|line-two-secret/)
    expect(modified).toContain('url: https://b.test')
  })

  it('diffYaml still lists the changed secret, the line diff compares the masked texts', () => {
    const result = diffYaml(BEFORE, AFTER, { secretPaths: ['api.token'] })
    expect(result.paths).toEqual([
      ['api', 'url'],
      ['api', 'token'],
    ])
    expect(result.changes).toBeGreaterThan(0)
  })

  it('createYamlDiff never shows a secret', () => {
    const target = document.createElement('div')
    document.body.appendChild(target)
    diff = createYamlDiff({ target, props: { original: BEFORE, modified: AFTER, secretPaths: ['api.token', 'api.key'], collapseUnchanged: false } })
    expect(target.textContent).not.toMatch(/old-token|new-token|line-one-secret/)
    expect(target.textContent).toContain('•••••• (changed)')
    diff.updateProps({ view: 'unified' })
    expect(target.textContent).not.toMatch(/old-token|new-token|line-one-secret/)
  })
})

describe('secrets in the text view', () => {
  const text = (target: HTMLElement) => target.querySelector('.vye-text .cm-content')!

  it('hides the values the host gave behind a lock and their mask', () => {
    const { target, editor } = mount({ mode: 'text', secretMask: { 'api.client_secret': 'api' } })
    editor.setMode('text')
    const masks = [...target.querySelectorAll<HTMLElement>('[data-role="secret-mask"]')]
    // s3cr3t- is not letters only: no prefix shows
    expect(masks.map((m) => m.textContent)).toEqual(['🔒 ••••••••', '🔒 ••••••••'])
    expect(text(target).textContent).not.toContain('«secret»')
    expect(text(target).textContent).not.toContain('s3cr3t-old')
    expect(text(target).textContent).toContain('https://example.test')
    expect(masks[0].title).toMatch(/secret/i)
  })

  it('shows a value typed since, flagged as a secret, and hides it again once the host gives it', () => {
    const { target, editor } = mount({ mode: 'text' })
    editor.setMode('text')
    const cm = target.querySelector<HTMLElement>('.vye-text .cm-editor')!
    // An edit from a view (the tree) counts as typed
    editor.setMode('form')
    role(target, 'api.client_secret', 'secret-replace')!.click()
    change(field(target, 'api.client_secret'), 'brand-new')
    editor.setMode('text')
    expect(cm.querySelector('.vye-secret-value')?.textContent).toBe('brand-new')
    expect(target.querySelectorAll('[data-role="secret-mask"]')).toHaveLength(1)
    // The host gives a new text (saved, reloaded): its values are hidden
    editor.updateProps({ content: CONTENT.replace('s3cr3t-old', 'saved-value') })
    expect(cm.querySelector('.vye-secret-value')).toBeNull()
    expect(target.querySelectorAll('[data-role="secret-mask"]')).toHaveLength(2)
  })
})

describe('the text view gutter', () => {
  const markers = (target: HTMLElement) => [...target.querySelectorAll<HTMLElement>('.vye-text [data-role="secret-marker"]')]
  const press = (el: HTMLElement) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))

  it('marks each secret line with a lock, the rule as its tooltip, no reveal without the host', () => {
    const { target, editor } = mount({ mode: 'text' })
    editor.setMode('text')
    const m = markers(target)
    expect(m).toHaveLength(2)
    expect(m.map((x) => x.textContent)).toEqual(['🔒', '🔒'])
    expect(m[0].title).toBe('A secret: left as is, it is kept; select it and type to replace it')
    press(m[0])
    expect(target.querySelector('[data-role="secret-revealed"]')).toBeNull()
  })

  const lines = (target: HTMLElement) => [...target.querySelectorAll('.vye-text .cm-line')].map((l) => l.textContent).join('\n')

  it('with canReveal, 👁 writes the value in the text, editable; hidden again unchanged, the text before comes back', async () => {
    const revealSecret = vi.fn(async () => 'the-real-value')
    const onReveal = vi.fn()
    const onChange = vi.fn()
    const { target, editor } = mount({ mode: 'text', canReveal: true, revealSecret, onReveal, onChange, revealTimeout: 50, labels: { secretText: 'Kept unless replaced; a removed key comes back' } })
    editor.setMode('text')
    const m = markers(target)
    expect(m.map((x) => x.textContent)).toEqual(['👁', '👁'])
    expect(m[0].title).toContain('Kept unless replaced; a removed key comes back')
    press(m[0])
    await flush()
    expect(revealSecret).toHaveBeenCalledWith(['api', 'token'])
    expect(onReveal).toHaveBeenCalledWith(['api', 'token'])
    // In the text, as text: it enters the document
    expect(editor.get()).toContain('  token: the-real-value   # set by the server\n')
    expect(lines(target)).toContain('token: the-real-value')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(markers(target)[0].dataset.state).toBe('revealed')
    // The timeout: unchanged, the text before comes back
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(editor.get()).toBe(CONTENT)
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(lines(target)).not.toContain('the-real-value')
    expect(markers(target)[0].dataset.state).toBe('revealable')
  })

  it('reveals a value the host text already holds (the host masks nothing): unmasked, editable, masked again', async () => {
    const onChange = vi.fn()
    const { target, editor } = mount({ mode: 'text', canReveal: true, revealSecret: async () => 's3cr3t-old', onChange })
    editor.setMode('text')
    expect(lines(target)).not.toContain('s3cr3t-old')
    press(markers(target)[1])
    await flush()
    // The same text: no edit, but no longer covered by the mask
    expect(editor.get()).toBe(CONTENT)
    expect(onChange).not.toHaveBeenCalled()
    expect(lines(target)).toContain('client_secret: s3cr3t-old')
    expect(markers(target)[1].dataset.state).toBe('revealed')
    press(markers(target)[1])
    await flush()
    expect(lines(target)).not.toContain('s3cr3t-old')
    expect(markers(target)[1].dataset.state).toBe('revealable')
  })

  it('a revealed value edited stays: a new value', async () => {
    const { target, editor } = mount({ mode: 'text', canReveal: true, revealSecret: async () => 'abc', revealTimeout: 50 })
    editor.setMode('text')
    press(markers(target)[0])
    await flush()
    // Typed into the revealed value
    const at = editor.get().indexOf('abc')
    const cm = (await import('@codemirror/view')).EditorView.findFromDOM(target.querySelector('.vye-text .cm-editor') as HTMLElement)!
    cm.dispatch({ changes: { from: at + 3, insert: 'd' } })
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(editor.get()).toContain('token: abcd')
  })

  it('a second click hides it; a refused reveal shows nothing and says so', async () => {
    let refuse = false
    const revealSecret = async () => {
      if (refuse) throw new Error('403')
      return 'v'
    }
    const onReveal = vi.fn()
    const { target, editor } = mount({ mode: 'text', canReveal: true, revealSecret, onReveal })
    editor.setMode('text')
    press(markers(target)[0])
    await flush()
    expect(editor.get()).toContain('token: v ')
    press(markers(target)[0])
    await flush()
    expect(editor.get()).toBe(CONTENT)
    refuse = true
    onReveal.mockClear()
    press(markers(target)[1])
    await flush()
    expect(editor.get()).toBe(CONTENT)
    expect(onReveal).not.toHaveBeenCalled()
    expect(markers(target)[1].dataset.state).toBe('failed')
  })
})

describe('the text view and the host', () => {
  const cmOf = async (target: HTMLElement) => (await import('@codemirror/view')).EditorView.findFromDOM(target.querySelector('.vye-text .cm-editor') as HTMLElement)!

  it('the host echoing the typed text (reformatted) does not make it the given value', async () => {
    const { target, editor } = mount({ mode: 'text' })
    editor.setMode('text')
    const cm = await cmOf(target)
    const from = editor.get().indexOf('s3cr3t-old')
    cm.dispatch({ changes: { from, to: from + 's3cr3t-old'.length, insert: 'typed' } })
    // The host gives back the same values, written another way (its own serializer)
    editor.updateProps({ content: editor.get().replace('url: https://example.test', 'url: "https://example.test"') })
    expect(target.querySelector('.vye-text .vye-secret-value')?.textContent).toBe('typed')
    // Undo: the value the host gave comes back, hidden again, and the host hears it
    const { undo } = await import('@codemirror/commands')
    undo(cm)
    expect(editor.get()).toContain('client_secret: s3cr3t-old')
    expect(target.querySelector('.vye-text .vye-secret-value')).toBeNull()
    expect(target.querySelectorAll('.vye-text [data-role="secret-mask"]')).toHaveLength(2)
  })

  it('a value the host changes (a save) becomes the given one', () => {
    const { target, editor } = mount({ mode: 'text' })
    editor.setMode('text')
    editor.updateProps({ content: CONTENT.replace('s3cr3t-old', '«secret»') })
    expect(target.querySelector('.vye-text .vye-secret-value')).toBeNull()
    expect(target.querySelectorAll('.vye-text [data-role="secret-mask"]')).toHaveLength(2)
  })
})
