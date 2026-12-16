; تثبيت نسخة المكتب الرئيسي في مجلد مستقل تماماً
!macro preInit
  SetRegView 64
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Legal AI Pro"
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Legal AI Pro"
!macroend

; ---------------------------------------------------------------------------
; إلغاء التثبيت: بيشيل البرنامج وبياناته، ومبيسيبش حاجة وراه.
;
; - بيقفل البرنامج الأول عشان ملفاته تبقى قابلة للحذف.
; - بيشيل مجلد بيانات النسخة (%APPDATA%\LegalAIPro-Main) — البيانات دي بتاعة
;   البرنامج ده، ولو عاد التثبيت بيبدأ نضيف.
; - مجلدات نسخ أقدم (%APPDATA%\legalai-pro و %APPDATA%\Legal AI Pro) مابنلمسهاش:
;   دي مش بتاعة النسخة دي، وممكن يكون فيها بيانات قديمة لسه بتاعة المكتب.
; - مجلد البرنامج نفسه وسطر «البرامج والميزات» بيتشالوا بميكانيزم
;   electron-builder القياسي؛ مفيش RMDir على مجلد التثبيت من هنا لأن ده كان
;   بيفشل بصمت (المجلد مشغول) ويخلّي البرنامج موجود والسطر فاضل.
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
  nsExec::Exec 'taskkill /F /IM "Legal AI Pro.exe"'
  Pop $0
  RMDir /r "$APPDATA\LegalAIPro-Main"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Legal AI Pro"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "legalai-pro"
  !insertmacro legalaiRemoveUninstallKey
!macroend
