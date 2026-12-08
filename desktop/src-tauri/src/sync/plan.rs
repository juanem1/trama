//! The three-way sync plan: compares the local folder and the server against the state of the
//! last sync (the base) and decides what to do with each path. Pure, so it is easy to test.

use std::collections::{BTreeMap, BTreeSet, HashMap};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    /// Send the local version. `create` when the server has no base version to update.
    Upload { path: String, create: bool },
    /// Write the server's version locally.
    Download { path: String },
    /// Both sides have a version the base does not know: compare them, and keep a conflict
    /// copy of the local one if they differ.
    Reconcile { path: String },
    DeleteRemote { path: String },
    DeleteLocal { path: String },
    /// Gone on both sides: drop the base entry.
    Forget { path: String },
}

impl Action {
    pub fn path(&self) -> &str {
        match self {
            Action::Upload { path, .. }
            | Action::Download { path }
            | Action::Reconcile { path }
            | Action::DeleteRemote { path }
            | Action::DeleteLocal { path }
            | Action::Forget { path } => path,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Base {
    pub hash: String,
    pub remote: String,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Plan {
    pub actions: Vec<Action>,
    /// Paths left alone, with the reason.
    pub skipped: Vec<(String, String)>,
}

/// `local`: path → content hash. `remote`: path → server version. `base`: the last sync.
pub fn plan(
    local: &BTreeMap<String, String>,
    remote: &BTreeMap<String, String>,
    base: &BTreeMap<String, Base>,
) -> Plan {
    let paths: BTreeSet<&String> = local.keys().chain(remote.keys()).chain(base.keys()).collect();
    let mut result = Plan::default();

    for path in paths {
        let l = local.get(path);
        let r = remote.get(path);
        let action = match base.get(path) {
            None => match (l, r) {
                (Some(_), None) => Some(Action::Upload { path: path.clone(), create: true }),
                (None, Some(_)) => Some(Action::Download { path: path.clone() }),
                (Some(_), Some(_)) => Some(Action::Reconcile { path: path.clone() }),
                (None, None) => None,
            },
            Some(b) => {
                let local_changed = l.is_some_and(|hash| *hash != b.hash);
                let remote_changed = r.is_some_and(|version| *version != b.remote);
                match (l, r) {
                    (None, None) => Some(Action::Forget { path: path.clone() }),
                    (Some(_), Some(_)) => match (local_changed, remote_changed) {
                        (false, false) => None,
                        (true, false) => Some(Action::Upload { path: path.clone(), create: false }),
                        (false, true) => Some(Action::Download { path: path.clone() }),
                        (true, true) => Some(Action::Reconcile { path: path.clone() }),
                    },
                    // Deleted locally: delete on the server, unless it changed there (the change wins).
                    (None, Some(_)) if remote_changed => Some(Action::Download { path: path.clone() }),
                    (None, Some(_)) => Some(Action::DeleteRemote { path: path.clone() }),
                    // Deleted on the server: delete locally, unless it changed here (the change wins).
                    (Some(_), None) if local_changed => Some(Action::Upload { path: path.clone(), create: true }),
                    (Some(_), None) => Some(Action::DeleteLocal { path: path.clone() }),
                }
            }
        };
        if let Some(action) = action {
            result.actions.push(action);
        }
    }

    skip_case_collisions(local, &mut result);
    // Local deletes first, so a download that only changes the case of a name does not land on
    // the file that is about to be deleted.
    result.actions.sort_by_key(|action| !matches!(action, Action::DeleteLocal { .. } | Action::Forget { .. }));
    result
}

/// The local disk is case-insensitive: a download whose name differs only in case from another
/// local file (or another download) would overwrite it, so it is skipped.
fn skip_case_collisions(local: &BTreeMap<String, String>, plan: &mut Plan) {
    let deleted: BTreeSet<&str> = plan
        .actions
        .iter()
        .filter_map(|a| matches!(a, Action::DeleteLocal { .. }).then(|| a.path()))
        .collect();
    let mut occupied: HashMap<String, String> = local
        .keys()
        .filter(|path| !deleted.contains(path.as_str()))
        .map(|path| (path.to_lowercase(), path.clone()))
        .collect();
    let mut skipped = Vec::new();
    plan.actions.retain(|action| {
        let Action::Download { path } = action else { return true };
        let key = path.to_lowercase();
        match occupied.get(&key) {
            Some(existing) if existing != path => {
                skipped.push((path.clone(), format!("differs only in case from {existing}")));
                false
            }
            _ => {
                occupied.insert(key, path.clone());
                true
            }
        }
    });
    plan.skipped.extend(skipped);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn map(entries: &[(&str, &str)]) -> BTreeMap<String, String> {
        entries.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    fn base(entries: &[(&str, &str, &str)]) -> BTreeMap<String, Base> {
        entries
            .iter()
            .map(|(k, h, r)| (k.to_string(), Base { hash: h.to_string(), remote: r.to_string() }))
            .collect()
    }

    fn one(local: &[(&str, &str)], remote: &[(&str, &str)], b: &[(&str, &str, &str)]) -> Option<Action> {
        let result = plan(&map(local), &map(remote), &base(b));
        assert!(result.actions.len() <= 1, "{result:?}");
        result.actions.into_iter().next()
    }

    fn p(path: &str) -> String {
        path.to_string()
    }

    #[test]
    fn decision_table() {
        let b = [("a.md", "h1", "v1")];
        // Unchanged on both sides.
        assert_eq!(one(&[("a.md", "h1")], &[("a.md", "v1")], &b), None);
        // Changed locally / on the server / on both.
        assert_eq!(one(&[("a.md", "h2")], &[("a.md", "v1")], &b), Some(Action::Upload { path: p("a.md"), create: false }));
        assert_eq!(one(&[("a.md", "h1")], &[("a.md", "v2")], &b), Some(Action::Download { path: p("a.md") }));
        assert_eq!(one(&[("a.md", "h2")], &[("a.md", "v2")], &b), Some(Action::Reconcile { path: p("a.md") }));
        // New on one side / on both (first sync over a non-empty folder).
        assert_eq!(one(&[("a.md", "h")], &[], &[]), Some(Action::Upload { path: p("a.md"), create: true }));
        assert_eq!(one(&[], &[("a.md", "v")], &[]), Some(Action::Download { path: p("a.md") }));
        assert_eq!(one(&[("a.md", "h")], &[("a.md", "v")], &[]), Some(Action::Reconcile { path: p("a.md") }));
        // Deleted on one side, unchanged on the other.
        assert_eq!(one(&[], &[("a.md", "v1")], &b), Some(Action::DeleteRemote { path: p("a.md") }));
        assert_eq!(one(&[("a.md", "h1")], &[], &b), Some(Action::DeleteLocal { path: p("a.md") }));
        // Deleted on one side, modified on the other: the modification wins.
        assert_eq!(one(&[], &[("a.md", "v2")], &b), Some(Action::Download { path: p("a.md") }));
        assert_eq!(one(&[("a.md", "h2")], &[], &b), Some(Action::Upload { path: p("a.md"), create: true }));
        // Deleted on both sides.
        assert_eq!(one(&[], &[], &b), Some(Action::Forget { path: p("a.md") }));
    }

    #[test]
    fn moves_are_a_delete_and_a_create() {
        let result = plan(
            &map(&[("new.md", "h1")]),
            &map(&[("old.md", "v1")]),
            &base(&[("old.md", "h1", "v1")]),
        );
        assert_eq!(
            result.actions,
            vec![Action::Upload { path: p("new.md"), create: true }, Action::DeleteRemote { path: p("old.md") }]
        );
    }

    #[test]
    fn skips_downloads_that_differ_only_in_case() {
        let result = plan(
            &map(&[("Notes.md", "h1")]),
            &map(&[("Notes.md", "v1"), ("notes.md", "v2"), ("x/A.png", "1"), ("x/a.png", "2")]),
            &base(&[("Notes.md", "h1", "v1")]),
        );
        assert_eq!(result.actions, vec![Action::Download { path: p("x/A.png") }]);
        assert_eq!(result.skipped.len(), 2);
    }

    #[test]
    fn a_local_delete_frees_the_name_for_a_case_rename() {
        let result = plan(
            &map(&[("a.md", "h1")]),
            &map(&[("A.md", "v2")]),
            &base(&[("a.md", "h1", "v1")]),
        );
        assert_eq!(
            result.actions,
            vec![Action::DeleteLocal { path: p("a.md") }, Action::Download { path: p("A.md") }]
        );
    }
}
