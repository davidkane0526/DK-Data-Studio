// The native close request is the authority for a one-use renderer reply.
use std::time::{Duration, Instant};

pub const CLOSE_TIMEOUT_MS: u64 = 60_000;
const CLOSE_TIMEOUT: Duration = Duration::from_millis(CLOSE_TIMEOUT_MS);

struct Request {
    token: String,
    expires: Instant,
}

#[derive(Default)]
pub struct CloseGuard {
    request: Option<Request>,
}

impl CloseGuard {
    pub fn begin(&mut self, token: String, now: Instant) -> bool {
        if self.request.as_ref().is_some_and(|request| now < request.expires) {
            return false;
        }
        self.request = Some(Request { token, expires: now + CLOSE_TIMEOUT });
        true
    }

    pub fn cancel(&mut self, token: &str) {
        if self.request.as_ref().is_some_and(|request| request.token == token) {
            self.invalidate();
        }
    }

    pub fn invalidate(&mut self) {
        self.request = None;
    }

    pub fn reply(&mut self, token: &str, allow: bool, now: Instant) -> bool {
        let Some(request) = self.request.as_ref() else { return false; };
        if request.token != token {
            return false;
        }
        let current = now < request.expires;
        self.invalidate();
        current && allow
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
