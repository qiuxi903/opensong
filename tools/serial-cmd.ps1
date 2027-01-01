param([string]$Port = 'COM7', [int]$Baud = 115200, [string]$Cmd = '')

$sp = New-Object System.IO.Ports.SerialPort $Port, $Baud, 'None', 8, 'One'
$sp.ReadTimeout = 800
$sp.WriteTimeout = 800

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
  Start-Sleep -Milliseconds 800
  [void](Collect 300)
  if ($Cmd) {
    foreach ($line in ($Cmd -split ';')) {
      $sp.Write($line.Trim() + "`n")
      Start-Sleep -Milliseconds 250
      Collect 700
    }
  } else {
    $sp.Write('$' + '$' + "`n")
    Start-Sleep -Milliseconds 300
    (Collect 2500) -split "`r?`n" | Where-Object { $_ -ne '' }
  }
  $sp.Close()
}
catch { 'ERROR: ' + $_.Exception.Message; if ($sp.IsOpen) { $sp.Close() } }
