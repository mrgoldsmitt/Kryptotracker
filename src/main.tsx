import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { appLogger } from './utils/appLogger'
import { APP_VERSION } from './utils/changelog'

appLogger.installGlobalHooks()
appLogger.info('App', `Kryptotracker v${APP_VERSION} gestartet`)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
