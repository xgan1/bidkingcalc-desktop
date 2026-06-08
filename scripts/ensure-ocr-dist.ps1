# 快速打包前检查 OCR 运行时是否已构建

$Root = Split-Path -Parent $PSScriptRoot

$WorkerExe = Join-Path (Join-Path (Join-Path $Root "ocr-runtime\dist") "bidking-ocr-worker") "bidking-ocr-worker.exe"



if (-not (Test-Path $WorkerExe)) {

    Write-Host "ERROR: OCR runtime missing: $WorkerExe" -ForegroundColor Red

    Write-Host "Run first:  npm run build:ocr" -ForegroundColor Yellow

    Write-Host "Or full:    npm run tauri:build:full" -ForegroundColor Yellow

    exit 1

}



Write-Host "OCR runtime OK: $WorkerExe" -ForegroundColor Green


