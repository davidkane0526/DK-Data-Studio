// Pure phase/role policy for the dedicated, non-distributable top-ci witness.
// The caller must independently verify app identity, hosted runner, actual
// presentation-mode selection, exact owned HWND, route, and native/DOM focus.
pub(crate) fn allowed(phase: Option<&str>, role: &str, presentation_selected: bool) -> bool {
    match phase {
        Some("signed-bundled-pulse-proof") => matches!(role,"pulse-sampler-tool"|"pulse-sampler-parameters"|"pulse-sampler-extract"|"pulse-sampler-copy-result"|"pulse-sampler-copy-diagnostic"),
        Some("top-observation") => matches!(role, "main" | "data-center" | "pulse-sampler-tool"),
        Some("top-presentation") => presentation_selected && role == "data-center",
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::allowed;

    #[test]
    fn observation_scope_is_unchanged() {
        for role in ["main", "data-center", "pulse-sampler-tool"] {
            assert!(allowed(Some("top-observation"), role, false));
        }
        assert!(!allowed(Some("top-observation"), "arbitrary-child", false));
        assert!(allowed(Some("signed-bundled-pulse-proof"),"pulse-sampler-tool",false));
        assert!(allowed(Some("signed-bundled-pulse-proof"),"pulse-sampler-parameters",false));
        for role in ["pulse-sampler-extract","pulse-sampler-copy-result","pulse-sampler-copy-diagnostic"]{assert!(allowed(Some("signed-bundled-pulse-proof"),role,false));assert!(!allowed(Some("top-observation"),role,false));}
        for role in ["main","data-center","arbitrary-child"]{assert!(!allowed(Some("signed-bundled-pulse-proof"),role,false));}
    }

    #[test]
    fn presentation_requires_the_selected_fixture_mode_and_only_data_center() {
        assert!(allowed(Some("top-presentation"), "data-center", true));
        assert!(!allowed(Some("top-presentation"), "data-center", false));
        for role in ["main", "pulse-sampler-tool", "arbitrary-child"] {
            assert!(!allowed(Some("top-presentation"), role, true));
        }
    }

    #[test]
    fn unknown_missing_or_alias_phases_never_admit_input() {
        for phase in [None, Some(""), Some("top-presentation "), Some("TOP-PRESENTATION"), Some("other")] {
            assert!(!allowed(phase, "data-center", true));
        }
    }
}
