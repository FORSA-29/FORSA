#Requires -Version 5.1
<#
.SYNOPSIS
    Redemarre MS4 (Trust Django, port 3004) et MS5 (Notifications Django, port 3005)
    en un clic, par exemple apres un reboot du PC.

.DESCRIPTION
    1. Arrete les anciennes instances locales MS4/MS5 (arbre complet de processus,
       pour ne jamais avoir deux MS5 en parallele : deux polling Telegram =
       conflit 409, et deux API = port deja utilise).
    2. Demarre au besoin les conteneurs Docker deja crees sur ce PC
       (forsa-ms4-postgres, forsa-rabbitmq, forsa-mailpit) : apres un reboot,
       Postgres MS4 et Mailpit n'ont pas de restart automatique.
       Docker Desktop doit etre lance avant (sinon avertissement, pas d'echec sec).
    3. Lance les migrations Django (idempotent).
    4. Demarre, en processus caches :
         - MS4 API          : manage.py runserver 127.0.0.1:3004 --noreload
         - MS4 consommateurs: manage.py run_consumers
         - MS5              : manage.py runserver 127.0.0.1:3005 --noreload
           (MS5 demarre ses consommateurs RabbitMQ, son worker e-mail et le
            bot Telegram depuis son runserver : ne pas lancer en plus
            "manage.py start_consumer", ce qui dupliquerait le polling Telegram.)
    5. Verifie GET /health sur 3004 et 3005 et affiche le resultat.

    Les journaux de chaque lancement sont ecrits dans :
      %TEMP%\opencode\forsa-ms4-ms5\logs\

    Prerequis par service : un fichier .env (copie de .env.example) et un
    interpreteur Python avec les dependances installees (requirements.txt).
    Python recherche, dans l'ordre : .venv du service, puis pour MS4 le venv
    partage %TEMP%\opencode\ms4-django-venv, puis "python" de la PATH
    (avec verification que Django est importable).

.PARAMETER SkipDocker
    Ne demarre pas les conteneurs Docker.

.PARAMETER SkipMigrate
    Ne lance pas "manage.py migrate".

.PARAMETER StopOnly
    Arrete uniquement les instances MS4/MS5, sans les relancer.

.PARAMETER HealthTimeoutSeconds
    Delai maximal (secondes) du controle de sante final. Defaut : 60.

.EXAMPLE
    .\scripts\restart-ms4-ms5.ps1
    .\scripts\restart-ms4-ms5.bat            (double-clic)
    .\scripts\restart-ms4-ms5.ps1 -StopOnly
#>
[CmdletBinding()]
param(
    [switch]$SkipDocker,
    [switch]$SkipMigrate,
    [switch]$StopOnly,
    [int]$HealthTimeoutSeconds = 60
)

$ErrorActionPreference = 'Continue'

$RepoRoot  = Split-Path -Parent $PSScriptRoot
$Ms4Dir    = Join-Path $RepoRoot 'services\ms4-trust-django'
$Ms5Dir    = Join-Path $RepoRoot 'services\ms5-notifications'
$LogDir    = Join-Path $env:TEMP 'opencode\forsa-ms4-ms5\logs'
$Stamp     = Get-Date -Format 'yyyyMMdd-HHmmss'

function Write-Step {
    param([string]$Message)
    Write-Host ''
    Write-Host "== $Message" -ForegroundColor Cyan
}

function Resolve-Python {
    param(
        [string]$ServiceDir,
        [string]$Label,
        [string[]]$ExtraCandidates = @()
    )
    $candidates = @((Join-Path $ServiceDir '.venv\Scripts\python.exe')) + $ExtraCandidates
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) {
            return $candidate
        }
    }
    $cmd = Get-Command python -ErrorAction SilentlyContinue
    if ($cmd) {
        & $cmd.Source -c "import django, dotenv" 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) {
            return $cmd.Source
        }
    }
    throw "Aucun interpreteur Python utilisable pour $Label. Creez le venv du service : python -m venv .venv ; .\.venv\Scripts\python.exe -m pip install -r requirements.txt (depuis $ServiceDir)"
}

function Get-ManagedProcess {
    # Processus Python des services geres : API 3004/3005, consommateurs MS4,
    # et eventuel "start_consumer" MS5 lance a la main (a tuer aussi).
    $pattern = 'manage\.py\s+(runserver\s+\S*300[45]\b|run_consumers\b|start_consumer\b)'
    Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and ($_.CommandLine -match $pattern) }
}

