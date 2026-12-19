//! API keys in the system's credential store (D153): the macOS Keychain, Windows Credential Manager, or the Secret
//! Service on Linux. The host owns them; the gateway asks for one when it needs it, over its own pipes:
//!
//! - gateway → host, a line on its stdout: `OPENMENTE_KEY {"id":1,"token":"…","op":"get","provider":"anthropic"}`,
//!   `"fresh":true` to read the store, not what was read before this launch; or `"op":"set"` with `"key":"…"`. The
//!   launch's token (D152) proves the line is the gateway's own.
//! - host → gateway, a line on its stdin: `{"id":1,"ok":true,"key":"…"}` (no `key`: none is stored), or
//!   `{"id":1,"ok":false,"error":"unavailable"}`. Every line with the token and an id is answered, a request that
//!   isn't one with `"error":"invalid"`, so the gateway never waits on a request dropped.
//!
//! A key is never written to the log, and no type here that holds one can be printed with `{:?}`.

use std::collections::HashMap;
use std::sync::Mutex;

use keyring::{Entry, Error};
use serde::{Deserialize, Serialize};

/// The service every key is stored under; the account is the provider's id.
pub const SERVICE: &str = "OpenMente";
const KEY_PREFIX: &str = "OPENMENTE_KEY ";
/// An account no provider can have (a provider's id has no dot): read to find out whether the store works.
const PROBE_ACCOUNT: &str = ".probe";
/// The longest key taken (the setup page takes 500 characters).
const MAX_KEY_LEN: usize = 500;
const MAX_PROVIDER_LEN: usize = 64;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum Op {
    Get {
        #[serde(default)]
        fresh: bool,
    },
    Set {
        key: String,
    },
}

#[derive(Deserialize)]
pub struct KeyRequest {
    pub id: u64,
    pub provider: String,
    #[serde(flatten)]
    pub op: Op,
}

#[derive(Serialize)]
pub struct KeyReply {
    pub id: u64,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<&'static str>,
}

impl KeyReply {
    /// The reply as the line written to the gateway's stdin.
    pub fn to_line(&self) -> String {
        format!("{}\n", serde_json::to_string(self).expect("a reply is plain JSON"))
    }
}

/// A provider's id as the gateway's config allows it: lower-case letters, digits, `_` and `-`.
fn is_provider_id(id: &str) -> bool {
    let mut chars = id.chars();
    let first_ok = chars.next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit());
    let rest_ok = chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-');
    first_ok && rest_ok && id.len() <= MAX_PROVIDER_LEN
}

/// A line from the gateway with this launch's token and an id: a request, or one that must be refused.
pub enum Parsed {
    Valid(KeyRequest),
    Invalid { id: u64 },
}

/// A key request from the gateway's stdout, if the line is one and carries this launch's token. A line with the
/// token and an id that isn't a request (a provider id the store won't take, an unknown op) is `Invalid`: it is
/// answered, so the gateway doesn't wait for it.
pub fn parse_key_request(line: &str, token: &str) -> Option<Parsed> {
    let json = line.trim().strip_prefix(KEY_PREFIX)?;
    let value = serde_json::from_str::<serde_json::Value>(json).ok()?;
    if value.get("token").and_then(|t| t.as_str()) != Some(token) {
        return None;
    }
    let id = value.get("id").and_then(|id| id.as_u64())?;
    match serde_json::from_value::<KeyRequest>(value) {
        Ok(request) if is_provider_id(&request.provider) => Some(Parsed::Valid(request)),
        _ => Some(Parsed::Invalid { id }),
    }
}

/// The answer to a request that isn't one.
pub fn invalid(id: u64) -> KeyReply {
    KeyReply { id, ok: false, key: None, error: Some("invalid") }
}

/// The keys read from the store this launch, by provider (not the ones stored: a key is kept only once the store
/// has given it back). The store is asked once per key per launch: after an update,
/// macOS asks the person before the app may read a key (D153), and "Allow" (not "Always Allow") holds for one read
/// only, so without this they would be asked at every model call.
#[derive(Default)]
pub struct KeyCache(Mutex<HashMap<String, String>>);

