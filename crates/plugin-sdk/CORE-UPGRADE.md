# Core 升级时的后台活动

Core 0.2.3 会短暂等待正在收尾的插件调用。无法暂停的任务继续保护升级，桌面端会列出插件名称、ID 和阻塞原因。普通任务保留 `HostClient::begin_activity`，例如写文件、传输、保存状态或采集。任务完成时释放活动。

## 可暂停的空闲监听

只有能够区分空闲监听与业务任务，且能在重新启动后恢复的服务，才应使用 `HostClient::begin_pausable_activity`。用户开启服务时先调用 `set_background_restore(true)`，再持久化开启状态。用户关闭服务时先保存关闭状态，再报告无需恢复。旧 Core 若返回 `METHOD_NOT_FOUND`，SDK 回退为普通阻塞活动。

| 请求 | 输入 | 回复 |
| --- | --- | --- |
| `core.lifecycle.prepare_upgrade` | `{ "sessionId": "…" }` | `{ "paused": true }` 或 `{ "paused": false, "reason": "有文件正在传输" }` |
| `core.lifecycle.resume_upgrade` | 原会话 ID | `{ "resumed": true }` |

这两个请求由 Core 发往原插件进程，在后端分派器内处理，不写入公开契约。只要有普通后台活动或未结束的调用，Core 会保留升级保护。每次协商请求的响应时限为 5 秒。

1. 收到准备请求时，先阻止新任务进入，在同一临界区确认是否空闲。有用户任务、待落盘数据、无法确认状态等情况时恢复接单，拒绝暂停并返回适合展示的原因。
2. 确认空闲后停止接单和重连，释放可暂停活动并记录会话。不得改写用户设置和重启恢复意图。仅回复成功而不释放活动仍会阻塞升级。
3. 准备失败、其他插件拒绝、下载或安装失败时，Core 按逆序通知参与者恢复。处理时核对会话，避免迟到或重复消息重开服务，已恢复的请求幂等返回成功。原用户设置仍启用时，恢复监听并重新注册活动。
4. 成功交给 Windows 安装器后，桌面会退出。新进程从持久设置恢复，不能依赖收到恢复请求。手动禁用的服务保持停用。

参考 [SDK 生命周期接口](src/lifecycle.rs)、[真实进程夹具](../../tests/fixtures/direct-plugin/src/main.rs) 和 [生命周期回归测试](../../apps/desktop/src-tauri/src/plugin_lifecycle_tests.rs)。
