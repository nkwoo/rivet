//! 로컬 파일 탐색기용 목록 조회. 웹뷰에는 파일 시스템 플러그인을 주지 않고 이 모듈만 노출합니다.

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use crate::protocols::{EntryKind, FsEntry, FsError, Listing, MAX_LIST_ENTRIES};
use crate::transfer::paths::{local_target, NameRules};

pub fn home() -> Result<String, FsError> {
    std::env::home_dir()
        .and_then(|p| p.to_str().map(str::to_owned))
        .ok_or(FsError::NotFound)
}

/// Windows `canonicalize`가 붙이는 `\\?\` 접두사를 일반 드라이브 경로에서 제거합니다.
fn display_path(path: &Path) -> Option<String> {
    let s = path.to_str()?;
    let stripped = s.strip_prefix(r"\\?\").filter(|rest| {
        let b = rest.as_bytes();
        b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
    });
    Some(stripped.unwrap_or(s).to_owned())
}

pub fn entry_from_metadata(name: String, meta: &std::fs::Metadata) -> FsEntry {
    let ft = meta.file_type();
    let kind = if ft.is_symlink() {
        EntryKind::Symlink
    } else if ft.is_dir() {
        EntryKind::Dir
    } else if ft.is_file() {
        EntryKind::File
    } else {
        EntryKind::Other
    };
    #[cfg(unix)]
    let permissions = {
        use std::os::unix::fs::PermissionsExt;
        Some(meta.permissions().mode() & 0o7777)
    };
    #[cfg(not(unix))]
    let permissions = None;
    FsEntry {
        name,
        kind,
        size: if kind == EntryKind::File {
            meta.len()
        } else {
            0
        },
        modified: modified_secs(meta),
        permissions,
    }
}

pub fn modified_secs(meta: &std::fs::Metadata) -> Option<i64> {
    let t = meta.modified().ok()?;
    let secs = t.duration_since(UNIX_EPOCH).ok()?.as_secs();
    i64::try_from(secs).ok()
}

/// 폴더 목록. 심볼릭 링크는 링크 자체의 정보로 보여주고, UTF-8이 아닌 이름은 건너뜁니다.
pub fn list(path: &str) -> Result<Listing, FsError> {
    let dir: PathBuf = std::fs::canonicalize(path).map_err(map_io)?;
    if !dir.is_dir() {
        return Err(FsError::NotADirectory);
    }
    let mut entries = Vec::new();
    let mut truncated = false;
    for item in std::fs::read_dir(&dir).map_err(map_io)? {
        let Ok(item) = item else { continue };
        let Ok(name) = item.file_name().into_string() else {
            continue;
        };
        let Ok(meta) = std::fs::symlink_metadata(item.path()) else {
            continue;
        };
        if entries.len() >= MAX_LIST_ENTRIES {
            truncated = true;
            break;
        }
        entries.push(entry_from_metadata(name, &meta));
    }
    Ok(Listing {
        path: display_path(&dir).ok_or(FsError::NotFound)?,
        parent: dir.parent().and_then(display_path),
        entries,
        truncated,
    })
}

/// `dir` 안에 새 폴더 `name`을 만듭니다. 이름은 폴더 밖을 가리킬 수 없습니다.
pub fn mkdir(dir: &str, name: &str) -> Result<(), FsError> {
    let target = local_target(Path::new(dir), name, NameRules::current())?;
    std::fs::create_dir(target).map_err(map_io)
}

/// `local_open`/`local_reveal`이 OS에 넘길 수 있는 대상
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenKind {
    /// 기본 앱으로 열기: 실제 파일만
    File,
    /// 파일 관리자에서 보기: 존재하는 항목이면 무엇이든
    Reveal,
}

/// 웹뷰가 보낸 문자열을 OS 열기 함수에 넘기기 전에 검사합니다.
/// URL·상대 경로·네트워크 경로(Windows UNC)·없는 항목은 거부하고, 열기는 일반 파일만 허용합니다.
pub fn open_target(path: &str, kind: OpenKind) -> Result<PathBuf, FsError> {
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err(FsError::NotFound);
    }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        if let Some(Component::Prefix(prefix)) = p.components().next() {
            if matches!(
                prefix.kind(),
                Prefix::UNC(..) | Prefix::VerbatimUNC(..) | Prefix::DeviceNS(..)
            ) {
                return Err(FsError::PermissionDenied);
            }
        }
    }
    let meta = std::fs::symlink_metadata(p).map_err(map_io)?;
    if kind == OpenKind::File && !meta.is_file() {
        return Err(FsError::NotFound);
    }
    Ok(p.to_path_buf())
}

