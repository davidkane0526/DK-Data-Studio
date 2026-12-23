// Generic current-project authorization state. No browser, IPC or data access.
// The native lifecycle owns document creation and invalidation. A subsequent
// main-window-only IPC integration must deliver the document challenge to the
// bundled renderer and complete a parented native consent before accepting it.
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;

type Token = [u8; 24];
const CONSENT_LIFETIME: Duration = Duration::from_secs(120);
pub(crate) const VIEW_LIFETIME: Duration = Duration::from_secs(2 * 60 * 60);

fn token() -> Option<Token> {
    let mut random = [0; 24];
    getrandom::fill(&mut random).ok()?;
    Some(random)
}
fn same(a: &Token, b: &Token) -> bool {
    bool::from(a.ct_eq(b))
}
fn valid_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 256 && !value.chars().any(char::is_control)
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Scope {
    project: String,
    tab: String,
    mount: u64,
}
struct Pending {
    ticket: Token,
    scope: Scope,
    expires: Instant,
}

#[derive(Default)]
pub(crate) struct ProjectOwner {
    awaiting_finish: bool,
    document: Option<Token>,
    mount: Option<Scope>,
    pending: Option<Pending>,
    approval: Option<(Scope, Token, Instant)>,
}

impl ProjectOwner {
    /// No pending native consent or active/retained transport approval.
    pub(crate) fn hot_update_idle(&self)->bool{self.pending.is_none()&&self.approval.is_none()}
    pub(crate) fn navigation_started(&mut self) {
        *self = Self {
            awaiting_finish: true,
            ..Self::default()
        };
    }
    pub(crate) fn navigation_finished(&mut self) -> Option<Token> {
        if !self.awaiting_finish {
            return None;
        }
        self.awaiting_finish = false;
        let challenge = token()?;
        self.document = Some(challenge);
        Some(challenge)
    }
    pub(crate) fn revoke_transport(&mut self) {
        self.pending = None;
        self.approval = None;
    }
    pub(crate) fn destroyed(&mut self) {
        *self = Self::default();
    }

    // Reserved for the future restricted, native-owned main-document bridge.
    // This observes a mount; it neither approves nor exports project data.
    pub(crate) fn observe_mount(
        &mut self,
        document: &Token,
        project: &str,
        tab: &str,
        mount: u64,
    ) -> bool {
        if !self.document.as_ref().is_some_and(|d| same(d, document))
            || !valid_id(project)
            || !valid_id(tab)
            || mount == 0
            || self
                .mount
                .as_ref()
                .is_some_and(|current| mount <= current.mount)
        {
            return false;
        }
        self.revoke_transport();
        self.mount = Some(Scope {
            project: project.into(),
            tab: tab.into(),
            mount,
        });
        true
    }

    // Ticket creation is separate from consent. Neither this ticket nor the
    // document challenge is a LAN key. One pending native modal per owner.
    pub(crate) fn begin_consent(&mut self, now: Instant) -> Option<Token> {
        // Expiry invalidates acceptance, not the physical modal. Its owner
        // must finish or close that modal before requesting a replacement.
        if self.pending.is_some() {
            return None;
        }
        self.revoke_transport();
        let scope = self.mount.clone()?;
        self.document.as_ref()?;
        let ticket = token()?;
        self.pending = Some(Pending {
            ticket,
            scope,
            expires: now.checked_add(CONSENT_LIFETIME)?,
        });
        Some(ticket)
    }

    // Must only be called by the future native dialog completion handler,
    // never by a renderer-supplied boolean or an HTTP request.
    pub(crate) fn finish_native_consent(
        &mut self,
        ticket: &Token,
        allow: bool,
        now: Instant,
    ) -> Option<Token> {
        if !self
            .pending
            .as_ref()
            .is_some_and(|p| same(&p.ticket, ticket))
        {
            return None;
        }
        let pending = self.pending.take()?;
        if !allow || now >= pending.expires || self.mount.as_ref() != Some(&pending.scope) {
            return None;
        }
        let grant = token()?;
        self.approval = Some((pending.scope, grant, now.checked_add(VIEW_LIFETIME)?));
        Some(grant)
    }

