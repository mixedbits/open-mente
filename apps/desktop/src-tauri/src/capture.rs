//! Saving a page that needs its scripts or a sign-in (OV5, D135).
//!
//! The app's page asks for a window (`window.open`, which the shell sees); the learner opens the page in it,
//! signs in if needed, and presses "Save this page to OpenMente" in the window's title bar. The page's HTML, as it
//! then stands, goes to the gateway, which keeps it as a resource.
//!
//! The page in that window can be hostile, so:
//! - the button is AppKit's, in the title bar: the page can't draw there, press it, or know of it. Where the page is
//!   saved was chosen when the window was opened and is kept by the button, not by the page;
//! - the window has no capability, and Tauri's scripts and message handler are taken out before the page loads;
//! - requests to this computer and its network are blocked, so the page can't reach the gateway even blindly;
//! - cookies and storage are in memory only, one set for each window, and go when it is closed;
//! - the HTML is read by one fixed expression, in a script world the page can't change, and only up to a size.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use block2::RcBlock;
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, NSObjectProtocol},
    sel, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{NSAlert, NSButton, NSLayoutAttribute, NSStackView, NSTitlebarAccessoryViewController, NSView, NSWindow};
use objc2_foundation::{NSArray, NSEdgeInsets, NSError, NSString};
use objc2_web_kit::{WKContentRuleList, WKContentRuleListStore, WKContentWorld, WKUserContentController, WKWebView};
use serde::Deserialize;
use serde_json::json;
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent, PermissionResponse},
    AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

use crate::{show_main, GatewayState, TOKEN_HEADER};

/// Where the app's page points `window.open` to ask for a window, on its own address: `/save-from-window?url=…` with
/// `goal=…` (a goal or space to add the page to) or `depth=…` (a new space of this depth, made from the page).
const REQUEST_PATH: &str = "/save-from-window";
/// As much of a page as the gateway takes.
const MAX_PAGE_BYTES: usize = 6 * 1024 * 1024;
/// The gateway also fetches the page's pictures before it answers.
const SAVE_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Clone, Debug, PartialEq)]
pub enum SaveTo {
    Goal(String),
    NewSpace { depth: String },
}

#[derive(Debug, PartialEq)]
pub struct CaptureRequest {
    pub to: SaveTo,
    /// As it was typed: not checked yet.
    pub url: String,
}

/// What the app's page asks for, if `asked` is such a request and on the app's own address.
pub fn parse_request(app_page: &Url, asked: &Url) -> Option<CaptureRequest> {
    if asked.origin() != app_page.origin() || asked.path() != REQUEST_PATH {
        return None;
    }
    let value = |name: &str| asked.query_pairs().find(|(key, _)| key == name).map(|(_, value)| value.into_owned());
    let to = match value("goal") {
        Some(goal) => SaveTo::Goal(goal),
        None => SaveTo::NewSpace { depth: value("depth")? },
    };
    let (SaveTo::Goal(word) | SaveTo::NewSpace { depth: word }) = &to;
    let is_plain = !word.is_empty() && word.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    is_plain.then_some(CaptureRequest { to, url: value("url")? })
}

/// A web address that isn't this computer's or its network's, going by the address itself. (A name that leads to this
/// computer isn't seen here; the gateway refuses requests made to it by any name but its own.)
pub fn is_public_page(url: &Url) -> bool {
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    let Some(host) = url.host_str() else { return false };
    match host.trim_matches(['[', ']']).parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => is_public_v4(ip),
        Ok(IpAddr::V6(ip)) => is_public_v6(ip),
        Err(_) => is_public_name(host),
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    let carrier_network = a == 100 && (64..128).contains(&b);
    !(a == 0 || a >= 224 || ip.is_loopback() || ip.is_private() || ip.is_link_local() || carrier_network)
}

/// Only plain global addresses (2000::/3), and not the ones there that stand for an IPv4 address (6to4, Teredo).
fn is_public_v6(ip: Ipv6Addr) -> bool {
    let [first, second, ..] = ip.segments();
    (first & 0xe000) == 0x2000 && first != 0x2002 && !(first == 0x2001 && second == 0)
}

