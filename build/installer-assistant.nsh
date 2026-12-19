; تثبيت نسخة المساعد في مجلد مستقل تماماً
!macro preInit
  SetRegView 64
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Legal AI Pro Assistant"
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Legal AI Pro Assistant"
!macroend

; ---------------------------------------------------------------------------
; إلغاء التثبيت: بيطبع كل اللي هيتشال قبل ما يشيله، ومش بيسيب حاجة بصمت.
; ---------------------------------------------------------------------------
!macro legalaiWriteListToFile
  FileOpen $9 "$TEMP\LegalAI-uninstall-paths.txt" w
  FileWrite $9 "Legal AI Pro Assistant - what this uninstall removes:$\r$\n"
  FileWrite $9 "$APPDATA\LegalAIPro-Assistant$\r$\n"
  FileWrite $9 "$APPDATA\legalai-pro (older builds)$\r$\n"
  FileWrite $9 "$APPDATA\Legal AI Pro (older builds)$\r$\n"
  FileWrite $9 "$LOCALAPPDATA\Programs\Legal AI Pro Assistant$\r$\n"
  FileWrite $9 "HKCU Run entries that start Legal AI Pro Assistant$\r$\n"
  FileClose $9
!macroend

!macro customUnInstall
  !insertmacro legalaiWriteListToFile

  IfSilent legalaiUninstallData
    MessageBox MB_YESNO|MB_ICONQUESTION "هيتشال كمان بيانات نسخة المساعد:$\r$\n$\r$\n%APPDATA%\LegalAIPro-Assistant (المخزن والنسخ الاحتياطية والسجلات وبروفايل المتصفح)$\r$\n%APPDATA%\legalai-pro (نسخ أقدم)$\r$\n%APPDATA%\Legal AI Pro (نسخ أقدم)$\r$\n%LOCALAPPDATA%\Programs\Legal AI Pro Assistant (البرنامج)$\r$\nمفتاح التشغيل التلقائي في الريجستري$\r$\n$\r$\nالقائمة اتكتبت في %TEMP%\LegalAI-uninstall-paths.txt$\r$\n$\r$\nتكمل؟" IDYES legalaiUninstallData
    Goto legalaiSkipData

  legalaiUninstallData:
    nsExec::Exec 'taskkill /F /IM "Legal AI Pro Assistant.exe"'
    Pop $0
    RMDir /r "$APPDATA\LegalAIPro-Assistant"
    RMDir /r "$APPDATA\legalai-pro"
    RMDir /r "$APPDATA\Legal AI Pro"
    RMDir /r "$LOCALAPPDATA\Programs\Legal AI Pro Assistant"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Legal AI Pro Assistant"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "legalai-pro"

  legalaiSkipData:
!macroend
