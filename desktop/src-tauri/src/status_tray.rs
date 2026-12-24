use super::{
    copy_value, record, show_window, start_gateway, stop, Check, GatewayState, Phase, Snapshot,
    Tunnel,
};
use std::sync::Mutex;
use tauri::{
    image::Image,
    menu::{MenuBuilder, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Emitter, Manager, Wry,
};

const ID: &str = "desktop-commander";

struct TrayMenu {
    connection: MenuItem<Wry>,
    toggle: MenuItem<Wry>,
    copy_url: MenuItem<Wry>,
    https: MenuItem<Wry>,
    chatgpt: MenuItem<Wry>,
    gemini: MenuItem<Wry>,
    updates: MenuItem<Wry>,
    quit: MenuItem<Wry>,
    phase: Mutex<Phase>,
}

fn open_page(app: &AppHandle, page: &str) {
    show_window(app);
    let _ = app.emit("open-page", page);
}

pub(super) fn setup(app: &App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "show", "Open Desktop Commander", true, None::<&str>)?;
    let connection = MenuItem::with_id(app, "connection", "Stopped", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "Start connection", true, None::<&str>)?;
    let copy_url = MenuItem::with_id(app, "copy-url", "Copy server URL", false, None::<&str>)?;
    let https = MenuItem::with_id(app, "https", "Public HTTPS: —", true, None::<&str>)?;
    let chatgpt = MenuItem::with_id(app, "chatgpt", "ChatGPT: —", true, None::<&str>)?;
    let gemini = MenuItem::with_id(app, "gemini", "Gemini: —", true, None::<&str>)?;
    let activity = MenuItem::with_id(app, "activity", "Open Activity", true, None::<&str>)?;
    let updates = MenuItem::with_id(app, "updates", "Updates…", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = MenuBuilder::new(app)
        .items(&[&connection, &https, &chatgpt, &gemini])
        .separator()
        .items(&[&open, &toggle, &copy_url, &activity, &updates])
        .separator()
        .item(&quit)
        .build()?;

    TrayIconBuilder::with_id(ID)
        .icon(tray_icon(Phase::Stopped))
        .icon_as_template(cfg!(target_os = "macos"))
        .tooltip("Desktop Commander • Stopped")
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_window(app),
            "connection" | "https" => open_page(app, "overview"),
            page @ ("chatgpt" | "gemini" | "activity" | "updates") => open_page(app, page),
            "toggle" => {
                let managed = app.state::<GatewayState>();
                let phase = managed.lock().unwrap().snapshot.phase;
                match phase {
                    Phase::Running | Phase::Starting => stop(app, false),
                    Phase::Stopped | Phase::Error => {
                        if let Err(error) = start_gateway(app.clone(), managed) {
                            let managed = app.state::<GatewayState>();
                            let mut state = managed.lock().unwrap();
                            record(app, &mut state, "warning", "App", error);
                            drop(state);
                            open_page(app, "setup");
                        }
                    }
                    Phase::Stopping => (),
                }
            }
            "copy-url" => {
                let _ = copy_value(app.clone(), app.state::<GatewayState>(), "url");
            }
            "quit" => stop(app, true),
            _ => (),
        })
        .on_tray_icon_event(|tray, event| {
            if cfg!(not(target_os = "macos"))
                && matches!(
                    event,
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    }
                )
            {
                show_window(tray.app_handle());
            }
        })
        .build(app)?;

    app.manage(TrayMenu {
        connection,
        toggle,
        copy_url,
        https,
        chatgpt,
        gemini,
        updates,
        quit,
        phase: Mutex::new(Phase::Stopped),
    });
    Ok(())
}