fn is_public_name(host: &str) -> bool {
    let name = host.trim_end_matches('.').to_ascii_lowercase();
    let local = [".localhost", ".local", ".internal", ".home.arpa"].iter().any(|end| name.ends_with(end));
    name.contains('.') && !local
}

/// Where the opened page, or a frame in it, may go. Frames also use addresses that hold their own content.
fn may_navigate(url: &Url) -> bool {
    is_public_page(url) || matches!(url.scheme(), "about" | "blob" | "data")
}

/// The same rule for everything else a page asks for (pictures, `fetch`, sockets), as WebKit's content rules.
/// Their patterns have no "or", so there is one for each kind of address. WebKit writes an address in its usual form
/// before it is compared (`http://2130706433` is `http://127.0.0.1`).
fn blocked_requests() -> String {
    let hosts = [
        "localhost\\.?",
        "[^/]*\\.localhost\\.?",
        "[^/]*\\.local\\.?",
        "[^/]*\\.internal\\.?",
        "[^/]*\\.home\\.arpa\\.?",
        // A name with no dot in it, and any IPv6 address.
        "[^/.:]+\\.?",
        "\\[[^/]*\\]",
        // IPv4: the start of the address is enough.
        "0\\.[0-9.]+",
        "10\\.[0-9.]+",
        "127\\.[0-9.]+",
        "192\\.168\\.[0-9.]+",
        "169\\.254\\.[0-9.]+",
        "172\\.1[6-9]\\.[0-9.]+",
        "172\\.2[0-9]\\.[0-9.]+",
        "172\\.3[01]\\.[0-9.]+",
        "100\\.6[4-9]\\.[0-9.]+",
        "100\\.[7-9][0-9]\\.[0-9.]+",
        "100\\.1[01][0-9]\\.[0-9.]+",
        "100\\.12[0-7]\\.[0-9.]+",
        "22[4-9]\\.[0-9.]+",
        "2[3-5][0-9]\\.[0-9.]+",
    ];
    let to_hosts = hosts.iter().map(|host| format!("^[a-z]+://([^/@]*@)?{host}[:/]"));
    // The shell's own schemes.
    let to_shell = ["ipc", "tauri", "asset"].iter().map(|scheme| format!("^{scheme}:"));
    let rules: Vec<_> = to_hosts
        .chain(to_shell)
        .map(|filter| json!({ "trigger": { "url-filter": filter }, "action": { "type": "block" } }))
        .collect();
    serde_json::Value::from(rules).to_string()
}

/// The page's address, then its HTML on the lines after it; the address alone when the page is too large. Both come
/// from one moment: the web view's own idea of its address is already the next page's while that one is loading, and a
/// page could have its content saved under another site's address that way.
fn read_page_script() -> String {
    format!(
        "(() => {{ const html = document.documentElement.outerHTML; \
         return html.length > {MAX_PAGE_BYTES} ? location.href : location.href + '\\n' + html; }})()"
    )
}

#[derive(Debug, PartialEq)]
pub struct Page {
    pub url: Url,
    pub html: String,
}

/// What `read_page_script` gave, or what to tell the learner.
pub fn parse_page(read: &str) -> Result<Page, &'static str> {
    const TOO_LARGE: &str = "This page is too large to save.";
    let (address, html) = read.split_once('\n').ok_or(TOO_LARGE)?;
    if html.len() > MAX_PAGE_BYTES {
        return Err(TOO_LARGE);
    }
    let url = Url::parse(address).ok().filter(is_public_page).ok_or("There's no web page here to save yet.")?;
    Ok(Page { url, html: html.to_string() })
}

