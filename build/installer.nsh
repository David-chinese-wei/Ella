!ifndef BUILD_UNINSTALLER
!include nsDialogs.nsh
!include FileFunc.nsh

; 用户在安装向导里是否勾选「创建桌面快捷方式」。默认勾选（1）。
; 写入注册表以便升级时沿用上次选择；读取失败一律回退到勾选。
Var /GLOBAL ellaCreateDesktopShortcut
Var /GLOBAL ellaShortcutCheckbox

; ── 品牌改名迁移：Bailongma → Ella ──────────────────────────────────────────
; 旧版 appId=com.xiaoyuanda.bailongma 的卸载注册表 GUID 是
; f1e892d1-8b59-5016-8690-ab1c7a79131f，与新版不同，导致新版安装器认不出
; 旧版、当成全新安装 → 两个应用并存。这里在装新版前静默卸载旧 Bailongma，
; 传 /S --updated 让它保留用户数据（数据也已由主程序复制到 %APPDATA%\Ella）。
Function EllaRemoveLegacyBailongma
  StrCpy $R0 "Software\Microsoft\Windows\CurrentVersion\Uninstall\f1e892d1-8b59-5016-8690-ab1c7a79131f"

  ; 依次查 HKCU / HKLM 的 InstallLocation（先当前用户，兼容 per-user 安装）。
  ; 不解析 UninstallString，直接用固定 uninstaller 文件名拼接，避免依赖外部宏。
  ReadRegStr $R1 HKCU "$R0" "InstallLocation"
  ${if} $R1 == ""
    ReadRegStr $R1 HKLM "$R0" "InstallLocation"
  ${endIf}
  ${if} $R1 == ""
    Return
  ${endIf}

  ; electron-builder 的卸载器文件名固定为 "Uninstall <productName>.exe"。
  StrCpy $R3 "$R1\Uninstall Bailongma.exe"
  ${ifNot} ${FileExists} "$R3"
    Return
  ${endIf}

  DetailPrint "检测到旧版 Bailongma，正在卸载（保留用户数据）：$R3"
  ; /S 静默；--updated 让旧卸载器走"更新"路径、不删 %APPDATA%\Bailongma 数据
  ExecWait '"$R3" /S --updated' $R5
  DetailPrint "旧版 Bailongma 卸载返回码：$R5"

  ; 旧版可能残留在开始菜单/桌面的 Bailongma 快捷方式，一并清掉
  Delete "$DESKTOP\Bailongma.lnk"
  Delete "$SMPROGRAMS\Bailongma.lnk"
  Delete "$SMPROGRAMS\Bailongma\Bailongma.lnk"
  RMDir "$SMPROGRAMS\Bailongma"
FunctionEnd

Function EllaNormalizeInstallDir
  ; The directory page can return a parent folder such as D:\ or D:\Apps.
  ; Always install into an application-owned child folder.
  ${GetFileName} "$INSTDIR" $R0
  ${if} $R0 != "Ella"
    StrCpy $INSTDIR "$INSTDIR\Ella"
  ${endIf}
FunctionEnd

