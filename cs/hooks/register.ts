import type { On } from 'claude-code'

import { register as registerAnswers } from './answers/register'
import { NO_COMPANION, type Companion } from './where/host'
import { register as registerWhere } from './where/register'

/**
 * The plugin's one hooks module: the engine loads a single module per plugin, so each part
 * keeps its own folder and registers through this one. The engine also takes one hook per event
 * and per plugin where no matcher tells them apart, so the strategy pane hands on the two of its
 * events the answers need (`session.start`, `tool.call`).
 *
 * - `where/` draws, beside the transcript, the strategy tree of what this copy has in hand;
 * - `answers/` draws nothing: it hands a decision answered on the web back to the session that
 *   filed it, at the person's next prompt.
 *
 * @param on the engine's registrar
 */
export function register(on: On) {
  const answers: Companion = { ...NO_COMPANION }

  registerAnswers(on, answers)
  registerWhere(on, answers)
}
