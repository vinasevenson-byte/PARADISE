$ErrorActionPreference = "Stop"

# Encontra automaticamente o JDK 21+ a partir do javac no PATH
$javacCmd = Get-Command javac -ErrorAction Stop
$jdkBin = Split-Path $javacCmd.Source -Parent
$javaExe = Join-Path $jdkBin "java.exe"

$root = $PSScriptRoot
$outMain = Join-Path $root "build\classes"
$outTest = Join-Path $root "build\test-classes"

# Recompila do zero para não deixar classes obsoletas
if (Test-Path $outMain) { Remove-Item -Recurse -Force $outMain }
if (Test-Path $outTest) { Remove-Item -Recurse -Force $outTest }
New-Item -ItemType Directory -Force -Path $outMain, $outTest | Out-Null

$mainSources = Get-ChildItem -Path (Join-Path $root "src\main\java") -Recurse -Filter "*.java" | ForEach-Object { $_.FullName }
& $javacCmd.Source -encoding UTF-8 -d $outMain $mainSources
if ($LASTEXITCODE -ne 0) { Write-Host "Falha ao compilar o código principal." -ForegroundColor Red; exit $LASTEXITCODE }

$testSources = Get-ChildItem -Path (Join-Path $root "src\test\java") -Recurse -Filter "*.java" | ForEach-Object { $_.FullName }
& $javacCmd.Source -encoding UTF-8 -cp $outMain -d $outTest $testSources
if ($LASTEXITCODE -ne 0) { Write-Host "Falha ao compilar os testes." -ForegroundColor Red; exit $LASTEXITCODE }

Write-Host "Compilado com sucesso usando $jdkBin" -ForegroundColor Green

if ($args -contains "--test") {
  & $javaExe -cp "$outMain;$outTest" com.paradise.monitor.MonitorEngineTest
  if ($LASTEXITCODE -ne 0) { Write-Host "Testes falharam." -ForegroundColor Red; exit $LASTEXITCODE }
}
