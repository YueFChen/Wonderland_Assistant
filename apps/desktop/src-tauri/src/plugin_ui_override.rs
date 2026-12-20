//! Desktop-only UI delegation. User consent and frame ownership are checked
//! by the trusted shell. The host separately enforces the manifest and identity.
use super::*;

pub(crate) struct SafeUi(pub(super) bool);

impl SafeUi {
    pub(crate) fn from_startup() -> Self {
        Self(
            std::env::args_os().skip(1).any(|arg| arg == "--safe-ui")
                || std::env::var_os("WLA_SAFE_UI").is_some_and(|v| v == "1"),
        )
    }
}

#[tauri::command]
pub(crate) fn ui_safe_mode(
    window: WebviewWindow,
    safe_ui: State<'_, SafeUi>,
) -> Result<bool, PluginError> {
    ensure_main(&window)?;
    Ok(safe_ui.inner().0)
}

struct Identity {
    id: String,
    version: String,
    revision: u32,
    digest: Option<String>,
}

impl Identity {
    fn check<'a>(
        &self,
        plugins: &'a BTreeMap<String, PluginRecord>,
    ) -> Result<&'a PluginUi, PluginError> {
        let snapshot = &plugins
            .get(&self.id)
            .ok_or_else(|| not_installed(&self.id))?
            .snapshot;
        if snapshot.installation != InstallationState::Installed || !snapshot.enabled {
            return Err(plugin_error(
                "DISABLED",
                "界面提供方或目标插件未安装、未启用或不兼容。",
            ));
        }
        if snapshot.manifest.id != self.id
            || snapshot.manifest.version != self.version
            || self.digest != snapshot.package_digest
        {
            return Err(plugin_error(
                "PLUGIN_BUSY",
                "插件包已变更，请重新确认界面接管授权。",
            ));
        }
        snapshot.manifest.ui.as_ref().ok_or_else(denied)
    }
}

fn denied() -> PluginError {
    plugin_error(
        "UNAUTHORIZED",
        "当前插件、界面入口、版本或方法不在接管声明范围内。",
    )
}

// Keep the whole identity in the first path component. Relative imports inherit
// it, and the existing native CSP restricts scripts to this exact prefix.
// The 64 hex digits alone are as long as the longest legal ordinary plugin ID.
pub(super) fn asset_prefix(snapshot: &PluginRuntimeState, revision: u32) -> String {
    let mut hash = Sha256::new();
    hash.update(snapshot.manifest.version.as_bytes());
    hash.update([0]);
    hash.update(
        snapshot
            .package_digest
            .as_deref()
            .unwrap_or_default()
            .as_bytes(),
    );
    format!(
        "{}-{revision}-{}",
        snapshot.manifest.id,
        hex::encode(hash.finalize())
    )
}

pub(super) fn parse_asset_prefix(prefix: &str) -> Option<(&str, u32)> {
    let (head, hash) = prefix.rsplit_once('-')?;
    let (id, revision) = head.rsplit_once('-')?;
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) || !valid_plugin_id(id) {
        return None;
    }
    Some((id, revision.parse().ok()?))
}

pub(super) struct ExtensionLaunch {
    pub kind: String,
    pub version: String,
    pub revision: u32,
    pub digest: Option<String>,
}

impl ExtensionLaunch {
    pub(super) fn prepare(
        self,
        manager: &PluginManager,
        id: &str,
        request_id: &str,
        retry: bool,
    ) -> Result<PluginUiLaunchInfo, PluginError> {
        let integration = match self.kind.as_str() {
            "shell" => "ui.shell",
            "override" => "ui.override",
            _ => return Err(denied()),
        };
        let _pin = manager.inner.lifecycle.pin_ui([(id, self.revision)])?;
        let scoped_url = {
            let state = manager
                .inner
                .state
                .lock()
                .map_err(|_| plugin_error("INTERNAL", "Plugin state is unavailable."))?;
            let snapshot = &state
                .plugins
                .get(id)
                .ok_or_else(|| not_installed(id))?
                .snapshot;
            let ui = snapshot.manifest.ui.as_ref().ok_or_else(denied)?;
            if snapshot.manifest.version != self.version
                || snapshot.package_digest != self.digest
                || !ui.integrations.iter().any(|s| s == integration)
            {
                return Err(denied());
            }
            native_ui_url(&asset_prefix(snapshot, self.revision), &ui.entry)
        };
        let mut launch = manager.prepare_ui(
            id,
            request_id,
            retry,
            &crate::host_services::HostInvocation::default(),
        )?;
        launch.url = scoped_url;
        Ok(launch)
    }
}