function Stop-ManagedProcess {
    Write-Step 'Arret des anciennes instances MS4/MS5'
    $procs = @(Get-ManagedProcess)
    if ($procs.Count -eq 0) {
        Write-Host 'Aucune instance MS4/MS5 en cours.'
        return
    }
    $ids = @($procs | ForEach-Object { [int]$_.ProcessId })
    # Racines d'abord (parent hors de l'ensemble tue) : taskkill /T tue tout l'arbre,
    # y compris le processus fils qui ecoute reellement sur le port sous Windows.
    $roots = @($procs | Where-Object { $ids -notcontains [int]$_.ParentProcessId })
    foreach ($root in $roots) {
        Write-Host ("  arret PID {0} : {1}" -f $root.ProcessId, $root.CommandLine)
        & taskkill.exe /PID $root.ProcessId /T /F 2>$null | Out-Null
    }
    Start-Sleep -Seconds 2
    foreach ($proc in @(Get-ManagedProcess)) {
        Write-Host ("  arret force PID {0}" -f $proc.ProcessId)
        & taskkill.exe /PID $proc.ProcessId /T /F 2>$null | Out-Null
    }
    # Attendre que les ports soient libres.
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline) {
        $busy = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
            Where-Object { $_.LocalPort -in 3004, 3005 })
        if ($busy.Count -eq 0) { break }
        Start-Sleep -Milliseconds 500
    }
    $busy = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalPort -in 3004, 3005 })
    if ($busy.Count -gt 0) {
        foreach ($conn in $busy) {
            throw "Le port $($conn.LocalPort) est toujours occupe par le PID $($conn.OwningProcess). Arretez-le manuellement puis relancez ce script."
        }
    }
    Write-Host 'Anciennes instances arretees, ports 3004/3005 libres.'
}

function Start-DockerPrerequisite {
    Write-Step 'Conteneurs Docker (Postgres MS4, RabbitMQ, Mailpit)'
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        Write-Warning 'Docker introuvable dans la PATH : demarrez Docker Desktop, puis relancez ce script.'
        return
    }
    & docker info 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Warning 'Docker Desktop ne repond pas : demarrez-le, attendez le demarrage du moteur, puis relancez ce script. Les services demarrent quand meme (sante degradee tant que la base/le broker sont absents).'
        return
    }
    foreach ($name in @('forsa-ms4-postgres', 'forsa-rabbitmq', 'forsa-mailpit')) {
        $status = & docker inspect -f '{{.State.Status}}' $name 2>$null
        if ($LASTEXITCODE -ne 0) {
            Write-Host "  $name : absent sur ce PC (ignore)"
            continue
        }
        if ($status.Trim() -eq 'running') {
            Write-Host "  $name : deja en cours"
        }
        else {
            Write-Host "  $name : demarrage..."
            & docker start $name 2>$null | Out-Null
        }
    }
    # Attendre que Postgres MS4 accepte les connexions (port hote 5437).
    $deadline = (Get-Date).AddSeconds(30)
    $pgUp = $false
    while ((Get-Date) -lt $deadline) {
        if (Test-NetConnection -ComputerName 127.0.0.1 -Port 5437 -InformationLevel Quiet -WarningAction SilentlyContinue) {
            $pgUp = $true
            break
        }
        Start-Sleep -Seconds 2
    }
    if ($pgUp) {
        Write-Host '  Postgres MS4 (5437) : pret'
    }
    else {
        Write-Warning '  Postgres MS4 (5437) injoignable apres 30 s : MS4 peut signaler une erreur de base au demarrage.'
    }
}

function Invoke-Migrate {
    param([string]$Python, [string]$Dir, [string]$Label)
    Write-Host "  $Label : migrate..."
    Push-Location $Dir
    try {
        & $Python manage.py migrate --noinput
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "  $Label : migrate en echec (code $LASTEXITCODE), on continue quand meme."
        }
    }
    finally {
        Pop-Location
    }
}

