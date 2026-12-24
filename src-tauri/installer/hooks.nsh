; Lists Vyu in Settings > Default apps and tidies its file types on uninstall.
; Keep this list in sync with bundle.fileAssociations in tauri.conf.json.

; The header text sits on the left, so the logo goes on the right.
!define MUI_HEADERIMAGE_RIGHT

!define MUI_UNICON "${__FILEDIR__}\..\icons\icon.ico"

!define MUI_WELCOMEPAGE_TEXT "Photos, videos, music, PDFs and comics in one app.$\r$\n$\r$\nVyu installs for your account only, so it needs no administrator password. If you already have Vyu, this updates it and keeps your settings.$\r$\n$\r$\nClick Next to continue."

; When an older Vyu is found, Tauri's installer asks whether to uninstall it first
; and preselects yes. Leaving that page while its title is set skips it, so an
; update simply installs over the old version.
!macroundef MUI_HEADER_TEXT
!macro MUI_HEADER_TEXT TEXT SUBTEXT
  !if "${SUBTEXT}" == "$(choowHowToInstall)"
    ${If} $R0 = 1
      Abort
    ${EndIf}
  !endif
  SendMessage $mui.Header.Text ${WM_SETTEXT} 0 "STR:${TEXT}"
  SendMessage $mui.Header.SubText ${WM_SETTEXT} 0 "STR:${SUBTEXT}"
!macroend

!define VYU_CAPABILITIES "Software\${MANUFACTURER}\${PRODUCTNAME}\Capabilities"

!macro VYU_FILE_TYPES ACTION
  !insertmacro ${ACTION} "jpg" "Vyu.Image"
  !insertmacro ${ACTION} "jpeg" "Vyu.Image"
  !insertmacro ${ACTION} "jfif" "Vyu.Image"
  !insertmacro ${ACTION} "png" "Vyu.Image"
  !insertmacro ${ACTION} "gif" "Vyu.Image"
  !insertmacro ${ACTION} "webp" "Vyu.Image"
  !insertmacro ${ACTION} "bmp" "Vyu.Image"
  !insertmacro ${ACTION} "ico" "Vyu.Image"
  !insertmacro ${ACTION} "svg" "Vyu.Image"
  !insertmacro ${ACTION} "avif" "Vyu.Image"
  !insertmacro ${ACTION} "tiff" "Vyu.Image"
  !insertmacro ${ACTION} "tif" "Vyu.Image"
  !insertmacro ${ACTION} "psd" "Vyu.Image"
  !insertmacro ${ACTION} "jxl" "Vyu.Image"
  !insertmacro ${ACTION} "heic" "Vyu.Image"
  !insertmacro ${ACTION} "heif" "Vyu.Image"
  !insertmacro ${ACTION} "dng" "Vyu.Image"
  !insertmacro ${ACTION} "cr2" "Vyu.Image"
  !insertmacro ${ACTION} "cr3" "Vyu.Image"
  !insertmacro ${ACTION} "nef" "Vyu.Image"
  !insertmacro ${ACTION} "nrw" "Vyu.Image"
  !insertmacro ${ACTION} "arw" "Vyu.Image"
  !insertmacro ${ACTION} "srf" "Vyu.Image"
  !insertmacro ${ACTION} "sr2" "Vyu.Image"
  !insertmacro ${ACTION} "raf" "Vyu.Image"
  !insertmacro ${ACTION} "rw2" "Vyu.Image"
  !insertmacro ${ACTION} "orf" "Vyu.Image"
  !insertmacro ${ACTION} "pef" "Vyu.Image"
  !insertmacro ${ACTION} "3fr" "Vyu.Image"
  !insertmacro ${ACTION} "fff" "Vyu.Image"
  !insertmacro ${ACTION} "kdc" "Vyu.Image"
  !insertmacro ${ACTION} "x3f" "Vyu.Image"
  !insertmacro ${ACTION} "tga" "Vyu.Image"
  !insertmacro ${ACTION} "dds" "Vyu.Image"
  !insertmacro ${ACTION} "exr" "Vyu.Image"
  !insertmacro ${ACTION} "hdr" "Vyu.Image"
  !insertmacro ${ACTION} "qoi" "Vyu.Image"
  !insertmacro ${ACTION} "jp2" "Vyu.Image"
  !insertmacro ${ACTION} "pcx" "Vyu.Image"
  !insertmacro ${ACTION} "ppm" "Vyu.Image"
  !insertmacro ${ACTION} "pgm" "Vyu.Image"
  !insertmacro ${ACTION} "pbm" "Vyu.Image"
  !insertmacro ${ACTION} "mp4" "Vyu.Video"
  !insertmacro ${ACTION} "webm" "Vyu.Video"
  !insertmacro ${ACTION} "mkv" "Vyu.Video"
  !insertmacro ${ACTION} "avi" "Vyu.Video"
  !insertmacro ${ACTION} "mov" "Vyu.Video"
  !insertmacro ${ACTION} "wmv" "Vyu.Video"
  !insertmacro ${ACTION} "mpeg" "Vyu.Video"
  !insertmacro ${ACTION} "mpg" "Vyu.Video"
  !insertmacro ${ACTION} "m2ts" "Vyu.Video"
  !insertmacro ${ACTION} "m4v" "Vyu.Video"
  !insertmacro ${ACTION} "vob" "Vyu.Video"
  !insertmacro ${ACTION} "flv" "Vyu.Video"
  !insertmacro ${ACTION} "3gp" "Vyu.Video"
  !insertmacro ${ACTION} "ogv" "Vyu.Video"
  !insertmacro ${ACTION} "mxf" "Vyu.Video"
  !insertmacro ${ACTION} "rm" "Vyu.Video"
  !insertmacro ${ACTION} "rmvb" "Vyu.Video"
  !insertmacro ${ACTION} "asf" "Vyu.Video"
  !insertmacro ${ACTION} "divx" "Vyu.Video"
  !insertmacro ${ACTION} "mp3" "Vyu.Audio"
  !insertmacro ${ACTION} "wav" "Vyu.Audio"
  !insertmacro ${ACTION} "flac" "Vyu.Audio"
  !insertmacro ${ACTION} "ogg" "Vyu.Audio"
  !insertmacro ${ACTION} "aac" "Vyu.Audio"
  !insertmacro ${ACTION} "wma" "Vyu.Audio"
  !insertmacro ${ACTION} "m4a" "Vyu.Audio"
  !insertmacro ${ACTION} "m4b" "Vyu.Audio"
  !insertmacro ${ACTION} "opus" "Vyu.Audio"
  !insertmacro ${ACTION} "aiff" "Vyu.Audio"
  !insertmacro ${ACTION} "alac" "Vyu.Audio"
  !insertmacro ${ACTION} "oga" "Vyu.Audio"
  !insertmacro ${ACTION} "aif" "Vyu.Audio"
  !insertmacro ${ACTION} "ape" "Vyu.Audio"
  !insertmacro ${ACTION} "wv" "Vyu.Audio"
  !insertmacro ${ACTION} "ac3" "Vyu.Audio"
  !insertmacro ${ACTION} "dts" "Vyu.Audio"
  !insertmacro ${ACTION} "amr" "Vyu.Audio"
  !insertmacro ${ACTION} "caf" "Vyu.Audio"
  !insertmacro ${ACTION} "au" "Vyu.Audio"
  !insertmacro ${ACTION} "mpc" "Vyu.Audio"
  !insertmacro ${ACTION} "tta" "Vyu.Audio"
  !insertmacro ${ACTION} "dsf" "Vyu.Audio"
  !insertmacro ${ACTION} "pdf" "Vyu.Document"
  !insertmacro ${ACTION} "cbz" "Vyu.Comic"
  !insertmacro ${ACTION} "cbr" "Vyu.Comic"
