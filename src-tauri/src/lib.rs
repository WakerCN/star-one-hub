mod services;

use services::*;
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};

/// 正在进行中的操作:id -> "starting" | "stopping"
/// 用于向前端/托盘暴露过渡态,并从后端防止重复触发。
static IN_PROGRESS: Mutex<Option<HashMap<String, &'static str>>> = Mutex::new(None);

fn progress_get(id: &str) -> Option<&'static str> {
    let g = IN_PROGRESS.lock().ok()?;
    g.as_ref()?.get(id).copied()
}

/// 尝试标记某 id 进入过渡态;若已在进行中则返回 false(拒绝重复操作)。
fn progress_begin(id: &str, phase: &'static str) -> bool {
    let mut g = match IN_PROGRESS.lock() {
        Ok(g) => g,
        Err(_) => return false,
    };
    let map = g.get_or_insert_with(HashMap::new);
    if map.contains_key(id) {
        return false;
    }
    map.insert(id.to_string(), phase);
    true
}

fn progress_end(id: &str) {
    if let Ok(mut g) = IN_PROGRESS.lock() {
        if let Some(map) = g.as_mut() {
            map.remove(id);
        }
    }
}

/// 组装状态列表,并用进行中集合覆盖对应服务的 state。
fn collect_statuses() -> Result<Vec<ServiceStatus>, String> {
    let svcs = load_services()?;
    Ok(svcs
        .iter()
        .map(|s| {
            let mut st = status_of(s);
            if let Some(phase) = progress_get(&s.id) {
                st.state = phase.to_string();
            }
            st
        })
        .collect())
}

// ---------- Tauri 命令 ----------

#[tauri::command]
fn list_status() -> Result<Vec<ServiceStatus>, String> {
    collect_statuses()
}

#[tauri::command]
async fn start(app: tauri::AppHandle, id: String) -> Result<(), String> {
    run_action(app, id, "starting", |svc| start_service(svc)).await
}

#[tauri::command]
async fn stop(app: tauri::AppHandle, id: String) -> Result<(), String> {
    run_action(app, id, "stopping", |svc| stop_service(svc)).await
}

#[tauri::command]
async fn restart(app: tauri::AppHandle, id: String) -> Result<(), String> {
    run_action(app, id, "starting", |svc| {
        stop_service(svc)?;
        std::thread::sleep(std::time::Duration::from_millis(800));
        start_service(svc)
    })
    .await
}

/// 通用:标记过渡态 → 在阻塞线程池执行动作 → 清除过渡态 → 刷新托盘/前端。
/// 主线程立即返回,UI 不再被阻塞的 IO 冻住。
async fn run_action<F>(
    app: tauri::AppHandle,
    id: String,
    phase: &'static str,
    action: F,
) -> Result<(), String>
where
    F: FnOnce(&Service) -> Result<(), String> + Send + 'static,
{
    if !progress_begin(&id, phase) {
        return Err("该服务正在处理中,请稍候".into());
    }
    // 立即让前端/托盘看到过渡态
    refresh_tray(&app);

    let id2 = id.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        let svc = find_service(&id2)?;
        action(&svc)
    })
    .await
    .unwrap_or_else(|e| Err(format!("执行异常: {}", e)));

    progress_end(&id);
    refresh_tray(&app);
    res
}

#[tauri::command]
fn logs(id: String, lines: Option<usize>) -> Result<String, String> {
    let svc = find_service(&id)?;
    read_log(&svc, lines.unwrap_or(200))
}

#[tauri::command]
fn get_services_raw() -> Result<String, String> {
    std::fs::read_to_string(services_file_path())
        .map_err(|e| format!("读配置失败: {}", e))
}

#[tauri::command]
fn save_services_raw(content: String) -> Result<(), String> {
    // 校验 JSON 合法再写
    serde_json::from_str::<ServicesFile>(&content)
        .map_err(|e| format!("JSON 格式错误: {}", e))?;
    std::fs::write(services_file_path(), content)
        .map_err(|e| format!("写配置失败: {}", e))
}

#[tauri::command]
async fn remove(
    app: tauri::AppHandle,
    id: String,
    cleanup: bool,
) -> Result<RemovedService, String> {
    // 删除期间按「停止中」展示,同时拦截对该服务的其他操作
    if !progress_begin(&id, "stopping") {
        return Err("该服务正在处理中,请稍候".into());
    }
    refresh_tray(&app);
    let id2 = id.clone();
    let res = tauri::async_runtime::spawn_blocking(move || remove_service(&id2, cleanup))
        .await
        .unwrap_or_else(|e| Err(format!("执行异常: {}", e)));
    progress_end(&id);
    refresh_tray(&app);
    res
}

