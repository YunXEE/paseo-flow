import { WINDOWS_NATIVE_STATUS } from "./native-status";

// One persistent, hidden helper. Raw commands are used locally for identification and never sent to clients.
export const WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$nativeAvailable = $false
$asusAvailable = $true
try {
Add-Type -TypeDefinition @'
${WINDOWS_NATIVE_STATUS}
'@ -ErrorAction Stop
$nativeAvailable = $true
} catch {}
$video = @()
try { $video = @(Get-CimInstance Win32_VideoController | Where-Object { $_.Name -match 'NVIDIA|AMD|Radeon|Intel' } | ForEach-Object { $_.Name }) } catch {}
while ($true) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  try {
    $rows = @(Get-CimInstance Win32_Process | ForEach-Object {
      $start = ''
      if ($_.CreationDate) { $start = $_.CreationDate.ToUniversalTime().ToString('o') }
      [ordered]@{ pid=[int]$_.ProcessId; parentPid=[int]$_.ParentProcessId; name=[string]$_.Name; path=[string]$_.ExecutablePath; command=[string]$_.CommandLine; started=$start; cpuTime=([double]$_.UserModeTime + [double]$_.KernelModeTime); memoryBytes=[double]$_.WorkingSetSize }
    })
    $net = @()
    foreach ($nic in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
      if ($nic.OperationalStatus -ne 'Up' -or $nic.NetworkInterfaceType -eq 'Loopback') { continue }
      try { $stats=$nic.GetIPv4Statistics(); $net += [ordered]@{ id=$nic.Id; name=$nic.Name; received=[double]$stats.BytesReceived; sent=[double]$stats.BytesSent } } catch {}
    }
    $drives = @()
    foreach ($drive in [IO.DriveInfo]::GetDrives()) {
      if ($drive.IsReady -and $drive.DriveType -eq 'Fixed') { $drives += [ordered]@{ name=$drive.Name; totalBytes=[double]$drive.TotalSize; freeBytes=[double]$drive.AvailableFreeSpace } }
    }
    $power = $null
    $asus = $null
    if ($nativeAvailable) {
      try {
        $pv = [PulseNativeStatus]::ReadPower()
        if ($pv) { $power = [ordered]@{ acLineStatus=$pv[0]; batteryFlag=$pv[1]; percent=$pv[2] } }
      } catch {}
      if ($asusAvailable) {
        try {
          $av = [PulseNativeStatus]::ReadAsusSensors()
          $asus = [ordered]@{ cpuTemperatureRaw=$av[0]; cpuFanRaw=$av[1]; gpuFanRaw=$av[2] }
        } catch { $asusAvailable = $false }
      }
    }
    $packet = [ordered]@{ at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); processes=$rows; networks=$net; disks=$drives; gpuNames=$video; power=$power; asus=$asus; collectionMs=$watch.Elapsed.TotalMilliseconds }
    [Console]::Out.WriteLine(($packet | ConvertTo-Json -Compress -Depth 5))
  } catch {
    [Console]::Out.WriteLine((@{ error='Windows process collection failed. Check WMI access.' } | ConvertTo-Json -Compress))
  }
  [Threading.Thread]::Sleep(2000)
}
`;
