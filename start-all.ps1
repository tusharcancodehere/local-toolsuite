# Starts local-only Express + Offline PostgreSQL API (127.0.0.1:5000),
# optional Rust Compute Engine (127.0.0.1:8081), and React Vite Client (127.0.0.1:5173)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Starting ToolSuite (100% Local PostgreSQL + Local Compute)..." -ForegroundColor Cyan

if (Get-Command link.exe -ErrorAction SilentlyContinue) {
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$root\rust-engine'; cargo run --release"
} else {
  Write-Host "[Note] MSVC link.exe not found; using built-in in-process compute engine in server/compute.js (all /api/rust/* endpoints active)." -ForegroundColor Yellow
}

Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$root\server'; npm.cmd start"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$root\client'; npm.cmd run dev"

Write-Host "App will be ready at http://127.0.0.1:5173" -ForegroundColor Green
