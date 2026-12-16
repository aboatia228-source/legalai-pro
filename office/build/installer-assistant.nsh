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
  ; قاعدة جدار الحماية بتتشال مع البرنامج — مش بنسيب قاعدة لملف مش موجود.
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Legal AI Pro Assistant"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Legal AI Pro Assistant (port)"'
  !insertmacro legalaiRemoveUninstallKey
!macroend

; ---------------------------------------------------------------------------
; قاعدة جدار الحماية: من غيرها ويندوز بيمنع التليفون من إنه يوصل للمكتب،
; والربط بيفضل يستنى لحد ما المهلة تخلص. القاعدة مربوطة بالبرنامج نفسه
; (مش بمنفذ مفتوح للجهاز كله) عشان تفضل شغالة بعد أي تحديث.
; ---------------------------------------------------------------------------
!macro customInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Legal AI Pro Assistant"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Legal AI Pro Assistant" dir=in action=allow program="$INSTDIR\Legal AI Pro Assistant.exe" enable=yes profile=any'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Legal AI Pro Assistant (port)"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Legal AI Pro Assistant (port)" dir=in action=allow protocol=TCP localport=3000 enable=yes profile=private,domain'
!macroend
