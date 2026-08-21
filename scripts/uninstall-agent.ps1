#Requires -Version 5.1
# Completely remove SweetDesk Agent: service, files, registry leftovers.

$ErrorActionPreference = 'Continue'
$ServiceName = 'SweetDeskAgent'
$removed = New-Object System.Collections.Generic.List[string]

function Write-Step([string]$msg) {
    Write-Host ">> $msg"
}

function Remove-PathSafe([string]$path) {
    if (-not $path) { return }
    if (-not (Test-Path -LiteralPath $path)) { return }
    try {
        Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop
        $removed.Add($path) | Out-Null
        Write-Host "   removed $path"
    } catch {
        Write-Host "   failed $path : $($_.Exception.Message)"
    }
}

function Remove-RegSafe([string]$path) {
    if (-not (Test-Path -LiteralPath $path)) { return }
    try {
        Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop
        $removed.Add($path) | Out-Null
        Write-Host "   removed $path"
    } catch {
        Write-Host "   failed $path : $($_.Exception.Message)"
    }
}

function Remove-RunValue([string]$keyPath, [string]$valueName) {
    if (-not (Test-Path -LiteralPath $keyPath)) { return }
    try {
        $item = Get-ItemProperty -LiteralPath $keyPath -Name $valueName -ErrorAction SilentlyContinue
        if ($null -eq $item) { return }
        Remove-ItemProperty -LiteralPath $keyPath -Name $valueName -Force -ErrorAction Stop
        $removed.Add("$keyPath\$valueName") | Out-Null
        Write-Host "   removed $keyPath\$valueName"
    } catch {
        Write-Host "   failed $keyPath\$valueName : $($_.Exception.Message)"
    }
}

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $isAdmin) {
    Write-Host "Need administrator. Re-run uninstall-agent.bat and accept UAC."
    exit 1
}

Write-Step "Stop running processes"
Get-Process -Name 'sweetdesk-agent' -ErrorAction SilentlyContinue | ForEach-Object {
    try {
        Stop-Process -Id $_.Id -Force -ErrorAction Stop
        Write-Host "   killed PID $($_.Id)"
    } catch {
        Write-Host "   could not kill PID $($_.Id): $($_.Exception.Message)"
    }
}
Start-Sleep -Milliseconds 400

Write-Step "Stop and delete Windows service $ServiceName"
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc) {
    try { Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue } catch {}
    sc.exe stop $ServiceName | Out-Null
    Start-Sleep -Milliseconds 500
    sc.exe delete $ServiceName | Out-Null
    Write-Host "   sc.exe delete $ServiceName"
    $removed.Add("service:$ServiceName") | Out-Null
} else {
    sc.exe delete $ServiceName 2>$null | Out-Null
}

Write-Step "Remove scheduled tasks"
Get-ScheduledTask -ErrorAction SilentlyContinue |
    Where-Object { $_.TaskName -match 'SweetDesk' -or $_.TaskPath -match 'SweetDesk' } |
    ForEach-Object {
        Unregister-ScheduledTask -TaskName $_.TaskName -TaskPath $_.TaskPath -Confirm:$false -ErrorAction SilentlyContinue
        $removed.Add("task:$($_.TaskPath)$($_.TaskName)") | Out-Null
        Write-Host "   removed task $($_.TaskPath)$($_.TaskName)"
    }

Write-Step "Remove firewall rules"
Get-NetFirewallRule -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -match 'SweetDesk' -or $_.Description -match 'SweetDesk' } |
    ForEach-Object {
        Remove-NetFirewallRule -Name $_.Name -ErrorAction SilentlyContinue
        $removed.Add("firewall:$($_.DisplayName)") | Out-Null
        Write-Host "   removed firewall $($_.DisplayName)"
    }

Write-Step "Remove registry"
$regKeys = @(
    "HKLM:\SYSTEM\CurrentControlSet\Services\$ServiceName",
    "HKLM:\SYSTEM\ControlSet001\Services\$ServiceName",
    "HKLM:\SYSTEM\ControlSet002\Services\$ServiceName",
    "HKLM:\SYSTEM\CurrentControlSet\Services\EventLog\Application\$ServiceName",
    "HKLM:\SYSTEM\CurrentControlSet\Services\EventLog\Application\SweetDesk Agent",
    "HKLM:\SOFTWARE\SweetDesk",
    "HKLM:\SOFTWARE\WOW6432Node\SweetDesk",
    "HKCU:\SOFTWARE\SweetDesk"
)
foreach ($k in $regKeys) { Remove-RegSafe $k }

$runKeys = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run',
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce'
)
$runNames = @('SweetDesk', 'SweetDeskAgent', 'sweetdesk-agent')
foreach ($rk in $runKeys) {
    foreach ($n in $runNames) { Remove-RunValue $rk $n }
}

Write-Step "Remove install directories"
$dirs = @(
    "${env:ProgramFiles}\SweetDesk",
    "${env:ProgramFiles(x86)}\SweetDesk",
    "${env:ProgramData}\SweetDesk",
    "${env:LOCALAPPDATA}\SweetDesk",
    "${env:APPDATA}\SweetDesk"
)
foreach ($d in $dirs) { Remove-PathSafe $d }

Write-Step "Remove leftover agent files in common folders"
$names = @('sweetdesk-agent.exe', 'sweetdesk-agent.json', 'sweetdesk-agent.log')
$roots = New-Object System.Collections.Generic.List[string]
$roots.Add($env:PUBLIC) | Out-Null
$roots.Add($env:TEMP) | Out-Null
$roots.Add($env:SystemRoot + '\Temp') | Out-Null
$roots.Add($env:PUBLIC + '\Desktop') | Out-Null

Get-ChildItem 'C:\Users' -Directory -ErrorAction SilentlyContinue | ForEach-Object {
    foreach ($sub in @('Desktop', 'Downloads', 'Documents', 'AppData\Local\Temp')) {
        $roots.Add((Join-Path $_.FullName $sub)) | Out-Null
    }
}

foreach ($root in $roots) {
    if (-not (Test-Path -LiteralPath $root)) { continue }
    foreach ($name in $names) {
        Remove-PathSafe (Join-Path $root $name)
    }
}

Get-ChildItem "$env:SystemRoot\Prefetch" -Filter 'SWEETDESK-AGENT*' -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-PathSafe $_.FullName
}

Write-Step "Done"
if ($removed.Count -eq 0) {
    Write-Host "Nothing found. This PC did not have a SweetDesk Agent install."
} else {
    Write-Host ("Removed {0} item(s)." -f $removed.Count)
}
Write-Host "A reboot clears any locked service registry keys Windows still holds in memory."
