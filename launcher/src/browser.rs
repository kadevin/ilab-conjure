use anyhow::{ensure, Context, Result};
use std::process::{Command, Stdio};

pub(super) fn open_url(url: &str) -> Result<()> {
    // Only web links belong here. Native handlers can also open files and custom protocols.
    ensure!(is_web_url(url), "expected an HTTP or HTTPS browser URL");
    open_platform_url(url)
}

fn is_web_url(url: &str) -> bool {
    let Some((scheme, rest)) = url.split_once("://") else {
        return false;
    };
    (scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
        && !rest.is_empty()
        && !rest.starts_with(['/', '?', '#'])
        && !rest.contains(['\\', '"'])
        && !rest.chars().any(|ch| ch.is_whitespace() || ch.is_control())
}

#[cfg(target_os = "macos")]
fn open_platform_url(url: &str) -> Result<()> {
    run_opener(Command::new("/usr/bin/open").arg(url))
}

#[cfg(windows)]
fn open_platform_url(url: &str) -> Result<()> {
    use std::{ffi::c_void, path::Path, ptr};

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: *mut c_void,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show: i32,
        ) -> *mut c_void;
    }

    if ["WINEPREFIX", "WINELOADER", "WINEDEBUG"]
        .iter()
        .any(|name| std::env::var_os(name).is_some())
    {
        let mut wine = crate::command_with_no_window(Path::new("winebrowser"));
        match run_opener(wine.arg(url)) {
            Err(err) if err.is::<std::io::Error>() => (),
            result => return result,
        }
    }

    const SW_SHOWNORMAL: i32 = 1;
    let url: Vec<u16> = url.encode_utf16().chain([0]).collect();
    // SAFETY: the checked URL has no embedded NUL, and the terminated buffer lives
    // through the call. Null optional parameters use the default verb and browser.
    let code = unsafe {
        ShellExecuteW(
            ptr::null_mut(),
            ptr::null(),
            url.as_ptr(),
            ptr::null(),
            ptr::null(),
            SW_SHOWNORMAL,
        )
    } as isize;
    ensure!(code > 32, "ShellExecuteW failed with code {code}");
    Ok(())
}

fn run_opener(command: &mut Command) -> Result<()> {
    let status = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .with_context(|| format!("failed to run {:?}", command.get_program()))?;
    ensure!(
        status.success(),
        "{:?} failed with {status}",
        command.get_program()
    );
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn open_platform_url(url: &str) -> Result<()> {
    use std::{fs, path::Path};

    let wsl = cfg!(target_os = "linux")
        && ["/proc/sys/kernel/osrelease", "/proc/version"]
            .iter()
            .any(|path| {
                fs::read_to_string(path).is_ok_and(|s| s.to_ascii_lowercase().contains("microsoft"))
            })
        && !Path::new("/.dockerenv").exists()
        && !fs::read_to_string("/proc/self/cgroup").is_ok_and(|s| s.contains("docker"));
    try_openers(desktop_openers(url, wsl))
}

#[cfg(any(test, not(any(windows, target_os = "macos"))))]
fn desktop_openers(url: &str, wsl: bool) -> Vec<Command> {
    use base64::{engine::general_purpose::STANDARD, Engine};

    let mut commands = Vec::new();
    if wsl {
        // Pass only base64 data into PowerShell so it never parses URL text as code.
        let encoded = STANDARD.encode(url);
        let mut powershell = Command::new("powershell.exe");
        powershell.args(["-NoProfile", "-NonInteractive", "-Command"]).arg(format!(
            "Start-Process -ErrorAction Stop -FilePath ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{encoded}')))"
        ));
        commands.push(powershell);
    }
    for program in ["xdg-open", "gio", "gnome-open", "kde-open"] {
        let mut command = Command::new(program);
        if program == "gio" {
            command.arg("open");
        }
        command.arg(url);
        commands.push(command);
    }
    commands
}

#[cfg(any(test, not(any(windows, target_os = "macos"))))]
fn try_openers(commands: Vec<Command>) -> Result<()> {
    let mut last_error = anyhow::anyhow!("no browser opener available");
    for mut command in commands {
        match run_opener(&mut command) {
            // Once a handler started, don't open the same link twice.
            Err(err) if err.is::<std::io::Error>() => last_error = err,
            result => return result,
        }
    }
    Err(last_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_web_links_and_rejects_paths_and_other_handlers() {
        for url in [
            crate::WEBUI_URL,
            "http://127.0.0.1:9876/?settings=1",
            "http://127.0.0.1:9876/history",
            crate::PROJECT_URL,
            crate::RELEASES_URL,
            "https://example.test/更新.zip?token=a%20b&key=c#section",
        ] {
            assert!(is_web_url(url), "{url:?}");
        }
        for invalid in [
            "",
            "/tmp/a",
            "-a",
            "file:///a",
            "mailto:test@example.org",
            "javascript:alert(1)",
            "https://",
            "https:///a",
            "https://host/\0ignored",
            "https://host/\nnext",
            "https://host/a b",
            "https://host/\"",
        ] {
            assert!(!is_web_url(invalid), "{invalid:?}");
        }
    }

    #[test]
    fn desktop_openers_keep_the_url_intact_and_out_of_powershell_source() {
        use base64::{engine::general_purpose::STANDARD, Engine};

        let url = "https://example.test/新'a’;$()?arg=1&b=%20#part";
        let commands = desktop_openers(url, false);
        assert_eq!(
            commands.iter().map(|c| c.get_program()).collect::<Vec<_>>(),
            ["xdg-open", "gio", "gnome-open", "kde-open"]
        );
        for command in commands {
            let args = command.get_args().collect::<Vec<_>>();
            if command.get_program() == "gio" {
                assert_eq!(args, ["open", url]);
            } else {
                assert_eq!(args, [url]);
            }
        }

        let wsl = desktop_openers(url, true);
        assert_eq!(wsl[0].get_program(), "powershell.exe");
        let script = wsl[0].get_args().last().unwrap().to_str().unwrap();
        assert!(!script.contains(url));
        assert!(script.contains(&STANDARD.encode(url)));
        assert_eq!(wsl[1].get_program(), "xdg-open");
    }

    #[test]
    fn reports_when_no_handler_can_start() {
        let missing = std::env::current_exe().unwrap().join("absent");
        let error = try_openers(vec![Command::new(missing)]).unwrap_err();
        assert!(error.is::<std::io::Error>());
    }

    #[cfg(unix)]
    #[test]
    fn falls_back_only_if_the_handler_could_not_start() {
        let missing = Command::new("/dev/null/missing");
        assert!(try_openers(vec![missing, Command::new("/usr/bin/true")]).is_ok());
        let error = try_openers(vec![
            Command::new("/usr/bin/false"),
            Command::new("/usr/bin/true"),
        ])
        .unwrap_err();
        assert!(error.to_string().contains("exit status"));
    }
}
