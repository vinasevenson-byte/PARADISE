$ErrorActionPreference = "Stop"

$javacCmd = Get-Command javac -ErrorAction Stop
$jdkBin = Split-Path $javacCmd.Source -Parent
$javaExe = Join-Path $jdkBin "java.exe"

$root = $PSScriptRoot
$outMain = Join-Path $root "build\classes"

# Recompila sempre que não houver classes ou se algum .java for mais novo que as classes compiladas
$needsBuild = $true
if (Test-Path $outMain) {
  $newestClass = Get-ChildItem -Path $outMain -Recurse -Filter "*.class" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  $newestSource = Get-ChildItem -Path (Join-Path $root "src") -Recurse -Filter "*.java" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($newestClass -and $newestSource -and $newestSource.LastWriteTime -le $newestClass.LastWriteTime) {
    $needsBuild = $false
  }
}

if ($needsBuild) {
  & (Join-Path $root "build.ps1")
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Set-Location $root
& $javaExe -cp $outMain com.paradise.monitor.ParadiseMonitorApp
exit $LASTEXITCODE
