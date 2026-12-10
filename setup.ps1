# MX Analytics - Setup & Update
# Right-click > Run with PowerShell
#
# Does everything: downloads latest code, installs deps, sets up service.
# Run again any time to update. Auto-elevates to Admin if needed.
#
# This script NEVER deletes files. It extracts new code over the existing
# folder (overwriting updated files). Clean up old files yourself if needed.
#
# Uses a portable Python 3.13 (no system changes) so pbixray works.

param(
    [switch]$Unattended,
    [ValidateRange(0,32)][int]$FlowHeadlessSlots = 0, # 0 reads the saved setting
    [ValidateRange(0,32)][int]$FlowHeadedSlots = 0,
    [ValidateRange(0,32)][int]$FlowTotalWorkers = 0
)

$FlowMaxSlots = 32

# --- Self-elevate to Admin if needed ---
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $ElevationArguments = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    if (-not $Unattended) { $ElevationArguments = "-NoExit $ElevationArguments" }
    if ($Unattended) { $ElevationArguments += " -Unattended" }
    if ($FlowHeadlessSlots) { $ElevationArguments += " -FlowHeadlessSlots $FlowHeadlessSlots" }
    if ($FlowHeadedSlots) { $ElevationArguments += " -FlowHeadedSlots $FlowHeadedSlots" }
    if ($FlowTotalWorkers) { $ElevationArguments += " -FlowTotalWorkers $FlowTotalWorkers" }
    # An interactive user must see the elevated window (and its prompts);
    # only unattended runs keep it hidden.
    $ElevationWindowStyle = if ($Unattended) { 'Hidden' } else { 'Normal' }
    Start-Process powershell.exe $ElevationArguments -Verb RunAs -WindowStyle $ElevationWindowStyle
    exit
}

$ErrorActionPreference = "Stop"
# Windows PowerShell 5.1 slows Invoke-WebRequest and Expand-Archive badly
# while it draws their progress bars. The [n/5] step messages below remain.
$ProgressPreference = 'SilentlyContinue'
trap {
    Write-Host ""
    Write-Host "SETUP FAILED: $_" -ForegroundColor Red
    Write-Host $_.ScriptStackTrace -ForegroundColor DarkGray
    if (-not $Unattended) { pause }
    exit 1
}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# One "[timing]" line per stage in the console and the update log, so a slow
# update shows where the time went.
$SetupStopwatch = [System.Diagnostics.Stopwatch]::StartNew()
$SetupStageStartedAt = 0.0
function Write-SetupTiming {
    param([string]$Stage)
    try {
        $Now = $script:SetupStopwatch.Elapsed.TotalSeconds
        Write-Host ("  [timing] {0}: {1:N1}s (total {2:N1}s)" -f $Stage, ($Now - $script:SetupStageStartedAt), $Now) -ForegroundColor DarkGray
        $script:SetupStageStartedAt = $Now
    } catch {}
}

function Invoke-WebRequestWithRetry {
    param(
        [Parameter(Mandatory = $true)][string]$Uri,
        [Parameter(Mandatory = $true)][string]$OutFile,
        [hashtable]$Headers = @{},
        [int]$MaxAttempts = 10,
        [int]$DelaySeconds = 5
    )
    $lastMessage = $null
    for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
        try {
            Write-Host "  Download attempt $attempt of $MaxAttempts..." -ForegroundColor DarkGray
            Invoke-WebRequest -Uri $Uri -OutFile $OutFile -UseBasicParsing -Headers $Headers
            return
        } catch {
            $lastMessage = $_.Exception.Message
            Write-Host "  Attempt $attempt failed: $lastMessage" -ForegroundColor Yellow
            if ($attempt -lt $MaxAttempts) {
                Write-Host "  Corporate proxy may be transient. Retrying in $DelaySeconds seconds..." -ForegroundColor DarkGray
                Start-Sleep -Seconds $DelaySeconds
            }
        }
    }
    throw "Download failed after $MaxAttempts attempts. Last error: $lastMessage"
}

$ServiceName = "MXAnalytics"
$AuditorServiceName = "MetronomeAuditorReader"
$AuditorPort = 8766
$FlowServiceName = "MXFlowsWorker"
$HeadedFlowTaskName = "Metronome_Flows_Headed"
$PythonDesktopTaskName = 'Metronome_Python_Desktop'
$AutoUpdateTaskName = "Metronome_Auto_Update"
$CodeDir     = $PSScriptRoot
$ProjectDir  = Split-Path $CodeDir
$DbPath      = "$ProjectDir\governance.db"
$FlowsRoot = if ($env:DG_FLOWS_ROOT) { $env:DG_FLOWS_ROOT } else { Join-Path $ProjectDir 'metronome\flows' }
$ReportsPath = "\\MX-SHARE\Users\METOMX\Desktop\BI Report Originals"
$ScriptsPath = "\\MX-SHARE\Users\METOMX\Desktop;\\MX-SHARE\Users\meto.mx\Desktop;\\METO-MX02\Users\METOMX\Desktop"
$Port        = 8000
$Repository  = "datap0nd/data_governance"
$GitHubToken = $env:DG_GITHUB_TOKEN
$LatestSha   = $null
if ($env:DG_UPDATE_COMMIT_SHA) {
    $LatestSha = "$($env:DG_UPDATE_COMMIT_SHA)".Trim().ToLowerInvariant()
    if ($LatestSha -notmatch '^[0-9a-f]{40}$') {
        throw "DG_UPDATE_COMMIT_SHA must contain one exact 40-character Git commit"
    }
} elseif (-not $env:DG_UPDATE_ZIP_URL) {
    $ShaHeaders = @{
        "User-Agent" = "Metronome-Setup"
        "Accept" = "application/vnd.github+json"
        "X-GitHub-Api-Version" = "2022-11-28"
    }
    if ($GitHubToken) { $ShaHeaders["Authorization"] = "Bearer $GitHubToken" }
    $LatestError = $null
    for ($attempt = 1; $attempt -le 3 -and -not $LatestSha; $attempt++) {
        try {
            $LatestSha = (Invoke-RestMethod `
                -Uri "https://api.github.com/repos/$Repository/commits/main" `
                -Headers $ShaHeaders -TimeoutSec 30).sha
            $LatestSha = "$LatestSha".Trim().ToLowerInvariant()
            if ($LatestSha -notmatch '^[0-9a-f]{40}$') {
                throw "GitHub returned an invalid main commit"
            }
        } catch {
            $LatestSha = $null
            $LatestError = $_.Exception.Message
            if ($attempt -lt 3) { Start-Sleep -Seconds ($attempt * 2) }
        }
    }
    if ($LatestSha) {
        Write-Host "  Latest GitHub main commit: $LatestSha" -ForegroundColor DarkGray
    } else {
        Write-Host "  WARNING: Could not resolve GitHub main: $LatestError" -ForegroundColor Yellow
        Write-Host "  The branch download will use a unique cache-busting URL." -ForegroundColor Yellow
    }
}
$CacheBuster = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$ZipUrl      = if ($GitHubToken) {
    if ($LatestSha) { "https://api.github.com/repos/$Repository/zipball/$LatestSha" }
    else            { "https://api.github.com/repos/$Repository/zipball/main?nocache=$CacheBuster" }
} else {
    if ($LatestSha) { "https://github.com/$Repository/archive/$LatestSha.zip" }
    else            { "https://github.com/$Repository/archive/refs/heads/main.zip?nocache=$CacheBuster" }
}
if ($env:DG_UPDATE_ZIP_URL) {
    $ZipUrl = $env:DG_UPDATE_ZIP_URL
}
$ZipHeaders = @{ "User-Agent" = "Metronome-Setup" }
if ($GitHubToken) {
    $ZipHeaders["Authorization"] = "Bearer $GitHubToken"
    $ZipHeaders["Accept"] = "application/vnd.github+json"
    $ZipHeaders["User-Agent"] = "Metronome-Setup"
}
$ZipPath     = "$ProjectDir\_update.zip"
$PyDir       = "$ProjectDir\python313"
$PyExe       = "$PyDir\python.exe"

# The copy of this script that is running is the PREVIOUS version - the update
# it downloads replaces setup.ps1 on disk, and the new one is relaunched after
# extraction. Capture the running copy's hash to detect that replacement.
$SetupScriptPath = Join-Path $CodeDir "setup.ps1"
$SetupHashBefore = ""
try { $SetupHashBefore = (Get-FileHash $SetupScriptPath -Algorithm SHA256).Hash } catch {}
$InstalledVersion = "unknown"
try { $InstalledVersion = (Get-Content "$CodeDir\VERSION" -ErrorAction Stop | Select-Object -First 1).Trim() } catch {}
Write-Host "Currently installed version: $InstalledVersion" -ForegroundColor Cyan
$FlowProfile = "$env:USERPROFILE\.metronome-flow-browser"
$HeadedFlowProfile = "$env:USERPROFILE\.metronome-flow-browser-headed"

# Fast path: an unattended update skips a slow step whose inputs match the
# fingerprint recorded when the step last completed. A manual run never skips,
# so running setup.ps1 by hand stays the repair path. The helper file is
# optional on purpose: without it, or on any doubt, the step runs in full.
$SetupFastPath = Join-Path $CodeDir 'tools\setup_fast_path.ps1'
$SetupFastPathLoaded = $false
if (Test-Path $SetupFastPath -PathType Leaf) {
    try { . $SetupFastPath; $SetupFastPathLoaded = $true } catch { $SetupFastPathLoaded = $false }
}
$SetupStatePath = Join-Path $ProjectDir 'updates\setup_state.json'
$SetupState = @{}
if ($SetupFastPathLoaded) {
    try { $SetupState = Get-MetronomeSetupState -Path $SetupStatePath } catch { $SetupState = @{} }
}
function Get-SetupScriptsFingerprint {
    # setup.ps1 and the slot helper as they are on disk now. Fingerprints for
    # work this script defines include it, so any change to the installer
    # re-applies that work on the next update without anyone bumping a version.
    try {
        return (Get-MetronomeFileFingerprint -Paths @(
            (Join-Path $script:CodeDir 'setup.ps1'),
            (Join-Path $script:CodeDir 'tools\flow_pool.ps1')
        ))
    } catch { return '' }
}
function Get-SetupFingerprint {
    param([string[]]$Parts)
    if (-not $script:SetupFastPathLoaded) { return '' }
    try { return (Get-MetronomeFingerprint -Parts $Parts) } catch { return '' }
}
function Test-SetupStepCurrent {
    param([string]$Step, [string]$Fingerprint)
    if (-not $script:SetupFastPathLoaded -or -not $Fingerprint) { return $false }
    try { return [bool](Test-MetronomeStepCurrent -State $script:SetupState -Step $Step -Fingerprint $Fingerprint) } catch { return $false }
}
function Set-SetupStepCurrent {
    param([string]$Step, [string]$Fingerprint)
    if (-not $script:SetupFastPathLoaded -or -not $Fingerprint) { return }
    try { [void](Set-MetronomeStepCurrent -Path $script:SetupStatePath -Step $Step -Fingerprint $Fingerprint) } catch {}
}
$PyZipUrl    = "https://www.python.org/ftp/python/3.13.2/python-3.13.2-embed-amd64.zip"

