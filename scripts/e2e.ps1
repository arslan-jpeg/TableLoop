# Runs the browser tests, then stops only the processes this run started.
Set-Location (Split-Path $PSScriptRoot)
$p = Start-Process cmd.exe -ArgumentList '/c', 'npx playwright test > .data\e2e.log 2>&1' -WindowStyle Hidden -PassThru
$null = $p.Handle # keeps the exit code readable
$mine = @{ [int]$p.Id = $p.StartTime }
function Find-Children {
  $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate
  do {
    $found = $false
    foreach ($x in $all) {
      $id = [int]$x.ProcessId; $parent = [int]$x.ParentProcessId
      # A child is always newer than its parent, so a reused process number is not mistaken for ours.
      if (-not $mine.ContainsKey($id) -and $mine.ContainsKey($parent) -and $x.CreationDate -ge $mine[$parent]) { $mine[$id] = $x.CreationDate; $found = $true }
    }
  } while ($found)
}
$end = (Get-Date).AddSeconds(420)
while (-not $p.HasExited -and (Get-Date) -lt $end) { Find-Children; Start-Sleep -Milliseconds 400 }
if (-not $p.HasExited) { 'Timed out'; $code = 1 } else { $code = $p.ExitCode }
Find-Children
Get-CimInstance Win32_Process -Property ProcessId, CreationDate | Where-Object { $mine.ContainsKey([int]$_.ProcessId) -and [Math]::Abs(($_.CreationDate - $mine[[int]$_.ProcessId]).TotalSeconds) -lt 1 } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-Content .data\e2e.log | Where-Object { $_ -notmatch 'TERMINATION|NO_COLOR|trace-warnings' } | Select-Object -First 90
exit $code
