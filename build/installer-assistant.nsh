; تثبيت نسخة المساعد في مجلد مستقل تماماً
!macro preInit
  SetRegView 64
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\LegalAIPro-Assistant"
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\LegalAIPro-Assistant"
!macroend