# --- Safety check ---
if (-not (Test-Path "$CodeDir\app\main.py")) {
    Write-Host "ERROR: Run this from inside the data_governance-main folder." -ForegroundColor Red
    if (-not $Unattended) { pause }
    exit 1
}

Write-Host ""
Write-Host "MX Analytics Setup" -ForegroundColor Cyan
Write-Host "==================" -ForegroundColor Cyan
$InstallGuardPath = Join-Path $CodeDir 'tools\setup_install_guard.ps1'
if (-not (Test-Path $InstallGuardPath -PathType Leaf)) {
    Write-Host "ERROR: This copy of Metronome is incomplete: tools\setup_install_guard.ps1 is missing." -ForegroundColor Red
    if (-not $Unattended) { pause }
    exit 1
}
. $InstallGuardPath
# One statement about one file. These used to be two lines, "Database:" and
# "DB exists:" or "DB: new", which read as if setup looked for two things.
Write-Host "  Code folder: $CodeDir" -ForegroundColor DarkGray
Write-Host "  Database:    $DbPath" -ForegroundColor DarkGray
if (Test-Path $DbPath -PathType Leaf) {
    Write-Host "               This file exists: $(Get-MetronomeFileText -Path $DbPath). It is kept." -ForegroundColor Green
} else {
    Write-Host "               No file at this path. Setup would create a new, empty database here." -ForegroundColor Yellow
}
# Metronome started without its service settings looks for its database
# inside the code folder. Setup never uses that file, so say when one is there.
$InFolderDb = Join-Path $CodeDir 'governance.db'
if (Test-Path $InFolderDb -PathType Leaf) {
    Write-Host "  NOTE: another database file is inside the code folder, and setup does not use it:" -ForegroundColor Yellow
    Write-Host "               $InFolderDb" -ForegroundColor Yellow
    Write-Host "               $(Get-MetronomeFileText -Path $InFolderDb)" -ForegroundColor Yellow
}

