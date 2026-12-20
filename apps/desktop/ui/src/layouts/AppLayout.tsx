import { PluginInstallController } from '../components/PluginInstallController'
import { Outlet } from 'react-router-dom'

import { TitleBar } from '../components/TitleBar'
import { AppBackdrop } from '../components/AppBackdrop'
import { InterfaceHost } from '../shell/InterfaceHost'
import { CliUiBridge } from '../components/CliUiBridge'
import { TrayNavigationController } from '../components/TrayNavigationController'

/** 全应用共用的无边框窗口骨架。 */
export function AppLayout() {
  return (
    <div className="app-window relative z-10 h-full">
      <AppBackdrop />
      <InterfaceHost>
        <TitleBar />
        <div className="h-full min-h-0">
          <Outlet />
        </div>
      </InterfaceHost>
      <CliUiBridge />
      <TrayNavigationController />
      <PluginInstallController />
    </div>
  )
}
