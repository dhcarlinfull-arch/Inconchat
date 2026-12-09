# INCONCHAT - prepara e publica esta pasta no GitHub.
# Depois de publicar, o Render consegue instalar o app sozinho (render.yaml).
#
# Uso:
#   .\publicar-no-github.ps1
#   .\publicar-no-github.ps1 -Repo inconchat
#
# Precisa de: Git instalado (https://git-scm.com) e, se quiser tudo automatico,
# GitHub CLI (https://cli.github.com). Sem o gh, use o GitHub Desktop.
param(
  [string]$Repo = "inconchat"
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host "[ERRO] Git nao encontrado. Instale em https://git-scm.com/download/win" -ForegroundColor Red
  exit 1
}

if (-not (Test-Path ".git")) {
  git init -b main | Out-Null
}

git add -A
git commit -m "INCONCHAT pronto para publicar" 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Host "Nada novo para commitar (ok)." }

if (Get-Command gh -ErrorAction SilentlyContinue) {
  $user = (gh api user --jq .login)
  if ($LASTEXITCODE -ne 0) {
    Write-Host "Fazendo login no GitHub (uma vez)..."
    gh auth login
    $user = (gh api user --jq .login)
  }
  gh repo create $Repo --public --source=. --remote=origin --push
  Write-Host ""
  Write-Host "Publicado: https://github.com/$user/$Repo" -ForegroundColor Green
} else {
  Write-Host ""
  Write-Host "GitHub CLI (gh) nao encontrado." -ForegroundColor Yellow
  Write-Host "Caminho mais facil: abra o GitHub Desktop -> File -> Add local repository"
  Write-Host "-> escolha esta pasta -> Publish repository. Pronto."
}

Write-Host ""
Write-Host "PROXIMO PASSO: https://render.com -> New -> Blueprint -> escolha o repositorio."
Write-Host "O Render le o render.yaml e publica sozinho (dominio gratis .onrender.com)."
