//! API keys in the system's credential store (D153): the macOS Keychain, Windows Credential Manager, or the Secret
//! Service on Linux. The host owns them; the gateway asks for one when it needs it, over its own pipes:
//!
//! - gateway → host, a line on its stdout: `OPENMENTE_KEY {"id":1,"token":"…","op":"get","provider":"anthropic"}`,
//!   or `"op":"set"` with `"key":"…"`. The launch's token (D152) proves the line is the gateway's own.
//! - host → gateway, a line on its stdin: `{"id":1,"ok":true,"key":"…"}` (no `key`: none is stored), or
//!   `{"id":1,"ok":false,"error":"unavailable"}`.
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
    Get,
    Set { key: String },
}

#[derive(Deserialize)]
pub struct KeyRequest {
    pub id: u64,
    token: String,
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

/// A key request from the gateway's stdout, if the line is one and carries this launch's token.
pub fn parse_key_request(line: &str, token: &str) -> Option<KeyRequest> {
    let json = line.trim().strip_prefix(KEY_PREFIX)?;
    let request = serde_json::from_str::<KeyRequest>(json).ok()?;
    if request.token != token || !is_provider_id(&request.provider) {
        return None;
    }
    Some(request)
}

/// The keys read or stored this launch, by provider. The store is asked once per key per launch: after an update,
/// macOS asks the person before the app may read a key (D153), and "Allow" (not "Always Allow") holds for one read
/// only, so without this they would be asked at every model call.
#[derive(Default)]
pub struct KeyCache(Mutex<HashMap<String, String>>);

/// Answers a request from the system's store. May wait for the person (a macOS Keychain prompt): call it off the
/// event loop. Requests are answered one at a time, so the person is asked about one key at a time.
pub fn answer(request: KeyRequest, cache: &KeyCache) -> KeyReply {
    let mut known = cache.0.lock().unwrap();
    if let (Op::Get, Some(key)) = (&request.op, known.get(&request.provider)) {
        return KeyReply { id: request.id, ok: true, key: Some(key.clone()), error: None };
    }
    let reply = match Entry::new(SERVICE, &request.provider) {
        Ok(entry) => answer_with(request.id, &request.op, &entry),
        Err(err) => failure(request.id, &err),
    };
    remember(&mut known, request, &reply);
    reply
}

/// Keeps a key read or stored for the rest of the launch.
fn remember(known: &mut HashMap<String, String>, request: KeyRequest, reply: &KeyReply) {
    if !reply.ok {
        return;
    }
    match (request.op, &reply.key) {
        (Op::Get, Some(key)) => known.insert(request.provider, key.clone()),
        (Op::Set { key }, _) => known.insert(request.provider, key),
        (Op::Get, None) => None,
    };
}

/// Answers a request with the given entry.
pub fn answer_with(id: u64, op: &Op, entry: &Entry) -> KeyReply {
    match op {
        Op::Get => match entry.get_password() {
            Ok(key) => KeyReply { id, ok: true, key: Some(key), error: None },
            Err(Error::NoEntry) => KeyReply { id, ok: true, key: None, error: None },
            Err(err) => failure(id, &err),
        },
        Op::Set { key } if key.is_empty() || key.len() > MAX_KEY_LEN => KeyReply { id, ok: false, key: None, error: Some("invalid") },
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

    fn request(line: &str) -> Option<KeyRequest> {
        parse_key_request(line, TOKEN)
    }

    #[test]
    fn reads_a_get_and_a_set_with_the_launchs_token() {
        let get = request(&format!(r#"OPENMENTE_KEY {{"id":1,"token":"{TOKEN}","op":"get","provider":"anthropic"}}"#)).unwrap();
        assert_eq!((get.id, get.provider.as_str()), (1, "anthropic"));
        assert!(matches!(get.op, Op::Get));
        let set = request(&format!(r#"OPENMENTE_KEY {{"id":2,"token":"{TOKEN}","op":"set","provider":"openai","key":"sk-x"}}"#)).unwrap();
        assert!(matches!(set.op, Op::Set { ref key } if key == "sk-x"));
    }

    #[test]
    fn refuses_a_line_without_the_token_or_with_a_strange_provider() {
        assert!(request(r#"OPENMENTE_KEY {"id":1,"token":"wrong","op":"get","provider":"anthropic"}"#).is_none());
        assert!(request(r#"OPENMENTE_KEY {"id":1,"op":"get","provider":"anthropic"}"#).is_none());
        for provider in ["", ".probe", "Anthropic", "a/b", "../x", &"a".repeat(65)] {
            let line = format!(r#"OPENMENTE_KEY {{"id":1,"token":"{TOKEN}","op":"get","provider":"{provider}"}}"#);
            assert!(request(&line).is_none(), "{provider}");
        }
        assert!(request(&format!(r#"OPENMENTE_KEY {{"id":1,"token":"{TOKEN}","op":"delete","provider":"x"}}"#)).is_none());
        assert!(request("OPENMENTE_READY {\"port\":1}").is_none());
        assert!(request("[gateway] OPENMENTE_KEY {}").is_none());
    }

    #[test]
    fn a_key_set_is_read_back_and_none_is_no_error() {
        let entry = mock_entry();
        let none = answer_with(1, &Op::Get, &entry);
        assert!(none.ok && none.key.is_none());
        assert!(answer_with(2, &Op::Set { key: "sk-secret".into() }, &entry).ok);
        let got = answer_with(3, &Op::Get, &entry);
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
        assert_eq!(answer_with(2, &Op::Get, &entry).error, Some("failed"));
    }

    #[test]
    fn an_empty_or_huge_key_is_not_stored() {
        let entry = mock_entry();
        assert_eq!(answer_with(1, &Op::Set { key: String::new() }, &entry).error, Some("invalid"));
        assert_eq!(answer_with(2, &Op::Set { key: "k".repeat(501) }, &entry).error, Some("invalid"));
        assert!(answer_with(3, &Op::Get, &entry).key.is_none());
    }

    #[test]
    fn a_key_read_or_stored_is_kept_for_the_launch_and_a_failure_is_not() {
        let mut known = HashMap::new();
        let get = |id| KeyRequest { id, token: TOKEN.into(), provider: "anthropic".into(), op: Op::Get };
        remember(&mut known, get(1), &KeyReply { id: 1, ok: true, key: None, error: None });
        assert!(known.is_empty());
        remember(&mut known, get(2), &KeyReply { id: 2, ok: false, key: None, error: Some("unavailable") });
        assert!(known.is_empty());
        remember(&mut known, get(3), &KeyReply { id: 3, ok: true, key: Some("sk-read".into()), error: None });
        assert_eq!(known.get("anthropic").map(String::as_str), Some("sk-read"));
        let set = KeyRequest { id: 4, token: TOKEN.into(), provider: "anthropic".into(), op: Op::Set { key: "sk-new".into() } };
        remember(&mut known, set, &KeyReply { id: 4, ok: true, key: None, error: None });
        assert_eq!(known.get("anthropic").map(String::as_str), Some("sk-new"));
    }

    #[test]
    fn a_key_kept_is_answered_without_the_store() {
        let cache = KeyCache::default();
        cache.0.lock().unwrap().insert("anthropic".into(), "sk-kept".into());
        let reply = answer(KeyRequest { id: 7, token: TOKEN.into(), provider: "anthropic".into(), op: Op::Get }, &cache);
        assert_eq!((reply.id, reply.ok, reply.key.as_deref()), (7, true, Some("sk-kept")));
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