# --- One installation per PC ---
# Everything above only reads. This script installs into the folder it is run
# from and keeps the database beside that folder, so a second copy of the code
# (a fresh download, an archive extracted one folder too deep) would build a
# second, empty Metronome and point the services at it, leaving the real
# database unused. Stop here, before anything is created, stopped or replaced.
# DG_SETUP_TEST_SERVICE_ROOT lets the installer's own tests describe an
# installed service without touching the real one.
$InstalledLocation = if ($env:DG_SETUP_TEST_SERVICE_ROOT) {
    Get-MetronomeInstalledLocation -ServiceName $ServiceName -RegistryRoot $env:DG_SETUP_TEST_SERVICE_ROOT
} else {
    Get-MetronomeInstalledLocation -ServiceName $ServiceName
}
$InstallCheck = Get-MetronomeInstallCheck -CodeDir $CodeDir -DbPath $DbPath -Installed $InstalledLocation `
    -AllowNewDatabase:($env:DG_SETUP_NEW_DATABASE -eq '1')
# True only in the copy another copy of this script started a moment ago to
# finish the same run. The marker alone is not proof: run from a PowerShell
# window, an earlier setup left it behind in that window, and the next run
# there believed it was the second half and skipped stopping Metronome, the
# download and the extraction.
$IsRelaunchedCopy = [bool](Test-MetronomeRelaunchedCopy)
$InstallSwitchConfirmed = $false
$InstallRefused = $false
# A copy of the code sitting in the data folder, beside the database, is the
# commonest way to end up one folder too high. It is recognised on its own,
# whatever the service settings say, and takes precedence.
$DataFolderCheck = Get-MetronomeDataFolderCheck -CodeDir $CodeDir
if ($DataFolderCheck.Action -eq 'stop') {
    Write-Host ""
    foreach ($InstallCheckLine in $DataFolderCheck.Lines) { Write-Host $InstallCheckLine -ForegroundColor Red }
    $InstallRefused = $true
} elseif ($InstallCheck.Action -eq 'stop') {
    Write-Host ""
    foreach ($InstallCheckLine in $InstallCheck.Lines) { Write-Host $InstallCheckLine -ForegroundColor Red }
    $InstallRefused = $true
} elseif ($InstallCheck.Action -eq 'ask') {
    Write-Host ""
    foreach ($InstallCheckLine in $InstallCheck.Lines) { Write-Host $InstallCheckLine -ForegroundColor Yellow }
    Write-Host ""
    if ($IsRelaunchedCopy -and $env:DG_SETUP_SWITCH_CONFIRMED -eq '1') {
        # Answered earlier in this run, before setup.ps1 relaunched itself.
        Write-Host "Switching to this folder's database, as confirmed." -ForegroundColor Yellow
        $InstallSwitchConfirmed = $true
    } elseif ($Unattended) {
        Write-Host "SETUP STOPPED: an unattended update never switches Metronome to another database." -ForegroundColor Red
        $InstallRefused = $true
    } else {
        $InstallAnswer = Read-Host "Type SWITCH to use this folder's database, or press Enter to stop"
        if ("$InstallAnswer".Trim() -eq 'SWITCH') {
            $InstallSwitchConfirmed = $true
        } else {
            Write-Host "SETUP STOPPED: Metronome keeps the database it uses now." -ForegroundColor Red
            $InstallRefused = $true
        }
    }
} else {
    foreach ($InstallCheckLine in $InstallCheck.Lines) { Write-Host "  $InstallCheckLine" -ForegroundColor Yellow }
}
if ($InstallRefused) {
    $RestartedServices = @()
    if ($env:DG_SETUP_RELAUNCHED -eq '1') {
        # Another copy of setup.ps1 may have started this one after stopping
        # Metronome, and an older copy does that before this check runs.
        # Where nothing was stopped, this starts nothing.
        $RestartedServices = @(Start-MetronomeInstalledServices)
    }
    if ($RestartedServices.Count) {
        Write-Host "The first part of this run had stopped Metronome. Started again: $($RestartedServices -join ', ')." -ForegroundColor Yellow
    } else {
        Write-Host "Nothing was changed." -ForegroundColor Red
    }
    if (-not $Unattended) { pause }
    exit 1
}

foreach ($FlowSourceFolder in @('ASAP', 'GSCM', 'Outlook', 'Local', 'Web')) {
    New-Item -ItemType Directory -Force -Path (Join-Path $FlowsRoot $FlowSourceFolder) | Out-Null
}

# --- Portable Python 3.13 ---
if (-not (Test-Path $PyExe)) {
    Write-Host "[1/5] Downloading portable Python 3.13..." -ForegroundColor Yellow
    $PyZipPath = "$ProjectDir\_python.zip"
    try {
        Invoke-WebRequest -Uri $PyZipUrl -OutFile $PyZipPath -UseBasicParsing
    } catch {
        if ($Unattended) {
            throw "Portable Python download failed during unattended setup: $($_.Exception.Message)"
        }
        Write-Host "  Direct download failed, trying Edge..." -ForegroundColor Yellow
        Start-Process "msedge" $PyZipUrl
        $timeout = 120
        $elapsed = 0
        $BrowserPyZip = "$env:USERPROFILE\Downloads\python-3.13.2-embed-amd64.zip"
        while ($true) {
            Start-Sleep -Seconds 3
            $elapsed += 3
            if ((Test-Path $BrowserPyZip) -and -not (Test-Path "$BrowserPyZip.partial")) {
                Start-Sleep -Seconds 1
                Move-Item $BrowserPyZip $PyZipPath -Force
                break
            }
            if ($elapsed -ge $timeout) {
                Write-Host "  Timed out. Download Python manually from:" -ForegroundColor Red
                Write-Host "  $PyZipUrl" -ForegroundColor White
                Write-Host "  Extract to: $PyDir" -ForegroundColor White
                if (-not $Unattended) { pause }
                exit 1
            }
        }
    }
    New-Item -ItemType Directory -Path $PyDir -Force | Out-Null
    Expand-Archive -Path $PyZipPath -DestinationPath $PyDir -Force

    # Enable pip: uncomment "import site" in python313._pth
    $pthFile = Get-ChildItem $PyDir -Filter "python*._pth" | Select-Object -First 1
    if ($pthFile) {
        $content = Get-Content $pthFile.FullName
        $content = $content -replace '^#\s*import site', 'import site'
        Set-Content $pthFile.FullName $content
    }

    # Bootstrap pip
    Write-Host "  Installing pip..." -ForegroundColor DarkGray
    $getPipUrl = "https://bootstrap.pypa.io/get-pip.py"
    $getPipPath = "$PyDir\get-pip.py"
    try {
        Invoke-WebRequest -Uri $getPipUrl -OutFile $getPipPath -UseBasicParsing
    } catch {
        Write-Host "  Could not download get-pip.py" -ForegroundColor Red
        if (-not $Unattended) { pause }
        exit 1
    }
    & $PyExe $getPipPath --no-warn-script-location -q
    Write-Host "  Portable Python 3.13 ready." -ForegroundColor Green
} else {
    Write-Host "[1/5] Portable Python 3.13 already installed." -ForegroundColor DarkGray
}
Write-Host "  Python:   $PyExe" -ForegroundColor DarkGray

# A relaunched copy (see "Relaunch the freshly downloaded setup.ps1" below)
# starts after the previous copy already downloaded the archive, stopped every
# runtime and extracted the new code. Doing all three again doubled the time
# of every update that changed setup.ps1, so it resumes after extraction.
$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
$HadExistingService = [bool]$existing
$existingFlowService = Get-Service -Name $FlowServiceName -ErrorAction SilentlyContinue
$ExistingAuditorService = Get-Service -Name $AuditorServiceName -ErrorAction SilentlyContinue
$Inner = $null
$ResumeAfterExtraction = $IsRelaunchedCopy -and (Test-Path $ZipPath -PathType Leaf)
if ($ResumeAfterExtraction) {
    Write-Host "[2-4/5] The previous setup copy already downloaded and extracted this version." -ForegroundColor DarkGray
} else {
# --- Download latest code ---
Write-Host "[3/5] Downloading latest version..." -ForegroundColor Yellow

try {
    Invoke-WebRequestWithRetry -Uri $ZipUrl -OutFile $ZipPath -Headers $ZipHeaders
    Write-Host "  Downloaded via PowerShell." -ForegroundColor Green
} catch {
    Write-Host "  Direct download failed after 10 attempts: $_" -ForegroundColor Yellow
    if ($GitHubToken) {
        Write-Host "  Check that DG_GITHUB_TOKEN has read access to this private repo." -ForegroundColor Red
        Write-Host "  Required GitHub permission: Contents = Read." -ForegroundColor Red
        if (-not $Unattended) { pause }
        exit 1
    }
    if ($Unattended) {
        throw "GitHub archive download failed during unattended setup: $($_.Exception.Message)"
    }
    Write-Host "  Trying via Edge..." -ForegroundColor Yellow

    $BrowserZip = "$env:USERPROFILE\Downloads\data_governance-main.zip"

    Start-Process "msedge" $ZipUrl
    $timeout = 300
    $elapsed = 0
    while ($true) {
        Start-Sleep -Seconds 3
        $elapsed += 3
        if ((Test-Path $BrowserZip) -and -not (Test-Path "$BrowserZip.partial")) {
            Start-Sleep -Seconds 1
            break
        }
        if ($elapsed -ge $timeout) {
            Write-Host "  Timed out waiting for download." -ForegroundColor Red
            if (-not $Unattended) { pause }
            exit 1
        }
        if ($elapsed % 15 -eq 0) {
            Write-Host "  Waiting for download... ($elapsed s)" -ForegroundColor DarkGray
        }
    }
    Move-Item $BrowserZip $ZipPath -Force
    Write-Host "  Downloaded via Edge." -ForegroundColor Green
}
Write-SetupTiming "download"

# Stop runtimes only after the complete update archive is available. A proxy,
# authentication, or download failure must leave the currently installed app
# and workers running.
# One query finds the running visible-worker tasks; stopping all 32 by name
# cost a call each whether or not they were running.
$HeadedTasksStopped = $false
try {
    foreach ($RunningHeadedTask in @(Get-ScheduledTask -TaskName "$HeadedFlowTaskName*" -ErrorAction Stop | Where-Object { "$($_.State)" -eq 'Running' })) {
        Stop-ScheduledTask -TaskName $RunningHeadedTask.TaskName -ErrorAction SilentlyContinue
    }
    $HeadedTasksStopped = $true
} catch {
    $HeadedTasksStopped = $false
}
if (-not $HeadedTasksStopped) {
    Stop-ScheduledTask -TaskName $HeadedFlowTaskName -ErrorAction SilentlyContinue
    foreach ($HeadedSlot in 2..$FlowMaxSlots) {
        Stop-ScheduledTask -TaskName "$HeadedFlowTaskName$HeadedSlot" -ErrorAction SilentlyContinue
    }
}
Stop-ScheduledTask -TaskName $PythonDesktopTaskName -ErrorAction SilentlyContinue
$NssmExe = "$CodeDir\tools\nssm.exe"
$ErrorActionPreference = "Continue"
# Ask every installed service to stop at once. The per-service stops and waits
# below then overlap instead of adding up, which matters with a dozen worker
# services. sc.exe only sends the request and returns.
try {
    $StopRequestNames = @($ServiceName, $FlowServiceName, $AuditorServiceName) + @(2..$FlowMaxSlots | ForEach-Object { "MXFlowsWorker$_" })
    foreach ($RunningService in @(Get-Service -Name $StopRequestNames -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Running' })) {
        & sc.exe stop $RunningService.Name 2>&1 | Out-Null
    }
} catch {
    Write-Host "  Could not request a parallel stop; stopping one by one: $_" -ForegroundColor DarkGray
}
$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
$HadExistingService = [bool]$existing
if ($existing) {
    Write-Host "[2/5] Stopping service..." -ForegroundColor Yellow
    & $NssmExe stop $ServiceName 2>&1 | Out-Null
    try {
        $existing.WaitForStatus(
            [System.ServiceProcess.ServiceControllerStatus]::Stopped,
            [TimeSpan]::FromSeconds(30)
        )
    } catch {
        throw "Metronome did not stop within 30 seconds. Update aborted before replacing code."
    }
} else {
    Write-Host "[2/5] No existing service." -ForegroundColor DarkGray
}
$existingFlowService = Get-Service -Name $FlowServiceName -ErrorAction SilentlyContinue
if ($existingFlowService) {
    & $NssmExe stop $FlowServiceName 2>&1 | Out-Null
    try {
        $existingFlowService.WaitForStatus(
            [System.ServiceProcess.ServiceControllerStatus]::Stopped,
            [TimeSpan]::FromSeconds(30)
        )
        Write-Host "  Flows worker stopped." -ForegroundColor Green
    } catch {
        throw "Flows worker did not stop within 30 seconds. Update aborted before replacing code."
    }
}
$ExistingAuditorService = Get-Service -Name $AuditorServiceName -ErrorAction SilentlyContinue
if ($ExistingAuditorService -and $ExistingAuditorService.Status -ne 'Stopped') {
    & $NssmExe stop $AuditorServiceName 2>&1 | Out-Null
    # Its service wrapper is tools\nssm.exe in the code folder, which the update
    # replaces. Give it time to exit; the file merge below waits again if needed.
    try { $ExistingAuditorService.WaitForStatus([System.ServiceProcess.ServiceControllerStatus]::Stopped, [TimeSpan]::FromSeconds(30)) }
    catch { Write-Host "  WARNING: The auditor reader did not stop within 30 seconds. Continuing." -ForegroundColor Yellow }
}

# Quiesce every installed extra slot, including slots above today's capacity.
# This runs before replacing code, for manual and unattended updates alike.
foreach ($PoolSlot in 2..$FlowMaxSlots) {
    $PoolServiceName = "MXFlowsWorker$PoolSlot"
    $PoolService = Get-Service -Name $PoolServiceName -ErrorAction SilentlyContinue
    if ($PoolService) {
        & $NssmExe stop $PoolServiceName 2>&1 | Out-Null
        try { $PoolService.WaitForStatus([System.ServiceProcess.ServiceControllerStatus]::Stopped, [TimeSpan]::FromSeconds(30)) }
        catch { throw "Flow slot $PoolSlot did not stop. Update aborted before replacing code." }
    }
}

# Kill any orphaned worker or automation browser still holding a flow profile.
# A leftover process keeps the profile's .worker.lock, so every new service
# instance exits with "already running" and the worker never registers.
$FlowProcs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    ($_.CommandLine -match 'flow_worker\.py') -or
    ($_.CommandLine -match '\.metronome-flow-browser')
})
foreach ($proc in $FlowProcs) {
    Write-Host "  Killing leftover flow process PID $($proc.ProcessId): $($proc.Name)" -ForegroundColor Yellow
    $KillProcess = Start-Process taskkill.exe -ArgumentList @("/PID", $proc.ProcessId, "/T", "/F") -PassThru -WindowStyle Hidden
    if (-not $KillProcess.WaitForExit(10000)) {
        Stop-Process -Id $KillProcess.Id -Force -ErrorAction SilentlyContinue
        Write-Host "  WARNING: Timed out waiting for taskkill on PID $($proc.ProcessId). Continuing setup." -ForegroundColor Yellow
    }
}

# Kill anything still holding the port
$portPid = (netstat -ano | Select-String ":$Port\s" | ForEach-Object {
    ($_ -split '\s+')[-1]
} | Where-Object { $_ -match '^\d+$' } | Select-Object -Unique)
foreach ($p in $portPid) {
    if ($p -and $p -ne "0") {
        Write-Host "  Killing PID $p holding port $Port" -ForegroundColor Yellow
        $KillProcess = Start-Process taskkill.exe -ArgumentList @("/PID", $p, "/F") -PassThru -WindowStyle Hidden
        if (-not $KillProcess.WaitForExit(10000)) {
            Stop-Process -Id $KillProcess.Id -Force -ErrorAction SilentlyContinue
            Write-Host "  WARNING: Timed out waiting for taskkill on PID $p. Continuing setup." -ForegroundColor Yellow
        }
    }
}
$ErrorActionPreference = "Stop"
Write-SetupTiming "stop services"

# --- Extract new code over existing folder (no deletion) ---
Write-Host "[4/5] Extracting update over existing code..." -ForegroundColor Yellow

# Extract to a temp folder first, then copy contents over
$TempExtract = "$ProjectDir\_extract_temp"
if (Get-Command Expand-MetronomeArchive -ErrorAction SilentlyContinue) {
    $ExtractMethod = Expand-MetronomeArchive -ZipPath $ZipPath -Destination $TempExtract
    Write-Host "  Extracted with: $ExtractMethod" -ForegroundColor DarkGray
} else {
    Expand-Archive -Path $ZipPath -DestinationPath $TempExtract -Force
}

# GitHub ZIP has a top-level folder (data_governance-main/) - copy its contents into $CodeDir
$Inner = Get-ChildItem $TempExtract -Directory | Select-Object -First 1
if ($Inner) {
    # Copy-Item does not reliably merge new files into existing nested
    # directories on Windows PowerShell 5. Robocopy /E performs a true merge
    # without /MIR or /PURGE, so it never deletes installed/local files.
    # Exit code 8 or more means robocopy could not overwrite a file, almost
    # always because a process that is still exiting has it open. Wait and
    # copy again before giving up; a file already copied is skipped.
    $MergeAttempts = 4
    $MergeExitCode = 0
    foreach ($MergeAttempt in 1..$MergeAttempts) {
        & robocopy.exe $Inner.FullName $CodeDir /E /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
        $MergeExitCode = $LASTEXITCODE
        if ($MergeExitCode -lt 8) { break }
        if ($MergeAttempt -lt $MergeAttempts) {
            Write-Host "  Some files are still in use (robocopy exit code $MergeExitCode). Trying again in 10 seconds ($MergeAttempt of $MergeAttempts)..." -ForegroundColor Yellow
            Start-Sleep -Seconds 10
        }
    }
    if ($MergeExitCode -ge 8) {
        # A file in use that already matches the update is not a failure. Name
        # the files that really differ so the operator knows what to close.
        $UnmergedFiles = $null
        if (Get-Command Get-MetronomeUnmergedFiles -ErrorAction SilentlyContinue) {
            $UnmergedFiles = @(Get-MetronomeUnmergedFiles -Source $Inner.FullName -Destination $CodeDir)
        }
        if ($null -ne $UnmergedFiles -and $UnmergedFiles.Count -eq 0) {
            Write-Host "  Robocopy reported exit code $MergeExitCode for a file in use, but every file already matches the update. Continuing." -ForegroundColor Yellow
        } else {
            $MergeFailure = "Update file merge failed with robocopy exit code $MergeExitCode."
            if ($UnmergedFiles) {
                $MergeFailure += " $($UnmergedFiles.Count) file(s) could not be replaced in ${CodeDir}: " + (@($UnmergedFiles | Select-Object -First 10) -join ', ')
                if ($UnmergedFiles.Count -gt 10) { $MergeFailure += ', ...' }
                $MergeFailure += ". Close any program that has them open, then run setup again."
            }
            throw $MergeFailure
        }
    }
    Remove-Item $TempExtract -Recurse -Force
}
Write-Host "  Files updated in: $CodeDir" -ForegroundColor Green

# --- Relaunch the freshly downloaded setup.ps1 if it changed ---
# Without this, fixes to setup itself (sign-in bootstrap, service handling)
# only take effect on the NEXT update - the run that downloaded them still
# executes the old logic to the end.
if (-not $IsRelaunchedCopy) {
    $SetupHashAfter = ""
    try { $SetupHashAfter = (Get-FileHash $SetupScriptPath -Algorithm SHA256).Hash } catch {}
    if ($SetupHashAfter -and $SetupHashAfter -ne $SetupHashBefore) {
        Write-Host ""
        Write-Host "setup.ps1 itself was updated. Relaunching the new version..." -ForegroundColor Yellow
        $RelaunchArguments = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $SetupScriptPath)
        if ($Unattended) { $RelaunchArguments += "-Unattended" }
        if ($FlowHeadlessSlots) { $RelaunchArguments += @('-FlowHeadlessSlots', "$FlowHeadlessSlots") }
        if ($FlowHeadedSlots) { $RelaunchArguments += @('-FlowHeadedSlots', "$FlowHeadedSlots") }
        if ($FlowTotalWorkers) { $RelaunchArguments += @('-FlowTotalWorkers', "$FlowTotalWorkers") }
        # The marker, this process's id and an answer already given are for
        # the copy started here and nobody else. When setup.ps1 is run from a
        # PowerShell window they would otherwise stay in that window after the
        # run, so they are removed again whatever happens.
        $env:DG_SETUP_RELAUNCHED = "1"
        $env:DG_SETUP_RELAUNCH_PARENT = "$PID"
        if ($InstallSwitchConfirmed) { $env:DG_SETUP_SWITCH_CONFIRMED = '1' }
        $RelaunchExitCode = 1
        try {
            & powershell.exe @RelaunchArguments
            $RelaunchExitCode = $LASTEXITCODE
        } finally {
            foreach ($RelaunchVariable in @('DG_SETUP_RELAUNCHED', 'DG_SETUP_RELAUNCH_PARENT', 'DG_SETUP_SWITCH_CONFIRMED')) {
                Remove-Item "Env:$RelaunchVariable" -ErrorAction SilentlyContinue
            }
        }
        exit $RelaunchExitCode
    }
}
} # end of the download, stop and extract stages a relaunched copy skips
Write-SetupTiming "download, stop and extract"

# Publish versioned external flow transformations to the shared location used
# by BI desktop workers. A temporarily unavailable share must not prevent the
# application itself from updating; the affected flow will fail closed before
# SQL if its configured script is unavailable.
$BundledFlowTransforms = "$CodeDir\transforms"
$SharedFlowTransforms = "\\MX-SHARE\Users\METOMX\Desktop\Metronome\flow_scripts"
if (Test-Path $BundledFlowTransforms) {
    try {
        New-Item -ItemType Directory -Path $SharedFlowTransforms -Force | Out-Null
        Copy-Item -Path "$BundledFlowTransforms\*" -Destination $SharedFlowTransforms -Force
        Write-Host "  Flow transformations published to: $SharedFlowTransforms" -ForegroundColor Green
    } catch {
        Write-Host "  WARNING: Could not publish flow transformations to MX Share: $_" -ForegroundColor Yellow
    }
}

# --- Stamp VERSION with download timestamp and the deployed commit ---
# GitHub archive zips carry the exact commit SHA as the zip archive comment,
# so the stamp names the code revision, not just when it was downloaded.
$ver = (Get-Date -Format "yyyyMMdd-HHmmss")
$CommitSha = ""
try {
    $CommitSha = (& $PyExe -c "import zipfile; print(zipfile.ZipFile(r'$ZipPath').comment.decode()[:9])").Trim()
} catch {}
if (-not $CommitSha -and $Inner -and $Inner.Name -match '-([0-9a-f]{7,40})$') {
    $CommitSha = $Matches[1].Substring(0, [Math]::Min(9, $Matches[1].Length))
}
if (-not $CommitSha -and $LatestSha) {
    # A relaunched copy has no extracted folder name to read; the exact commit
    # it was asked to install is still known.
    $CommitSha = $LatestSha.Substring(0, [Math]::Min(9, $LatestSha.Length))
}
if ($CommitSha) { $ver = "$ver-$CommitSha" }
Set-Content "$CodeDir\VERSION" $ver
Write-Host "  Deployed version: $ver" -ForegroundColor Cyan

# --- Install dependencies ---
Write-Host "[5/5] Installing dependencies..." -ForegroundColor Yellow
Set-Location $CodeDir
$PipExe = "$PyDir\Scripts\pip.exe"
# An unattended update whose requirements.txt and bundled wheels match the
# last successful install has nothing to install, and three pip runs through
# the office proxy were a large part of every update. A manual run always
# reinstalls.
$DependencyFingerprint = ''
try {
    if ($SetupFastPathLoaded) {
        $DependencyFiles = @((Join-Path $CodeDir 'requirements.txt')) + @(Get-ChildItem (Join-Path $CodeDir 'vendor') -File -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
        $DependencyFingerprint = Get-SetupFingerprint -Parts @('dependencies-v1', $PyExe, (Get-MetronomeFileFingerprint -Paths $DependencyFiles))
    }
} catch { $DependencyFingerprint = '' }
$DependenciesCurrent = $Unattended -and (Test-SetupStepCurrent -Step 'dependencies' -Fingerprint $DependencyFingerprint) -and
    (Test-Path "$PyDir\Lib\site-packages\fastapi") -and (Test-Path "$PyDir\Lib\site-packages\uvicorn") -and
    (Test-Path "$PyDir\Lib\site-packages\playwright")
if ($DependenciesCurrent) {
    Write-Host "  Dependencies unchanged since the last install; nothing to install." -ForegroundColor DarkGray
} else {
# Install bundled wheels first (pbixray + xpress9 + kaitaistruct, no network).
# --no-deps: pbixray also needs pandas and apsw, which are not bundled. Asking
# pip to resolve them here, offline, only worked when an earlier install had
# already put them in this Python, and stopped a new or rebuilt Python with
# "No matching distribution found for pandas". The requirements step below
# names pbixray again and installs what it needs from the package index.
& $PipExe install --no-index --no-deps --find-links vendor pbixray xpress9 kaitaistruct -q
if ($LASTEXITCODE -ne 0) {
    throw "Bundled Python dependency installation failed with exit code $LASTEXITCODE"
}
# reverse_geocoder is published as a source distribution. Ensure its legacy
# setuptools backend exists in the portable runtime, then reuse that backend
# instead of an isolated build environment that cannot import it.
& $PipExe install --upgrade setuptools wheel -q
if ($LASTEXITCODE -ne 0) {
    throw "Python build dependency installation failed with exit code $LASTEXITCODE"
}
# Install remaining deps from public PyPI (portable Python has clean config)
& $PipExe install --no-build-isolation -r requirements.txt -q
if ($LASTEXITCODE -ne 0) {
    throw "Python dependency installation failed with exit code $LASTEXITCODE"
}
Set-SetupStepCurrent -Step 'dependencies' -Fingerprint $DependencyFingerprint
}
Write-SetupTiming "dependencies"

# Read the persisted capacity after the new code and Python are available.
. (Join-Path $CodeDir 'tools\flow_pool.ps1')
$PoolConfigArguments = @((Join-Path $CodeDir 'tools\flow_pool_config.py'), $DbPath)
if ($FlowHeadlessSlots) { $PoolConfigArguments += @('--capacity', "$FlowHeadlessSlots") }
$ConfiguredFlowSlots = [int](& $PyExe @PoolConfigArguments)
if ($LASTEXITCODE -ne 0 -or $ConfiguredFlowSlots -lt 1 -or $ConfiguredFlowSlots -gt $FlowMaxSlots) { throw 'Could not read Flow worker capacity.' }
$FlowSlots = @(1..$ConfiguredFlowSlots | ForEach-Object { Get-MetronomeFlowSlot -Slot $_ -BaseProfile $FlowProfile })
$MissingExtraSlots = @($FlowSlots | Where-Object { $_.Slot -gt 1 -and -not (Get-Service -Name $_.ServiceName -ErrorAction SilentlyContinue) })
$HeadedPoolArguments = @((Join-Path $CodeDir 'tools\flow_pool_config.py'), $DbPath, '--mode', 'headed')
if ($FlowHeadedSlots) { $HeadedPoolArguments += @('--capacity', "$FlowHeadedSlots") }
$ConfiguredHeadedSlots = [int](& $PyExe @HeadedPoolArguments)
if ($LASTEXITCODE -ne 0 -or $ConfiguredHeadedSlots -lt 1 -or $ConfiguredHeadedSlots -gt $FlowMaxSlots) { throw 'Could not read headed Flow worker capacity.' }
$HeadedSlots = @(1..$ConfiguredHeadedSlots | ForEach-Object { Get-MetronomeFlowSlot -Slot $_ -BaseProfile $HeadedFlowProfile -Headed })
$TotalPoolArguments = @((Join-Path $CodeDir 'tools\flow_pool_config.py'), $DbPath, '--mode', 'total')
if ($FlowTotalWorkers) { $TotalPoolArguments += @('--capacity', "$FlowTotalWorkers") }
$ConfiguredTotalWorkers = [int](& $PyExe @TotalPoolArguments)
if ($LASTEXITCODE -ne 0 -or $ConfiguredTotalWorkers -lt 1 -or $ConfiguredTotalWorkers -gt $FlowMaxSlots) { throw 'Could not read shared Flow worker capacity.' }
Write-Host "  Shared Flows limit: $ConfiguredTotalWorkers active workers across background and visible slots." -ForegroundColor Green

# --- Create and start service ---
Write-Host "Starting service..." -ForegroundColor Yellow
$NssmExe = "$CodeDir\tools\nssm.exe"

# Provision the automatic auditor without user-managed keys or policy files.
# The host and reader receive different private directories; the exchange is
# written by Metronome and read by the virtual reader service account.
$AuditorRoot = Join-Path $ProjectDir 'auditor'
$AuditorHostConfig = Join-Path $AuditorRoot 'host\host.json'
$AuditorReaderConfig = Join-Path $AuditorRoot 'reader\reader.json'
$AuditorExchange = Join-Path $AuditorRoot 'exchange'
$AuditorIdentity = "NT SERVICE\$AuditorServiceName"
$AuditorSystemPrincipal = '*S-1-5-18'
$AuditorAdministratorsPrincipal = '*S-1-5-32-544'
$AuditorInstallerSid = ([Security.Principal.WindowsIdentity]::GetCurrent()).User.Value
$AuditorInstallerPrincipal = "*$AuditorInstallerSid"

# A local settings file lives beside the database, outside the code updated by
# robocopy. Never replace an operator's credentials during an update.
$EnvFile = Join-Path $ProjectDir '.env'
if (-not (Test-Path $EnvFile -PathType Leaf)) {
    Copy-Item -LiteralPath (Join-Path $CodeDir '.env.example') -Destination $EnvFile
}
& icacls.exe $EnvFile /reset /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not reset settings file permissions.' }
& icacls.exe $EnvFile /inheritance:r /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not remove inherited access from the settings file.' }
& icacls.exe $EnvFile /grant:r "${AuditorSystemPrincipal}:F" /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not grant SYSTEM access to the settings file.' }
& icacls.exe $EnvFile /grant:r "${AuditorAdministratorsPrincipal}:F" /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not grant Administrators access to the settings file.' }
& icacls.exe $EnvFile /grant:r "${AuditorInstallerPrincipal}:F" /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not grant installer access to the settings file.' }
& icacls.exe $EnvFile /deny "${AuditorIdentity}:R" /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not deny auditor reader access to the settings file.' }
Write-Host "  Settings file: $EnvFile (fill in, then restart Metronome)." -ForegroundColor Green

# A previous setup protects these managed directories from the restricted
# reader. Repair their inherited and file-specific ACLs before reading the
# existing secrets so every later setup remains idempotent. The reader service
# was stopped above; only SYSTEM, Administrators, and this elevated installer
# receive access during the short provisioning window. If provisioning fails,
# the reader remains stopped and does not gain access to the host credential.
$AuditorProvisioningPaths = @(
    (Join-Path $AuditorRoot 'host'),
    (Join-Path $AuditorRoot 'reader'),
    $AuditorExchange
)
foreach ($AuditorProvisioningPath in $AuditorProvisioningPaths) {
    New-Item -ItemType Directory -Path $AuditorProvisioningPath -Force | Out-Null
    & icacls.exe $AuditorProvisioningPath /reset /T /C /Q | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Could not repair managed auditor permissions at $AuditorProvisioningPath."
    }
    & icacls.exe $AuditorProvisioningPath /inheritance:r /T /C /Q | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Could not disable inherited access to managed auditor files at $AuditorProvisioningPath."
    }
    & icacls.exe $AuditorProvisioningPath /grant:r `
        "${AuditorSystemPrincipal}:(OI)(CI)F" `
        "${AuditorAdministratorsPrincipal}:(OI)(CI)F" `
        "${AuditorInstallerPrincipal}:(OI)(CI)F" /T /C /Q | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Could not grant setup access to managed auditor files at $AuditorProvisioningPath."
    }
}
& $PyExe "$CodeDir\tools\provision_auditor.py" --root $AuditorRoot --reader-url "http://127.0.0.1:$AuditorPort" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not provision the managed auditor configuration.' }
if (-not (Test-Path $DbPath -PathType Leaf)) {
    & $PyExe "$CodeDir\tools\apply_migrations.py" $DbPath | Out-Null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $DbPath -PathType Leaf)) {
        throw 'Could not initialize the application database before applying the reader deny ACL.'
    }
}

