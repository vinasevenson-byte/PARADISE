$ErrorActionPreference = "Stop"

# Encontra automaticamente o JDK 21+ a partir do javac no PATH
$javacCmd = Get-Command javac -ErrorAction Stop
$jdkBin = Split-Path $javacCmd.Source -Parent
$javaExe = Join-Path $jdkBin "java.exe"

$root = $PSScriptRoot
$outMain = Join-Path $root "build\classes"
$outTest = Join-Path $root "build\test-classes"
New-Item -ItemType Directory -Force -Path $outMain, $outTest | Out-Null

$mainSources = Get-ChildItem -Path (Join-Path $root "src\main\java") -Recurse -Filter "*.java" | ForEach-Object { $_.FullName }
& $javacCmd.Source -encoding UTF-8 -d $outMain $mainSources

$testSources = Get-ChildItem -Path (Join-Path $root "src\test\java") -Recurse -Filter "*.java" | ForEach-Object { $_.FullName }
& $javacCmd.Source -encoding UTF-8 -cp $outMain -d $outTest $testSources

Write-Host "Compilado com sucesso usando $jdkBin" -ForegroundColor Green

if ($args -contains "--test") {
  & $javaExe -cp "$outMain;$outTest" com.paradise.monitor.MonitorEngineTest
}
