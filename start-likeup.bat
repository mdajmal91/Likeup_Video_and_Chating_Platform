@echo off
setlocal
set "LIKEUP_ROOT=%~dp0"

echo Starting LikeUp without stopping any existing process.
echo If port 5001 is occupied, the backend will report the owner and exit safely.

start "Likeup Backend" cmd /k "cd /d ""%LIKEUP_ROOT%backend"" && npm run dev"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$limit=(Get-Date).AddSeconds(45); do { try { $h=Invoke-RestMethod -TimeoutSec 2 http://127.0.0.1:5001/api/health; if ($h.status -eq 'healthy' -and $h.readinessEndpoint -eq '/api/ready') { exit 0 } } catch {}; Start-Sleep -Milliseconds 500 } while ((Get-Date) -lt $limit); exit 1"
if errorlevel 1 (
  echo Backend health did not become ready. Check the Likeup Backend window and port 5001.
  exit /b 1
)

start "Likeup Frontend" cmd /k "cd /d ""%LIKEUP_ROOT%frontend"" && npm run dev"
timeout /t 3 /nobreak >nul
start "" http://localhost:5173
endlocal