    pub(crate) fn approval_matches(
        &self,
        project: &str,
        tab: &str,
        grant: &Token,
        now: Instant,
    ) -> bool {
        self.approval
            .as_ref()
            .is_some_and(|(scope, value, expires)| {
                now < *expires
                    && same(value, grant)
                    && self.mount.as_ref() == Some(scope)
                    && scope.project == project
                    && scope.tab == tab
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mounted() -> (ProjectOwner, Token) {
        let mut owner = ProjectOwner::default();
        owner.navigation_started();
        let document = owner.navigation_finished().unwrap();
        assert!(owner.observe_mount(&document, "project", "tab-a", 1));
        (owner, document)
    }

    #[test]
    fn no_document_or_mount_means_no_consent() {
        let mut owner = ProjectOwner::default();
        assert!(owner.navigation_finished().is_none());
        assert!(owner.begin_consent(Instant::now()).is_none());
        owner.navigation_started();
        let doc = owner.navigation_finished().unwrap();
        assert!(!owner.observe_mount(&doc, "", "tab", 1));
        assert!(owner.begin_consent(Instant::now()).is_none());
        assert!(owner.navigation_finished().is_none());
    }

    #[test]
    fn native_ticket_is_single_use_and_scope_bound() {
        let (mut owner, _) = mounted();
        let now = Instant::now();
        let ticket = owner.begin_consent(now).unwrap();
        assert!(owner.begin_consent(now).is_none());
        assert!(owner.finish_native_consent(&[0; 24], true, now).is_none());
        let grant = owner.finish_native_consent(&ticket, true, now).unwrap();
        assert!(owner.approval_matches("project", "tab-a", &grant, now));
        assert!(!owner.approval_matches("project", "tab-a", &grant, now + VIEW_LIFETIME));
        assert!(!owner.approval_matches("project", "tab-b", &grant, now));
        assert!(!owner.approval_matches("other", "tab-a", &grant, now));
        assert!(owner.finish_native_consent(&ticket, true, now).is_none());
        owner.revoke_transport();
        assert!(!owner.approval_matches("project", "tab-a", &grant, now));
    }

    #[test]
    fn remount_even_same_project_and_returned_tab_invalidates_pending() {
        let (mut owner, doc) = mounted();
        let now = Instant::now();
        let ticket = owner.begin_consent(now).unwrap();
        assert!(owner.observe_mount(&doc, "project", "tab-b", 2));
        assert!(owner.observe_mount(&doc, "project", "tab-a", 3));
        assert!(!owner.observe_mount(&doc, "project", "tab-b", 2));
        assert!(owner.finish_native_consent(&ticket, true, now).is_none());
    }

    #[test]
    fn navigation_rejects_old_document_and_destroyed_owner() {
        let (mut owner, old) = mounted();
        let now = Instant::now();
        let ticket = owner.begin_consent(now).unwrap();
        owner.navigation_started();
        let new_doc = owner.navigation_finished().unwrap();
        assert!(!owner.observe_mount(&old, "project", "tab-a", 2));
        assert!(owner.finish_native_consent(&ticket, true, now).is_none());
        assert!(owner.observe_mount(&new_doc, "project", "tab-a", 1));
        owner.destroyed();
        assert!(!owner.observe_mount(&new_doc, "project", "tab-a", 2));
        assert!(owner.begin_consent(now).is_none());
    }

    #[test]
    fn timeout_or_decline_cannot_approve() {
        let (mut owner, _) = mounted();
        let now = Instant::now();
        let ticket = owner.begin_consent(now).unwrap();
        assert!(owner.begin_consent(now + CONSENT_LIFETIME).is_none());
        assert!(owner
            .finish_native_consent(&ticket, true, now + CONSENT_LIFETIME)
            .is_none());
        let ticket = owner.begin_consent(now + CONSENT_LIFETIME).unwrap();
        assert!(owner
            .finish_native_consent(&ticket, false, now + CONSENT_LIFETIME)
            .is_none());
    }
    #[test]
    fn hot_update_idle_means_no_pending_consent_or_transport_approval(){
        let (mut owner,_)=mounted();assert!(owner.hot_update_idle());let now=Instant::now();
        let ticket=owner.begin_consent(now).unwrap();assert!(!owner.hot_update_idle());
        assert!(owner.finish_native_consent(&ticket,true,now).is_some());assert!(!owner.hot_update_idle());
        owner.revoke_transport();assert!(owner.hot_update_idle());
    }

}