struct Delegation {
    provider: Identity,
    target: Identity,
    contribution: String,
    method: String,
}

impl Delegation {
    fn authorize(&self, manager: &PluginManager) -> Result<lifecycle::UiGuard<2>, PluginError> {
        if self.provider.id == self.target.id
            || self.target.id == "core"
            || !valid_service_method(&self.method)
            || self.method.starts_with("core.")
        {
            return Err(denied());
        }
        let _management = manager
            .inner
            .management
            .try_lock()
            .map_err(|_| plugin_error("PLUGIN_BUSY", "正在管理插件，请稍后重试。"))?;
        let pin = manager.inner.lifecycle.pin_ui([
            (&self.provider.id, self.provider.revision),
            (&self.target.id, self.target.revision),
        ])?;
        let state = manager
            .inner
            .state
            .lock()
            .map_err(|_| plugin_error("INTERNAL", "Plugin state is unavailable."))?;
        let provider = self.provider.check(&state.plugins)?;
        let target = self.target.check(&state.plugins)?;
        if !provider.integrations.iter().any(|v| v == "ui.override")
            || !target
                .contributions
                .iter()
                .any(|entry| entry.id == self.contribution)
        {
            return Err(denied());
        }
        let rule = provider
            .overrides
            .iter()
            .find(|rule| {
                rule.plugin_id == self.target.id
                    && rule.contribution_id == self.contribution
                    && rule.methods.contains(&self.method)
            })
            .ok_or_else(denied)?;
        let version = Version::parse(&self.target.version).map_err(|_| denied())?;
        let min = Version::parse(&rule.min_version).map_err(|_| denied())?;
        let max = Version::parse(&rule.max_version_exclusive).map_err(|_| denied())?;
        if version.cmp_precedence(&min).is_lt() || !version.cmp_precedence(&max).is_lt() {
            return Err(denied());
        }
        Ok(pin)
    }

