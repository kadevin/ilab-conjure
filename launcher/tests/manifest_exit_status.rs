use std::{fs, process::Command};

fn verifier() -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_ilab-conjure-launcher"));
    command.arg("--verify-update-manifest");
    command
}

#[test]
fn verification_requires_a_manifest_path() {
    assert_eq!(verifier().output().unwrap().status.code(), Some(1));
}

#[test]
fn verification_accepts_the_previous_release_and_rejects_tampered_hashes() {
    // Public v1.2.1 latest.json, with only the unsigned release notes omitted.
    let fixture = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/latest-v1.2.1.json"
    );
    assert!(verifier().arg(fixture).output().unwrap().status.success());
    for key in ["platforms", "standard_platforms"] {
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(fixture).unwrap()).unwrap();
        manifest[key]["windows-x86_64"]["sha256"] = "0".repeat(64).into();
        let path = std::env::temp_dir().join(format!(
            "ilab-conjure-{key}-{}-invalid.json",
            std::process::id()
        ));
        fs::write(&path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        let result = verifier().arg(&path).output();
        fs::remove_file(path).unwrap();
        assert_eq!(result.unwrap().status.code(), Some(1), "{key}");
    }
}