/// Opens a window for what the app's page asked for. False when `asked` isn't such a request.
pub fn handle_request(app: &AppHandle, asked: &Url) -> bool {
    let Some(app_page) = app.state::<GatewayState>().page.lock().unwrap().clone() else { return false };
    let Some(request) = parse_request(&app_page, asked) else { return false };
    let Some(main) = app.get_webview_window("main") else { return false };
    // Only the app's page may ask, should the main window ever show another.
    if !main.url().is_ok_and(|shown| shown.origin() == app_page.origin()) {
        return false;
    }
    let Some(url) = Url::parse(&request.url).ok().filter(is_public_page) else {
        tell(&main, "That page can't be opened", "Only a page on the web can be opened here, not one on this computer or its network.");
        return true;
    };
    let app = app.clone();
    // Not from inside the main web view's own callback.
    tauri::async_runtime::spawn(async move {
        if let Err(err) = open_window(&app, request.to, url) {
            eprintln!("[desktop] could not open a window to save a page from: {err}");
        }
    });
    true
}

fn open_window(app: &AppHandle, to: SaveTo, url: Url) -> tauri::Result<()> {
    static OPENED: AtomicUsize = AtomicUsize::new(0);
    let label = format!("capture-{}", OPENED.fetch_add(1, Ordering::Relaxed));
    let blank = Url::parse("about:blank").expect("valid URL");
    let (opener, own_label) = (app.clone(), label.clone());
    let window = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(blank))
        .title(format!("Opening {}…", url.host_str().unwrap_or_default()))
        .inner_size(1060.0, 800.0)
        // In memory only, and this window's alone: closing it signs out of everything.
        .incognito(true)
        .on_navigation(may_navigate)
        .on_download(|_, _| false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        // A link for a new window opens in this one.
        .on_new_window(move |url, _features| {
            if let Some(window) = opener.get_webview_window(&own_label).filter(|_| is_public_page(&url)) {
                let _ = window.navigate(url);
            }
            NewWindowResponse::Deny
        })
        // The title says which site this really is: a page could claim to be another to get a password.
        .on_page_load(|window, payload| {
            if let (PageLoadEvent::Started, Some(host)) = (payload.event(), payload.url().host_str()) {
                let _ = window.set_title(host);
            }
        })
        .build()?;
    let (app, opened) = (app.clone(), window.clone());
    window.with_webview(move |webview| {
        let mtm = MainThreadMarker::new().expect("web views are on the main thread");
        // SAFETY: Tauri gives this window's own objects, alive during this call; they are only used on the main thread.
        let (view, controller, ns_window) = unsafe {
            (
                &*webview.inner().cast::<WKWebView>(),
                Retained::retain(webview.controller().cast::<WKUserContentController>()).expect("a web view has a controller"),
                &*webview.ns_window().cast::<NSWindow>(),
            )
        };
        ns_window.addTitlebarAccessoryViewController(&SaveControl::new(mtm, app, opened.label().to_string(), to));
        // SAFETY: plain calls on this window's own objects.
        unsafe {
            controller.removeAllUserScripts();
            controller.removeAllScriptMessageHandlers();
        }
        let load = RcBlock::new(move |rules: *mut WKContentRuleList, _: *mut NSError| {
            // SAFETY: WebKit gives the compiled rules, or null if they couldn't be.
            let Some(rules) = (unsafe { rules.as_ref() }) else {
                tell(&opened, "This page can't be opened", "The window couldn't be closed off from this computer.");
                return;
            };
            // SAFETY: as above.
            unsafe { controller.addContentRuleList(rules) };
            let _ = opened.navigate(url.clone());
        });
        // SAFETY: the rules are text, and WebKit calls the block on the main thread.
        unsafe {
            let preferences = view.configuration().preferences();
            // Full screen would hide the title bar, with the site's name and the button. (macOS 12.3 and later.)
            if preferences.respondsToSelector(sel!(setElementFullscreenEnabled:)) {
                preferences.setElementFullscreenEnabled(false);
            }
            let store = WKContentRuleListStore::defaultStore(mtm).expect("WebKit has a store for rules");
            store.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(
                Some(&NSString::from_str("openmente-capture")),
                Some(&NSString::from_str(&blocked_requests())),
                Some(&load),
            );
        }
    })
}

