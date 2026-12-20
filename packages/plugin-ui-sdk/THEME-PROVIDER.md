# Core 0.2.3 全局主题提供接口

主题提供插件可改变整个桌面的样式，并把组件配色同步给选择跟随的插件。若需要重新实现桌面或单个插件页面，另见[桌面与插件界面接管接口](UI-PROVIDERS.md)。三种能力可以在同一插件中声明。授权和恢复操作由 Core 保留。插件自绘画布、第三方页面、Windows 原生窗口及远程客户端不在主题接口的控制范围内。

## 注册与调用

将最低 Core 版本设为 0.2.3，在清单的 `ui.integrations` 声明 `theme.provider`。主题插件需要一个且仅一个 `activity`，侧栏视图不能提交主题。若编辑器自身也要跟随组件配色，可同时声明 `theme.followHost`。使用当前 UI SDK，桥接协议保持 1.1.0。

```ts
import { createPluginHostClient, validateThemePreset } from '@wonderland/plugin-ui-sdk'

const client = createPluginHostClient('wla_theme_studio')
await client.ready
const provider = client.themeProvider
const preset = validateThemePreset({
  schemaVersion: 1,
  name: '青松',
  mode: 'light',
  variables: {
    '--app-accent': '#16665c',
    '--app-ink': '#163d34',
    '--app-glass': '#fafefadd',
    '--app-blur': '12px',
    '--app-radius-panel': '14px',
  },
  background: { color: '#d8ede6', endColor: '#faf4db', angle: 135, opacity: 100, motion: 'drift' },
  effects: true,
})
// 绑定到各自的用户操作。应用时等待 Core 窗口确认。
const preview = () => provider.preview(preset)
const apply = () => provider.apply(preset)
const cancel = () => provider.cancel()
const reset = () => provider.reset()
```

| 操作 | 行为 |
| --- | --- |
| `get()` | 读取本插件的主题状态，不返回其他插件或内置背景 |
| `preview(preset)` | 暂时应用，45 秒后或离开插件页面时恢复 |
| `apply(preset)` | 在 Core 中预览并确认，取消或等待超过 75 秒时拒绝请求，保留上一次已确认主题 |
| `cancel()` | 取消本插件的预览和待确认请求 |
| `reset()` | 清除本插件的接管，恢复原内置设置，不删除用户背景 |

成功时返回 `{ active, previewing, preset }`。只允许已经握手的当前桌面主活动发起操作。一个窗口同时只允许一个待确认请求。主题只在本机保存，重新加载后按插件 ID、版本、公钥和启用状态重新核对。停用、移除、运行失败或更新到另一版本时回到内置主题。用户随时可以在「设置 → 外观」恢复，或让焦点回到 Core 主窗口后按 Ctrl + Alt + T。

## 主题数据

参考 [ThemePreset 类型](src/index.ts)、[完整校验规则](src/providerPreset.ts) 和 [共享组件变量](src/theme.ts)。未指定的值继承所选浅色或深色基础主题。编辑器导入时和宿主接收时都应调用 `validateThemePreset`。

- `schemaVersion` 固定为 1，`name` 最长 64，`mode` 为 `light` 或 `dark`，`variables` 为字符串字典。
- 支持共享配色和 `--app-glow-1/2/3`。颜色使用六位或八位十六进制、`rgba(r,g,b,a)` 或 `transparent`。两个 `-rgb` 变量使用空格分开的三个 0 至 255 整数。
- `--app-font-family` 为单个本机字体名，`--app-font-size` 为 12 至 20 px。三个 `--app-radius-*` 和 `--app-blur` 为 0 至 32 px。焦点边框、点缀透明度、动效时长和缓动函数可在校验器允许范围内配置。
- 面板、对话框和侧栏阴影取 `none` 或如 `0px 8px 24px #11163322` 的单层阴影。
- `background` 支持十六进制纯色、渐变终点、0 至 360 度角度、0 至 100 不透明度、`none`、`drift` 或 `aurora` 动效。图片仅接受完整编码后不超过 2 MiB 的 PNG、JPEG、WebP data URI。导出的 JSON 包含图片。
- `effects: false` 可在主题中关闭装饰动效。用户关闭特效或系统偏好减少动态效果时，不会强制播放背景动画。
- 不支持任意 CSS、脚本、远程资源地址或本地文件路径。确认框和恢复按钮保持独立颜色。示例插件源码位于组合工作区 `plugins/wla_theme_studio`，独立构建和分发。
