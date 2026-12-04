/** Undo and redo over immutable values. */
export interface History<T> {
  past: T[]
  present: T
  future: T[]
}

const LIMIT = 200

export const createHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] })

/** Records a new state. Edits that change nothing return the same history. */
export function commit<T>(history: History<T>, next: T): History<T> {
  if (next === history.present) return history
  return { past: [...history.past, history.present].slice(-LIMIT), present: next, future: [] }
}

export function undo<T>(history: History<T>): History<T> {
  if (history.past.length === 0) return history
  return {
    past: history.past.slice(0, -1),
    present: history.past.at(-1)!,
    future: [history.present, ...history.future],
  }
}

export function redo<T>(history: History<T>): History<T> {
  if (history.future.length === 0) return history
  const [next, ...future] = history.future
  return { past: [...history.past, history.present], present: next, future }
}

export const mapHistory = <T>(history: History<T>, change: (value: T) => T): History<T> => ({
  past: history.past.map(change),
  present: change(history.present),
  future: history.future.map(change),
})