struct SaveControlIvars {
    app: AppHandle,
    label: String,
    to: SaveTo,
}

define_class!(
    /// The button in a capture window's title bar. The window owns it, and it knows where the page is to be saved.
    #[unsafe(super(NSTitlebarAccessoryViewController))]
    #[thread_kind = MainThreadOnly]
    #[ivars = SaveControlIvars]
    struct SaveControl;

    unsafe impl NSObjectProtocol for SaveControl {}

    impl SaveControl {
        #[unsafe(method(savePage:))]
        fn save_page(&self, button: &NSButton) {
            button.setEnabled(false);
            let SaveControlIvars { app, label, to } = self.ivars();
            if let Some(window) = app.get_webview_window(label) {
                read_and_save(window, to.clone());
            }
        }
    }
);

impl SaveControl {
    fn new(mtm: MainThreadMarker, app: AppHandle, label: String, to: SaveTo) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(SaveControlIvars { app, label, to });
        // SAFETY: the superclass's plain initializer.
        let this: Retained<Self> = unsafe { msg_send![super(this), init] };
        // SAFETY: the target is this controller, which has the method and outlives the button it holds.
        let button = unsafe {
            NSButton::buttonWithTitle_target_action(&NSString::from_str("Save this page to OpenMente"), Some(&this), Some(sel!(savePage:)), mtm)
        };
        // Set in from the window's corner.
        let holder = NSStackView::stackViewWithViews(&NSArray::from_slice(&[&*button as &NSView]), mtm);
        holder.setEdgeInsets(NSEdgeInsets { top: 0.0, left: 0.0, bottom: 0.0, right: 10.0 });
        // The title bar makes room for the size it has when it is put there.
        holder.setFrameSize(holder.fittingSize());
        this.setView(&holder);
        this.setLayoutAttribute(NSLayoutAttribute::Right);
        this
    }
}

/// Reads the page as it stands, and hands it to the gateway.
fn read_and_save(window: WebviewWindow, to: SaveTo) {
    let reader = window.clone();
    let result = window.with_webview(move |webview| {
        let mtm = MainThreadMarker::new().expect("web views are on the main thread");
        let done = RcBlock::new(move |value: *mut AnyObject, _: *mut NSError| {
            // SAFETY: WebKit gives the script's value, or null if it failed (the window was closed, say).
            let text = unsafe { value.as_ref() }.and_then(|value| value.downcast_ref::<NSString>()).map(|text| text.to_string());
            let (window, to) = (reader.clone(), to.clone());
            tauri::async_runtime::spawn(async move {
                let saved = save(window.app_handle(), &to, text).await;
                finish(&window, saved);
            });
        });
        // SAFETY: this window's own web view, on the main thread.
        unsafe {
            let view = &*webview.inner().cast::<WKWebView>();
            view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&read_page_script()),
                None,
                &WKContentWorld::defaultClientWorld(mtm),
                Some(&done),
            );
        }
    });
    if let Err(err) = result {
        eprintln!("[desktop] could not read the page to save: {err}");
    }
}

/// The gateway's answer: a new space's slug, or why the page wasn't saved, in words for the learner.
#[derive(Deserialize)]
struct Answer {
    slug: Option<String>,
    message: Option<String>,
}

