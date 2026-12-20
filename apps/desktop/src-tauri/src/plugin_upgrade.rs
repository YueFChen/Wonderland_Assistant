//! Upgrade negotiation runs off the async executor and never holds a manager
//! state lock across plugin IPC. Only begin_upgrade can grant the final freeze.
use super::*;

pub(super) const PREPARE: &str = "core.lifecycle.prepare_upgrade";
pub(super) const RESUME: &str = "core.lifecycle.resume_upgrade";
const DRAIN: Duration = Duration::from_millis(1200);
const RPC_MS: u64 = 5000;

struct Participant {
    name: String,
    process: Arc<PluginProcess>,
}

impl Participant {
    fn notify(&self, method: &str, session: &str) -> Result<Value, PluginError> {
        self.process.call_with_parent(
            &format!("{session}-{method}"),
            method,
            json!({"sessionId": session}),
            Some(RPC_MS),
            None,
            None,
        )
    }
}

pub(crate) struct UpgradeSession {
    _exclusive: tokio::sync::OwnedMutexGuard<()>,
    id: String,
    participants: Vec<Participant>,
    freeze: Option<PluginUpgradeGuard>,
}

impl UpgradeSession {
    // A resume request may acquire a fresh activity, so unfreeze first. Keep
    // the original process handles: never send control calls to a replacement.
    pub(crate) fn restore(&mut self) -> Vec<String> {
        self.freeze.take();
        let mut failed = Vec::new();
        for target in self.participants.drain(..).rev() {
            if !target
                .notify(RESUME, &self.id)
                .is_ok_and(|v| v["resumed"] == true)
            {
                failed.push(target.name);
            }
        }
        failed
    }
}

impl Drop for UpgradeSession {
    fn drop(&mut self) {
        // Includes cancellation of the invoking window while a download is pending.
        for name in self.restore() {
            warn!(plugin = %name, "升级取消后未能确认插件恢复");
        }
    }
}

impl PluginManager {
    fn idle_listeners(&self) -> Option<Vec<Participant>> {
        let (count, instances) = self.inner.lifecycle.pausable_instances()?;
        if count == 0 || self.inner.admission.lock().ok()?.active != count {
            return None;
        }
        let state = self.inner.state.lock().ok()?;
        instances
            .into_iter()
            .map(|(id, instance)| {
                let record = state.plugins.get(&id)?;
                let process = record.process.as_ref()?;
                if process.instance_id() != instance
                    || record.snapshot.runtime != RuntimeState::Running
                    || process.active_request_count() != 0
                {
                    return None;
                }
                Some(Participant {
                    name: format!("{}（{id}）", record.snapshot.manifest.name),
                    process: process.clone(),
                })
            })
            .collect()
    }

    pub(crate) fn prepare_upgrade(&self) -> Result<UpgradeSession, String> {
        let mut session = UpgradeSession {
            _exclusive: self
                .inner
                .upgrade_session
                .clone()
                .try_lock_owned()
                .map_err(|_| "Core 正在准备升级，请勿重复安装。")?,
            id: format!(
                "upgrade-{}",
                self.inner
                    .next_service_request_id
                    .fetch_add(1, Ordering::Relaxed)
            ),
            participants: Vec::new(),
            freeze: None,
        };
        if let Err(reason) = self.drain_for_upgrade(&mut session) {
            let failed = session.restore();
            return Err(if failed.is_empty() {
                reason
            } else {
                format!(
                    "{reason}。以下插件未确认恢复，请检查或重启 Core：{}",
                    failed.join("、")
                )
            });
        }
        Ok(session)
    }

    fn drain_for_upgrade(&self, session: &mut UpgradeSession) -> Result<(), String> {
        let mut deadline = Instant::now() + DRAIN;
        loop {
            match self.begin_upgrade() {
                Ok(freeze) => {
                    session.freeze = Some(freeze);
                    return Ok(());
                }
                Err(error) if error.code == "UPGRADE_BUSY" => {}
                Err(error) => return Err(error.message),
            }
            if session.participants.is_empty()
                && let Some(targets) = self.idle_listeners()
            {
                for target in targets {
                    // A timeout or malformed reply can follow an actual pause.
                    // Include even an unacknowledged participant in rollback.
                    let result = target.notify(PREPARE, &session.id);
                    let name = target.name.clone();
                    session.participants.push(target);
                    match result {
                        Ok(value) if value["paused"] == true => {}
                        Ok(value) => {
                            let reason: String = value["reason"]
                                .as_str()
                                .filter(|s| !s.trim().is_empty())
                                .unwrap_or("插件仍有任务，暂不能暂停")
                                .chars()
                                .filter(|c| !c.is_control())
                                .take(256)
                                .collect();
                            return Err(format!("{name}：{reason}"));
                        }
                        Err(_) => {
                            return Err(format!(
                                "{name}：未能确认后台活动已安全暂停，请手动暂停后重试"
                            ));
                        }
                    }
                }
                // A positive reply never substitutes for actual guard release.
                deadline = Instant::now() + DRAIN;
                continue;
            }
            if Instant::now() >= deadline {
                let blockers = self.upgrade_blockers();
                return Err(if blockers.is_empty() {
                    "插件目录检查、安装或宿主操作尚未结束，请稍后重试。".into()
                } else {
                    format!(
                        "请等待任务完成，或在插件内安全暂停后台活动后重试：{}",
                        blockers.join("；")
                    )
                });
            }
            thread::sleep(Duration::from_millis(40));
        }
    }
}