pub(super) fn gateway_changed(app: &AppHandle, snapshot: &Snapshot) {
    let snapshot = snapshot.clone();
    let handle = app.clone();
    // Menu item methods use the main thread. Queue them outside the gateway's critical path.
    let _ = app.run_on_main_thread(move || {
        let Some(menu) = handle.try_state::<TrayMenu>() else {
            return;
        };
        let phase = snapshot.phase;
        let running = phase == Phase::Running;
        let active = matches!(phase, Phase::Running | Phase::Starting | Phase::Stopping);
        let tunnel = if active {
            snapshot.active_tunnel.unwrap_or(snapshot.settings.tunnel)
        } else {
            snapshot.settings.tunnel
        };
        let (tunnel, installed) = match tunnel {
            Tunnel::Tailscale => ("Tailscale Funnel", snapshot.tailscale_installed),
            Tunnel::Cloudflare => ("Cloudflare Quick Tunnel", snapshot.cloudflared_installed),
        };
        let (label, action) = match phase {
            Phase::Stopped => ("Stopped", "Start connection"),
            Phase::Starting => ("Starting", "Cancel startup"),
            Phase::Running => ("Running", "Stop connection"),
            Phase::Stopping => ("Stopping", "Stopping…"),
            Phase::Error => ("Needs attention", "Start connection"),
        };
        let label = if snapshot.setup_url.is_some() {
            "Waiting for approval"
        } else {
            label
        };
        let action = if !active && !installed {
            "Set up tunnel…"
        } else {
            action
        };
        let headline = format!("{label} • {tunnel}");
        let checks = &snapshot.diagnostics;
        let check = |value| match (running, value) {
            (true, Check::Passed) => "Passed",
            (true, Check::Failed) => "Failed",
            (true, Check::Waiting) => "Waiting",
            _ => "—",
        };
        let _ = menu.connection.set_text(&headline);
        let _ = menu.toggle.set_text(action);
        let _ = menu.toggle.set_enabled(phase != Phase::Stopping);
        let _ = menu.copy_url.set_enabled(running && snapshot.url.is_some());
        let _ = menu
            .https
            .set_text(format!("Public HTTPS: {}", check(checks.https)));
        let _ = menu.chatgpt.set_text(format!(
            "ChatGPT: OAuth {} · MCP {}",
            check(checks.chatgpt_oauth),
            check(checks.chatgpt_mcp)
        ));
        let _ = menu.gemini.set_text(format!(
            "Gemini: OAuth {} · MCP {}",
            check(checks.gemini_oauth),
            check(checks.gemini_mcp)
        ));
        if let Some(icon) = handle.tray_by_id(ID) {
            let _ = icon.set_tooltip(Some(format!("Desktop Commander • {headline}")));
            let mut previous = menu.phase.lock().unwrap();
            if *previous != phase {
                let _ = icon
                    .set_icon_with_as_template(Some(tray_icon(phase)), cfg!(target_os = "macos"));
                *previous = phase;
            }
        }
    });
}

pub(super) fn update_changed(app: &AppHandle, label: String, ready: bool) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(menu) = handle.try_state::<TrayMenu>() {
            let _ = menu.updates.set_text(label);
            let _ = menu.quit.set_text(if ready {
                "Quit and install update"
            } else {
                "Quit"
            });
        }
    });
}

fn tray_icon(phase: Phase) -> Image<'static> {
    let color = match phase {
        Phase::Running => [56, 195, 125, 255],
        Phase::Starting | Phase::Stopping => [244, 177, 73, 255],
        Phase::Error => [250, 106, 113, 255],
        Phase::Stopped => [123, 133, 152, 255],
    };
    let mut pixels = Vec::with_capacity(32 * 32 * 4);
    for y in 0_i32..32 {
        for x in 0_i32..32 {
            let (dx, dy) = (x - 24, y - 24);
            let badge = dx.pow(2) + dy.pow(2);
            let indicator = badge <= 30
                && match phase {
                    Phase::Running => true,
                    Phase::Starting | Phase::Stopping => dy >= 0,
                    Phase::Error => dx.abs() <= 1 || dy.abs() <= 1,
                    Phase::Stopped => badge >= 15,
                };
            let frame = (4..28).contains(&x) && (5..26).contains(&y);
            let edge = frame && (x <= 5 || x >= 26 || y <= 6 || y >= 24);
            let arrow = (9..=19).contains(&y) && (x - (14 - (y - 14).abs())).abs() <= 1;
            let mark = (16..=21).contains(&x) && (17..=18).contains(&y);
            let pixel = if indicator {
                color
            } else if badge > 50 && (edge || arrow || mark) {
                [226, 233, 247, 255]
            } else if badge > 50 && frame && !cfg!(target_os = "macos") {
                [48, 62, 80, 255]
            } else {
                [0, 0, 0, 0]
            };
            pixels.extend_from_slice(&pixel);
        }
    }
    Image::new_owned(pixels, 32, 32)
}
