# Sobe o ambiente local inteiro: Postgres + Redis (Docker), migrations e uma aba do Windows Terminal por serviço.
# Uso: pnpm run dev:all   (fechar as abas para os serviços; pnpm run db:stop para o banco)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Test-Docker {
  # PowerShell 5.1 transforma o stderr do docker em erro fatal com 'Stop': testa em 'Continue'.
  $ErrorActionPreference = 'Continue'
  docker info *> $null
  return $LASTEXITCODE -eq 0
}
if (-not (Test-Docker)) {
  $exe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (-not (Test-Path $exe)) { throw 'Docker Desktop não encontrado: abra o Docker Desktop e rode de novo.' }
  Write-Host 'Abrindo o Docker Desktop e esperando ficar pronto (até 3 min)...'
  Start-Process $exe
  $deadline = (Get-Date).AddMinutes(3)
  while (-not (Test-Docker)) {
    if ((Get-Date) -gt $deadline) { throw 'O Docker Desktop não respondeu em 3 minutos: confira se ele abriu e rode de novo.' }
    Start-Sleep -Seconds 5
  }
  Write-Host 'Docker pronto.'
}

pnpm run db:up
if ($LASTEXITCODE -ne 0) { throw 'Falha ao subir Postgres/Redis.' }
pnpm run db:migrate
if ($LASTEXITCODE -ne 0) { throw 'Falha ao aplicar as migrations.' }

$services = [ordered]@{
  backend  = 'dev:backend'
  worker   = 'dev:worker'
  ia       = 'dev:ai'
  whatsapp = 'dev:gateway'
  maps     = 'dev:scraper'
  telas    = 'dev'
}

if (Get-Command wt.exe -ErrorAction SilentlyContinue) {
  $tabs = foreach ($name in $services.Keys) {
    "new-tab --title $name -d `"$root`" powershell -NoExit -Command pnpm run $($services[$name])"
  }
  Start-Process wt.exe -ArgumentList ('-w fareja ' + ($tabs -join ' ; '))
} else {
  foreach ($name in $services.Keys) {
    Start-Process powershell -WorkingDirectory $root -ArgumentList '-NoExit', '-Command', "pnpm run $($services[$name])"
  }
}

Write-Host ''
Write-Host 'Serviços abrindo nas abas. Em ~1 minuto:'
Write-Host '  Telas:  http://localhost:3100/login'
Write-Host '  API:    http://localhost:3101/v1/health'
Write-Host '  IA:     http://localhost:8000/health'
