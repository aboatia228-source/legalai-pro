; تثبيت نسخة المكتب الرئيسي في مجلد مستقل تماماً
!macro preInit
  SetRegView 64
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Legal AI Pro"
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Legal AI Pro"
!macroend

; ---------------------------------------------------------------------------
; إلغاء التثبيت: بيطبع كل اللي هيتشال قبل ما يشيله، ومش بيسيب حاجة بصمت.
; (المثبتين الاتنين فيهم deleteAppDataOnUninstall:false، فالبيانات كانت بتفضل.)
; ---------------------------------------------------------------------------
!macro legalaiListDataPaths
  StrCpy $0 "$APPDATA\LegalAIPro-Main"
  StrCpy $1 "$APPDATA\LegalAIPro-Assistant"
  StrCpy $2 "$APPDATA\legalai-pro"
  StrCpy $3 "$APPDATA\Legal AI Pro"
  StrCpy $4 "$LOCALAPPDATA\Programs\Legal AI Pro"
!macroend

!macro legalaiWriteListToFile
  FileOpen $9 "$TEMP\LegalAI-uninstall-paths.txt" w
  FileWrite $9 "Legal AI Pro - what this uninstall removes:$\r$\n"
  FileWrite $9 "$APPDATA\LegalAIPro-Main$\r$\n"
  FileWrite $9 "$APPDATA\LegalAIPro-Assistant$\r$\n"
  FileWrite $9 "$APPDATA\legalai-pro (older builds)$\r$\n"
  FileWrite $9 "$APPDATA\Legal AI Pro (older builds)$\r$\n"
  FileWrite $9 "$LOCALAPPDATA\Programs\Legal AI Pro$\r$\n"
  FileWrite $9 "HKCU Run entries that start Legal AI Pro$\r$\n"
  FileClose $9
!macroend

!macro customUnInstall
  !insertmacro legalaiWriteListToFile

  IfSilent legalaiUninstallData
    MessageBox MB_YESNO|MB_ICONQUESTION "هيتشال كمان بيانات البرنامج كلها:$\r$\n$\r$\n%APPDATA%\LegalAIPro-Main (المخزن والمفتاح والنسخ الاحتياطية والسجلات وبروفايل المتصفح)$\r$\n%APPDATA%\legalai-pro (نسخ أقدم)$\r$\n%APPDATA%\Legal AI Pro (نسخ أقدم)$\r$\n%LOCALAPPDATA%\Programs\Legal AI Pro (البرنامج)$\r$\nمفتاح التشغيل التلقائي في الريجستري$\r$\n$\r$\nالقائمة اتكتبت في %TEMP%\LegalAI-uninstall-paths.txt$\r$\n$\r$\nتكمل؟" IDYES legalaiUninstallData
    Goto legalaiSkipData

  legalaiUninstallData:
    ; بروفايل المتصفح ممكن يكون مقفول لو البرنامج شغال — بنقفل نسخته الأول.
    nsExec::Exec 'taskkill /F /IM "Legal AI Pro.exe"'
    Pop $0
    RMDir /r "$APPDATA\LegalAIPro-Main"
    RMDir /r "$APPDATA\legalai-pro"
    RMDir /r "$APPDATA\Legal AI Pro"
    RMDir /r "$LOCALAPPDATA\Programs\Legal AI Pro"
    ; مفتاح التشغيل التلقائي (Electron بيكتبه باسم التطبيق)
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Legal AI Pro"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "legalai-pro"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Legal AI Pro Assistant"

  legalaiSkipData:
!macroend
