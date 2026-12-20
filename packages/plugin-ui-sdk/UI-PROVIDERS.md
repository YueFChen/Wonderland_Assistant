# Core 0.2.3 桌面与插件界面接管

桌面插件可以用自己的 HTML、CSS、JavaScript 和前端框架重新实现界面。每个界面都在独立的沙箱中运行。Core 负责创建窗口、转发请求、核对调用权限和提供恢复入口。Web 客户端继续使用内置界面。

| 能力 | 使用位置 | 用途 |
| --- | --- | --- |
| [`theme.provider`](THEME-PROVIDER.md) | 插件主活动 | 编辑、预览和保存共享样式 |
| `ui.shell` | 桌面 | 自绘窗口标题栏、导航、首页、工作区、插件管理、设置和通知 |
| `ui.override` | 指定活动或侧栏视图 | 重新实现目标入口，通过授权的方法调用原插件后端 |

三项能力可以共用一个插件和一个构建入口。组合工作区中的 `plugins/wla_theme_studio` 提供可运行示例。打开工坊活动可编辑主题，启用桌面可使用栖屿，另行授权可替换图元工坊的任务页。没有图元工坊也能使用前两项。

## 清单与入口

使用 manifest v3，将 `hostCompatibility.minCoreVersion` 设为 `0.2.3`，UI 桥接版本为 `1.1.0`。提供方需要恰好一个主活动。以下片段放在清单的 `ui` 字段中。

```json
{
  "entry": "ui/index.html",
  "bridgeCompatibility": { "minVersion": "1.1.0", "maxVersionExclusive": "2.0.0" },
  "integrations": ["theme.provider", "theme.followHost", "ui.shell", "ui.override"],
  "contributions": [
    { "kind": "activity", "id": "main", "title": "主题工坊", "defaultOrder": 520 }
  ],
  "overrides": [
    {
      "pluginId": "wla_primitive_workbench",
      "contributionId": "main",
      "minVersion": "0.1.0",
      "maxVersionExclusive": "0.2.0",
      "methods": ["runs.list", "runs.get"]
    }
  ]
}
```

只做桌面时省略 `ui.override` 及 `overrides`。只替换单个入口时可省略 `ui.shell`。每个目标由插件 ID 和入口 ID 共同确定。可声明 1 至 32 个不同目标，每个目标列出 1 至 64 个不同方法，不能指向自身、Core 或 `core.*` 方法。版本按 SemVer 从下限到上限匹配，含下限、不含上限，忽略构建元数据。

使用[当前 UI SDK](src/index.ts)，页面根据 Core 创建的表面类型选择渲染逻辑。所有脚本和样式使用包内相对路径，避免写死资源前缀。下例中的三个挂载函数由插件作者实现。

```ts
import { createPluginHostClient } from '@wonderland/plugin-ui-sdk'

const client = createPluginHostClient('wla_theme_studio')
await client.ready
switch (client.surface) {
  case 'shell': mountDesktop(client.shell); break
  case 'override': mountTaskBrowser(client.override); break
  default: mountThemeEditor(client.themeProvider)
}
```

## 桌面

`client.shell.get()` 返回当前 `ShellState`。`await client.shell.onChange(render)` 订阅后续快照并返回取消订阅函数。若已有快照，订阅时会立即收到。界面按 `route` 决定当前页面。快照只包含桌面路由、Core 版本及更新标记、插件更新数量、明暗模式、已安装插件摘要和首页通知。通知只含 ID、标题与正文。

| 方法 | 行为 |
| --- | --- |
| `navigate(path)` | 跳到 `/`、`/workspace`、`/workspace/settings`、`/workspace/plugins/install` 或快照中可用活动的 `path` |
| `setViewport(rect)` | 指定当前活动在桌面中的矩形。Core 在此处独立挂载原插件或其替代界面 |
| `window(action)` | 在用户操作中请求 `drag`、`minimize`、`maximize` 或 `close`，关闭仍遵循 Core 的关闭行为 |
| `openBuiltin(page)` | 打开 `settings`、`plugins`、`updates` 或 `interfaces`。进入内置设置和插件管理后可从右下角返回自定义界面 |
| `setEnabled(pluginId, enabled)` | 请求用户确认启停插件 |
| `setTheme(mode)` | 请求用户确认切换到 `light`、`dark` 或 `system`，确认后退出插件主题 |
| `checkUpdates()` | 触发应用和插件更新检查，成功发现的更新随快照送达 |
| `reset()` | 放弃本桌面的授权，保留分别选择的主题和插件界面 |

