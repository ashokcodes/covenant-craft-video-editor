import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startAutosave } from './autosave'
import { useEditor } from './editorStore'
import { watchProject } from './projectStore'
import { runSelfTest } from './selfTest'
import './styles.css'

watchProject()
void startAutosave()

// Anything that slips through is at least shown.
const report = (reason: unknown) =>
  useEditor.setState({ status: `Something went wrong: ${reason instanceof Error ? reason.message : String(reason)}` })
window.addEventListener('error', (event) => report(event.error ?? event.message))
window.addEventListener('unhandledrejection', (event) => report(event.reason))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

void window.api.selfTestInput().then((input) => input && runSelfTest(input))