/// Answers a request from the system's store. May wait for the person (a macOS Keychain prompt): call it off the
/// event loop. Requests are answered one at a time, so the person is asked about one key at a time.
pub fn answer(request: KeyRequest, cache: &KeyCache) -> KeyReply {
    answer_from(request, cache, |provider| Entry::new(SERVICE, provider))
}

/// Answers a request from the entries `open` gives (the system's store, or a test's mock).
fn answer_from(request: KeyRequest, cache: &KeyCache, open: impl Fn(&str) -> keyring::Result<Entry>) -> KeyReply {
    let mut known = cache.0.lock().unwrap();
    if let (Op::Get { fresh: false }, Some(key)) = (&request.op, known.get(&request.provider)) {
        return KeyReply { id: request.id, ok: true, key: Some(key.clone()), error: None };
    }
    let reply = match open(&request.provider) {
        Ok(entry) => answer_with(request.id, &request.op, &entry),
        Err(err) => failure(request.id, &err),
    };
    remember(&mut known, request, &reply);
    reply
}

/// Keeps a key the store gave for the rest of the launch; a key stored is forgotten until the store gives it back.
fn remember(known: &mut HashMap<String, String>, request: KeyRequest, reply: &KeyReply) {
    match (request.op, &reply.key) {
        (Op::Get { .. }, Some(key)) if reply.ok => {
            known.insert(request.provider, key.clone());
        }
        (Op::Set { .. }, _) => {
            known.remove(&request.provider);
        }
        _ => {}
    }
}

/// Answers a request with the given entry.
pub fn answer_with(id: u64, op: &Op, entry: &Entry) -> KeyReply {
    match op {
        Op::Get { .. } => match entry.get_password() {
            Ok(key) => KeyReply { id, ok: true, key: Some(key), error: None },
            Err(Error::NoEntry) => KeyReply { id, ok: true, key: None, error: None },
            Err(err) => failure(id, &err),
        },
        Op::Set { key } if key.is_empty() || key.len() > MAX_KEY_LEN => invalid(id),
        Op::Set { key } => match entry.set_password(key) {
            Ok(()) => KeyReply { id, ok: true, key: None, error: None },
            Err(err) => failure(id, &err),
        },
    }
}

/// A failed request: the kind of error only (the store's own message is left out, in case it ever quotes a secret).
fn failure(id: u64, err: &Error) -> KeyReply {
    eprintln!("[desktop] the system keychain failed: {}", error_code(err));
    KeyReply { id, ok: false, key: None, error: Some(error_code(err)) }
}

fn error_code(err: &Error) -> &'static str {
    match err {
        Error::NoStorageAccess(_) | Error::PlatformFailure(_) => "unavailable",
        _ => "failed",
    }
}

/// Whether the system's store can be used here: reading an entry that isn't there works (Linux without a Secret
/// Service, or a store that is turned off, doesn't).
pub fn keychain_works() -> bool {
    match Entry::new(SERVICE, PROBE_ACCOUNT) {
        Ok(entry) => store_answers(&entry),
        Err(_) => false,
    }
}

/// Whether reading the entry gets an answer: its key, or that there is none.
pub fn store_answers(entry: &Entry) -> bool {
    matches!(entry.get_password(), Ok(_) | Err(Error::NoEntry))
}

#[cfg(test)]
mod tests {
    use super::*;
    use keyring::mock::{self, MockCredential};

    const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    /// An entry in keyring's mock store: never the system's.
    fn mock_entry() -> Entry {
        let builder = mock::default_credential_builder();
        Entry::new_with_credential(builder.build(None, SERVICE, "anthropic").unwrap())
    }

    fn fail_next(entry: &Entry, err: Error) {
        let mock: &MockCredential = entry.get_credential().downcast_ref().unwrap();
        mock.set_error(err);
    }

    const GET: Op = Op::Get { fresh: false };

    fn request(line: &str) -> Option<KeyRequest> {
        match parse_key_request(line, TOKEN)? {
            Parsed::Valid(request) => Some(request),
            Parsed::Invalid { .. } => None,
        }
    }