!macroend

!macro VYU_REGISTER EXT FILECLASS
  WriteRegStr SHCTX "${VYU_CAPABILITIES}\FileAssociations" ".${EXT}" "${FILECLASS}"
!macroend

; An update would back up our own type over the original one, so the original is
; put back first and the installer then saves it again.
!macro VYU_KEEP_BACKUP EXT FILECLASS
  ReadRegStr $R0 SHCTX "Software\Classes\.${EXT}" ""
  ${If} $R0 == "${FILECLASS}"
    ReadRegStr $R0 SHCTX "Software\Classes\.${EXT}" "${FILECLASS}_backup"
    WriteRegStr SHCTX "Software\Classes\.${EXT}" "" "$R0"
  ${EndIf}
!macroend

; Tauri's uninstaller restores the previous type from the backup value, which is
; empty when there was none.
!macro VYU_CLEAN EXT FILECLASS
  ReadRegStr $R0 SHCTX "Software\Classes\.${EXT}" ""
  ${If} $R0 == ""
  ${OrIf} $R0 == "${FILECLASS}"
    DeleteRegValue SHCTX "Software\Classes\.${EXT}" ""
  ${EndIf}
  DeleteRegValue SHCTX "Software\Classes\.${EXT}" "${FILECLASS}_backup"
!macroend

; SHCNE_ASSOCCHANGED: Explorer picks up the new types without a sign-out.
!macro VYU_NOTIFY_SHELL
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro VYU_FILE_TYPES VYU_KEEP_BACKUP
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "${VYU_CAPABILITIES}" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${VYU_CAPABILITIES}" "ApplicationDescription" "A modern lightweight media viewer for Windows"
  WriteRegStr SHCTX "${VYU_CAPABILITIES}" "ApplicationIcon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  !insertmacro VYU_FILE_TYPES VYU_REGISTER
  WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "${VYU_CAPABILITIES}"
  !insertmacro VYU_NOTIFY_SHELL
  ; Goes straight to the last page instead of waiting on "Completed".
  SetAutoClose true
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
  DeleteRegKey SHCTX "${VYU_CAPABILITIES}"
  !insertmacro VYU_FILE_TYPES VYU_CLEAN
  !insertmacro VYU_NOTIFY_SHELL
!macroend
