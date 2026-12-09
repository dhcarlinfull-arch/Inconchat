# INCONCHAT - teste rapido de um endereco publicado.
# Uso:  .\testar-online.ps1 -Url https://inconchat.onrender.com
param(
  [Parameter(Mandatory = $true)][string]$Url
)

$ErrorActionPreference = "Continue"
$Url = $Url.Trim().TrimEnd('/')
Write-Host "Testando $Url ..." -ForegroundColor Cyan

$falhas = 0

# 1) API
try {
  $h = Invoke-RestMethod "$Url/api/health" -TimeoutSec 30
  if ($h.ok) { Write-Host "[OK] API /api/health -> ok=true" -ForegroundColor Green }
  else { Write-Host "[FALHOU] /api/health respondeu sem ok=true" -ForegroundColor Red; $falhas++ }
} catch {
  Write-Host "[FALHOU] API nao respondeu: $($_.Exception.Message)" -ForegroundColor Red
  $falhas++
}

# 2) Site
try {
  $home = Invoke-WebRequest "$Url/" -TimeoutSec 30 -UseBasicParsing
  if ($home.StatusCode -eq 200 -and $home.Content -match 'id="root"') {
    Write-Host "[OK] Site abriu (200) e carregou o app" -ForegroundColor Green
  } else {
    Write-Host "[FALHOU] Site abriu mas nao parece o INCONCHAT" -ForegroundColor Red
    $falhas++
  }
} catch {
  Write-Host "[FALHOU] Site nao abriu: $($_.Exception.Message)" -ForegroundColor Red
  $falhas++
}

Write-Host ""
if ($falhas -eq 0) {
  Write-Host "TUDO CERTO. Abra no navegador: $Url" -ForegroundColor Green
} else {
  Write-Host "Existem $falhas problema(s). Leia o LEIA-PRIMEIRO.md (secao 'Deu erro')." -ForegroundColor Yellow
}
