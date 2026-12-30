//! Isolated desktop job-store tests. Never change the test runner's HOME,
//! which would redirect unrelated threads into the same job history.
use std::{path::Path, process::Command};

const HOME: &str = "PRINT_SOC_TEST_HISTORY_HOME";
const PHASE: &str = "PRINT_SOC_TEST_HISTORY_PHASE";

pub fn run(check: impl FnOnce(&Path, &str)) {
    let Some(home) = std::env::var_os(HOME) else {
        let temp = tempfile::tempdir().unwrap();
        peer(temp.path(), "owner");
        return;
    };
    let root = crate::storage_service::get_app_data_dir().unwrap();
    assert!(root.starts_with(&home));
    check(Path::new(&home), &std::env::var(PHASE).unwrap());
}

pub fn peer(home: &Path, phase: &str) {
    let thread = std::thread::current();
    let test = thread.name().expect("test name");
    let output = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", test])
        .env("HOME", home)
        .env("XDG_DATA_HOME", home)
        .env(HOME, home)
        .env(PHASE, phase)
        .output()
        .unwrap();
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(
        output.status.success() && stdout.contains("1 passed"),
        "{stdout} {}",
        String::from_utf8_lossy(&output.stderr)
    );
}
