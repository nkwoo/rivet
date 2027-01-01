use tauri::AppHandle;

use super::CmdResult;
use crate::core::app_info::AppInfo;
use crate::error::Error;
use crate::menu::MenuLocale;
use crate::protocols::rdp::clipboard::{read_for_paste, SystemClipboard};

#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo::current()
}

/// 터미널 메뉴의 "붙여넣기"가 쓸 클립보드 텍스트 (없으면 `None`).
/// WKWebView는 `navigator.clipboard.readText()`를 부르면 별도의 "붙여넣기" 버튼을 띄우므로 백엔드에서 읽습니다.
#[tauri::command]
pub async fn clipboard_read_text() -> CmdResult<Option<String>> {
    Ok(
        tauri::async_runtime::spawn_blocking(|| read_for_paste(&SystemClipboard))
            .await
            .map_err(|e| Error::Invalid(e.to_string()))?,
    )
}

/// 웹뷰의 언어 설정에 맞춰 macOS 앱 메뉴를 다시 만듭니다. 다른 OS에서는 메뉴가 없어 아무것도 하지 않습니다.
#[tauri::command]
pub fn app_set_menu_locale(app: AppHandle, locale: MenuLocale) -> CmdResult<()> {
    #[cfg(target_os = "macos")]
    app.set_menu(crate::menu::build(&app, locale)?)?;
    #[cfg(not(target_os = "macos"))]
    let _ = (app, locale);
    Ok(())
}
