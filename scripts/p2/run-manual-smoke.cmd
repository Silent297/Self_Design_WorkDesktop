@echo off
setlocal
pushd "%~dp0..\.."
set "SRC=%CD%\_work\p2\build-final2\win-unpacked"
set "DEST=%LOCALAPPDATA%\Programs\SelfDesignWorkDesktopP2"
if not exist "%SRC%\SelfDesignWorkDesktop.exe" (
  echo Build first: npm run package:dir
  pause
  exit /b 1
)
if not exist "%DEST%" mkdir "%DEST%"
robocopy "%SRC%" "%DEST%" /MIR /NFL /NDL /NJH /NJS /NP >nul
if not exist "%DEST%\SelfDesignWorkDesktop.exe" (
  echo Install copy missing.
  pause
  exit /b 1
)
set "P2_SMOKE_OUT=%DEST%\smoke-results.json"
set "P2_SHOW=1"
start "" "%DEST%\SelfDesignWorkDesktop.exe"
popd
endlocal