/// Hands the page to the gateway. Gives what to tell the app's page: which goal or space has it, and if that is new.
async fn save(app: &AppHandle, to: &SaveTo, read: Option<String>) -> Result<serde_json::Value, String> {
    const NO_ANSWER: &str = "OpenMente didn't answer. Try again.";
    let page = parse_page(&read.ok_or("The page couldn't be read. Try again.")?)?;
    let app_page = app.state::<GatewayState>().page.lock().unwrap().clone().ok_or(NO_ANSWER)?;
    let token = app.state::<GatewayState>().token.clone();
    let (path, body) = match to {
        SaveTo::Goal(goal) => (format!("api/goals/{goal}/library/page"), json!({ "url": page.url.as_str(), "html": page.html })),
        SaveTo::NewSpace { depth } => ("api/spaces".to_string(), json!({ "url": page.url.as_str(), "html": page.html, "depth": depth })),
    };
    let response = reqwest::Client::builder()
        // Straight to this computer, whatever proxy it is set to use.
        .no_proxy()
        .timeout(SAVE_TIMEOUT)
        .build()
        .map_err(|_| NO_ANSWER)?
        .post(app_page.join(&path).map_err(|_| NO_ANSWER)?)
        .header(TOKEN_HEADER, token)
        .json(&body)
        .send()
        .await
        .map_err(|_| NO_ANSWER)?;
    let is_saved = response.status().is_success();
    let answer: Answer = response.json().await.map_err(|_| NO_ANSWER)?;
    if !is_saved {
        return Err(answer.message.unwrap_or_else(|| "The page couldn't be saved.".to_string()));
    }
    Ok(match to {
        SaveTo::Goal(goal) => json!({ "slug": goal, "isNew": false }),
        SaveTo::NewSpace { .. } => json!({ "slug": answer.slug.ok_or(NO_ANSWER)?, "isNew": true }),
    })
}

fn finish(window: &WebviewWindow, saved: Result<serde_json::Value, String>) {
    let app = window.app_handle();
    match saved {
        Err(message) => {
            enable_button(window);
            tell(window, "This page wasn't saved", &message);
        }
        Ok(detail) => {
            let _ = window.destroy();
            show_main(app);
            // The app's page shows what was saved (`SaveFromWindow.tsx` in the web app).
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.eval(format!("window.dispatchEvent(new CustomEvent('openmente:page-saved', {{ detail: {detail} }}))"));
            }
        }
    }
}

fn enable_button(window: &WebviewWindow) {
    let _ = window.with_webview(|webview| {
        // SAFETY: this window's own NSWindow, on the main thread.
        let ns_window = unsafe { &*webview.ns_window().cast::<NSWindow>() };
        for control in ns_window.titlebarAccessoryViewControllers() {
            for view in control.view().subviews() {
                if let Some(button) = view.downcast_ref::<NSButton>() {
                    button.setEnabled(true);
                }
            }
        }
    });
}

/// A message on the window itself.
fn tell(window: &WebviewWindow, title: &str, text: &str) {
    let (title, text) = (title.to_string(), text.to_string());
    let _ = window.with_webview(move |webview| {
        let alert = NSAlert::new(MainThreadMarker::new().expect("web views are on the main thread"));
        alert.setMessageText(&NSString::from_str(&title));
        alert.setInformativeText(&NSString::from_str(&text));
        // SAFETY: this window's own NSWindow, on the main thread.
        let ns_window = unsafe { &*webview.ns_window().cast::<NSWindow>() };
        alert.beginSheetModalForWindow_completionHandler(ns_window, None);
    });
}

#[cfg(test)]
mod tests {
    use super::{blocked_requests, is_public_page, may_navigate, parse_page, parse_request, CaptureRequest, SaveTo, MAX_PAGE_BYTES};
    use tauri::Url;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn only_the_apps_own_address_asks_for_a_window() {
        let page = url("http://127.0.0.1:51234/");
        let asked = |s: &str| parse_request(&page, &url(s));
        assert_eq!(
            asked("http://127.0.0.1:51234/save-from-window?goal=my-goal-2&url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1%26c"),
            Some(CaptureRequest { to: SaveTo::Goal("my-goal-2".into()), url: "https://example.com/a?b=1&c".into() })
        );
        assert_eq!(
            asked("http://127.0.0.1:51234/save-from-window?depth=gist&url=https%3A%2F%2Fexample.com"),
            Some(CaptureRequest { to: SaveTo::NewSpace { depth: "gist".into() }, url: "https://example.com".into() })
        );
        assert_eq!(asked("http://127.0.0.1:9999/save-from-window?goal=g&url=https://example.com"), None);
        assert_eq!(asked("https://evil.test/save-from-window?goal=g&url=https://example.com"), None);
        assert_eq!(asked("http://127.0.0.1:51234/other?goal=g&url=https://example.com"), None);
        // A goal is put in an address: nothing but letters, digits and dashes.
        for goal in ["", "a/b", "..", "a'b", "a%27b", "a%0Ab", "é"] {
            assert_eq!(asked(&format!("http://127.0.0.1:51234/save-from-window?goal={goal}&url=https://example.com")), None, "{goal}");
        }
        assert_eq!(asked("http://127.0.0.1:51234/save-from-window?goal=g"), None);
        assert_eq!(asked("http://127.0.0.1:51234/save-from-window?url=https://example.com"), None);
    }

