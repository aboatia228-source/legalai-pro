; تثبيت نسخة المساعد في مجلد مستقل تماماً
!macro preInit
  SetRegView 64
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Legal AI Pro Assistant"
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Legal AI Pro Assistant"
!macroend

; ---------------------------------------------------------------------------
; إلغاء التثبيت: بيشيل البرنامج وبياناته، ومبيسيبش حاجة وراه.
; ---------------------------------------------------------------------------
!macro customUnInstall
  nsExec::Exec 'taskkill /F /IM "Legal AI Pro Assistant.exe"'
  Pop $0
  RMDir /r "$APPDATA\LegalAIPro-Assistant"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Legal AI Pro Assistant"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "legalai-pro"
!macroend
