; Musikava for Windows (from 1.2 the light app, Tauri) takes the place of the Electron app and of the light app before
; 1.2 ("Musikava Lite"): both are uninstalled quietly before this one is copied, so their shortcuts don't take the
; new ones' names away afterwards. The library in %APPDATA%\Musikava stays (neither uninstaller removes app data), and
; so does the light app's page data (%LOCALAPPDATA%\app.musikava.lite, this app's identifier too).

!macro MUSIKAVA_UNINSTALL_OLD KEY EXE TEMP ARGS
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${KEY}" "InstallLocation"
  ; Tauri writes it in quotes, electron-builder doesn't.
  StrCpy $1 $0 1
  ${If} $1 == '"'
    StrCpy $0 $0 -1 1
  ${EndIf}
  ${If} $0 != ""
  ${AndIf} ${FileExists} "$0\${EXE}"
    DetailPrint "Removing the earlier app in $0"
    ; Run from a copy, waited for: run from its own folder an NSIS uninstaller copies itself away and returns at once.
    CopyFiles /SILENT "$0\${EXE}" "$PLUGINSDIR\${TEMP}"
    ExecWait '"$PLUGINSDIR\${TEMP}" /S ${ARGS} _?=$0' $1
    Delete "$PLUGINSDIR\${TEMP}"
    RMDir "$0"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1
  InitPluginsDir
  ; The Electron app, per user (electron-builder): its key is its NSIS GUID (desktop/package.json, build.nsis.guid).
  !insertmacro MUSIKAVA_UNINSTALL_OLD "105b15fd-2788-567c-aaed-ded4bfc156f1" "Uninstall Musikava.exe" "musikava-electron-uninstall.exe" "/KEEP_APP_DATA /currentuser"
  ; The light app before 1.2, under its own name.
  !insertmacro MUSIKAVA_UNINSTALL_OLD "Musikava Lite" "uninstall.exe" "musikava-lite-uninstall.exe" ""
  Pop $1
  Pop $0
!macroend