    /// The id of a line refused as `Invalid` (answered "invalid"), if it is one.
    fn refused_id(line: &str) -> Option<u64> {
        match parse_key_request(line, TOKEN)? {
            Parsed::Invalid { id } => Some(id),
            Parsed::Valid(_) => None,
        }
    }

    fn get_request(id: u64, fresh: bool) -> KeyRequest {
        KeyRequest { id, provider: "anthropic".into(), op: Op::Get { fresh } }
    }

    fn set_request(id: u64, key: &str) -> KeyRequest {
        KeyRequest { id, provider: "anthropic".into(), op: Op::Set { key: key.into() } }
    }

    #[test]
    fn reads_a_get_and_a_set_with_the_launchs_token() {
        let get = request(&format!(r#"OPENMENTE_KEY {{"id":1,"token":"{TOKEN}","op":"get","provider":"anthropic"}}"#)).unwrap();
        assert_eq!((get.id, get.provider.as_str()), (1, "anthropic"));
        assert!(matches!(get.op, Op::Get { fresh: false }));
        let fresh = request(&format!(r#"OPENMENTE_KEY {{"id":2,"token":"{TOKEN}","op":"get","provider":"anthropic","fresh":true}}"#)).unwrap();
        assert!(matches!(fresh.op, Op::Get { fresh: true }));
        let set = request(&format!(r#"OPENMENTE_KEY {{"id":3,"token":"{TOKEN}","op":"set","provider":"openai","key":"sk-x"}}"#)).unwrap();
        assert!(matches!(set.op, Op::Set { ref key } if key == "sk-x"));
    }

    #[test]
    fn ignores_a_line_without_the_token_or_an_id() {
        for line in [
            r#"OPENMENTE_KEY {"id":1,"token":"wrong","op":"get","provider":"anthropic"}"#,
            r#"OPENMENTE_KEY {"id":1,"op":"get","provider":"anthropic"}"#,
            "OPENMENTE_READY {\"port\":1}",
            "[gateway] OPENMENTE_KEY {}",
            "OPENMENTE_KEY not json",
        ] {
            assert!(parse_key_request(line, TOKEN).is_none(), "{line}");
        }
        assert!(parse_key_request(&format!(r#"OPENMENTE_KEY {{"token":"{TOKEN}","op":"get","provider":"x"}}"#), TOKEN).is_none());
    }

    #[test]
    fn answers_invalid_to_a_line_with_the_token_that_isnt_a_request() {
        for provider in ["", ".probe", "Anthropic", "a/b", "../x", &"a".repeat(65)] {
            let line = format!(r#"OPENMENTE_KEY {{"id":4,"token":"{TOKEN}","op":"get","provider":"{provider}"}}"#);
            assert_eq!(refused_id(&line), Some(4), "{provider}");
        }
        assert_eq!(refused_id(&format!(r#"OPENMENTE_KEY {{"id":5,"token":"{TOKEN}","op":"delete","provider":"x"}}"#)), Some(5));
        assert_eq!(refused_id(&format!(r#"OPENMENTE_KEY {{"id":6,"token":"{TOKEN}","op":"set","provider":"x"}}"#)), Some(6));
        assert_eq!(refused_id(&format!(r#"OPENMENTE_KEY {{"id":7,"token":"{TOKEN}"}}"#)), Some(7));
        assert_eq!(invalid(4).to_line(), "{\"id\":4,\"ok\":false,\"error\":\"invalid\"}\n");
        assert!(refused_id(&format!(r#"OPENMENTE_KEY {{"id":8,"token":"{TOKEN}","op":"get","provider":"{}"}}"#, "a".repeat(64))).is_none());
    }

    #[test]
    fn a_key_set_is_read_back_and_none_is_no_error() {
        let entry = mock_entry();
        let none = answer_with(1, &GET, &entry);
        assert!(none.ok && none.key.is_none());
        assert!(answer_with(2, &Op::Set { key: "sk-secret".into() }, &entry).ok);
        let got = answer_with(3, &GET, &entry);
        assert_eq!((got.id, got.ok, got.key.as_deref()), (3, true, Some("sk-secret")));
        assert_eq!(got.to_line(), "{\"id\":3,\"ok\":true,\"key\":\"sk-secret\"}\n");
    }

    #[test]
    fn a_store_that_fails_says_so_without_its_message() {
        let entry = mock_entry();
        fail_next(&entry, Error::PlatformFailure("sk-secret leaked in a message".into()));
        let reply = answer_with(1, &Op::Set { key: "sk-secret".into() }, &entry);
        assert_eq!((reply.ok, reply.error), (false, Some("unavailable")));
        assert!(!reply.to_line().contains("sk-secret"));
        fail_next(&entry, Error::BadEncoding(vec![0xff]));
        assert_eq!(answer_with(2, &GET, &entry).error, Some("failed"));
    }

    #[test]
    fn an_empty_or_huge_key_is_not_stored() {
        let entry = mock_entry();
        assert_eq!(answer_with(1, &Op::Set { key: String::new() }, &entry).error, Some("invalid"));
        assert_eq!(answer_with(2, &Op::Set { key: "k".repeat(501) }, &entry).error, Some("invalid"));
        assert!(answer_with(3, &GET, &entry).key.is_none());
    }

    #[test]
    fn only_a_key_the_store_gave_is_kept_for_the_launch() {
        let mut known = HashMap::new();
        remember(&mut known, get_request(1, false), &KeyReply { id: 1, ok: true, key: None, error: None });
        remember(&mut known, get_request(2, false), &KeyReply { id: 2, ok: false, key: None, error: Some("unavailable") });
        assert!(known.is_empty());
        remember(&mut known, get_request(3, false), &KeyReply { id: 3, ok: true, key: Some("sk-read".into()), error: None });
        assert_eq!(known.get("anthropic").map(String::as_str), Some("sk-read"));
        // A key stored is forgotten, not kept: the next read asks the store.
        remember(&mut known, set_request(4, "sk-new"), &KeyReply { id: 4, ok: true, key: None, error: None });
        assert!(known.is_empty());
    }

    #[test]
    fn a_key_kept_is_answered_without_the_store_unless_fresh() {
        let cache = KeyCache::default();
        cache.0.lock().unwrap().insert("anthropic".into(), "sk-kept".into());
        let reply = answer_from(get_request(7, false), &cache, |_| panic!("the store isn't asked"));
        assert_eq!((reply.id, reply.ok, reply.key.as_deref()), (7, true, Some("sk-kept")));
        // Fresh: the store is read, and a store that fails says so whatever was kept.
        let failing = |_: &str| {
            let entry = mock_entry();
            fail_next(&entry, Error::PlatformFailure("locked".into()));
            Ok(entry)
        };
        let reply = answer_from(get_request(8, true), &cache, failing);
        assert_eq!((reply.ok, reply.key.as_deref(), reply.error), (false, None, Some("unavailable")));
    }

    #[test]
    fn a_key_stored_is_read_back_from_the_store_not_from_memory() {
        // keyring's mock keeps nothing between entries: a store whose write was lost. Reading back after a set
        // finds nothing, so the gateway's move leaves the file.
        let cache = KeyCache::default();
        let store = |_: &str| Ok(mock_entry());
        assert!(answer_from(set_request(1, "sk-secret"), &cache, store).ok);
        let back = answer_from(get_request(2, true), &cache, store);
        assert_eq!((back.ok, back.key.as_deref()), (true, None));
        let again = answer_from(get_request(3, false), &cache, store);
        assert_eq!(again.key.as_deref(), None);
    }

    #[test]
    fn the_store_works_when_a_read_gets_an_answer() {
        let entry = mock_entry();
        assert!(store_answers(&entry));
        fail_next(&entry, Error::NoStorageAccess("no Secret Service".into()));
        assert!(!store_answers(&entry));
        fail_next(&entry, Error::PlatformFailure("locked".into()));
        assert!(!store_answers(&entry));
    }
}
