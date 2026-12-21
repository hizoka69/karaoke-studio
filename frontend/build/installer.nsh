!macro customInit
  ; Desinstala silenciosamente versiones anteriores de "Karaoke Studio" si existen
  ; (conserva %APPDATA%\karaoke-studio\runtime para no volver a descargar modelos de IA)
  IfFileExists "$LOCALAPPDATA\Programs\Karaoke Studio\Uninstall Karaoke Studio.exe" 0 +3
    ExecWait '"$LOCALAPPDATA\Programs\Karaoke Studio\Uninstall Karaoke Studio.exe" /S'
    Sleep 1500

  IfFileExists "$LOCALAPPDATA\Programs\karaoke-studio\Uninstall Karaoke Studio.exe" 0 +3
    ExecWait '"$LOCALAPPDATA\Programs\karaoke-studio\Uninstall Karaoke Studio.exe" /S'
    Sleep 1500

  IfFileExists "$PROGRAMFILES64\Karaoke Studio\Uninstall Karaoke Studio.exe" 0 +3
    ExecWait '"$PROGRAMFILES64\Karaoke Studio\Uninstall Karaoke Studio.exe" /S'
    Sleep 1500

  ; Limpia accesos directos antiguos si quedaron huerfanos
  Delete "$DESKTOP\Karaoke Studio.lnk"
  Delete "$SMPROGRAMS\Karaoke Studio.lnk"
!macroend
