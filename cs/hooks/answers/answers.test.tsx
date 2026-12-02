// The hand-back of an answered decision, through the engine itself: `claude plugin test cs`.

import { expect, mock, test, type TestBody } from 'claude-code/testing'

type Api = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const slashed = (path: string) => path.replace(/\\/g, '/')

/** A session whose `decision_get` answers decision 77 with the status held in `decision`. */
function workspaceOf(on: On) {
  const clock = mock.clock(on, { now: Date.parse('2026-10-06T12:00:00Z') })
  mock.store(on)

  const decision = { status: 'pending' }
  const opened: string[] = []
  const asked: string[] = []
  on('tool.list', () => ({ value: [{ name: 'mcp__castalie__decision_list', description: '', isMcp: true }] }) as never)
  on('fs.exists', ($, e) => ({ value: slashed(e.path) === 'C:/repo/.git' }))
  on('fs.read', () => {
    throw new Error('no such file')
  })
  on('fs.stat', () => {
    throw new Error('no such file')
  })
  on('mcp.call', ($, e) => {
    asked.push(e.tool)
    const body = {
      success: true,
      decision: {
        id: 77,
        url: 'https://acme.castalie.app/decisions/77',
        title: 'Which phone number goes to the partner portals?',
        status: decision.status,
        answer:
          decision.status === 'answered'
            ? { option_title: 'A relay number, always', effect: 'continue', text_md: 'Relay, but only for Northwind.' }
            : null,
      },
    }

    return { value: { content: [{ type: 'text', text: JSON.stringify(body) }] } } as never
  })
  on('command.list', () => ({ value: [{ name: 'cs:okr-panel' }] }) as never)
  on('session.cwd', () => ({ value: 'C:/repo' }))
  on('ui.open', ($, e) => {
    opened.push(e.id)

    return { value: { isPlaced: true } } as never
  })
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.attach', ($, e) => ({ clientId: e.clientId }))
  on('tool.call', () => ({ result: {}, text: '{"success":true,"decision_id":77}' }) as never)
  on('prompt.submit', ($, e) => ({ text: e.text, context: e.context }))

  return { clock, decision, opened, asked }
}

const submit = ($: Api, text: string) => $.prompt.submit({ text, wait: false } as never)
const file = ($: Api) => $.tool.call({ tool: 'mcp__castalie__decision_create', title: 'Which phone number?' } as never)

test('a decision this session filed opens no pane, and comes back with its answer at the next prompt, once settled', async ($, on) => {
  const { clock, decision, opened } = workspaceOf(on)

  await $.session.start({ cwd: 'C:/repo', surface: 'terminal', isInteractive: true })
  await clock.advance(2_000)
  await file($)
  await clock.advance(200)
  expect(opened).toHaveLength(0)

  const before = await submit($, 'où en est-on ?')
  expect(before.context ?? []).toHaveLength(0)

  decision.status = 'answered'
  const after = await submit($, "c'est tranché")
  expect(after.context?.join('\n')).toMatch(/is now answered/)
  expect(after.context?.join('\n')).toMatch(/Relay, but only for Northwind\./)
  expect(after.context?.join('\n')).toMatch(/decision-resume 77/)

  const again = await submit($, 'et ensuite ?')
  expect(again.context ?? []).toHaveLength(0)
})

test('a session the desktop app hosts binds when the desktop attaches, and a headless one never reads', async ($, on) => {
  const { clock, decision, asked } = workspaceOf(on)

  decision.status = 'answered'
  await $.session.start({ cwd: 'C:/repo', surface: null, isInteractive: false })
  await file($)
  await submit($, 'bonjour')
  expect(asked).not.toContain('decision_get')

  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await file($)
  await clock.advance(200)
  const after = await submit($, 'et maintenant ?')
  expect(after.context?.join('\n')).toMatch(/is now answered/)
})