    #[test]
    fn only_pages_on_the_web_are_opened() {
        for ok in ["https://arxiv.org/abs/1706.03762", "http://example.com:8080/", "https://8.8.8.8/", "https://172.32.0.1/", "https://[2606:4700::1111]/"] {
            assert!(is_public_page(&url(ok)), "{ok}");
        }
        for no in [
            "http://127.0.0.1:51234/", "http://127.1/", "http://2130706433/", "http://0x7f.0.0.1/", "http://0.0.0.0/",
            "http://localhost/", "http://LOCALHOST./", "http://a.localhost/", "http://printer.local/", "http://router/",
            "http://10.0.0.1/", "http://192.168.1.1/", "http://172.16.0.1/", "http://172.31.255.1/", "http://169.254.169.254/",
            "http://100.64.0.1/", "http://224.0.0.1/", "http://255.255.255.255/", "http://[::1]/", "http://[::]/",
            "http://[::ffff:127.0.0.1]/", "http://[fe80::1]/", "http://[fd00::1]/", "http://[2002:7f00:1::]/", "http://[64:ff9b::7f00:1]/",
            "file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi", "tauri://localhost/", "ipc://localhost/", "mailto:a@example.com", "about:blank",
        ] {
            assert!(!is_public_page(&url(no)), "{no}");
        }
    }

    #[test]
    fn frames_may_hold_their_own_content_but_go_nowhere_local() {
        assert!(may_navigate(&url("about:srcdoc")));
        assert!(may_navigate(&url("https://example.com/")));
        for no in ["http://127.0.0.1:51234/", "file:///etc/passwd", "tauri://localhost/", "itms-apps://x", "javascript:1"] {
            assert!(!may_navigate(&url(no)), "{no}");
        }
    }

    #[test]
    fn blocked_requests_are_a_list_of_rules() {
        let rules: Vec<serde_json::Value> = serde_json::from_str(&blocked_requests()).unwrap();
        assert!(rules.iter().all(|rule| rule["action"]["type"] == "block"));
        assert_eq!(rules[0]["trigger"]["url-filter"], "^[a-z]+://([^/@]*@)?localhost\\.?[:/]");
    }

    #[test]
    fn a_page_is_its_address_and_its_html() {
        let page = parse_page("https://example.com/a\n<html>\n<body>hi</body></html>").unwrap();
        assert_eq!(page.url.as_str(), "https://example.com/a");
        assert_eq!(page.html, "<html>\n<body>hi</body></html>");
        assert!(parse_page("about:blank\n<html></html>").is_err());
        assert!(parse_page("http://127.0.0.1:1/\n<html></html>").is_err());
        assert!(parse_page("").is_err());
    }

    #[test]
    fn a_page_that_is_too_large_is_refused() {
        assert_eq!(parse_page("https://example.com/"), Err("This page is too large to save."));
        // Counted in bytes, where the script counts letters.
        let wide = "é".repeat(MAX_PAGE_BYTES / 2 + 1);
        assert_eq!(parse_page(&format!("https://example.com/\n{wide}")), Err("This page is too large to save."));
        let fits = "a".repeat(MAX_PAGE_BYTES);
        assert!(parse_page(&format!("https://example.com/\n{fits}")).is_ok());
    }
}
