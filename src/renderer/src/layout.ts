import type { DockviewApi } from 'dockview-react'

export const PANELS = {
  media: 'Media Bin',
  scopes: 'Scopes',
  preview: 'Preview Monitor',
  inspector: 'Inspector',
  assistant: 'AI Assistant',
  timeline: 'Timeline',
} as const

export type PanelId = keyof typeof PANELS

export const PANEL_IDS = Object.keys(PANELS) as PanelId[]

const STORAGE_KEY = 'layout.v3'
const SIDE_WIDTH = 260
const RIGHT_WIDTH = 320
const TIMELINE_HEIGHT = 280

type Direction = 'left' | 'right' | 'above' | 'below' | 'within'

interface Placement {
  position: { direction: Direction } | { referencePanel: PanelId; direction: Direction }
  initialWidth?: number
  initialHeight?: number
}

/** Where a panel goes when it's (re)opened, given which others are on screen. */
function placement(api: DockviewApi, id: PanelId): Placement {
  const has = (other: PanelId) => api.getPanel(other) !== undefined
  if (id === 'timeline') return { position: { direction: 'below' }, initialHeight: TIMELINE_HEIGHT }
  if (id === 'media') {
    return { position: has('preview') ? { referencePanel: 'preview', direction: 'left' } : { direction: 'left' }, initialWidth: SIDE_WIDTH }
  }
  if (id === 'scopes') {
    // Beside the media bin as a tab, so that it can be watched while grading in the inspector.
    if (has('media')) return { position: { referencePanel: 'media', direction: 'within' } }
    return { position: has('preview') ? { referencePanel: 'preview', direction: 'left' } : { direction: 'left' }, initialWidth: RIGHT_WIDTH }
  }
  if (id === 'inspector' || id === 'assistant') {
    // The two share a place, as tabs.
    const partner = id === 'inspector' ? 'assistant' : 'inspector'
    if (has(partner)) return { position: { referencePanel: partner, direction: 'within' } }
    return { position: has('preview') ? { referencePanel: 'preview', direction: 'right' } : { direction: 'right' }, initialWidth: RIGHT_WIDTH }
  }
  if (has('media')) return { position: { referencePanel: 'media', direction: 'right' } }
  if (has('inspector')) return { position: { referencePanel: 'inspector', direction: 'left' } }
  return { position: { direction: 'above' } }
}

export function addPanel(api: DockviewApi, id: PanelId): void {
  api.addPanel({ id, component: id, title: PANELS[id], ...placement(api, id) })
}

export function buildDefaultLayout(api: DockviewApi): void {
  api.clear()
  // The timeline is added before the side panels so that it spans the full width.
  for (const id of ['preview', 'timeline', 'media', 'scopes', 'inspector', 'assistant'] as const) addPanel(api, id)
  api.getPanel('media')?.api.setActive()
  api.getPanel('inspector')?.api.setActive()
}

export function restoreLayout(api: DockviewApi): void {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved) return api.fromJSON(JSON.parse(saved))
  } catch (error) {
    console.warn('Saved layout could not be restored', error)
  }
  buildDefaultLayout(api)
}

export function saveLayout(api: DockviewApi): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(api.toJSON()))
  } catch (error) {
    console.warn('Layout could not be saved', error)
  }
}
