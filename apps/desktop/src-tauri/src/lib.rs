//! OpenMente desktop shell.
//!
//! The shell is deliberately thin: it starts the gateway sidecar (a Bun-compiled
//! binary), waits for its `OPENMENTE_READY {"port":N}` line, and points the main
//! window at the gateway's web UI. Closing the window hides it; the app keeps
//! running in the tray so the gateway (and later, the scheduler) stays alive.

#[cfg(target_os = "macos")]
mod capture;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::Deserialize;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    webview::NewWindowResponse,
    AppHandle, Manager, RunEvent, Theme, Url, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as _};
use tauri_plugin_notification::NotificationExt as _;
use tauri_plugin_shell::{
    process::{CommandChild, CommandEvent},
    ShellExt,
};

const READY_PREFIX: &str = "OPENMENTE_READY ";
/// A reminder from the gateway, e.g. `OPENMENTE_NOTIFY {"title":"Study session at 7:00 PM","body":"..."}`.
const NOTIFY_PREFIX: &str = "OPENMENTE_NOTIFY ";
/// The theme chosen in Settings, e.g. `OPENMENTE_THEME dark`: light, dark, or auto (the system's).
const THEME_PREFIX: &str = "OPENMENTE_THEME ";
/// Passed by the login item so a login launch starts quietly in the tray.
const HIDDEN_ARG: &str = "--hidden";
const AUTOSTART_MARKER: &str = "autostart-initialized";

#[derive(Default)]
struct GatewayState {
    child: Mutex<Option<CommandChild>>,
    quitting: AtomicBool,
    /// The address of the app's page, once the gateway has said where it listens (with the token in its fragment).
    page: Mutex<Option<Url>>,
    /// This launch's token (D152): the gateway takes no `/api` request without it.
    token: String,
}

/// The header the gateway reads the token from.
pub const TOKEN_HEADER: &str = "x-openmente-token";

/// A new launch token (D152): 32 random bytes, as hex.
pub fn new_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the system's random source");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The app's page, with the token in its fragment: the page reads it from there and takes it out of the address. A
/// fragment is never sent to the gateway, nor in a Referer.
pub fn app_page(port: u16, token: &str) -> Url {
    Url::parse(&format!("http://127.0.0.1:{port}/#t={token}")).expect("valid URL")
}

/// An address as it is written to the log: without its query or fragment, which can hold the token.
pub fn for_the_log(url: &Url) -> String {
    format!("{}{}", url.origin().ascii_serialization(), url.path())
}

#[derive(Deserialize)]
struct Ready {
    port: u16,
}

/// Parses the gateway's ready line, e.g. `OPENMENTE_READY {"port":51234,"version":"0.1.0"}`.
pub fn parse_ready_line(line: &str) -> Option<u16> {
    let json = line.trim().strip_prefix(READY_PREFIX)?;
    serde_json::from_str::<Ready>(json).ok().map(|r| r.port)
}

#[derive(Deserialize, Debug, PartialEq)]
pub struct Notify {
    pub title: String,
    pub body: String,
}

/// Parses a reminder line from the gateway (P3: desktop notifications).
pub fn parse_notify_line(line: &str) -> Option<Notify> {
    let json = line.trim().strip_prefix(NOTIFY_PREFIX)?;
    serde_json::from_str::<Notify>(json).ok()
}

/// Parses a theme line from the gateway: `Some(None)` for auto (follow the system), `Some(Some(theme))` for light or
/// dark, `None` for any other line. The page's dark styles follow the window's appearance, so setting it is enough.
pub fn parse_theme_line(line: &str) -> Option<Option<Theme>> {
    match line.trim().strip_prefix(THEME_PREFIX)? {
        "auto" => Some(None),
        "light" => Some(Some(Theme::Light)),
        "dark" => Some(Some(Theme::Dark)),
        _ => None,
    }
}

/// A link the app hands to the learner's browser: a web address that isn't the app's own page.
/// (The app's page is served from this computer; anything else `http(s)` is somewhere else.)
pub fn is_external(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") && !matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]") | None)
}

/// The splash page the window starts on (the shell's own page, not the app's): `tauri://localhost` on macOS and
/// Linux, `http(s)://tauri.localhost` on Windows.
pub fn is_splash(url: &Url) -> bool {
    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost")
}

/// Where the main window may go (D151): the splash, the app's own page (the gateway's address, port and all, once it
/// has said where it listens), and addresses that hold their own content. A page elsewhere is never loaded in the
/// app: a link to one opens in the learner's browser when it is clicked (`on_new_window`), and any other way there
/// is refused. On macOS and Linux a frame's navigation is asked here too. On Windows only the window's own is (wry
/// doesn't listen for WebView2's frame navigations); a frame there is held by the page's policy (`frame-src 'self'`)
/// and the saved page's frame is sandboxed, so it can't send the window anywhere.
pub fn stays_in_app(url: &Url, app_page: Option<&Url>) -> bool {
    let the_apps_page = app_page.is_some_and(|page| page.origin() == url.origin());
    is_splash(url) || the_apps_page || matches!(url.scheme(), "about" | "blob" | "data")
}

