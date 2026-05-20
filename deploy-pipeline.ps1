$ErrorActionPreference = "Continue"
$Root = $PSScriptRoot
$Log = Join-Path $Root "deploy-pipeline.log"

Set-Content -Path $Log -Value "=== Parallel File Downloader deploy ==="

function Log($msg) {
  $line = "[$(Get-Date -Format o)] $msg"
  Add-Content -Path $Log -Value $line
  Write-Host $line
}

Log "Step 1: npm install + build"
Set-Location (Join-Path $Root "frontend")
& npm install 2>&1 | Tee-Object -FilePath $Log -Append
Log "npm install exit: $LASTEXITCODE"
& npm run build 2>&1 | Tee-Object -FilePath $Log -Append
Log "npm build exit: $LASTEXITCODE"
if ($LASTEXITCODE -ne 0) { exit 1 }

Set-Location $Root
Log "Step 2: git init + commit"
if (-not (Test-Path ".git")) {
  & git init 2>&1 | Tee-Object -FilePath $Log -Append
}
& git add -A 2>&1 | Tee-Object -FilePath $Log -Append
& git commit -m "Initial commit: parallel file downloader" 2>&1 | Tee-Object -FilePath $Log -Append
Log "git commit exit: $LASTEXITCODE"

Log "Step 3: GitHub repo create + push"
$ghOk = $false
foreach ($attempt in 1..2) {
  & gh repo create parallel-file-downloader --public --source=. --remote=origin --push 2>&1 | Tee-Object -FilePath $Log -Append
  if ($LASTEXITCODE -eq 0) { $ghOk = $true; break }
  Log "gh attempt $attempt failed (exit $LASTEXITCODE)"
}

Log "Step 4: Vercel production deploy"
$vercelUrl = ""
foreach ($attempt in 1..2) {
  $out = & vercel --prod --yes 2>&1 | Tee-Object -FilePath $Log -Append
  if ($LASTEXITCODE -eq 0) {
    $match = $out | Select-String -Pattern "https://[a-zA-Z0-9.-]+\.vercel\.app" -AllMatches
    if ($match) { $vercelUrl = $match.Matches[-1].Value }
    break
  }
  Log "vercel attempt $attempt failed (exit $LASTEXITCODE)"
}

Log "GITHUB_REPO=https://github.com/usersyedsaad/parallel-file-downloader"
Log "VERCEL_PRODUCTION_URL=$vercelUrl"
Log "DONE gh_ok=$ghOk"

Write-Host ""
Write-Host "GitHub: https://github.com/usersyedsaad/parallel-file-downloader"
Write-Host "Vercel: $vercelUrl"
Write-Host "Full log: $Log"
