import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import './styles/theme.css'
import './styles/workspace.css'
import './styles/shell.css'
import './styles/instruments.css'
import './styles/terminal.css'
import { App } from './layouts/App'

createRoot(document.getElementById('root')!).render(<App/>)
