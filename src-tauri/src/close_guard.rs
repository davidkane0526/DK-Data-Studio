// The native close request is the authority for a one-use renderer reply.
use std::time::{Duration, Instant};

pub const CLOSE_TIMEOUT_MS: u64 = 60_000;
const CLOSE_TIMEOUT: Duration = Duration::from_millis(CLOSE_TIMEOUT_MS);

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CloseIntent {
    Quit,
    /// The ordinary quit, then a new start in the plugin already selected.
    #[cfg(any(test, feature = "official-hot-main"))]
    Restart,
    /// Exact approved bundled tool restart without an open owner.
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    SignedPulseRestart { version:String, digest:String },
    #[cfg(any(
        test,
        all(windows, target_arch = "x86_64", feature = "preview-updater")
    ))]
    Install {
        generation: u64,
        version: String,
    },
}

struct Request {
    token: String,
    expires: Instant,
    intent: CloseIntent,
}

#[derive(Default)]
pub struct CloseGuard {
    request: Option<Request>,
}

impl CloseGuard {
    #[cfg(test)]
    pub fn begin(&mut self, token: String, now: Instant) -> bool {
        self.begin_with_intent(token, CloseIntent::Quit, now)
    }
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    pub fn pending_install(&self, now: Instant) -> bool {
        self.request
            .as_ref()
            .is_some_and(|r| now < r.expires && matches!(r.intent, CloseIntent::Install { .. }))
    }
    pub fn pending(&self, now: Instant) -> bool {
        self.request
            .as_ref()
            .is_some_and(|request| now < request.expires)
    }
    pub fn begin_with_intent(&mut self, token: String, intent: CloseIntent, now: Instant) -> bool {
        if self.pending(now) {
            return false;
        }
        self.request = Some(Request {
            token,
            expires: now + CLOSE_TIMEOUT,
            intent,
        });
        true
    }

    pub fn cancel(&mut self, token: &str) {
        if self
            .request
            .as_ref()
            .is_some_and(|request| request.token == token)
        {
            self.invalidate();
        }
    }

    pub fn invalidate(&mut self) {
        self.request = None;
    }

    #[cfg(test)]
    pub fn reply(&mut self, token: &str, allow: bool, now: Instant) -> bool {
        self.resolve(token, allow, now).is_some()
    }
    pub fn resolve(&mut self, token: &str, allow: bool, now: Instant) -> Option<CloseIntent> {
        if self.request.as_ref()?.token != token {
            return None;
        }
        let request = self.request.take()?;
        (now < request.expires && allow).then_some(request.intent)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn close_is_single_flight_and_requires_one_exact_positive_reply() {
        let now = Instant::now();
        let mut gate = CloseGuard::default();
        assert!(!gate.reply("unsolicited", true, now));
        assert!(gate.begin("open".into(), now));
        assert!(!gate.begin("duplicate".into(), now));
        assert!(!gate.reply("wrong window request", true, now));
        assert!(gate.reply("open", true, now));
        assert!(!gate.reply("open", true, now));
    }

    #[test]
    fn rejection_and_send_failure_do_not_arm_a_future_close() {
        let now = Instant::now();
        let mut gate = CloseGuard::default();
        assert!(gate.begin("cancel".into(), now));
        assert!(!gate.reply("cancel", false, now));
        assert!(!gate.reply("cancel", true, now));
        assert!(gate.begin("send failure".into(), now));
        gate.cancel("older request");
        assert!(!gate.begin("duplicate".into(), now));
        gate.cancel("send failure");
        assert!(!gate.reply("send failure", true, now));
        assert!(gate.begin("new".into(), now));
    }

    #[test]
    fn intent_is_bound_to_single_approved_token() {
        let now = Instant::now();
        let install = CloseIntent::Install {
            generation: 2,
            version: "0.1.2".into(),
        };
        let mut gate = CloseGuard::default();
        assert!(gate.begin_with_intent("install".into(), install.clone(), now));
        assert!(gate.pending(now));
        assert!(!gate.begin("quit".into(), now));
        assert_eq!(gate.resolve("quit", true, now), None);
        assert_eq!(gate.resolve("install", true, now), Some(install.clone()));
        assert_eq!(gate.resolve("install", true, now), None);
        assert!(gate.begin_with_intent("cancel".into(), install.clone(), now));
        assert_eq!(gate.resolve("cancel", false, now), None);
        assert!(gate.begin("quit".into(), now));
        assert_eq!(gate.resolve("quit", true, now), Some(CloseIntent::Quit));
        assert!(gate.begin_with_intent("expired".into(), install, now));
        assert_eq!(gate.resolve("expired", true, now + CLOSE_TIMEOUT), None);
    }
    #[test]
    fn deadline_and_document_reload_make_old_replies_ineligible() {
        let now = Instant::now();
        let expired = now + CLOSE_TIMEOUT;
        let mut gate = CloseGuard::default();
        assert!(gate.begin("late".into(), now));
        assert!(!gate.reply("late", true, expired));
        assert!(gate.begin("also late".into(), now));
        assert!(gate.begin("new document".into(), expired));
        assert!(!gate.reply("also late", true, expired));
        gate.invalidate();
        assert!(!gate.reply("new document", true, expired));
        assert!(gate.begin("current".into(), expired));
        assert!(gate.reply("current", true, expired));
    }
}
