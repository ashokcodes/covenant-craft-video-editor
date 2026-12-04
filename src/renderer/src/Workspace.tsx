import { type DockviewApi, DockviewReact, type DockviewReadyEvent, themeDark } from 'dockview-react'
import 'dockview-react/dist/styles/dockview.css'
import { PANEL_IDS, type PanelId, restoreLayout, saveLayout } from './layout'
import { Assistant } from './panels/Assistant'
import { Inspector } from './panels/Inspector'
import { MediaBin } from './panels/MediaBin'
import { Preview } from './panels/Preview'
import { Scopes } from './panels/Scopes'
import { Timeline } from './panels/Timeline'

const components = { media: MediaBin, scopes: Scopes, preview: Preview, inspector: Inspector, assistant: Assistant, timeline: Timeline }

interface Props {
  onReady: (api: DockviewApi) => void
  onPanelsChange: (open: PanelId[]) => void
}

export function Workspace({ onReady, onPanelsChange }: Props) {
  const ready = ({ api }: DockviewReadyEvent) => {
    const report = () => onPanelsChange(PANEL_IDS.filter((id) => api.getPanel(id) !== undefined))
    restoreLayout(api)
    report()
    api.onDidLayoutChange(() => {
      saveLayout(api)
      report()
    })
    onReady(api)
  }

  return (
    <div className="workspace">
      <DockviewReact components={components} theme={themeDark} onReady={ready} />
    </div>
  )
}