Function EllaFindForeignInstallRootItem
  ; Returns the first item in $INSTDIR that is not owned by Ella.
  ; Result is written to $R3. "0" means the folder is absent, empty, or safe.
  StrCpy $R3 "0"
  IfFileExists "$INSTDIR\*.*" 0 ellaScanInstallRootNoClose
  FindFirst $R1 $R2 "$INSTDIR\*.*"
  ellaScanInstallRoot:
    StrCmp $R2 "" ellaScanInstallRootDone
    StrCmp $R2 "." ellaScanInstallRootNext
    StrCmp $R2 ".." ellaScanInstallRootNext
    StrCmp $R2 "Ella.exe" ellaScanInstallRootNext
    StrCmp $R2 "Uninstall Ella.exe" ellaScanInstallRootNext
    StrCmp $R2 "uninstallerIcon.ico" ellaScanInstallRootNext
    StrCmp $R2 "locales" ellaScanInstallRootNext
    StrCmp $R2 "resources" ellaScanInstallRootNext
    StrCmp $R2 "swiftshader" ellaScanInstallRootNext
    StrCmp $R2 "chrome_100_percent.pak" ellaScanInstallRootNext
    StrCmp $R2 "chrome_200_percent.pak" ellaScanInstallRootNext
    StrCmp $R2 "d3dcompiler_47.dll" ellaScanInstallRootNext
    StrCmp $R2 "ffmpeg.dll" ellaScanInstallRootNext
    StrCmp $R2 "icudtl.dat" ellaScanInstallRootNext
    StrCmp $R2 "libEGL.dll" ellaScanInstallRootNext
    StrCmp $R2 "libGLESv2.dll" ellaScanInstallRootNext
    StrCmp $R2 "LICENSE.electron.txt" ellaScanInstallRootNext
    StrCmp $R2 "LICENSES.chromium.html" ellaScanInstallRootNext
    StrCmp $R2 "resources.pak" ellaScanInstallRootNext
    StrCmp $R2 "snapshot_blob.bin" ellaScanInstallRootNext
    StrCmp $R2 "v8_context_snapshot.bin" ellaScanInstallRootNext
    StrCmp $R2 "vk_swiftshader.dll" ellaScanInstallRootNext
    StrCmp $R2 "vk_swiftshader_icd.json" ellaScanInstallRootNext
    StrCmp $R2 "vulkan-1.dll" ellaScanInstallRootNext
    StrCpy $R3 "$R2"
    Goto ellaScanInstallRootDone

  ellaScanInstallRootNext:
    FindNext $R1 $R2
    Goto ellaScanInstallRoot

  ellaScanInstallRootDone:
    FindClose $R1
  ellaScanInstallRootNoClose:
FunctionEnd

Function EllaRescueForeignInstallRootItems
  ; During upgrades, the old uninstaller may delete the whole install folder.
  ; Move foreign items out first so third-party/user files are preserved while
  ; the upgrade can continue.
  StrCpy $R6 ""

  ellaRescueForeignLoop:
    Call EllaFindForeignInstallRootItem
    ${if} $R3 == "0"
      Return
    ${endIf}

    ${if} $R6 == ""
      CreateDirectory "$APPDATA\Ella"
      CreateDirectory "$APPDATA\Ella\install-root-rescue"
      StrCpy $R8 "1"

      ellaPickForeignRescueDir:
        StrCpy $R6 "$APPDATA\Ella\install-root-rescue\upgrade-$R8"
        IfFileExists "$R6\*.*" 0 ellaForeignRescueDirReady
        IntOp $R8 $R8 + 1
        IntCmp $R8 1000 ellaForeignRescueDirExhausted ellaPickForeignRescueDir ellaForeignRescueDirExhausted

      ellaForeignRescueDirReady:
        ClearErrors
        CreateDirectory "$R6"
        IfErrors ellaForeignRescueDirFailed
    ${endIf}

    ClearErrors
    Rename "$INSTDIR\$R3" "$R6\$R3"
    IfErrors ellaForeignRescueMoveFailed
    DetailPrint "Moved non-Ella install-root item out of upgrade path: $INSTDIR\$R3 -> $R6\$R3"
    Goto ellaRescueForeignLoop

  ellaForeignRescueDirExhausted:
    MessageBox MB_ICONSTOP|MB_OK "Ella could not create a unique rescue folder under:$\r$\n$\r$\n$APPDATA\Ella\install-root-rescue$\r$\n$\r$\nPlease move non-Ella content out of the install folder, then run setup again."
    Abort

  ellaForeignRescueDirFailed:
    MessageBox MB_ICONSTOP|MB_OK "Ella could not create a rescue folder:$\r$\n$\r$\n$R6$\r$\n$\r$\nPlease move non-Ella content out of the install folder, then run setup again."
    Abort

  ellaForeignRescueMoveFailed:
    MessageBox MB_ICONSTOP|MB_OK "Ella could not move non-Ella content out of the install folder:$\r$\n$\r$\n$INSTDIR\$R3$\r$\n$\r$\nTarget rescue folder:$\r$\n$R6$\r$\n$\r$\nPlease close programs that may be using this folder, or move it manually, then run setup again."
    Abort