#[tauri::command]
async fn restore(app: tauri::AppHandle, removed: RemovedService) -> Result<(), String> {
    let id = removed.id.clone();
    if !progress_begin(&id, "starting") {
        return Err("该服务正在处理中,请稍候".into());
    }
    refresh_tray(&app);
    let res = tauri::async_runtime::spawn_blocking(move || restore_service(&removed))
        .await
        .unwrap_or_else(|e| Err(format!("执行异常: {}", e)));
    progress_end(&id);
    refresh_tray(&app);
    res
}

/// 汇总整体状态 → tray 颜色:blue=有正在启停的, green=全部该活的都活, yellow=有 stopped, red=autostart 的挂了
fn overall_color(statuses: &[ServiceStatus]) -> (u8, u8, u8) {
    let mut any_stopped = false;
    let mut autostart_down = false;
    let mut any_transition = false;
    for s in statuses {
        if s.state == "starting" || s.state == "stopping" {
            any_transition = true;
        }
        if s.state == "stopped" {
            any_stopped = true;
            if s.autostart {
                autostart_down = true;
            }
        }
    }
    if any_transition {
        (0x2D, 0x7F, 0xF0) // 蓝:有正在启动/停止的
    } else if autostart_down {
        (0xE0, 0x3A, 0x2F) // 红:本该常驻的挂了
    } else if any_stopped {
        (0xE8, 0x91, 0x2D) // 黄:有停着的(但都不是自启项)
    } else {
        (0x1F, 0xA4, 0x63) // 绿:全好
    }
}

/// 画一个 32x32 的圆点 RGBA 图标
fn dot_icon(rgb: (u8, u8, u8)) -> Image<'static> {
    let size = 32u32;
    let mut buf = vec![0u8; (size * size * 4) as usize];
    let cx = size as f32 / 2.0;
    let cy = size as f32 / 2.0;
    let r = 11.0f32;
    for y in 0..size {
        for x in 0..size {
            let dx = x as f32 + 0.5 - cx;
            let dy = y as f32 + 0.5 - cy;
            let dist = (dx * dx + dy * dy).sqrt();
            let idx = ((y * size + x) * 4) as usize;
            if dist <= r {
                buf[idx] = rgb.0;
                buf[idx + 1] = rgb.1;
                buf[idx + 2] = rgb.2;
                // 边缘抗锯齿
                let a = if dist > r - 1.0 {
                    ((r - dist).clamp(0.0, 1.0) * 255.0) as u8
                } else {
                    255
                };
                buf[idx + 3] = a;
            } else {
                buf[idx + 3] = 0;
            }
        }
    }
    Image::new_owned(buf, size, size)
}

fn refresh_tray(app: &tauri::AppHandle) {
    let statuses = match collect_statuses() {
        Ok(s) => s,
        Err(_) => return,
    };
    let color = overall_color(&statuses);
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_icon(Some(dot_icon(color)));
        let running = statuses.iter().filter(|s| s.state == "running").count();
        let _ = tray.set_tooltip(Some(&format!(
            "星一枢 — {}/{} 运行中",
            running,
            statuses.len()
        )));
    }
    // 推给前端刷新
    let _ = app.emit("status-updated", &statuses);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            list_status,
            start,
            stop,
            restart,
            logs,
            get_services_raw,
            save_services_raw,
            remove,
            restore
        ])
        .setup(|app| {
            // Regular 模式:Dock 里也显示图标(同时保留菜单栏图标)
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Regular);

            // tray 菜单
            let show_i = MenuItem::with_id(app, "show", "打开面板", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "退出 星一枢", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &quit_i])?;

            let _tray = TrayIconBuilder::with_id("main")
                .icon(dot_icon((0x8A, 0x90, 0x99))) // 初始灰
                .tooltip("星一枢")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    // 只在左键"松开"时切换,避免 Down/Up 各触发一次导致"按住才显示"
                    if let TrayIconEvent::Click {
                        button: tauri::tray::MouseButton::Left,
                        button_state: tauri::tray::MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("main") {
                            if w.is_visible().unwrap_or(false) {
                                let _ = w.hide();
                            } else {
                                let _ = w.show();
                                let _ = w.set_focus();
                            }
                        }
                    }
                })
                .build(app)?;

            // 启动即刷一次 + 后台每 5s 轮询
            let handle = app.handle().clone();
            refresh_tray(&handle);
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(5));
                refresh_tray(&handle);
            });

            // Regular(Dock)模式:启动即显示窗口,Dock 点击也能正常唤起
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.set_focus();
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // 关窗口 = 隐藏,不退出(常驻,菜单栏图标还在)
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            // 点 Dock 图标(应用已在跑)重新唤起窗口
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            let _ = (app, event);
        });
}