if (-not $ExistingAuditorService) {
    & $NssmExe install $AuditorServiceName $PyExe "-m uvicorn auditor_reader.service:app --host 127.0.0.1 --port $AuditorPort --no-access-log"
}

# Lock the reader out of the app database and host credential, while granting
# read/execute only to code, its own config, the exchange, and the dedicated
# Flow output root. The reader still validates exact registered file identities.
$AuditorHostDirectory = Join-Path $AuditorRoot 'host'
$AuditorReaderDirectory = Join-Path $AuditorRoot 'reader'
& icacls.exe $AuditorHostDirectory /inheritance:r /T /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not remove inherited access from the auditor host credential.' }
& icacls.exe $AuditorHostDirectory /grant:r `
    "${AuditorSystemPrincipal}:(OI)(CI)F" "${AuditorAdministratorsPrincipal}:(OI)(CI)F" "${AuditorInstallerPrincipal}:(OI)(CI)F" /T /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not protect the auditor host credential.' }
& icacls.exe $AuditorHostDirectory /deny "${AuditorIdentity}:(OI)(CI)F" /T /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not deny reader access to the auditor host credential.' }
& icacls.exe $AuditorReaderDirectory /inheritance:r /T /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not remove inherited access from the auditor reader configuration.' }
& icacls.exe $AuditorReaderDirectory /grant:r `
    "${AuditorSystemPrincipal}:(OI)(CI)F" "${AuditorAdministratorsPrincipal}:(OI)(CI)F" "${AuditorIdentity}:(OI)(CI)RX" /T /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not protect the auditor reader configuration.' }
