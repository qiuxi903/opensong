param([string]$Port = 'COM7', [int]$Baud = 115200)

$sp = New-Object System.IO.Ports.SerialPort $Port, $Baud, 'None', 8, 'One'
$sp.ReadTimeout = 800
$sp.WriteTimeout = 800
$sp.DtrEnable = $false
$sp.RtsEnable = $false

function Collect($ms) {
  $end = (Get-Date).AddMilliseconds($ms)
  $sb = New-Object System.Text.StringBuilder
  while ((Get-Date) -lt $end) {
    try { $s = $sp.ReadExisting(); if ($s) { [void]$sb.Append($s) } } catch {}
    Start-Sleep -Milliseconds 30
  }
  return $sb.ToString().Trim()
}

try {
  $sp.Open()
  'OPEN'
  Start-Sleep -Milliseconds 2500
  '--- idle read (banner) ---'
  Collect 600

  $sp.Write('?')
  '--- status ? ---'
  Collect 900

  $sp.Write('$' + '$' + "`n")
  '--- settings $$ (first 20) ---'
  (Collect 2500) -split "`r?`n" | Select-Object -First 20

  $sp.Write('$' + 'G' + "`n")
  '--- $G ---'
  Collect 500

  '--- status ? again ---'
  $sp.Write('?')
  Collect 900

  $sp.Close()
  'CLOSED'
}
catch {
  'ERROR: ' + $_.Exception.Message
  if ($sp.IsOpen) { $sp.Close() }
}