/// Downloads the app's own page makes (a saved graph's PNG, a PDF) are kept in the system Downloads folder
/// (Wry's default destination, with a numbered name when one is already there). Without a download handler
/// Wry cancels them on macOS, even though the plot says "download succeeded".
pub fn is_download_allowed(url: &Url) -> bool {
    matches!(url.scheme(), "blob" | "data")
}

/// The main window, made here (not from the config alone) so that a link meant for a new window
/// ("Open the original", a resource's page, where to get an API key) opens in the learner's
/// browser. The web view opens no windows of its own, so without this such a link does nothing.
/// The page asks with `window.open` (`links.ts` in the web app): a click on the link itself never
/// gets here, because the shell plugin's page script cancels it.
fn build_main_window(app: &AppHandle) -> tauri::Result<()> {
    let config = app.config().app.windows.iter().find(|w| w.label == "main").expect("the main window is configured");
    let opener = app.clone();
    let returner = app.clone();
    let navigator = app.clone();
    WebviewWindowBuilder::from_config(app, config)?
        // Once the app's page is up, the window never stays on the splash: if it lands there again (for whatever
        // reason), it goes back to the app. Every page the window loads is written to the log, to find out why.
        .on_page_load(move |window, payload| {
            eprintln!("[desktop] page {:?}: {}", payload.event(), for_the_log(payload.url()));
            if !is_splash(payload.url()) {
                return;
            }
            let page = returner.state::<GatewayState>().page.lock().unwrap().clone();
            if let Some(page) = page {
                eprintln!("[desktop] the window is on the splash again: back to {}", for_the_log(&page));
                let _ = window.navigate(page);
            }
        })
        .on_navigation(move |url| {
            let page = navigator.state::<GatewayState>().page.lock().unwrap().clone();
            let allowed = stays_in_app(url, page.as_ref());
            if !allowed {
                eprintln!("[desktop] the window may not go to {}: refused", url.host_str().unwrap_or(url.scheme()));
            }
            allowed
        })
        .on_download(|_, event| match event {
            tauri::webview::DownloadEvent::Requested { url, .. } => is_download_allowed(&url),
            tauri::webview::DownloadEvent::Finished { .. } => true,
            _ => true,
        })
        .on_new_window(move |url, _features| {
            // The app's page asks for a window to save a page from (OV5).
            #[cfg(target_os = "macos")]
            if capture::handle_request(&opener, &url) {
                return NewWindowResponse::Deny;
            }
            if is_external(&url) {
                #[allow(deprecated)] // the shell plugin's opener; it's the plugin this app already ships
                if let Err(err) = opener.shell().open(url.as_str(), None) {
                    eprintln!("[desktop] could not open {url} in the browser: {err}");
                }
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn spawn_gateway(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let resources = app.path().resource_dir()?;
    let web_dir = resources.join("web");
    // The math checker (Python and SymPy in WebAssembly): its program sits beside the gateway's, as Tauri places
    // sidecars, and its compiled snapshot and read-only library folder are resources.
    let checker_dir = resources.join("checker");
    let checker_bin = std::env::current_exe()?
        .with_file_name(format!("openmente-checker{}", std::env::consts::EXE_SUFFIX));
    // The fonts of a worksheet's PDF.
    let fonts_dir = resources.join("fonts");
    let token = app.state::<GatewayState>().token.clone();
    let (mut events, child) = app
        .shell()
        .sidecar("openmente-gateway")?
        .env("OPENMENTE_PORT", "0")
        // In the environment, not the arguments: another user on this computer can read a program's arguments.
        .env("OPENMENTE_TOKEN", &token)
        .env("OPENMENTE_WEB_DIR", web_dir)
        .env("OPENMENTE_CHECKER", checker_bin)
        .env("OPENMENTE_CHECKER_DIR", checker_dir)
        .env("OPENMENTE_FONTS_DIR", fonts_dir)
        // The gateway exits when our end of its stdin closes, so it never outlives the app.
        .env("OPENMENTE_EXIT_ON_STDIN_CLOSE", "1")
        .spawn()?;
    *app.state::<GatewayState>().child.lock().unwrap() = Some(child);

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(event) = events.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    // A chunk can hold several lines.
                    for line in String::from_utf8_lossy(&bytes).lines() {
                        if let Some(port) = parse_ready_line(line) {
                            let url = app_page(port, &token);
                            *app.state::<GatewayState>().page.lock().unwrap() = Some(url.clone());
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.navigate(url);
                            }
                        } else if let Some(theme) = parse_theme_line(line) {
                            if let Some(window) = app.get_webview_window("main") {
                                if let Err(err) = window.set_theme(theme) {
                                    eprintln!("[desktop] could not set the theme: {err}");
                                }
                            }
                        } else if let Some(n) = parse_notify_line(line) {
                            if let Err(err) = app.notification().builder().title(&n.title).body(&n.body).show() {
                                eprintln!("[desktop] could not show a notification: {err}");
                            }
                        }
                    }
                }
                CommandEvent::Stderr(bytes) => eprint!("{}", String::from_utf8_lossy(&bytes)),
                CommandEvent::Error(err) => eprintln!("[desktop] gateway error: {err}"),
                CommandEvent::Terminated(status) => {
                    let state = app.state::<GatewayState>();
                    state.child.lock().unwrap().take();
                    if state.quitting.load(Ordering::SeqCst) {
                        break;
                    }
                    eprintln!(
                        "[desktop] gateway exited unexpectedly: code={:?} signal={:?}",
                        status.code, status.signal
                    );
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.eval(
                            "document.body.innerHTML = '<p style=\"font-family:system-ui;padding:2rem\">\
                             OpenMente stopped unexpectedly. Quit it from the menu bar icon and open it again.</p>'",
                        );
                    }
                }
                _ => {}
            }
        }
    });
    Ok(())
}

