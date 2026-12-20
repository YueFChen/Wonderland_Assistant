use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use ring::rand::{SecureRandom, SystemRandom};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State, WebviewWindow};
use tauri_plugin_updater::{Update, UpdaterExt};
use wonderland_kernel::KernelError;

use crate::commands::ensure_main_window;

const PROGRESS_EVENT: &str = "core-update-progress";

#[derive(Default)]
pub struct CoreUpdateState {
    cache: Mutex<UpdateCache>,
}

#[derive(Default)]
struct UpdateCache {
    updates: HashMap<String, Update>,
    generation: u64,
}

impl CoreUpdateState {
    pub fn clear(&self) {
        if let Ok(mut cache) = self.cache.lock() {
            cache.generation = cache.generation.wrapping_add(1);
            cache.updates.clear();
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreUpdateAvailable {
    pub update_id: String,
    pub version: String,
    pub date: Option<String>,
    pub body: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreUpdateProgress {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub finished: bool,
}

#[tauri::command]
pub async fn core_update_check(
    app: AppHandle,
    window: WebviewWindow,
    updates: State<'_, CoreUpdateState>,
) -> Result<Option<CoreUpdateAvailable>, KernelError> {
    ensure_main_window(&window)?;
    let generation = updates
        .cache
        .lock()
        .map_err(|_| KernelError::Transport("更新状态暂不可用".to_owned()))?
        .generation;
    let proxy = wonderland_net::proxy::current_proxy()
        .map_err(|_| KernelError::Transport("代理设置暂不可用".to_owned()))?
        .configuration;
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(15))
        .configure_client(move |builder| proxy.apply_to(builder))
        .build()
        .map_err(|_| KernelError::Transport("更新检查客户端初始化失败".to_owned()))?;
    let update = updater
        .check()
        .await
        .map_err(|error| update_error(error, "更新检查失败"))?;

    let mut cache = updates
        .cache
        .lock()
        .map_err(|_| KernelError::Transport("更新状态暂不可用".to_owned()))?;
    if cache.generation != generation {
        return Err(KernelError::Transport(
            "代理设置已更改，请重新检查更新".to_owned(),
        ));
    }
    cache.generation = cache.generation.wrapping_add(1);
    let Some(update) = update else {
        cache.updates.clear();
        return Ok(None);
    };
    let update_id = new_update_id()?;
    let response = CoreUpdateAvailable {
        update_id: update_id.clone(),
        version: update.version.clone(),
        date: update.date.map(|date| date.to_string()),
        body: update
            .body
            .as_deref()
            .map(|body| body.chars().take(20_000).collect()),
    };
    // Periodic checks retain only the latest install session, not an unbounded history.
    cache.updates.clear();
    cache.updates.insert(update_id, update);
    Ok(Some(response))
}

#[tauri::command]
pub async fn core_update_install(
    app: AppHandle,
    window: WebviewWindow,
    updates: State<'_, CoreUpdateState>,
    plugins: State<'_, crate::plugin_manager::PluginManager>,
    web: State<'_, crate::web_access::WebAccessService>,
    update_id: String,
) -> Result<(), KernelError> {
    ensure_main_window(&window)?;
    if update_id.len() != 32
        || !update_id.bytes().all(|byte| byte.is_ascii_hexdigit())
        || !updates
            .cache
            .lock()
            .map_err(|_| KernelError::Busy)?
            .updates
            .contains_key(&update_id)
    {
        return Err(KernelError::InvalidInput);
    }
    let manager = plugins.inner().clone();
    let mut session = tokio::task::spawn_blocking(move || manager.prepare_upgrade())
        .await
        .map_err(|_| KernelError::UpgradeBlocked("无法确认插件已安全暂停，请重试。".into()))?
        .map_err(KernelError::UpgradeBlocked)?;
    let result = install_while_frozen(app, &updates, &plugins, &web, update_id).await;
    // The Windows updater exits the process on handoff. Any return to this
    // running Core (including a failed download) must resume its own listeners.
    let failed = tokio::task::spawn_blocking(move || session.restore())
        .await
        .map_err(|_| KernelError::UpgradeBlocked("未能确认后台活动恢复，请重启 Core。".into()))?;
    if !failed.is_empty() {
        let reason = result.err().map_or_else(String::new, |e| format!("{e}。"));
        return Err(KernelError::UpgradeBlocked(format!(
            "{reason}以下插件未确认恢复，请检查或重启 Core：{}",
            failed.join("、")
        )));
    }
    result
}

async fn install_while_frozen(
    app: AppHandle,
    updates: &CoreUpdateState,
    plugins: &crate::plugin_manager::PluginManager,
    web: &crate::web_access::WebAccessService,
    update_id: String,
) -> Result<(), KernelError> {
    let mut blockers = plugins.upgrade_blockers();
    blockers.extend(web.upgrade_blockers().await);
    if !blockers.is_empty() {
        return Err(KernelError::UpgradeBlocked(format!(
            "请先结束运行中的任务、完成文件交互并领取下载，再安装更新：{}",
            blockers.join("；")
        )));
    }
    let (update, generation) = {
        let mut cache = updates
            .cache
            .lock()
            .map_err(|_| KernelError::Transport("更新状态暂不可用".to_owned()))?;
        let update = cache
            .updates
            .remove(&update_id)
            .ok_or(KernelError::InvalidInput)?;
        (update, cache.generation)
    };

    let progress_app = app.clone();
    let mut downloaded = 0u64;
    let result = update
        .download_and_install(
            move |chunk_size, total_bytes| {
                downloaded = downloaded.saturating_add(chunk_size as u64);
                let _ = progress_app.emit(
                    PROGRESS_EVENT,
                    CoreUpdateProgress {
                        downloaded_bytes: downloaded,
                        total_bytes,
                        finished: false,
                    },
                );
            },
            move || {
                let _ = app.emit(
                    PROGRESS_EVENT,
                    CoreUpdateProgress {
                        downloaded_bytes: 0,
                        total_bytes: None,
                        finished: true,
                    },
                );
            },
        )
        .await
        .map_err(|error| update_error(error, "更新下载、签名校验或安装失败"));
    // Allow retry after failure while preserving the single-use install handle.
    // A proxy change or a newer update check must not restore an obsolete session.
    if result.is_err()
        && let Ok(mut cache) = updates.cache.lock()
        && cache.generation == generation
        && cache.updates.is_empty()
    {
        cache.updates.insert(update_id, update);
    }
    result
}

fn update_error(error: tauri_plugin_updater::Error, context: &str) -> KernelError {
    match error {
        tauri_plugin_updater::Error::Reqwest(error) => {
            let kind = wonderland_net::HttpFailureKind::from_reqwest(&error);
            wonderland_kernel::logging::warn!(?kind, "Core 更新网络请求失败");
            KernelError::Transport(format!("{context}：{}", kind.diagnostic_message()))
        }
        _ => KernelError::Transport(format!("{context}；请稍后重试")),
    }
}

fn new_update_id() -> Result<String, KernelError> {
    let mut bytes = [0u8; 16];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| KernelError::Transport("无法创建更新会话".to_owned()))?;
    Ok(hex::encode(bytes))
}