& icacls.exe $AuditorReaderDirectory /remove:g $AuditorInstallerPrincipal /T /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not remove temporary setup access from the auditor reader configuration.' }
& icacls.exe $AuditorExchange /inheritance:r /T /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not remove inherited access from the auditor exchange.' }
& icacls.exe $AuditorExchange /grant:r `
    "${AuditorSystemPrincipal}:(OI)(CI)F" "${AuditorAdministratorsPrincipal}:(OI)(CI)F" "${AuditorInstallerPrincipal}:(OI)(CI)M" `
    "${AuditorIdentity}:(OI)(CI)RX" /T /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not protect the auditor exchange.' }
& icacls.exe $CodeDir /grant "${AuditorIdentity}:(OI)(CI)RX" /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not grant the auditor reader access to its runtime.' }
if (Test-Path $FlowsRoot -PathType Container) {
    # The grant is inheritable, so files and folders created after the first
    # pass receive it from the root. Walking every run folder again on each
    # unattended update only cost time; a manual run still repairs the tree.
    $FlowsAclFingerprint = Get-SetupFingerprint -Parts @('flows-acl-v1', $FlowsRoot, $AuditorIdentity)
    if ($Unattended -and (Test-SetupStepCurrent -Step 'flows_acl' -Fingerprint $FlowsAclFingerprint)) {
        Write-Host '  Flow output root permissions were granted by an earlier setup; not walked again.' -ForegroundColor DarkGray
    } else {
        & icacls.exe $FlowsRoot /grant "${AuditorIdentity}:(OI)(CI)RX" /T /Q | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Write-Host '  Auditor could not read the Flow output root; file outputs will remain visibly unverified.' -ForegroundColor Yellow
        } else {
            Set-SetupStepCurrent -Step 'flows_acl' -Fingerprint $FlowsAclFingerprint
        }
    }
}
foreach ($AuditorDeniedDatabaseFile in @($DbPath, "$DbPath-shm", "$DbPath-wal")) {
if (Test-Path $AuditorDeniedDatabaseFile -PathType Leaf) {
    & icacls.exe $AuditorDeniedDatabaseFile /deny "${AuditorIdentity}:R" /Q | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not deny the auditor reader access to the application database.' }
}
}

Write-SetupTiming "permissions and auditor provisioning"

