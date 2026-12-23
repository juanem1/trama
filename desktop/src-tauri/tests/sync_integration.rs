//! End-to-end sync tests against a running Trama server in local development mode
//! (`WEB_DEV_ACCESS_EMAIL` set). Run with:
//!
//! ```sh
//! TRAMA_TEST_SERVER=http://127.0.0.1:8799 cargo test --test sync_integration -- --ignored
//! ```
//!
//! The server must start empty: use a throwaway `--persist-to` folder.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use trama_desktop_lib::remote::Remote;
use trama_desktop_lib::sync::engine::{Engine, Report};

fn server() -> String {
    std::env::var("TRAMA_TEST_SERVER").expect("set TRAMA_TEST_SERVER")
}

struct Side {
    root: PathBuf,
    state: PathBuf,
}

impl Side {
    fn new(name: &str) -> Self {
        let base = std::env::temp_dir().join(format!("trama-it-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let root = base.join("folder");
        fs::create_dir_all(&root).unwrap();
        Side { root, state: base.join("state.json") }
    }

    fn sync(&self) -> Report {
        self.sync_with(|_, _| {})
    }

    fn sync_with(&self, progress: impl FnMut(usize, usize)) -> Report {
        let remote = Remote::new(&server(), None);
        let ws = trama_desktop_lib::workspace::Workspace::new(&self.root);
        let lock = Mutex::new(());
        Engine { ws: &ws, remote: &remote, lock: &lock, state_file: &self.state }.run(progress).expect("sync")
    }

    fn write(&self, path: &str, content: &[u8]) {
        let target = self.root.join(path);
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::write(target, content).unwrap();
    }

    fn read(&self, path: &str) -> Option<String> {
        fs::read_to_string(self.root.join(path)).ok()
    }
}

#[test]
#[ignore]
fn two_folders_converge_through_the_server() {
    let remote = Remote::new(&server(), None);
    remote.probe().expect("server reachable without a token (WEB_DEV_ACCESS_EMAIL)");
    assert!(remote.list_documents().unwrap().is_empty(), "the server must start empty");

    let a = Side::new("a");
    let b = Side::new("b");
    let png = b"\x89PNG\r\n\x1a\nfirst";

    // A uploads, B downloads.
    a.write("notes/idea.md", b"# Idea\n");
    a.write("pics/p.png", png);
    a.write(".hidden.md", b"never synced");
    a.write("big.md", &vec![b'x'; 1024 * 1024 + 1]);
    let report = a.sync();
    assert_eq!(report.uploaded, 2, "{report:?}");
    let again = a.sync();
    assert!(!again.changed(), "second sync is a no-op: {again:?}");
    let report = b.sync();
    assert_eq!(report.downloaded, 2, "{report:?}");
    assert_eq!(b.read("notes/idea.md").as_deref(), Some("# Idea\n"));
    assert_eq!(fs::read(b.root.join("pics/p.png")).unwrap(), png);

    // Edits flow both ways, and a file replacement too.
    b.write("notes/idea.md", b"# Idea\n\nfrom b\n");
    b.write("pics/p.png", b"\x89PNG\r\n\x1a\nsecond");
    assert_eq!(b.sync().uploaded, 2);
    assert_eq!(a.sync().downloaded, 2);
    assert_eq!(a.read("notes/idea.md").as_deref(), Some("# Idea\n\nfrom b\n"));
    assert_eq!(fs::read(a.root.join("pics/p.png")).unwrap(), b"\x89PNG\r\n\x1a\nsecond");

    // Both edit the same document: the server's version keeps the name, the local one is a copy.
    a.write("notes/idea.md", b"from a");
    b.write("notes/idea.md", b"from b again");
    b.sync();
    let report = a.sync();
    assert_eq!(report.conflicts, 1, "{report:?}");
    assert_eq!(a.read("notes/idea.md").as_deref(), Some("from b again"));
    let copy = fs::read_dir(a.root.join("notes"))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().into_string().unwrap())
        .find(|name| name.contains("(conflicto "))
        .expect("conflict copy");
    assert_eq!(a.read(&format!("notes/{copy}")).as_deref(), Some("from a"));
    assert_eq!(a.sync().uploaded, 1, "the copy is uploaded");
    b.sync();
    assert_eq!(b.read(&format!("notes/{copy}")).as_deref(), Some("from a"));

    // A move on the server is a delete and a create locally; local deletes reach the server.
    let moved = remote.proxy(
        "POST",
        "/api/documents/move",
        Some("application/json"),
        br#"{"from":"notes/idea.md","to":"archive/idea.md"}"#,
    );
    assert_eq!(moved.unwrap().status, 200);
    let report = a.sync();
    assert_eq!((report.downloaded, report.deleted), (1, 1), "{report:?}");
    assert!(a.read("notes/idea.md").is_none());
    assert_eq!(a.read("archive/idea.md").as_deref(), Some("from b again"));
    fs::remove_file(a.root.join("pics/p.png")).unwrap();
    assert_eq!(a.sync().deleted, 1);
    assert_eq!(b.sync().deleted, 2);
    assert!(!b.root.join("pics").exists(), "empty folders are removed");

    // A first sync over a folder that already has the same content creates no conflicts.
    let c = Side::new("c");
    c.write("archive/idea.md", b"from b again");
    let report = c.sync();
    assert_eq!((report.conflicts, report.uploaded), (0, 0), "{report:?}");
    assert_eq!(report.downloaded, 1, "only the conflict copy is new");

    // A batch larger than the parallel transfers, in shared folders, with conflicts in the middle.
    c.write("batch/both.md", b"from c");
    c.write("batch/both.png", b"\x89PNG\r\n\x1a\nfrom c");
    for i in 0..30 {
        a.write(&format!("batch/{}/{i}.md", i % 3), format!("# {i}\n").as_bytes());
        a.write(&format!("batch/{}/{i}.png", i % 3), format!("\x7f{i}").as_bytes());
    }
    a.write("batch/both.md", b"from a");
    a.write("batch/both.png", b"\x89PNG\r\n\x1a\nfrom a");
    let mut steps = Vec::new();
    let report = a.sync_with(|done, total| steps.push((done, total)));
    assert_eq!((report.uploaded, report.errors.len()), (62, 0), "{report:?}");
    assert_eq!(steps, (0..=62).map(|done| (done, 62)).collect::<Vec<_>>());
    let report = c.sync();
    assert_eq!((report.downloaded, report.conflicts, report.errors.len()), (60, 2, 0), "{report:?}");
    assert_eq!(c.sync().uploaded, 2, "the copies are uploaded");
    assert_eq!(a.sync().downloaded, 2);
    for i in 0..30 {
        for ext in ["md", "png"] {
            let path = format!("batch/{}/{i}.{ext}", i % 3);
            assert_eq!(c.read(&path), a.read(&path), "{path}");
        }
    }
    assert_eq!(c.read("batch/both.md").as_deref(), Some("from a"));
    let mut called = false;
    assert!(!a.sync_with(|_, _| called = true).changed());
    assert!(!called, "no progress without transfers");
    assert!(!c.sync().changed());

    // Deleting it all, on both sides.
    fs::remove_dir_all(a.root.join("batch")).unwrap();
    assert_eq!(a.sync().deleted, 64);
    assert_eq!(c.sync().deleted, 64);
    assert!(!c.root.join("batch").exists());
}
