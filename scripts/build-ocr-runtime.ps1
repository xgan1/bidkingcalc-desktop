# 构建 ONNX OCR 运行时（路线 A）：输出到 ocr-runtime/dist/
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts/build-ocr-runtime.ps1          # 有变化才重打
#   powershell -ExecutionPolicy Bypass -File scripts/build-ocr-runtime.ps1 -Force   # 强制重打

param(
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$OcrDir = Join-Path $Root "ocr-runtime"
$Venv = Join-Path $Root ".venv-ocr-rapid"
$Dist = Join-Path $OcrDir "dist"
$Build = Join-Path $OcrDir "build"
$WorkerExe = Join-Path (Join-Path $Dist "bidking-ocr-worker") "bidking-ocr-worker.exe"

$InputFiles = @(
    (Join-Path $OcrDir "rapid_ocr_worker.py"),
    (Join-Path $OcrDir "requirements.txt"),
    $PSCommandPath
)

function Get-DirSizeMB([string]$Path) {
    $bytes = (Get-ChildItem $Path -Recurse -File | Measure-Object Length -Sum).Sum
    return [math]::Round($bytes / 1MB, 1)
}

function Test-OcrRuntimeFresh {
    if (-not (Test-Path $WorkerExe)) {
        return $false
    }
    $outTime = (Get-Item $WorkerExe).LastWriteTimeUtc
    foreach ($inputFile in $InputFiles) {
        if (-not (Test-Path $inputFile)) {
            return $false
        }
        if ((Get-Item $inputFile).LastWriteTimeUtc -gt $outTime) {
            return $false
        }
    }
    return $true
}

Write-Host "==> bidkingcalc OCR runtime (RapidOCR + ONNX)" -ForegroundColor Cyan

if (-not $Force -and (Test-OcrRuntimeFresh)) {
    $WorkerDir = Split-Path $WorkerExe -Parent
    $SizeMb = Get-DirSizeMB $WorkerDir
    Write-Host "==> OCR runtime up to date (${SizeMb} MB), skip rebuild" -ForegroundColor Green
    Write-Host "    $WorkerDir"
    Write-Host "    (use -Force to rebuild)"
    exit 0
}

if (-not (Test-Path $Venv)) {
    Write-Host "Creating venv: $Venv"
    python -m venv $Venv
}

$Python = Join-Path $Venv "Scripts\python.exe"
$Pip = Join-Path $Venv "Scripts\pip.exe"

& $Pip install --upgrade pip | Out-Null
& $Pip install -r (Join-Path $OcrDir "requirements.txt")

Write-Host "==> Pre-download PP-OCRv5 mobile ONNX models" -ForegroundColor Cyan
& $Python -c @"
from rapidocr import EngineType, LangDet, LangRec, ModelType, OCRVersion, RapidOCR
RapidOCR(params={
    'Det.engine_type': EngineType.ONNXRUNTIME,
    'Det.lang_type': LangDet.CH,
    'Det.model_type': ModelType.MOBILE,
    'Det.ocr_version': OCRVersion.PPOCRV5,
    'Rec.engine_type': EngineType.ONNXRUNTIME,
    'Rec.lang_type': LangRec.CH,
    'Rec.model_type': ModelType.MOBILE,
    'Rec.ocr_version': OCRVersion.PPOCRV5,
    'Cls.enable': False,
})
print('models ready')
"@

if (Test-Path $Dist) { Remove-Item $Dist -Recurse -Force }
if (Test-Path $Build) { Remove-Item $Build -Recurse -Force }

Write-Host "==> PyInstaller onedir (no console window)" -ForegroundColor Cyan
& $Python -m PyInstaller `
    --noconfirm `
    --clean `
    --noconsole `
    --name bidking-ocr-worker `
    --distpath $Dist `
    --workpath $Build `
    --specpath $OcrDir `
    --collect-data rapidocr `
    --collect-submodules rapidocr `
    (Join-Path $OcrDir "rapid_ocr_worker.py")

$WorkerDir = Join-Path $Dist "bidking-ocr-worker"
$WorkerExe = Join-Path $WorkerDir "bidking-ocr-worker.exe"

if (-not (Test-Path $WorkerExe)) {
    throw "PyInstaller output missing: $WorkerExe"
}

$SizeMb = Get-DirSizeMB $WorkerDir
Write-Host "==> OCR runtime size: ${SizeMb} MB" -ForegroundColor Green
Write-Host "    $WorkerDir"
Write-Host ""
Write-Host "Next: npm run tauri:build:fast  (or tauri:build:full)"