自定义桌面可自行实现路由内的页面与交互。涉及安装、更新、数据管理及其他未开放的操作请使用内置页面。窗口、文件选择器和授权弹窗由 Core 或操作系统控制。独立沙箱之间没有 DOM 访问权限，桌面不能读取活动表单，也不能代替其他插件发送业务请求。

### 挂载活动

当路由指向一个活动，在自己的布局中预留一个空元素，用 `getBoundingClientRect()` 读取相对于视口的 CSS 像素坐标。首次进入、切换活动、调整窗口或布局变化后都要报告。离开时调用 `setViewport(null)`。在可见桌面中持续约 8 秒未提供活动区域会触发回退。建议用 `ResizeObserver` 配合节流，只报告变化后的几何信息，避免超过每秒 30 次请求限制。

```ts
async function positionActivity(slot: HTMLElement | null) {
  if (!slot) return client.shell.setViewport(null)
  const { x, y, width, height } = slot.getBoundingClientRect()
  if (width >= 1 && height >= 1) await client.shell.setViewport({ x, y, width, height })
}
```

若活动请求打开侧栏，Core 会打开带侧栏的内置工作区。替代界面可以覆盖活动和侧栏两种目标。原插件的 CLI 界面命令不会转发给替代界面，需要使用这些命令时先恢复相应入口。

## 单插件替代界面

`client.override.get()` 返回目标的 `pluginId`、`contributionId`、`name`、`version` 和 `methods`。每个实例只对应一个目标。入口、方法、版本范围及返回数据的业务含义由原插件契约确定。下例沿用图元工坊的只读方法。

```ts
const target = await client.override.get()
if (target.pluginId === 'wla_primitive_workbench' && target.contributionId === 'main') {
  const tasks = await client.override.call<Array<{ id: string }>>('runs.list', {})
  if (tasks.length) {
    const task = await client.override.call('runs.get', { id: tasks[0].id }, { timeoutMs: 5000 })
    renderTask(task)
  }
}
```

宿主从授权记录决定目标，不接收帧自选的目标 ID。Rust 复核两个插件的安装、启用和包身份，检查目标入口、版本和方法，沿用目标插件的输入、输出契约和超时。调用中双方的包都不可替换。方法授权可能包含写操作，作者应只声明必需的方法，用户应核对具体权限。

## 信任、故障与恢复

- 在「设置 → 界面管理 → 管理界面」选择桌面或目标入口，逐项确认。确认时默认聚焦取消。相同入口同时只能由一个提供方接管。停用、移除、包身份或声明变化后需要重新选择。无包摘要的开发目录只获当前会话授权。
- 扩展帧只能使用对应的桌面或替代界面接口及生命周期和主题跟随接口。普通后端调用、偏好、CLI 与事件通道不会在这些帧中开放。普通活动保留原有能力。插件后端仍按现有本机用户权限运行，请只安装可信插件。
- 加载失败、桥接超时、SDK 报告运行错误、页面自行跳转或可见帧持续不响应心跳时，Core 撤回该入口的接管。页面隐藏时暂停心跳判定。任务调用失败由替代页面处理，业务错误不会自动清空整套配置。
- 右下角盾牌可以单独恢复指定入口，或选择「恢复全部内置界面」。将焦点移回 Core 主窗口后按 Ctrl + Alt + R 也能恢复全部，包括插件主题。仅恢复主题可按 Ctrl + Alt + T。
- 若无法打开主界面，先完全退出主程序和托盘，再执行 `wonderland-desktop.exe --safe-ui`，或设置进程环境变量 `WLA_SAFE_UI=1` 后启动。安全模式暂时跳过上次工作页、自定义桌面、界面替代及插件主题。原设置会保留到用户明确清除。安全模式只影响界面，后台插件仍按既有配置运行。