    fn call(
        &self,
        manager: &PluginManager,
        request_id: &str,
        params: Value,
        timeout_ms: Option<u64>,
    ) -> Result<Value, PluginError> {
        let _pin = self.authorize(manager)?;
        manager.call_with_timeout_context(
            &self.target.id,
            request_id,
            &self.method,
            params,
            timeout_ms,
            None,
        )
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn plugins_ui_override_call(
    window: WebviewWindow,
    manager: State<'_, PluginManager>,
    safe_ui: State<'_, SafeUi>,
    provider_id: String,
    provider_version: String,
    provider_revision: u32,
    provider_digest: Option<String>,
    target_id: String,
    target_version: String,
    target_revision: u32,
    target_digest: Option<String>,
    contribution_id: String,
    method: String,
    params: Value,
    request_id: String,
    timeout_ms: Option<u64>,
) -> Result<Value, PluginError> {
    ensure_main(&window)?;
    if safe_ui.inner().0 {
        return Err(plugin_error("UNAUTHORIZED", "安全界面模式已禁用界面接管。"));
    }
    let manager = manager.inner().clone();
    let delegation = Delegation {
        provider: Identity {
            id: provider_id,
            version: provider_version,
            revision: provider_revision,
            digest: provider_digest,
        },
        target: Identity {
            id: target_id,
            version: target_version,
            revision: target_revision,
            digest: target_digest,
        },
        contribution: contribution_id,
        method,
    };
    tauri::async_runtime::spawn_blocking(move || {
        delegation.call(&manager, &request_id, params, timeout_ms)
    })
    .await
    .map_err(|error| plugin_error("INTERNAL", &format!("Plugin request failed: {error}")))?
}

#[cfg(all(test, windows))]
mod tests {
    use super::super::direct_process_tests::Fixture;
    use super::*;

    fn setup() -> (Fixture, Delegation) {
        let fixture = Fixture::cold();
        let path = fixture.root.join("installed-plugins/a/0.0.0/manifest.json");
        let mut manifest: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        manifest["ui"]["integrations"] = json!(["ui.override"]);
        manifest["ui"]["overrides"] = json!([{
            "pluginId":"b", "contributionId":"main", "minVersion":"0.0.0",
            "maxVersionExclusive":"1.0.0", "methods":["health","echo","delay","bad_result"]
        }]);
        fs::write(path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        fixture.policy("a", Some("on_demand"));
        let identity = |id: &str| {
            let state = fixture.snapshot(id);
            assert_eq!(state.package_digest.as_deref().unwrap().len(), 64);
            Identity {
                id: id.into(),
                version: state.manifest.version,
                revision: state.lifecycle.unwrap().package_revision,
                digest: state.package_digest,
            }
        };
        let delegation = Delegation {
            provider: identity("a"),
            target: identity("b"),
            contribution: "main".into(),
            method: "health".into(),
        };
        (fixture, delegation)
    }

    #[test]
    #[ignore = "Requires the actual direct-plugin fixture"]
    fn ui_override_delegates_only_allowlisted_calls_with_target_contract() {
        let (fixture, mut request) = setup();
        let manager = &fixture.manager;
        for method in [
            "pick",
            "core.plugins.call",
            "core.lifecycle.prepare_upgrade",
        ] {
            request.method = method.into();
            assert_eq!(
                request
                    .call(manager, "denied", json!({}), None)
                    .unwrap_err()
                    .code,
                "UNAUTHORIZED"
            );
        }
        request.method = "echo".into();
        assert_eq!(
            request
                .call(manager, "bad-input", json!({}), None)
                .unwrap_err()
                .code,
            "INVALID_INPUT"
        );
        assert_eq!(fixture.snapshot("b").runtime, RuntimeState::Stopped);
        assert_eq!(
            request
                .call(manager, "good", json!({"text":"ok"}), None)
                .unwrap(),
            json!("ok")
        );
        request.method = "bad_result".into();
        assert_eq!(
            request
                .call(manager, "bad-output", json!({}), None)
                .unwrap_err()
                .code,
            "INVALID_RESPONSE"
        );
        request.method = "delay".into();
        assert_eq!(
            request
                .call(manager, "timeout", json!({"milliseconds":400}), Some(50))
                .unwrap_err()
                .code,
            "TIMEOUT"
        );
        assert_eq!(fixture.snapshot("a").runtime, RuntimeState::Stopped);
    }

    #[test]
    #[ignore = "Requires the actual direct-plugin fixture"]
    fn ui_override_pins_both_packages_and_rejects_stale_identity_across_restart() {
        let (mut fixture, mut request) = setup();
        // Missing digests are valid only for development directories without a checksum table.
        let digest = request.provider.digest.take();
        assert!(request.authorize(&fixture.manager).is_err());
        request.provider.digest = digest;
        let digest = request.target.digest.take();
        assert!(request.authorize(&fixture.manager).is_err());
        request.target.digest = digest;
        let pin = request.authorize(&fixture.manager).unwrap();
        for id in ["a", "b"] {
            assert!(fixture.manager.inner.lifecycle.pause(id, false).is_err());
            assert!(fixture.manager.inner.lifecycle.pause(id, true).is_err());
            assert_eq!(
                fixture.manager.set_enabled(id, false).unwrap_err().code,
                "PLUGIN_BUSY"
            );
        }
        fixture.enabled("c", false);
        drop(pin);
        for id in ["a", "b"] {
            fixture.enabled(id, false);
            assert!(request.authorize(&fixture.manager).is_err());
            fixture.enabled(id, true);
        }
        request.contribution = "missing".into();
        assert!(request.authorize(&fixture.manager).is_err());
        request.contribution = "main".into();
        request.target.version = "1.0.0".into();
        assert!(request.authorize(&fixture.manager).is_err());
        request.target.version = "0.0.0".into();
        fixture.manager.inner.lifecycle.package_changed("a");
        assert!(request.authorize(&fixture.manager).is_err());
        fixture.restart();
        drop(request.authorize(&fixture.manager).unwrap());
        fixture.policy("b", Some("background_restore"));
        fixture.restart();
        assert_ne!(request.target.digest, fixture.snapshot("b").package_digest);
        assert!(request.authorize(&fixture.manager).is_err());
    }
}