pub fn map_io(e: std::io::Error) -> FsError {
    match e.kind() {
        std::io::ErrorKind::NotFound => FsError::NotFound,
        std::io::ErrorKind::PermissionDenied => FsError::PermissionDenied,
        std::io::ErrorKind::AlreadyExists => FsError::AlreadyExists,
        _ => FsError::Io(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_target_requires_existing_absolute_local_path() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        std::fs::write(&file, b"x").unwrap();
        let f = file.to_str().unwrap();
        let d = dir.path().to_str().unwrap();

        assert!(open_target(f, OpenKind::File).is_ok());
        assert!(open_target(d, OpenKind::Reveal).is_ok());
        assert!(open_target(f, OpenKind::Reveal).is_ok());
        // 폴더는 "프로그램으로 열기" 대상이 아님
        assert!(open_target(d, OpenKind::File).is_err());
        // URL, 상대 경로, 없는 경로는 거부
        for bad in [
            "https://example.com",
            "smb://host/share",
            "a.txt",
            "./a.txt",
        ] {
            assert!(open_target(bad, OpenKind::File).is_err(), "{bad}");
            assert!(open_target(bad, OpenKind::Reveal).is_err(), "{bad}");
        }
        let missing = dir.path().join("missing");
        assert!(open_target(missing.to_str().unwrap(), OpenKind::Reveal).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn open_target_rejects_network_paths() {
        assert!(open_target(r"\\host\share\x.exe", OpenKind::File).is_err());
        assert!(open_target(r"\\?\UNC\host\share\x", OpenKind::Reveal).is_err());
    }

    #[test]
    fn mkdir_creates_folder_and_reports_existing() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().to_str().unwrap();
        mkdir(d, "new").unwrap();
        assert!(dir.path().join("new").is_dir());
        assert!(matches!(mkdir(d, "new"), Err(FsError::AlreadyExists)));
    }

    #[test]
    fn mkdir_rejects_names_that_leave_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().to_str().unwrap();
        for bad in ["", ".", "..", "../x", "a/b"] {
            assert!(mkdir(d, bad).is_err(), "{bad:?}");
        }
        assert!(!dir.path().parent().unwrap().join("x").exists());
    }

    #[test]
    fn lists_folder_without_following_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt"), b"hello").unwrap();
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc", dir.path().join("link")).unwrap();

        let listing = list(dir.path().to_str().unwrap()).unwrap();
        let find = |n: &str| listing.entries.iter().find(|e| e.name == n).unwrap();
        assert_eq!(find("a.txt").kind, EntryKind::File);
        assert_eq!(find("a.txt").size, 5);
        assert_eq!(find("sub").kind, EntryKind::Dir);
        #[cfg(unix)]
        assert_eq!(find("link").kind, EntryKind::Symlink);
        assert!(listing.parent.is_some());
        assert!(!listing.truncated);
    }

    #[test]
    fn rejects_files_and_missing_paths() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("f");
        std::fs::write(&file, b"").unwrap();
        assert!(matches!(
            list(file.to_str().unwrap()),
            Err(FsError::NotADirectory)
        ));
        assert!(matches!(
            list(dir.path().join("missing").to_str().unwrap()),
            Err(FsError::NotFound)
        ));
    }

    #[test]
    fn strips_verbatim_prefix_only_for_drive_paths() {
        assert_eq!(
            display_path(Path::new(r"\\?\C:\Users")).as_deref(),
            Some(r"C:\Users")
        );
        assert_eq!(
            display_path(Path::new(r"\\?\UNC\server\share")).as_deref(),
            Some(r"\\?\UNC\server\share")
        );
        assert_eq!(
            display_path(Path::new("/home/a")).as_deref(),
            Some("/home/a")
        );
    }
}
