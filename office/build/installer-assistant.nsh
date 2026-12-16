; تثبيت نسخة المساعد في مجلد مستقل تماماً
!macro preInit
  SetRegView 64
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Legal AI Pro Assistant"
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Legal AI Pro Assistant"
!macroend

; ---------------------------------------------------------------------------
; إلغاء التثبيت: بيشيل البرنامج وبياناته، ومبيسيبش حاجة وراه.
; ---------------------------------------------------------------------------
!macro legalaiRemoveUninstallKey
  ; سطر «البرامج والميزات» بيتشال من المكانين (HKCU و HKLM) ومن العرضين
  ; (32 و64) — قبل كده كان بيفضل سطر في HKLM لأن التثبيت بيكتب المفتاح
  ; في عرض 64 والتنظيف القياسي بيمسح عرض تاني.
  DeleteRegKey HKCU "${UNINSTALL_REGISTRY_KEY}"
  DeleteRegKey HKLM "${UNINSTALL_REGISTRY_KEY}"
  SetRegView 32
  DeleteRegKey HKCU "${UNINSTALL_REGISTRY_KEY}"
  DeleteRegKey HKLM "${UNINSTALL_REGISTRY_KEY}"
  SetRegView 64
  DeleteRegKey HKCU "${UNINSTALL_REGISTRY_KEY}"
  DeleteRegKey HKLM "${UNINSTALL_REGISTRY_KEY}"
!macroend

!macro customUnInstall
  nsExec::Exec 'taskkill /F /IM "Legal AI Pro Assistant.exe"'
  Pop $0
  RMDir /r "$APPDATA\LegalAIPro-Assistant"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Legal AI Pro Assistant"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "legalai-pro"
  !insertmacro legalaiRemoveUninstallKey
!macroend