function Start-ManagedService {
    param(
        [string]$Python,
        [string]$Dir,
        [string]$Arguments,
        [string]$LogPrefix
    )
    $stdout = Join-Path $LogDir "$Stamp-$LogPrefix.stdout.log"
    $stderr = Join-Path $LogDir "$Stamp-$LogPrefix.stderr.log"
    $proc = Start-Process -FilePath $Python -ArgumentList $Arguments `
        -WorkingDirectory $Dir -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    [pscustomobject]@{
        Label      = $LogPrefix
        Process    = $proc
        Arguments  = $Arguments
        StdoutLog  = $stdout
        StderrLog  = $stderr
    }
}

function Test-Health {
    param([string]$Url)
    try {
        $resp = Invoke-RestMethod -Uri $Url -TimeoutSec 3 -ErrorAction Stop
        if ($resp.status -eq 'UP') { return $resp }
        return $null
    }
    catch {
        return $null
    }
}

# ── Validation ────────────────────────────────────────────────────────────────
Write-Host 'FORSA - redemarrage MS4/MS5' -ForegroundColor Green
Write-Host "Racine du depot : $RepoRoot"
foreach ($dir in @($Ms4Dir, $Ms5Dir)) {
    if (-not (Test-Path -LiteralPath (Join-Path $dir 'manage.py'))) {
        throw "manage.py introuvable dans $dir : lancez ce script depuis un clone complet du depot (branche devops)."
    }
    if (-not (Test-Path -LiteralPath (Join-Path $dir '.env'))) {
        throw ".env manquant dans $dir : copiez .env.example en .env et ajustez les valeurs (jamais committer .env)."
    }
}
$Ms4Python = Resolve-Python -ServiceDir $Ms4Dir -Label 'MS4' -ExtraCandidates @(
    (Join-Path $env:TEMP 'opencode\ms4-django-venv\Scripts\python.exe')
)
$Ms5Python = Resolve-Python -ServiceDir $Ms5Dir -Label 'MS5'
Write-Host "Python MS4 : $Ms4Python"
Write-Host "Python MS5 : $Ms5Python"
if (-not (Test-Path -LiteralPath $LogDir)) {
    New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}

# ── 1. Arret de l'existant ────────────────────────────────────────────────────
Stop-ManagedProcess
if ($StopOnly) {
    Write-Step 'Arret termine (option -StopOnly)'
    exit 0
}

# ── 2. Infrastructure Docker ─────────────────────────────────────────────────
if (-not $SkipDocker) {
    Start-DockerPrerequisite
}

# ── 3. Migrations ─────────────────────────────────────────────────────────────
if (-not $SkipMigrate) {
    Write-Step 'Migrations Django'
    Invoke-Migrate -Python $Ms4Python -Dir $Ms4Dir -Label 'MS4'
    Invoke-Migrate -Python $Ms5Python -Dir $Ms5Dir -Label 'MS5'
}

# ── 4. Demarrage ──────────────────────────────────────────────────────────────
Write-Step 'Demarrage MS4 + MS5'
$launched = @()
$launched += Start-ManagedService -Python $Ms4Python -Dir $Ms4Dir `
    -Arguments 'manage.py runserver 127.0.0.1:3004 --noreload' -LogPrefix 'ms4-api'
$launched += Start-ManagedService -Python $Ms4Python -Dir $Ms4Dir `
    -Arguments 'manage.py run_consumers' -LogPrefix 'ms4-consumers'
$launched += Start-ManagedService -Python $Ms5Python -Dir $Ms5Dir `
    -Arguments 'manage.py runserver 127.0.0.1:3005 --noreload' -LogPrefix 'ms5-api'
foreach ($svc in $launched) {
    Write-Host ("  {0} : PID {1} ({2})" -f $svc.Label, $svc.Process.Id, $svc.Arguments)
    Write-Host ("    stdout : {0}" -f $svc.StdoutLog)
    Write-Host ("    stderr : {0}" -f $svc.StderrLog)
}

# ── 5. Controle de sante ──────────────────────────────────────────────────────
Write-Step ("Controle de sante (delai {0} s)" -f $HealthTimeoutSeconds)
$deadline = (Get-Date).AddSeconds($HealthTimeoutSeconds)
$ms4Health = $null
$ms5Health = $null
while ((Get-Date) -lt $deadline) {
    if (-not $ms4Health) { $ms4Health = Test-Health 'http://127.0.0.1:3004/health' }
    if (-not $ms5Health) { $ms5Health = Test-Health 'http://127.0.0.1:3005/health' }
    if ($ms4Health -and $ms5Health) { break }
    $alive = $true
    foreach ($svc in $launched) {
        try { $svc.Process.Refresh() } catch { }
        if ($svc.Process.HasExited) { $alive = $false }
    }
    if (-not $alive) {
        Write-Warning 'Un processus lance vient de s''arreter : consultez les journaux ci-dessus.'
        break
    }
    Start-Sleep -Seconds 2
}

Write-Host ''
if ($ms4Health) {
    Write-Host ("MS4 : UP (rabbitmqConnected={0})" -f $ms4Health.rabbitmqConnected) -ForegroundColor Green
}
else {
    Write-Host 'MS4 : PAS DE REPONSE sur http://127.0.0.1:3004/health' -ForegroundColor Red
}
if ($ms5Health) {
    Write-Host ("MS5 : UP (broker={0})" -f $ms5Health.broker) -ForegroundColor Green
}
else {
    Write-Host 'MS5 : PAS DE REPONSE sur http://127.0.0.1:3005/health' -ForegroundColor Red
}
Write-Host "Journaux : $LogDir"

if ($ms4Health -and $ms5Health) {
    exit 0
}
exit 1