FunctionEnd

Function EllaValidateInstallDir
  Call EllaNormalizeInstallDir

  ${GetFileName} "$INSTDIR" $R0
  ${if} $R0 != "Ella"
    MessageBox MB_ICONSTOP|MB_OK "Please install Ella into its own folder, for example:$\r$\n$\r$\nD:\Ella$\r$\nD:\Apps\Ella$\r$\n$\r$\nCurrent path:$\r$\n$INSTDIR"
    Abort
  ${endIf}

  Call EllaFindForeignInstallRootItem
  ${if} $R3 != "0"
    MessageBox MB_ICONSTOP|MB_OK "The selected Ella install folder already contains non-Ella content:$\r$\n$\r$\n$INSTDIR\$R3$\r$\n$\r$\nTo protect your files and other software, choose an empty folder or a folder used only by Ella."
    Abort
  ${endIf}

  ; Refuse a doomed install when the target drive is nearly full. The payload is
  ; ~330 MB and the installer re-extracts it once during repair, so require a
  ; safe margin instead of failing half-way through copying files. ${DriveSpace}
  ; reports free space in MB for the install drive's root.
  ${GetRoot} "$INSTDIR" $R4
  ${DriveSpace} "$R4\" "/D=F /S=M" $R5
  ${if} $R5 < 600
    MessageBox MB_ICONSTOP|MB_OK "目标磁盘可用空间不足，无法安全安装Ella。$\r$\n$\r$\n所在磁盘：$R4$\r$\n当前可用：$R5 MB$\r$\n至少需要：600 MB$\r$\n$\r$\n请清理磁盘空间，或将Ella安装到其他磁盘后重试。"
    Abort
  ${endIf}
FunctionEnd

Function EllaInstallDirSafetyPageCreate
  Call EllaNormalizeInstallDir
  nsDialogs::Create 1018
  Pop $R0
  ${if} $R0 == error
    Abort
  ${endIf}

  ${NSD_CreateLabel} 0 0 100% 24u "Ella will be installed into this application-owned folder:"
  Pop $R1
  ${NSD_CreateText} 0 28u 100% 14u "$INSTDIR"
  Pop $R2
  EnableWindow $R2 0
  ${NSD_CreateLabel} 0 52u 100% 36u "If you chose D:\ or D:\Apps, the installer automatically adds the Ella subfolder. Program files stay here; conversations, memories, settings, API keys, sandbox files, and downloads stay under %APPDATA%\Ella and are removed only if you explicitly choose to clear user data during uninstall."
  Pop $R3

  ; 上次安装/升级保存的选择已在 customInit 读入 $ellaCreateDesktopShortcut（默认勾选）。
  ${NSD_CreateCheckbox} 0 92u 100% 14u "创建桌面快捷方式 (Create desktop shortcut)"
  Pop $ellaShortcutCheckbox
  ${if} $ellaCreateDesktopShortcut == "1"
    ${NSD_Check} $ellaShortcutCheckbox
  ${else}
    ${NSD_Uncheck} $ellaShortcutCheckbox
  ${endIf}
  nsDialogs::Show
FunctionEnd

Function EllaInstallDirSafetyPageLeave
  ; 保存用户在本页的勾选状态到全局变量与注册表（升级时沿用）。
  ${NSD_GetState} $ellaShortcutCheckbox $ellaCreateDesktopShortcut

  Call EllaValidateInstallDir
FunctionEnd

