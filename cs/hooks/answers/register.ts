import type { EngineInterface, On } from 'claude-code'

import type { Companion, Host } from '../where/host'
import { payloadOf } from '../where/reader.mjs'
import { workingCopyRootOf } from '../where/work-file.mjs'
import {
  FILED_HORIZON_MS,
  NOTICE_DEADLINE_MS,
  SETTLED_STATUSES,
  STORE_FILED_KEY,
  filedOf,
  settledNotice,
  settledOf,
} from './answers.mjs'

/** What the hand-back needs of the engine. */
type AnswersHost = Pick<Host, 'now' | 'after' | 'exists' | 'storeGet' | 'storeSet' | 'mcpCall' | 'uiLog'>

type Filed = { server: string; id: number; at: number }

/** Bound in this file: the engine refuses a module whose `$` crosses an import. */
function hostOf($: EngineInterface): AnswersHost {
  return {
    now: () => $.clock.now(),
    after: (ms, fn) => $.clock.after(ms, fn),
    exists: path => $.fs.exists(path),
    storeGet: key => $.store.get(key),
    storeSet: (key, value) => $.store.set(key, value),
    mcpCall: (server, tool, args) => $.mcp.call(server, tool, args),
    uiLog: text => $.ui.log(text),
  }
}

/**
 * Registers the hand-back of an answered decision. It draws nothing: the decision is read and
 * answered on its Castalie page, which the agent opens in the person's browser as it files it
 * (`instructions/shared-conventions.md`). At the person's next prompt, each decision this copy
 * filed and that was settled since comes back as context the model reads.
 *
 * A terminal session binds at `session.start`, which the strategy pane hooks and hands on through
 * `companion`; one the desktop app hosts binds when its surface attaches. A headless run never
 * binds. Nothing polls, and nothing is read while nothing was filed.
 *
 * @param on the engine's registrar
 * @param companion filled here, called by the strategy pane on the events it hooks
 */
export function register(on: On, companion: Companion): void {
  let host: AnswersHost | null = null
  let root: string | null = null

  async function bind(engine: AnswersHost, cwd: string): Promise<void> {
    if (host !== null) return

    root = await workingCopyRootOf(cwd, path => engine.exists(path).catch(() => false))
    host = engine
  }

  /** The decisions this copy's sessions filed and have not yet been told the outcome of. */
  async function filedNow(engine: AnswersHost): Promise<Filed[]> {
    const stored = await engine.storeGet(STORE_FILED_KEY(root ?? 'nowhere')).catch(() => undefined)
    const now = await engine.now()

    return (Array.isArray(stored) ? (stored as Filed[]) : []).filter(
      entry => Number.isInteger(entry?.id) && typeof entry?.server === 'string' && now - Number(entry.at) < FILED_HORIZON_MS,
    )
  }

  async function keepFiled(engine: AnswersHost, filed: Filed[]): Promise<void> {
    await engine.storeSet(STORE_FILED_KEY(root ?? 'nowhere'), filed).catch(() => undefined)
  }

  async function remember(engine: AnswersHost, filed: { server: string; id: number }): Promise<void> {
    const known = await filedNow(engine)
    if (known.some(entry => entry.id === filed.id && entry.server === filed.server)) return

    await keepFiled(engine, [...known, { ...filed, at: await engine.now() }])
  }

  /** One notice per filed decision settled since; a read that fails keeps its decision for the next prompt. */
  async function settledNotices(engine: AnswersHost): Promise<string[]> {
    const filed = await filedNow(engine)
    if (filed.length === 0) return []

    const notices: string[] = []
    const pending: Filed[] = []
    for (const entry of filed) {
      try {
        const decision = settledOf(payloadOf(await engine.mcpCall(entry.server, 'decision_get', { id: entry.id })))
        if (SETTLED_STATUSES.has(decision.status ?? '')) notices.push(settledNotice(decision))
        else pending.push(entry)
      } catch {
        pending.push(entry)
      }
    }
    await keepFiled(engine, pending)

    return notices
  }

  /** The notices, or none once `NOTICE_DEADLINE_MS` has passed: a prompt never waits on them. */
  function settledNoticesWithin(engine: AnswersHost): Promise<string[]> {
    return new Promise(resolve => {
      const timer = engine.after(NOTICE_DEADLINE_MS, () => resolve([]))
      settledNotices(engine)
        .then(notices => {
          timer.cancel()
          resolve(notices)
        })
        .catch(() => resolve([]))
    })
  }

  on('prompt.submit', async ($, e, next) => {
    if (host === null) return next(e)

    const notices = await settledNoticesWithin(host)
    if (notices.length === 0) return next(e)

    return next({ ...e, context: [...(e.context ?? []), ...notices] })
  }).catch(($, e, next) => next(e))

  on('session.attach', async ($, e, next) => {
    const result = await next(e)
    if (host === null) await bind(hostOf($), await $.session.cwd()).catch(() => undefined)

    return result
  })

  companion.started = (engine, cwd) => bind(engine, cwd)

  companion.called = (tool, said) => {
    if (host === null) return

    const engine = host
    const filed = filedOf(tool, said)
    if (filed !== null) void remember(engine, filed).catch(error => engine.uiLog(`décisions : ${String(error)}`))
  }
}