# Service configuration is about 200 separate nssm.exe launches. An unattended
# update whose services all exist and whose intended configuration matches the
# recorded fingerprint skips them; anything new, missing or changed, a supplied
# password, or a manual run applies every setting again.
$ApplyServiceConfig = $true
$ServiceConfigFingerprint = ''
try {
    $InstalledSlotServices = @(Get-Service -Name 'MXFlowsWorker*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name } | Sort-Object)
    $ServiceConfigFingerprint = Get-SetupFingerprint -Parts (@(
        'services', (Get-SetupScriptsFingerprint), $PyExe, $CodeDir, "$Port", "$AuditorPort", $DbPath, $FlowsRoot, $ReportsPath, $ScriptsPath,
        $FlowProfile, $AuditorHostConfig, $AuditorReaderConfig, $AuditorIdentity, "$env:USERNAME",
        "$ConfiguredFlowSlots"
    ) + $InstalledSlotServices)
    if ($Unattended -and -not $env:DG_SVC_PASSWORD -and $HadExistingService -and $existingFlowService -and $ExistingAuditorService -and
        (Test-SetupStepCurrent -Step 'services' -Fingerprint $ServiceConfigFingerprint)) {
        $ApplyServiceConfig = $false
    }
} catch {
    $ApplyServiceConfig = $true
}
if (-not $ApplyServiceConfig) {
    Write-Host "  Service configuration unchanged since the last setup; not re-applied." -ForegroundColor DarkGray
}

if ($ApplyServiceConfig) {
& $NssmExe set $AuditorServiceName Application $PyExe
& $NssmExe set $AuditorServiceName AppParameters "-m uvicorn auditor_reader.service:app --host 127.0.0.1 --port $AuditorPort --no-access-log"
& $NssmExe set $AuditorServiceName AppDirectory $CodeDir
& $NssmExe set $AuditorServiceName DisplayName 'Metronome - Restricted Flow Auditor Reader'
& $NssmExe set $AuditorServiceName Description 'Read-only aggregate inspection for exact registered Flow outputs'
& $NssmExe set $AuditorServiceName Start SERVICE_AUTO_START
& $NssmExe set $AuditorServiceName ObjectName $AuditorIdentity
& $NssmExe set $AuditorServiceName AppEnvironmentExtra "DG_AUDITOR_READER_CONFIG=$AuditorReaderConfig"
& $NssmExe set $AuditorServiceName AppExit Default Restart
& $NssmExe set $AuditorServiceName AppRestartDelay 10000

if (-not $HadExistingService) {
    & $NssmExe install $ServiceName $PyExe "-m uvicorn app.main:app --host 0.0.0.0 --port $Port"
}
& $NssmExe set $ServiceName Application $PyExe
& $NssmExe set $ServiceName AppParameters "-m uvicorn app.main:app --host 0.0.0.0 --port $Port"
& $NssmExe set $ServiceName AppDirectory $CodeDir
& $NssmExe set $ServiceName DisplayName "MX Analytics - Data Governance"
& $NssmExe set $ServiceName Description "BI data governance panel"
& $NssmExe set $ServiceName Start SERVICE_AUTO_START

& $NssmExe set $ServiceName AppEnvironmentExtra `
    "DG_DB_PATH=$DbPath" `
    "DG_FLOWS_ROOT=$FlowsRoot" `
    "DG_REPORTS_PATH=$ReportsPath" `
    "DG_SCRIPTS_PATH=$ScriptsPath" `
    "DG_SCHTASK_REMOTES=MX-Share" `
    "DG_PBI_WORKSPACE=mx executive" `
    "DG_PBI_SYNC_WINDOWS_USER=$env:USERNAME" `
    "METRONOME_FLOW_PROFILE=$FlowProfile" `
    "DG_AUDITOR_HOST_CONFIG=$AuditorHostConfig" `
    "DG_AI_MOCK=true"
} # end of auditor and main service configuration

# Run services as the current user (needed for network share access). Normal
# updates preserve the installed credentials so unattended setup never prompts.
$ExistingAutoUpdateTask = Get-ScheduledTask -TaskName $AutoUpdateTaskName -ErrorAction SilentlyContinue
$NeedsServiceCredential = (-not $HadExistingService) -or (-not $existingFlowService) -or (-not $ExistingAutoUpdateTask)
if (-not $Unattended -and $MissingExtraSlots.Count) { $NeedsServiceCredential = $true }
$ServicePassword = $null
$SetServiceCredentials = $false
if ($env:DG_SVC_PASSWORD) {
    $ServicePassword = $env:DG_SVC_PASSWORD
    $SetServiceCredentials = $true
} elseif ($NeedsServiceCredential) {
    if ($Unattended) {
        throw "Unattended setup cannot request a Windows password. Run setup.ps1 once manually to register the services and update task."
    }
    $cred = Get-Credential -UserName "$env:USERDOMAIN\$env:USERNAME" -Message "Enter your Windows ACCOUNT password (not a Windows Hello PIN) for Metronome services"
    $ServicePassword = $cred.GetNetworkCredential().Password
    $SetServiceCredentials = $true
} else {
    Write-Host "  Existing Windows service credentials preserved." -ForegroundColor DarkGray
}
$LogDir = "$ProjectDir\logs"
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null

# Log rotation. AppRotateSeconds was 86400, which means "never rotate a file
# written to in the last day": a running service writes all the time, so its
# logs were never rotated and grew without limit. With 0 a log is rotated as
# soon as it reaches AppRotateBytes, both while the service runs
# (AppRotateOnline) and when it starts. Metronome deletes old rotated files
# itself (Settings > Logs); nssm never does.
$LogRotateBytes = 10485760

if ($ApplyServiceConfig) {
if ($SetServiceCredentials) {
    & $NssmExe set $ServiceName ObjectName "$env:USERDOMAIN\$env:USERNAME" $ServicePassword
}

& $NssmExe set $ServiceName AppExit Default Restart
& $NssmExe set $ServiceName AppRestartDelay 5000

& $NssmExe set $AuditorServiceName AppStdout "$LogDir\auditor_reader.log"
& $NssmExe set $AuditorServiceName AppStderr "$LogDir\auditor_reader_error.log"
& $NssmExe set $AuditorServiceName AppRotateFiles 1
& $NssmExe set $AuditorServiceName AppRotateOnline 1
& $NssmExe set $AuditorServiceName AppRotateSeconds 0
& $NssmExe set $AuditorServiceName AppRotateBytes $LogRotateBytes
& $NssmExe set $ServiceName AppStdout "$LogDir\mx_analytics.log"
& $NssmExe set $ServiceName AppStderr "$LogDir\mx_analytics_error.log"
& $NssmExe set $ServiceName AppStdoutCreationDisposition 4
& $NssmExe set $ServiceName AppStderrCreationDisposition 4
& $NssmExe set $ServiceName AppRotateFiles 1
& $NssmExe set $ServiceName AppRotateOnline 1
& $NssmExe set $ServiceName AppRotateSeconds 0
& $NssmExe set $ServiceName AppRotateBytes $LogRotateBytes

# Headless flows use a background service. Headed flows use a separate,
# on-demand interactive task so the selected browser appears in the signed-in BI desktop.
# Separate browser profiles prevent Chromium profile contention. Both workers
# read the same account-scoped DPAPI credential stored outside source control.
if (-not $existingFlowService) {
    & $NssmExe install $FlowServiceName $PyExe "`"$CodeDir\app\flow_worker.py`" --server http://127.0.0.1:$Port --worker-id bi-desktop-headless --name BI-desktop-headless --profile-dir `"$FlowProfile`""
}
& $NssmExe set $FlowServiceName Application $PyExe
& $NssmExe set $FlowServiceName AppParameters "`"$CodeDir\app\flow_worker.py`" --server http://127.0.0.1:$Port --worker-id bi-desktop-headless --name BI-desktop-headless --profile-dir `"$FlowProfile`""
& $NssmExe set $FlowServiceName AppDirectory $CodeDir
& $NssmExe set $FlowServiceName DisplayName "Metronome - Flows Worker"
& $NssmExe set $FlowServiceName Description "Headless authenticated ASAP discovery and download worker"
& $NssmExe set $FlowServiceName Start SERVICE_AUTO_START
if ($SetServiceCredentials) {
    & $NssmExe set $FlowServiceName ObjectName "$env:USERDOMAIN\$env:USERNAME" $ServicePassword
}
& $NssmExe set $FlowServiceName AppExit Default Restart
& $NssmExe set $FlowServiceName AppRestartDelay 10000
& $NssmExe set $FlowServiceName AppStdout "$LogDir\flow_worker.log"
& $NssmExe set $FlowServiceName AppStderr "$LogDir\flow_worker_error.log"
& $NssmExe set $FlowServiceName AppStdoutCreationDisposition 4
& $NssmExe set $FlowServiceName AppStderrCreationDisposition 4
& $NssmExe set $FlowServiceName AppRotateFiles 1
& $NssmExe set $FlowServiceName AppRotateOnline 1
& $NssmExe set $FlowServiceName AppRotateSeconds 0
& $NssmExe set $FlowServiceName AppRotateBytes $LogRotateBytes

# Slot 1 keeps its service, worker ID, profile and logs for historic recovery.
# New slots require explicit account credentials from interactive setup. An
# unattended update preserves installed slots and reports missing ones offline.
foreach ($FlowSlot in $FlowSlots | Where-Object { $_.Slot -gt 1 }) {
    $SlotService = $FlowSlot.ServiceName
    $InstalledSlot = Get-Service -Name $SlotService -ErrorAction SilentlyContinue
    if (-not $InstalledSlot -and -not $SetServiceCredentials) {
        Write-Host "  Slot $($FlowSlot.Slot) is configured but not installed. Run setup.ps1 manually to enroll its service account." -ForegroundColor Yellow
        continue
    }
    $SlotArguments = "`"$CodeDir\app\flow_worker.py`" --server http://127.0.0.1:$Port --worker-id $($FlowSlot.WorkerId) --name $($FlowSlot.WorkerId) --profile-dir `"$($FlowSlot.Profile)`""
    if (-not $InstalledSlot) { & $NssmExe install $SlotService $PyExe $SlotArguments }
    & $NssmExe set $SlotService Application $PyExe
    & $NssmExe set $SlotService AppParameters $SlotArguments
    & $NssmExe set $SlotService AppDirectory $CodeDir
    & $NssmExe set $SlotService DisplayName "Metronome - Flows Worker $($FlowSlot.Slot)"
    & $NssmExe set $SlotService Start SERVICE_AUTO_START
    & $NssmExe set $SlotService AppEnvironmentExtra "METRONOME_FLOW_PROFILE=$FlowProfile"
    if ($SetServiceCredentials) { & $NssmExe set $SlotService ObjectName "$env:USERDOMAIN\$env:USERNAME" $ServicePassword }
    & $NssmExe set $SlotService AppExit Default Restart
    & $NssmExe set $SlotService AppRestartDelay 10000
    & $NssmExe set $SlotService AppStdout "$LogDir\$($FlowSlot.LogName).log"
    & $NssmExe set $SlotService AppStderr "$LogDir\$($FlowSlot.LogName)_error.log"
    & $NssmExe set $SlotService AppStdoutCreationDisposition 4
    & $NssmExe set $SlotService AppStderrCreationDisposition 4
    & $NssmExe set $SlotService AppRotateFiles 1
    & $NssmExe set $SlotService AppRotateOnline 1
    & $NssmExe set $SlotService AppRotateSeconds 0
    & $NssmExe set $SlotService AppRotateBytes $LogRotateBytes
}
# Preserve unused services and profiles; don't auto-start them after an update.
foreach ($DisabledSlot in 1..$FlowMaxSlots | Where-Object { $_ -gt $ConfiguredFlowSlots }) {
    $DisabledService = (Get-MetronomeFlowSlot -Slot $DisabledSlot -BaseProfile $FlowProfile).ServiceName
    if (Get-Service -Name $DisabledService -ErrorAction SilentlyContinue) { & $NssmExe set $DisabledService Start SERVICE_DEMAND_START }
}
Set-SetupStepCurrent -Step 'services' -Fingerprint $ServiceConfigFingerprint
} # end of service credentials, logging and worker service configuration
Write-SetupTiming "service configuration"

# Interactive tasks do not need a stored password. Enroll all supported slots so changing
# visible capacity later takes effect immediately, without another setup run.
$ExistingHeadedTask = Get-ScheduledTask -TaskName $HeadedFlowTaskName -ErrorAction SilentlyContinue
$HeadedTaskPrincipal = if ($ExistingHeadedTask) { $ExistingHeadedTask.Principal } else {
    New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
}
$HeadedTaskSettings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Days 3) -MultipleInstances IgnoreNew
# Registering 32 tasks costs about a second each. An unattended update leaves
# a task alone when it already runs exactly this command and this script has
# not changed since the tasks were last registered; anything else, and every
# manual run, registers it again.
$HeadedTasksFingerprint = Get-SetupFingerprint -Parts @('headed-tasks', (Get-SetupScriptsFingerprint), "$env:USERDOMAIN\$env:USERNAME")
$HeadedTasksReusable = $Unattended -and (Test-SetupStepCurrent -Step 'headed_tasks' -Fingerprint $HeadedTasksFingerprint)
$RegisteredHeadedTasks = @{}
if ($HeadedTasksReusable) {
    try {
        foreach ($RegisteredHeadedTask in @(Get-ScheduledTask -TaskName "$HeadedFlowTaskName*" -ErrorAction Stop)) {
            $RegisteredHeadedTasks[$RegisteredHeadedTask.TaskName] = $RegisteredHeadedTask
        }
    } catch {
        $RegisteredHeadedTasks = @{}
    }
}
$HeadedTasksRegistered = 0
foreach ($VisibleSlot in 1..$FlowMaxSlots | ForEach-Object { Get-MetronomeFlowSlot -Slot $_ -BaseProfile $HeadedFlowProfile -Headed }) {
    $HeadedTaskArguments = "`"$CodeDir\app\flow_worker.py`" --server http://127.0.0.1:$Port --worker-id $($VisibleSlot.WorkerId) --name $($VisibleSlot.WorkerId) --profile-dir `"$($VisibleSlot.Profile)`" --headed --idle-exit-seconds 60"
    $HeadedPython = Join-Path $PyDir 'pythonw.exe'
    $ReuseHeadedTask = $false
    if ($HeadedTasksReusable) {
        $KnownHeadedTask = $RegisteredHeadedTasks[$VisibleSlot.TaskName]
        $ReuseHeadedTask = Test-MetronomeTaskActionCurrent -Task $KnownHeadedTask -Execute $HeadedPython -Arguments $HeadedTaskArguments -WorkingDirectory $CodeDir
    }
    if ($ReuseHeadedTask) { continue }
    $HeadedTaskAction = New-ScheduledTaskAction -Execute $HeadedPython -Argument $HeadedTaskArguments -WorkingDirectory $CodeDir
    Register-ScheduledTask -TaskName $VisibleSlot.TaskName -Action $HeadedTaskAction `
        -Principal $HeadedTaskPrincipal -Settings $HeadedTaskSettings -Force | Out-Null
    $HeadedTasksRegistered++
}
Set-SetupStepCurrent -Step 'headed_tasks' -Fingerprint $HeadedTasksFingerprint
Write-Host "  $FlowMaxSlots headed Flows tasks present ($HeadedTasksRegistered registered now); $ConfiguredHeadedSlots visible slots enabled on demand." -ForegroundColor Green
Write-SetupTiming "visible-worker tasks"

# "Just run" Python Flows start their scripts through this task. Windows runs it
# in the signed-in desktop session with the account's standard (non-elevated)
# rights, which is exactly where a script typed into PowerShell runs: Excel and
# other COM programs, mapped drives and the account's own Python behave the
# same. The worker services live in session 0, which has no desktop. Each start
# claims one request from the private spool folder; see app\flow_desktop_host.py.
# A failure here must not abort the update: only "Just run" Python Flows need
# the task, and they fail closed, naming setup.ps1, until it is registered.
$PythonDesktopSpool = Join-Path $env:USERPROFILE '.metronome-python-desktop'
try {
    $PythonDesktopPrincipal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
    $PythonDesktopSettings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -ExecutionTimeLimit (New-TimeSpan -Days 3) -MultipleInstances Parallel -Priority 4
    $PythonDesktopAction = New-ScheduledTaskAction -Execute (Join-Path $PyDir 'pythonw.exe') `
        -Argument "`"$CodeDir\app\flow_desktop_host.py`" `"$PythonDesktopSpool`"" -WorkingDirectory $CodeDir
    Register-ScheduledTask -TaskName $PythonDesktopTaskName -Action $PythonDesktopAction `
        -Principal $PythonDesktopPrincipal -Settings $PythonDesktopSettings `
        -Description "Start Metronome Python scripts in the signed-in session with standard rights" -Force | Out-Null
    Write-Host "  Python desktop launcher task registered (signed-in session, standard rights)." -ForegroundColor Green
} catch {
    Write-Host "  WARNING: Could not register $PythonDesktopTaskName`: $_" -ForegroundColor Yellow
    Write-Host "  'Just run' Python Flows will fail with this reason until setup.ps1 registers it." -ForegroundColor Yellow
}