Function EllaValidateInstalledPayload
  ; The installer must never report success if the Electron runtime payload is
  ; incomplete. Missing files here produce confusing launch failures later.
  IfFileExists "$INSTDIR\Ella.exe" 0 ellaPayloadMissing
  IfFileExists "$INSTDIR\d3dcompiler_47.dll" 0 ellaPayloadMissing
  IfFileExists "$INSTDIR\ffmpeg.dll" 0 ellaPayloadMissing
  IfFileExists "$INSTDIR\libEGL.dll" 0 ellaPayloadMissing
  IfFileExists "$INSTDIR\libGLESv2.dll" 0 ellaPayloadMissing
  IfFileExists "$INSTDIR\vk_swiftshader.dll" 0 ellaPayloadMissing
  IfFileExists "$INSTDIR\vulkan-1.dll" 0 ellaPayloadMissing
  IfFileExists "$INSTDIR\resources\app.asar" 0 ellaPayloadMissing
  IfFileExists "$INSTDIR\resources\app.asar.unpacked\node_modules\better-sqlite3\build\Release\better_sqlite3.node" 0 ellaPayloadMissing

  ClearErrors
  FileOpen $R1 "$INSTDIR\Ella.exe" r
  IfErrors ellaPayloadMissing
  FileSeek $R1 0 END $R3
  FileClose $R1

  ; A partially copied Electron executable can still have a valid PE header.
  ; Use a conservative lower bound (50 MB) that any complete Ella.exe far
  ; exceeds (~180 MB today), so gross truncation is caught without tying the
  ; check to a specific Electron version's exact size, which changes on every
  ; Electron bump. A tight threshold near the real size silently rejects valid
  ; installs after an Electron downgrade/optimization.
  IntCmp $R3 52428800 ellaPayloadValid ellaPayloadMissing ellaPayloadValid

  ellaPayloadValid:
    Return

  ellaPayloadMissing:
    MessageBox MB_ICONSTOP|MB_OK "Ella installation did not complete correctly. To avoid leaving a broken app on this computer, setup will stop now.$\r$\n$\r$\nPlease close Ella and run this installer again. If the problem continues, send this path to support:$\r$\n$INSTDIR"
    Abort
FunctionEnd

Function EllaRepairAndValidateInstalledPayload
  ; electron-builder first extracts app-64.7z to $PLUGINSDIR\7z-out and then
  ; copies that folder to $INSTDIR. In the field this copy can leave a partial
  ; install. Re-extract the embedded archive directly to $INSTDIR, then validate.
  StrCpy $R9 "$OUTDIR"
  SetOutPath "$INSTDIR"
  File /oname=$PLUGINSDIR\7za.exe "${PROJECT_DIR}\node_modules\7zip-bin\win\x64\7za.exe"

  !ifdef APP_64
    IfFileExists "$PLUGINSDIR\app-64.7z" 0 +4
    ; nsExec runs 7za.exe with a hidden window, so no console window flashes
    ; during install. ExecWait would spawn a visible console window each time.
    nsExec::ExecToLog '"$PLUGINSDIR\7za.exe" x -y -aoa "-o$INSTDIR" "$PLUGINSDIR\app-64.7z"'
    Pop $R0
    Goto ellaPackageExtracted
  !endif

  StrCpy $R0 "no embedded x64 package found"

  ellaPackageExtracted:
    SetOutPath "$R9"
    Call EllaValidateInstalledPayload
FunctionEnd

!macro customPageAfterChangeDir
  Page custom EllaInstallDirSafetyPageCreate EllaInstallDirSafetyPageLeave
!macroend

