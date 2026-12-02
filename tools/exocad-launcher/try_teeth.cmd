@echo off
rem =====================================================================
rem  DenFlow server PC: try the "drop teeth not in the order" step (2026-12-02)
rem  Runs the two scans that failed on 12-01 through the real macro.
rem  Stops at the export window. It does NOT press export (no credit used).
rem  Needs the scans in C:\DenFlow\teeth_test (copied by hand, not in git).
rem  ASCII only on purpose: cmd reads this file as ANSI, Korean breaks here.
rem =====================================================================
cd /d C:\DenFlow\ds-platform\tools\exocad-launcher || (echo repo not found & pause & exit /b 1)
set T=C:\DenFlow\teeth_test
if not exist "%T%\remian35\mandibular.stl" (echo scans not found in %T% & pause & exit /b 1)

echo ===== case 1: order tooth 35 (the screen also picks 25) =====
python dentbird_macro.py "%T%\remian35\mandibular.stl" "%T%\remian35\maxillary.stl" --teeth 35
echo.
echo Look at the screen now. Press a key to run case 2.
pause >nul

echo ===== case 2: order tooth 47 (the screen makes bridge 46-47) =====
python dentbird_macro.py "%T%\jeil47\lowerjaw.stl" "%T%\jeil47\upperjaw.stl" --teeth 47
echo.
echo Done. Export was not pressed.
pause