fn stop_gateway(app: &AppHandle) {
    let state = app.state::<GatewayState>();
    state.quitting.store(true, Ordering::SeqCst);
    let child = state.child.lock().unwrap().take();
    if let Some(child) = child {
        let _ = child.kill();
    }
}

/// Launch at login is on by default (the tutor needs to be running to prepare sessions
/// and send reminders), but only set once so a user who turns it off stays off.
fn init_autostart_once(app: &AppHandle) {
    let Ok(dir) = app.path().app_config_dir() else { return };
    let marker = dir.join(AUTOSTART_MARKER);
    if marker.exists() {
        return;
    }
    if let Err(err) = app.autolaunch().enable() {
        eprintln!("[desktop] could not enable launch at login: {err}");
        return;
    }
    let _ = std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(&marker, b"1"));
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);
    let open = MenuItem::with_id(app, "open", "Open OpenMente", true, None::<&str>)?;
    let login = CheckMenuItem::with_id(app, "login", "Launch at Login", true, autostart_enabled, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit OpenMente", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &PredefinedMenuItem::separator(app)?,
            &login,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;

    let login_item = login.clone();
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("OpenMente")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "login" => {
                let autolaunch = app.autolaunch();
                let result = if autolaunch.is_enabled().unwrap_or(false) {
                    autolaunch.disable()
                } else {
                    autolaunch.enable()
                };
                if let Err(err) = result {
                    eprintln!("[desktop] could not change launch at login: {err}");
                }
                let _ = login_item.set_checked(autolaunch.is_enabled().unwrap_or(false));
            }
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // Must be registered first: a second launch just focuses the running app.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| show_main(app)))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![HIDDEN_ARG])))
        .manage(GatewayState { token: new_token(), ..Default::default() })
        .setup(|app| {
            let handle = app.handle().clone();
            init_autostart_once(&handle);
            build_main_window(&handle)?;
            build_tray(&handle)?;
            spawn_gateway(&handle)?;
            if !std::env::args().any(|arg| arg == HIDDEN_ARG) {
                show_main(&handle);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                // A window a page was opened in to be saved really closes: its sign-ins go with it.
                if window.label() != "main" {
                    return;
                }
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to build OpenMente");

    app.run(|app, event| match event {
        RunEvent::Exit => stop_gateway(app),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show_main(app),
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::{app_page, for_the_log, is_external, is_splash, new_token, parse_notify_line, parse_ready_line, parse_theme_line, stays_in_app, Notify};
    use tauri::{Theme, Url};

    #[test]
    fn the_splash_is_the_shells_own_page_and_the_app_is_not() {
        let splash = |s: &str| is_splash(&Url::parse(s).unwrap());
        assert!(splash("tauri://localhost/"));
        assert!(splash("http://tauri.localhost/"));
        assert!(splash("https://tauri.localhost/index.html"));
        assert!(!splash("http://127.0.0.1:54766/"));
        assert!(!splash("http://localhost:54766/"));
        assert!(!splash("https://arxiv.org/abs/1706.03762"));
    }

    #[test]
    fn only_web_addresses_elsewhere_go_to_the_browser() {
        let external = |s: &str| is_external(&Url::parse(s).unwrap());
        assert!(external("https://arxiv.org/abs/1706.03762"));
        assert!(external("http://example.com/page"));
        // The app's own page, and anything that isn't a web address, stays put.
        assert!(!external("http://127.0.0.1:51234/"));
        assert!(!external("http://localhost:5173/x"));
        assert!(!external("file:///etc/passwd"));
        assert!(!external("javascript:alert(1)"));
        assert!(!external("mailto:someone@example.com"));
    }

    #[test]
    fn the_window_never_loads_a_page_from_elsewhere() {
        let app = Url::parse("http://127.0.0.1:51234/").unwrap();
        let stays = |s: &str| stays_in_app(&Url::parse(s).unwrap(), Some(&app));
        assert!(stays("tauri://localhost/"));
        assert!(stays("http://127.0.0.1:51234/goals/x"));
        assert!(stays("http://127.0.0.1:51234/api/library/3/original"));
        assert!(stays("about:blank"));
        assert!(!stays("https://attacker.example/steal?k=1"));
        assert!(!stays("http://example.com/"));
        assert!(!stays("file:///etc/passwd"));
        assert!(!stays("javascript:alert(1)"));
        // Another program on this computer isn't the app.
        assert!(!stays("http://127.0.0.1:11434/api/tags"));
        assert!(!stays("http://localhost:51234/"));
        // Before the gateway has said where it listens, only the splash.
        assert!(stays_in_app(&Url::parse("tauri://localhost/").unwrap(), None));
        assert!(!stays_in_app(&Url::parse("http://127.0.0.1:51234/").unwrap(), None));
    }

    #[test]
    fn each_launch_has_a_new_token_of_32_random_bytes() {
        let (one, two) = (new_token(), new_token());
        assert_eq!(one.len(), 64);
        assert!(one.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(one, two);
    }

    #[test]
    fn the_page_has_the_token_in_its_fragment_and_the_log_never_does() {
        let token = new_token();
        let page = app_page(51234, &token);
        assert_eq!(page.as_str(), format!("http://127.0.0.1:51234/#t={token}"));
        assert_eq!(page.fragment(), Some(format!("t={token}").as_str()));
        // Still the app's own page.
        assert!(stays_in_app(&page, Some(&page)));
        assert!(stays_in_app(&Url::parse("http://127.0.0.1:51234/goals/x").unwrap(), Some(&page)));
        assert_eq!(for_the_log(&page), "http://127.0.0.1:51234/");
        let picture = Url::parse(&format!("http://127.0.0.1:51234/api/figures/f/image?t={token}")).unwrap();
        assert_eq!(for_the_log(&picture), "http://127.0.0.1:51234/api/figures/f/image");
    }

    #[test]
    fn parses_notify_line() {
        assert_eq!(
            parse_notify_line("OPENMENTE_NOTIFY {\"title\":\"Study session at 7:00 PM\",\"body\":\"Up next: Limits.\"}\n"),
            Some(Notify { title: "Study session at 7:00 PM".into(), body: "Up next: Limits.".into() })
        );
        assert_eq!(parse_notify_line("OPENMENTE_NOTIFY {\"title\":1}"), None);
        assert_eq!(parse_notify_line("OPENMENTE_READY {\"port\":1}"), None);
    }

    #[test]
    fn parses_theme_line() {
        assert_eq!(parse_theme_line("OPENMENTE_THEME dark\n"), Some(Some(Theme::Dark)));
        assert_eq!(parse_theme_line("OPENMENTE_THEME light"), Some(Some(Theme::Light)));
        assert_eq!(parse_theme_line("OPENMENTE_THEME auto"), Some(None));
        assert_eq!(parse_theme_line("OPENMENTE_THEME purple"), None);
        assert_eq!(parse_theme_line("OPENMENTE_NOTIFY {}"), None);
    }

    #[test]
    fn parses_ready_line() {
        assert_eq!(parse_ready_line("OPENMENTE_READY {\"port\":51234,\"version\":\"0.1.0\"}\n"), Some(51234));
    }

    #[test]
    fn ignores_other_output() {
        assert_eq!(parse_ready_line("[gateway] listening"), None);
        assert_eq!(parse_ready_line("OPENMENTE_READY not-json"), None);
        assert_eq!(parse_ready_line("OPENMENTE_READY {\"port\":99999}"), None);
    }
    #[test]
    fn only_generated_blobs_and_data_download_to_the_downloads_folder() {
        use super::is_download_allowed;
        assert!(is_download_allowed(&Url::parse("blob:http://127.0.0.1:1234/abc").unwrap()));
        assert!(is_download_allowed(&Url::parse("data:image/png;base64,AAAA").unwrap()));
        assert!(!is_download_allowed(&Url::parse("file:///Users/me/secret").unwrap()));
        assert!(!is_download_allowed(&Url::parse("javascript:alert(1)").unwrap()));
        assert!(!is_download_allowed(&Url::parse("https://evil.example/tracker").unwrap()));
    }


}
