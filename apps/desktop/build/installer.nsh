; Désinstallation : les données de l'utilisateur sont CONSERVÉES, sauf s'il choisit de les supprimer.
!macro customUnInstall
  ${ifNot} ${Silent}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Supprimer aussi vos données Lumio (conversations, projets, réglages, serveurs MCP) ?$\r$\n$\r$\nChoisissez « Non » pour les conserver : elles seront retrouvées si vous réinstallez Lumio." IDYES lumioDeleteData IDNO lumioKeepData
    lumioDeleteData:
      RMDir /r "$APPDATA\Lumio"
    lumioKeepData:
  ${endIf}
!macroend
