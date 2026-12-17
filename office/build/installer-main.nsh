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
  ; التحديث مش إلغاء تثبيت.
  ;
  ; المثبّت، لما يلاقي نسخة متثبتة، بينادي المُزيل القديم بـ--updated قبل ما
  ; يثبّت الجديدة. الماكرو ده كان بيمسح مجلد البيانات في الحالتين، فكل تحديث
  ; كان بيمسح شغل المكتب كله (سجل الإقلاع: source:"fresh" بعد تثبيت 1.2.35).
  ; المسح بقى لإلغاء التثبيت الحقيقي بس — اللي هو قاعدة المستخدم: إلغاء
  ; التثبيت بيشيل البرنامج وبياناته، والتحديث بيسيبها.
  ${GetParameters} $R0
  ${GetOptions} $R0 "--updated" $R1
  ${if} ${Errors}
    RMDir /r "$APPDATA\LegalAIPro-Main"
  ${endIf}
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Legal AI Pro"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "legalai-pro"
  ; قاعدة جدار الحماية بتتشال مع البرنامج — مش بنسيب قاعدة لملف مش موجود.
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Legal AI Pro"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Legal AI Pro (port)"'
  !insertmacro legalaiRemoveUninstallKey
!macroend

; ---------------------------------------------------------------------------
; قاعدة جدار الحماية: من غيرها ويندوز بيمنع التليفون من إنه يوصل للمكتب،
; والربط بيفضل يستنى لحد ما المهلة تخلص. القاعدة مربوطة بالبرنامج نفسه
; (مش بمنفذ مفتوح للجهاز كله) عشان تفضل شغالة بعد أي تحديث.
; ---------------------------------------------------------------------------
!macro customInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Legal AI Pro"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Legal AI Pro" dir=in action=allow program="$INSTDIR\Legal AI Pro.exe" enable=yes profile=any'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Legal AI Pro (port)"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Legal AI Pro (port)" dir=in action=allow protocol=TCP localport=3000 enable=yes profile=private,domain'
!macroend