!macro customInstall
  Call EllaRepairAndValidateInstalledPayload

  ; Keep the shortcut icon outside $INSTDIR. During an upgrade the old payload
  ; is removed before the new payload is copied, so an icon that points at
  ; Ella.exe temporarily disappears. Explorer can cache that missing icon
  ; as a blank document and keep showing it even after the new EXE arrives.
  ; This stable copy survives upgrades and is refreshed on every install.
  CreateDirectory "$APPDATA\Ella"
  SetOutPath "$APPDATA\Ella"
  File /oname=shortcut-icon.ico "${PROJECT_DIR}\build\icon.ico"

  ; Avoid electron-builder's WinShell plugin for shortcuts. Plain NSIS
  ; shortcuts are enough because the app itself sets AppUserModelID at runtime.
  SetOutPath "$INSTDIR"
  Delete "$SMPROGRAMS\Ella.lnk"
  Delete "$SMPROGRAMS\Ella\Ella.lnk"
  RMDir "$SMPROGRAMS\Ella"
  Delete "$DESKTOP\Ella.lnk"
  ; 桌面快捷方式由安装向导里的复选框决定；静默更新时页面不显示，
  ; $ellaCreateDesktopShortcut 可能为空，此时沿用注册表里保存的上次选择。
  ${if} $ellaCreateDesktopShortcut == ""
    ReadRegStr $ellaCreateDesktopShortcut SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "CreateDesktopShortcut"
  ${endIf}
  ${if} $ellaCreateDesktopShortcut != "0"
    CreateShortCut "$DESKTOP\Ella.lnk" "$INSTDIR\Ella.exe" "" "$APPDATA\Ella\shortcut-icon.ico" 0
  ${endIf}

  ; The shortcut path and target remain the same across upgrades. Explicitly
  ; invalidate Explorer's icon cache so it notices the restored shortcut and
  ; the stable icon location immediately instead of retaining a blank icon.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ; 保存用户在向导里的桌面快捷方式选择，供下次升级时沿用。
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "CreateDesktopShortcut" "$ellaCreateDesktopShortcut"
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "KeepShortcuts" "true"
  ${if} $installMode == "all"
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString" '"$INSTDIR\Uninstall Ella.exe" /allusers --keep-shortcuts'
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall Ella.exe" /allusers /S --keep-shortcuts'
  ${else}
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString" '"$INSTDIR\Uninstall Ella.exe" /currentuser --keep-shortcuts'
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall Ella.exe" /currentuser /S --keep-shortcuts'
  ${endIf}
!macroend

!macro customInit
  ; 品牌改名迁移：先静默卸载旧版 Bailongma，避免新版被当成"全新安装"而并存。
  Call EllaRemoveLegacyBailongma

  ; 初始化桌面快捷方式勾选状态（宏内展开，INSTALL_REGISTRY_KEY 此时已 define）。
  ; 默认勾选；仅当上次明确选择不创建时才取消勾选。
  StrCpy $ellaCreateDesktopShortcut "1"
  ReadRegStr $R4 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "CreateDesktopShortcut"
  ${if} $R4 == "0"
    StrCpy $ellaCreateDesktopShortcut "0"
  ${endIf}

  ; Make upgrades invoke old uninstallers with --keep-shortcuts. That skips
  ; electron-builder's WinShell plugin, whose temp extraction can fail at scale.
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "KeepShortcuts" "true"

  ; Refuse unsafe legacy or scripted install locations before the installer runs
  ; the old uninstaller. Upgrades invoke the previous uninstaller first, so a
  ; bad historical InstallLocation must be stopped here, not in customRemoveFiles.
  ${GetFileName} "$INSTDIR" $R0
  ${if} $R0 != "Ella"
    ${if} ${FileExists} "$INSTDIR\Ella.exe"
    ${orIf} ${FileExists} "$INSTDIR\Uninstall Ella.exe"
    ${orIf} ${FileExists} "$INSTDIR\resources\app.asar"
      MessageBox MB_ICONSTOP|MB_OK "Ella is installed in an unsafe shared folder:$\r$\n$\r$\n$INSTDIR$\r$\n$\r$\nTo protect other software, this installer will not continue. Please contact support or manually move/remove only the Ella files, then install again."
      Abort
    ${else}
      Call EllaNormalizeInstallDir
    ${endIf}
  ${endIf}

  ; Even a folder named Ella can contain user-created or third-party
  ; folders. During upgrades, electron-builder invokes the *old* uninstaller
  ; before this new safe uninstaller exists, and old uninstallers recursively
  ; remove the whole install folder. If this is an existing Ella install,
  ; rescue foreign items to userData first. Fresh installs still validate and
  ; refuse non-empty foreign folders on the install-directory page.
  ${if} ${FileExists} "$INSTDIR\Ella.exe"
  ${orIf} ${FileExists} "$INSTDIR\Uninstall Ella.exe"
  ${orIf} ${FileExists} "$INSTDIR\resources\app.asar"
    Call EllaRescueForeignInstallRootItems
  ${endIf}

  ; Do not delete native module directories in customInit. This hook runs before
  ; the new payload has been fully extracted and validated; deleting here can
  ; leave an otherwise working install broken if setup is cancelled or killed.
  ; The repaired payload extraction in customInstall overwrites owned files.
