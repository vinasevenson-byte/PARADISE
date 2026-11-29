$ErrorActionPreference = "Stop"

$javacCmd = Get-Command javac -ErrorAction Stop
$jdkBin = Split-Path $javacCmd.Source -Parent
$javaExe = Join-Path $jdkBin "java.exe"

$root = $PSScriptRoot
$outMain = Join-Path $root "build\classes"

if (-not (Test-Path $outMain)) {
  & (Join-Path $root "build.ps1")
}

Set-Location $root
& $javaExe -cp $outMain com.paradise.monitor.ParadiseMonitorApp
