# Run this script as Administrator (right-click PowerShell → Run as administrator).
# Opens Windows Firewall so other devices on your LAN can reach RizoticLLM on port 3005.

$ErrorActionPreference = 'Stop'
$ruleName = 'RizoticLLM LAN 3005'
$port = 3005

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'ERROR: Run this script as Administrator.' -ForegroundColor Red
  Write-Host 'Right-click PowerShell → Run as administrator, then:'
  Write-Host "  cd `"$PSScriptRoot\..`""
  Write-Host '  powershell -ExecutionPolicy Bypass -File .\scripts\open-lan-firewall.ps1'
  exit 1
}

$existing = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if ($existing) {
  Set-NetFirewallRule -DisplayName $ruleName -Enabled True -Action Allow
  Write-Host "Updated firewall rule: $ruleName" -ForegroundColor Green
} else {
  New-NetFirewallRule `
    -DisplayName $ruleName `
    -Direction Inbound `
    -Action Allow `
    -Protocol TCP `
    -LocalPort $port `
    -Profile Any `
    -Description 'Allow LAN access to RizoticLLM dashboard and API on port 3005' | Out-Null
  Write-Host "Created firewall rule: $ruleName" -ForegroundColor Green
}

Write-Host ''
Write-Host 'Your LAN IPv4 addresses:' -ForegroundColor Cyan
Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
  ForEach-Object {
    $if = Get-NetAdapter -InterfaceIndex $_.InterfaceIndex -ErrorAction SilentlyContinue
    if ($if -and $if.Status -eq 'Up' -and $if.Name -notmatch 'vEthernet|WSL|Docker|Loopback') {
      Write-Host ("  http://{0}:{1}" -f $_.IPAddress, $port) -ForegroundColor Yellow
      Write-Host ("    ({0})" -f $if.Name)
    }
  }

Write-Host ''
Write-Host 'On the other laptop, open the Wi-Fi/Ethernet URL above (same network).' -ForegroundColor Cyan
Write-Host "Agent Base URL: http://<that-ip>:$port/v1"