# Register one fixed, non-interactive bridge while setup already has the
# service account credential. The web app writes an exact-SHA request and
# starts this task; the bridge runs this same setup.ps1 with -Unattended.
$AutoUpdateScript = Join-Path $CodeDir "tools\apply_update.ps1"
$AutoUpdateRoot = Join-Path $ProjectDir "updates"
$AutoUpdateRequest = Join-Path $AutoUpdateRoot "pending_update.json"
if (-not (Test-Path $AutoUpdateScript -PathType Leaf)) {
    throw "Unattended update worker is missing: $AutoUpdateScript"
}
New-Item -ItemType Directory -Path $AutoUpdateRoot -Force | Out-Null
$AutoUpdatePowerShell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$AutoUpdateArguments = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$AutoUpdateScript`" -RequestPath `"$AutoUpdateRequest`""
$AutoUpdateAction = New-ScheduledTaskAction -Execute $AutoUpdatePowerShell -Argument $AutoUpdateArguments
$AutoUpdateSettings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -MultipleInstances IgnoreNew
if ($ServicePassword) {
    Register-ScheduledTask -TaskName $AutoUpdateTaskName -Action $AutoUpdateAction `
        -Settings $AutoUpdateSettings -Description "Run setup.ps1 for the exact GitHub main commit detected by Metronome" `
        -User "$env:USERDOMAIN\$env:USERNAME" -Password $ServicePassword -RunLevel Highest -Force | Out-Null
    Write-Host "  Unattended auto-update task registered." -ForegroundColor Green
} elseif ($ExistingAutoUpdateTask) {
    Set-ScheduledTask -TaskName $AutoUpdateTaskName -Action $AutoUpdateAction `
        -Settings $AutoUpdateSettings | Out-Null
    Write-Host "  Existing unattended auto-update task preserved." -ForegroundColor DarkGray
} else {
    throw "The unattended auto-update task needs the Windows account password during first setup."
}

$RdpGuardFingerprint = ''
try {
    if ($SetupFastPathLoaded) {
        $RdpGuardFingerprint = Get-SetupFingerprint -Parts @('rdp-guard', "$env:USERNAME", (Get-MetronomeFileFingerprint -Paths @(
            "$CodeDir\tools\install_rdp_console_guard.ps1", "$CodeDir\tools\rdp_console_guard.ps1"
        )))
    }
} catch { $RdpGuardFingerprint = '' }
if ($Unattended -and (Test-SetupStepCurrent -Step 'rdp_guard' -Fingerprint $RdpGuardFingerprint)) {
    Write-Host "RDP console guard unchanged; already installed." -ForegroundColor DarkGray
} elseif (Test-Path "$CodeDir\tools\install_rdp_console_guard.ps1") {
    Write-Host "Installing RDP console guard..." -ForegroundColor Yellow
    try {
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$CodeDir\tools\install_rdp_console_guard.ps1" -TargetUser $env:USERNAME
        if ($LASTEXITCODE -ne 0) {
            throw "installer exited with code $LASTEXITCODE"
        }
        Set-SetupStepCurrent -Step 'rdp_guard' -Fingerprint $RdpGuardFingerprint
    } catch {
        Write-Host "  RDP console guard install failed: $_" -ForegroundColor Yellow
        Write-Host "  The app will still start, but interactive sync may fail after RDP disconnects." -ForegroundColor Yellow
    }
}

# Sync the shared portal password before any browser authentication. Both ASAP
# and GSCM reuse the enrolled portal user ID, which may differ from Windows.
# The helper reads the password from its inherited environment, never argv.
# This also refreshes the encrypted credential during unattended setup when an
# explicit DG_SVC_PASSWORD is supplied, without opening a browser.
if ($env:DG_SVC_PASSWORD) {
    & $PyExe "$CodeDir\tools\sync_flow_sso_password.py" $FlowProfile
    if ($LASTEXITCODE -ne 0) {
        throw "ASAP/GSCM password refresh failed. Portal authentication was not started; repair the saved credential and rerun setup."
    }
}

# Bootstrap the dedicated automation browser profile once. The website URL is
# read from this machine's SQLite configuration and is never stored in source.
# Do not block setup on a visible login. Once the local DPAPI credential is
# enrolled in Flows, this helper can validate/refresh the browser session
# without user interaction. Otherwise the worker reports a clear UI action.
if (-not $Unattended) {
$FlowCredentialPath = Join-Path $FlowProfile ".asap_credentials"
# The portal sign-in is either in the settings file (DG_PORTAL_USER and
# DG_PORTAL_PASSWORD, plain text) or in the older encrypted file.
$PortalSignInInSettingsFile = $false
try {
    $PortalSignInInSettingsFile =
        [bool](Select-String -LiteralPath $EnvFile -Pattern '^\s*(export\s+)?DG_PORTAL_USER\s*=\s*\S' -Quiet) -and
        [bool](Select-String -LiteralPath $EnvFile -Pattern '^\s*(export\s+)?DG_PORTAL_PASSWORD\s*=\s*\S' -Quiet)
} catch {}
if ((Test-Path $DbPath) -and ((Test-Path $FlowCredentialPath) -or $PortalSignInInSettingsFile)) {
    # Create any portal the new code registers before reading the site list.
    # Migrations otherwise run when the service starts, which is after this
    # point, so a newly shipped portal would be missing here and its one-time
    # sign-in silently skipped.
    $MigrateScript = "$CodeDir\tools\apply_migrations.py"
    if (Test-Path $MigrateScript) {
        try { & $PyExe $MigrateScript $DbPath | Out-Null }
        catch { Write-Host "  WARNING: could not apply migrations before sign-in: $_" -ForegroundColor Yellow }
    }
    # The MXAnalytics service is stopped here, so the helpers below read the
    # browser channel and the settings from the same database the service
    # uses (the app's default path is beside the code folder, not $DbPath).
    $env:DG_DB_PATH = $DbPath
    # How many worker browsers of each kind to sign in: the Settings value
    # "Worker browsers signed in during setup", 2 unless it was changed.
    $SignInBrowsers = 2
    try {
        $SignInBrowsersText = "$(& $PyExe "$CodeDir\tools\flow_setup_sign_in.py")".Trim()
        if ($LASTEXITCODE -eq 0 -and $SignInBrowsersText -match '^\d+$' -and [int]$SignInBrowsersText -ge 1 -and [int]$SignInBrowsersText -le 32) {
            $SignInBrowsers = [int]$SignInBrowsersText
        }
    } catch {}
    $AuthUrlScript = "$CodeDir\tools\get_flow_auth_url.py"
    if (Test-Path $AuthUrlScript) {
        # One line per portal: "adapter<TAB>url". ASAP and GSCM are separate
        # websites and each needs its own sign-in against this profile.
        $FlowAuthTargets = @(& $PyExe $AuthUrlScript $DbPath) | Where-Object { $_ -and $_.Trim() }
        foreach ($FlowAuthTarget in $FlowAuthTargets) {
            $Parts = $FlowAuthTarget.Trim() -split "`t", 2
            if ($Parts.Count -ne 2) { continue }
            $FlowAuthAdapter = $Parts[0].Trim()
            $FlowAuthUrl = $Parts[1].Trim()
            if (-not $FlowAuthUrl) { continue }
            $PortalLabel = if ($FlowAuthAdapter -eq "gscm_portal") { "GSCM" } else { "ASAP" }
            # Headless and headed flows use SEPARATE browser profiles (they
            # cannot share a Chromium profile concurrently), and Samsung SSO
            # sessions live per profile. Signing in only the headless profile
            # left every headed run parked on the SSO form, so bootstrap both.
            # Only the first few of each kind: one browser per slot per portal
            # made every setup run take many minutes. The other workers sign in
            # by themselves, with the saved portal sign-in, when a Flow needs it.
            $AuthenticationProfiles = @(Get-MetronomeSignInProfiles -FlowSlots $FlowSlots -HeadedSlots $HeadedSlots -Limit $SignInBrowsers)
            $PortalSignInPaused = $false
            foreach ($ProfileTarget in $AuthenticationProfiles) {
                Write-Host "Authenticating the $($ProfileTarget.Label) Flows browser for $PortalLabel..." -ForegroundColor Yellow
                Write-Host "  Complete $PortalLabel sign-in in the selected browser window if prompted." -ForegroundColor DarkGray
                try {
                    # The embedded Python runtime runs in isolated mode and can
                    # ignore PYTHONPATH for ``-m app...``. The worker script
                    # bootstraps its package root before importing app modules.
                    & $PyExe "$CodeDir\app\flow_worker.py" `
                        --profile-dir $ProfileTarget.Path `
                        --authenticate-url $FlowAuthUrl `
                        --authenticate-adapter $FlowAuthAdapter `
                        --authentication-timeout-minutes 10
                    if ($LASTEXITCODE -eq 3) {
                        # The portal refused the saved sign-in, or it failed
                        # twice. Every further profile would submit nothing
                        # and say the same, so the step ends here.
                        $PortalSignInPaused = $true
                        break
                    }
                    if ($LASTEXITCODE -ne 0) {
                        throw "authentication helper exited with code $LASTEXITCODE"
                    }
                    Write-Host "  $($ProfileTarget.Label) Flows browser authenticated for $PortalLabel." -ForegroundColor Green
                } catch {
                    Write-Host "  WARNING: $PortalLabel authentication was not completed for the $($ProfileTarget.Label) profile: $_" -ForegroundColor Yellow
                    Write-Host "  Runs in that mode will wait for sign-in (headed) or fail as not signed in (headless) until setup is rerun." -ForegroundColor Yellow
                }
            }
            if ($PortalSignInPaused) { break }
        }
        $BrowsersNotSignedIn = @($FlowSlots).Count + @($HeadedSlots).Count - @(Get-MetronomeSignInProfiles -FlowSlots $FlowSlots -HeadedSlots $HeadedSlots -Limit $SignInBrowsers).Count
        if ($FlowAuthTargets.Count -and $BrowsersNotSignedIn -gt 0 -and -not $PortalSignInPaused) {
            Write-Host "  $BrowsersNotSignedIn more worker browser(s) were not signed in here, to keep setup short." -ForegroundColor DarkGray
            Write-Host "  Each signs in by itself, with the saved portal sign-in, the first time a Flow needs a portal." -ForegroundColor DarkGray
            Write-Host "  To sign in more of them during setup, raise 'Worker browsers signed in during setup'" -ForegroundColor DarkGray
            Write-Host "  in Metronome under System > Settings > Flows." -ForegroundColor DarkGray
        }
        if ($PortalSignInPaused) {
            Write-Host "  The portal sign-in is not being used: the portal refused it, or it failed twice." -ForegroundColor Yellow
            Write-Host "  Nothing more was submitted, so the account cannot be locked by this setup." -ForegroundColor Yellow
            Write-Host "  Correct it in Metronome under System > Settings > Connections > Portal sign-in, or in the settings file," -ForegroundColor Yellow
            Write-Host "  then run setup.ps1 again to sign the browser profiles in." -ForegroundColor Yellow
        }
    }
} elseif (Test-Path $DbPath) {
    Write-Host "The portal sign-in is not set yet, so no browser was signed in." -ForegroundColor DarkGray
    Write-Host "  Set it in Metronome under System > Settings > Connections > Portal sign-in," -ForegroundColor DarkGray
    Write-Host "  or as DG_PORTAL_USER and DG_PORTAL_PASSWORD in $EnvFile." -ForegroundColor DarkGray
}
} else {
    Write-Host "Flows browser sign-in was left unchanged (unattended update mode)." -ForegroundColor DarkGray
}