!macroend

!endif

!macro customRemoveFiles
  ; electron-builder's default uninstaller runs `RMDir /r $INSTDIR`.
  ; That is dangerous when a user accidentally installed into a shared parent
  ; folder such as AppData\Local\Programs or D:\Software. Remove only files and
  ; subdirectories Ella owns, then remove parent folders only if empty.
  ${if} ${isUpdated}
    ; During an upgrade, fail atomically if any app file is busy. This prevents
    ; a half-removed install folder followed by a false successful install.
    CreateDirectory "$PLUGINSDIR\old-install"
    Push ""
    Call un.atomicRMDir
    Pop $R0

    ${if} $R0 != 0
      ; 有文件被占用时不再中止整个升级（否则用户被迫手动删旧版重装）。
      ; 恢复已移动的文件，继续走下面的逐文件删除：删得掉的删掉，
      ; 个别被占用的文件由随后 installSection 写入的新版本直接覆盖。
      DetailPrint "Ella: some files busy during upgrade (code $R0); continuing with in-place replacement."
      Push ""
      Call un.restoreFiles
      Pop $R0
    ${else}
      ; 整目录已原子移走，无需再逐文件删除。
      Goto ellaRemoveFilesDone
    ${endIf}
  ${endif}

  Delete "$INSTDIR\Ella.exe"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\libEGL.dll"
  Delete "$INSTDIR\libGLESv2.dll"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vulkan-1.dll"
  Delete "$INSTDIR\Uninstall Ella.exe"
  Delete "$INSTDIR\uninstallerIcon.ico"

  ; Shortcuts are created by customInstall with plain NSIS CreateShortCut.
  ; Delete them directly so uninstall never needs WinShell.dll.
  Delete "$DESKTOP\Ella.lnk"
  Delete "$SMPROGRAMS\Ella.lnk"
  Delete "$SMPROGRAMS\Ella\Ella.lnk"
  RMDir "$SMPROGRAMS\Ella"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  Delete "$INSTDIR\resources\app.asar"
  Delete "$INSTDIR\resources\app-update.yml"
  Delete "$INSTDIR\resources\elevate.exe"
  RMDir /r "$INSTDIR\resources\app.asar.unpacked\node_modules\better-sqlite3"
  RMDir /r "$INSTDIR\resources\app.asar.unpacked\src\voice"
  RMDir "$INSTDIR\resources\app.asar.unpacked\node_modules"
  RMDir "$INSTDIR\resources\app.asar.unpacked\src"
  RMDir "$INSTDIR\resources\app.asar.unpacked"
  RMDir "$INSTDIR\resources"

  Delete "$INSTDIR\locales\am.pak"
  Delete "$INSTDIR\locales\af.pak"
  Delete "$INSTDIR\locales\ar.pak"
  Delete "$INSTDIR\locales\bg.pak"
  Delete "$INSTDIR\locales\bn.pak"
  Delete "$INSTDIR\locales\ca.pak"
  Delete "$INSTDIR\locales\cs.pak"
  Delete "$INSTDIR\locales\da.pak"
  Delete "$INSTDIR\locales\de.pak"
  Delete "$INSTDIR\locales\el.pak"
  Delete "$INSTDIR\locales\en-GB.pak"
  Delete "$INSTDIR\locales\en-US.pak"
  Delete "$INSTDIR\locales\es-419.pak"
  Delete "$INSTDIR\locales\es.pak"
  Delete "$INSTDIR\locales\et.pak"
  Delete "$INSTDIR\locales\fa.pak"
  Delete "$INSTDIR\locales\fi.pak"
  Delete "$INSTDIR\locales\fil.pak"
  Delete "$INSTDIR\locales\fr.pak"
  Delete "$INSTDIR\locales\gu.pak"
  Delete "$INSTDIR\locales\he.pak"
  Delete "$INSTDIR\locales\hi.pak"
  Delete "$INSTDIR\locales\hr.pak"
  Delete "$INSTDIR\locales\hu.pak"
  Delete "$INSTDIR\locales\id.pak"
  Delete "$INSTDIR\locales\it.pak"
  Delete "$INSTDIR\locales\ja.pak"
  Delete "$INSTDIR\locales\kn.pak"
  Delete "$INSTDIR\locales\ko.pak"
  Delete "$INSTDIR\locales\lt.pak"
  Delete "$INSTDIR\locales\lv.pak"
  Delete "$INSTDIR\locales\ml.pak"
  Delete "$INSTDIR\locales\mr.pak"
  Delete "$INSTDIR\locales\ms.pak"
  Delete "$INSTDIR\locales\nb.pak"
  Delete "$INSTDIR\locales\nl.pak"
  Delete "$INSTDIR\locales\pl.pak"
  Delete "$INSTDIR\locales\pt-BR.pak"
  Delete "$INSTDIR\locales\pt-PT.pak"
  Delete "$INSTDIR\locales\ro.pak"
  Delete "$INSTDIR\locales\ru.pak"
  Delete "$INSTDIR\locales\sk.pak"
  Delete "$INSTDIR\locales\sl.pak"
  Delete "$INSTDIR\locales\sr.pak"
  Delete "$INSTDIR\locales\sv.pak"
  Delete "$INSTDIR\locales\sw.pak"
  Delete "$INSTDIR\locales\ta.pak"
  Delete "$INSTDIR\locales\te.pak"
  Delete "$INSTDIR\locales\th.pak"
  Delete "$INSTDIR\locales\tr.pak"
  Delete "$INSTDIR\locales\uk.pak"
  Delete "$INSTDIR\locales\ur.pak"
  Delete "$INSTDIR\locales\vi.pak"
  Delete "$INSTDIR\locales\zh-CN.pak"
  Delete "$INSTDIR\locales\zh-TW.pak"
  RMDir "$INSTDIR\locales"

  ; Only succeeds when the install folder is empty. Never recurse here.
  RMDir "$INSTDIR"

  ellaRemoveFilesDone:
!macroend

!macro customUnInstall
  ; 卸载时询问是否同时清除用户数据。升级（${isUpdated}）走的也是卸载旧版流程，
  ; 那种情况绝不能删数据，否则更新一次记忆全没——所以只在“真卸载”时弹窗。
  ; /SD IDNO 让静默卸载默认走“保留”，不打扰、不误删。
  ${ifNot} ${isUpdated}
    ; The stable shell icon is installer-owned, not user data. Remove it on a
    ; real uninstall even when the user chooses to retain conversations and
    ; settings for a future reinstall.
    Delete "$APPDATA\Ella\shortcut-icon.ico"
    MessageBox MB_YESNO|MB_ICONQUESTION "是否同时删除Ella的全部用户数据？$\r$\n$\r$\n包括：对话与记忆数据库、配置（含 API Key）、沙盒文件、下载的音乐等。$\r$\n$\r$\n选择「是」将彻底清除且无法恢复；选择「否」保留数据，方便以后重装时继续使用。" /SD IDNO IDNO keepUserData
      ; userData 目录 = %APPDATA%\<productName>，即 $APPDATA\Ella
      RMDir /r "$APPDATA\Ella"
    keepUserData:
  ${endIf}
!macroend
