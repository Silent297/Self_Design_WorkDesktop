!macro customInstall
  CreateShortcut "$SMPROGRAMS\SelfDesign WorkDesktop MCP.lnk" "$appExe" "--workdesktop-mcp"
  ; Generate a local DSH patch for this install location, independent of the checkout.
  FileOpen $0 "$INSTDIR\resources\mcp\dsh-bundle\cordis.patch.yml" w
  FileWrite $0 "- insert:$\r$\n    - id: workdesktop-mcp$\r$\n      name: '@deepseek-ai/dsh-mcp-client'$\r$\n      config:$\r$\n        serverName: workdesktop$\r$\n        transport: stdio$\r$\n        command: node$\r$\n        args:$\r$\n          - $INSTDIR\resources\mcp\server.mjs$\r$\n        startupTimeoutMs: 20000$\r$\n        toolCallTimeoutMs: 120000$\r$\n        failOnStartupError: true$\r$\n"
  FileClose $0
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\SelfDesign WorkDesktop MCP.lnk"
!macroend