# The worker starts before the app on purpose: it retries registration for
# up to 10 minutes while Metronome boots, and this ordering keeps the app's
# own ensure-worker watchdog from winning the race and making our start
# report a scary (but harmless) "An instance of the service is already
# running".
Write-Host "Starting headless Flows worker service..." -ForegroundColor Yellow
$WorkerStartedAt = Get-Date
$FlowWorkerHealthHelpers = "$CodeDir\tools\setup_flow_worker_health.ps1"
if (-not (Test-Path $FlowWorkerHealthHelpers)) {
    throw "Flows worker health helpers are missing after the update: $FlowWorkerHealthHelpers"
}
. $FlowWorkerHealthHelpers
# Each start reads NSSM's own words: a service Windows still reports as
# starting must not stop setup before Metronome itself is started. The
# registration and health checks below say whether everything came up.
Write-MetronomeSetupServiceStart (Start-MetronomeSetupService -NssmExe $NssmExe -Name $FlowServiceName)

$ExpectedWorkerIds = @('bi-desktop-headless')
foreach ($FlowSlot in $FlowSlots | Where-Object { $_.Slot -gt 1 }) {
    if (Get-Service -Name $FlowSlot.ServiceName -ErrorAction SilentlyContinue) {
        Write-MetronomeSetupServiceStart (Start-MetronomeSetupService -NssmExe $NssmExe -Name $FlowSlot.ServiceName)
        $ExpectedWorkerIds += $FlowSlot.WorkerId
    }
}

Write-SetupTiming "tasks and sign-in"
Write-MetronomeSetupServiceStart (Start-MetronomeSetupService -NssmExe $NssmExe -Name $AuditorServiceName)
Write-MetronomeSetupServiceStart (Start-MetronomeSetupService -NssmExe $NssmExe -Name $ServiceName)
Start-Sleep -Seconds 2

# Up to two minutes, the most the earlier fixed-count loop could take, polled
# every second so setup moves on as soon as Metronome answers.
$MetronomeHealthy = $false
$HealthDeadline = (Get-Date).AddSeconds(120)
while ((Get-Date) -lt $HealthDeadline) {
    try {
        $VersionResponse = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/version" -TimeoutSec 5
        if ($VersionResponse) {
            $MetronomeHealthy = $true
            break
        }
    } catch {}
    Start-Sleep -Seconds 1
}
Write-SetupTiming "start services and health check"
if (-not $MetronomeHealthy -and $Unattended) {
    throw "Metronome failed its localhost health check after unattended setup. Check $LogDir\"
}

function Describe-WorkerRegistrationFailure {
    param($Port, $CodeDir, $LogDir, $WorkerStartedAt, $ExpectedWorkerIds = @('bi-desktop-headless'))
    try {
        $Workers = @(Get-MetronomeSetupFlowWorkers -Port $Port)
    } catch {
        return "Metronome is not answering on port $Port, so the worker cannot register. Check $LogDir\mx_analytics_error.log."
    }
    $MissingWorkers = @($ExpectedWorkerIds | Where-Object {
        $ExpectedId = $_
        -not @($Workers | Where-Object {
            $_.worker_id -eq $ExpectedId -and
            (Test-MetronomeSetupWorkerFresh -Worker $_ -WorkerStartedAt $WorkerStartedAt)
        }).Count
    })
    if ($MissingWorkers.Count -and $MissingWorkers -notcontains 'bi-desktop-headless') {
        return "Background slots not registered after update: $($MissingWorkers -join ', '). Check their flow_worker<N>_error.log files and Flows > Settings."
    }
    $Row = $Workers | Where-Object { $_.worker_id -eq "bi-desktop-headless" } | Select-Object -First 1
    $LiveWorkers = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.CommandLine -match 'flow_worker\.py'
    })
    if (-not $Row) {
        if ($LiveWorkers.Count -gt 0) {
            return "STILL STARTING: the worker process is running (PID $($LiveWorkers[0].ProcessId)) and retries registration for up to 10 minutes while Metronome boots. Verify in the app (Flows) in a few minutes; if it stays offline, check $LogDir\flow_worker_error.log."
        }
        return "The worker never reached the server and no worker process is running. Check $LogDir\flow_worker_error.log for a '.worker.lock' holder or a Python traceback."
    }
    # Freshness FIRST: a dead worker's database row keeps its old
    # code_version forever, so version can only be judged on a live row.
    $RowFresh = Test-MetronomeSetupWorkerFresh -Worker $Row -WorkerStartedAt $WorkerStartedAt
    if (-not $RowFresh) {
        if ($LiveWorkers.Count -gt 0) {
            return "STILL STARTING: the registered row is from before the update, and the new worker process (PID $($LiveWorkers[0].ProcessId)) retries registration for up to 10 minutes while Metronome boots. Verify in the app (Flows) in a few minutes; if it stays offline, check $LogDir\flow_worker_error.log."
        }
        return "The registered row is from before the update (status=$($Row.status), last seen $($Row.last_seen_at)) and no worker process is running. Check $LogDir\flow_worker_error.log for a '.worker.lock' holder or a Python traceback."
    }
    $Expected = (Get-Content "$CodeDir\VERSION" -ErrorAction SilentlyContinue | Select-Object -First 1)
    $RowVersion = $Row.capabilities.code_version
    if ($Expected -and $RowVersion -and ("$RowVersion".Trim() -ne "$Expected".Trim())) {
        return "A LIVE worker running OLD code (version $RowVersion, deployed $Expected) is registered - a leftover process survived the update. Re-run setup.ps1, which kills leftovers, or end PID $($LiveWorkers[0].ProcessId) in Task Manager."
    }
    return "The worker looks registered and current; the poll may simply have raced it. Verify in the app under Flows."
}

    # Poll until the service registers with Metronome. The worker itself
    # retries registration for up to 120 seconds while the app boots, so the
    # poll allows the same window.
    $WorkerOnline = $false
    try {
        $ExistingWorkers = @(Get-MetronomeSetupFlowWorkers -Port $Port)
        $WorkerOnline = @($ExistingWorkers | Where-Object {
            $ExpectedWorkerIds -contains $_.worker_id -and
            (Test-MetronomeSetupWorkerFresh -Worker $_ -WorkerStartedAt $WorkerStartedAt)
        }).Count -eq $ExpectedWorkerIds.Count
    } catch {}
    # The two-minute wait is for a person watching the console. Metronome is
    # already serving by now, and nothing reads this during an unattended
    # update, so that run looks for 20 seconds and leaves the rest to the
    # Flows page, which shows each worker as it registers.
    $WorkerPollAttempts = if ($Unattended) { 10 } else { 60 }
    if (-not $WorkerOnline) {
        for ($attempt = 0; $attempt -lt $WorkerPollAttempts; $attempt++) {
            Start-Sleep -Seconds 2
            try {
                $RegisteredWorkers = @(Get-MetronomeSetupFlowWorkers -Port $Port)
                if (@($RegisteredWorkers | Where-Object {
                    $ExpectedWorkerIds -contains $_.worker_id -and
                    (Test-MetronomeSetupWorkerFresh -Worker $_ -WorkerStartedAt $WorkerStartedAt)
                }).Count -eq $ExpectedWorkerIds.Count) {
                    $WorkerOnline = $true
                    break
                }
            } catch {}
        }
    }
    if ($WorkerOnline) {
        Write-Host "  Flows worker registered with Metronome." -ForegroundColor Green
    } else {
        $Reason = Describe-WorkerRegistrationFailure -Port $Port -CodeDir $CodeDir -LogDir $LogDir -WorkerStartedAt $WorkerStartedAt -ExpectedWorkerIds $ExpectedWorkerIds
        if ($Reason -like "STILL STARTING:*") {
            Write-Host "  Flows worker has not registered yet. $Reason" -ForegroundColor DarkYellow
        } else {
            Write-Host "  WARNING: Flows worker did not register. $Reason" -ForegroundColor Yellow
        }
    }

Write-SetupTiming "worker registration"
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($MetronomeHealthy -and $svc -and $svc.Status -eq "Running") {
    Write-Host ""
    Write-Host "Done. MX Analytics running at http://localhost:$Port" -ForegroundColor Green
    Write-Host "Deployed version: $ver" -ForegroundColor Cyan
    Write-Host "  Also shown in the web UI top bar and at http://localhost:$Port/api/version" -ForegroundColor DarkGray
    if (-not $Unattended) { Start-Process "http://localhost:$Port" }
    Write-Host ""
} else {
    Write-Host ""
    Write-Host "WARNING: Service not running. Check $LogDir\" -ForegroundColor Red
    Write-Host ""
}
if (-not $Unattended) { pause }
