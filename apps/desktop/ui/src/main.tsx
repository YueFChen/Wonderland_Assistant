import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'

import { router } from './router'
import { safeUi } from './shell/safety'
import { ThemeProvider } from './theme/ThemeProvider'
import { NotificationProvider } from './components/Notifications'
import { CoreUpdateProvider } from './components/CoreUpdateProvider'
import { PluginUpdateProvider } from './components/PluginUpdateProvider'
import { CloseBehaviorProvider } from './components/CloseBehaviorProvider'
import './styles/index.css'

const container = document.getElementById('root')
if (!container) {
  throw new Error('挂载节点 #root 不存在') // i18n-allow: invariant assertion
}

void safeUi.then(safe => createRoot(container).render(
  <StrictMode>
    <ThemeProvider safeMode={safe}>
      <NotificationProvider>
        <CoreUpdateProvider>
          <CloseBehaviorProvider>
            <PluginUpdateProvider>
              <RouterProvider router={router} />
            </PluginUpdateProvider>
          </CloseBehaviorProvider>
        </CoreUpdateProvider>
      </NotificationProvider>
    </ThemeProvider>
  </StrictMode>,
))
