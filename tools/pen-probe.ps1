param([string]$Port = 'COM7', [int]$Baud = 115200)

$sp = New-Object System.IO.Ports.SerialPort $Port, $Baud, 'None', 8, 'One'
$sp.ReadTimeout = 500
$sp.WriteTimeout = 500

function Drain($ms) {
  $end = (Get-Date).AddMilliseconds($ms)
  while ((Get-Date) -lt $end) {
    try { [void]$sp.ReadExisting() } catch {}
    Start-Sleep -Milliseconds 40
  }
}

# Slow, two rounds: first Z axis, then servo S values.
$steps = @(
  @('A1  Z DOWN 10mm  (G0 Z10)', 'G0 Z10 F1500'),
  @('A2  Z UP 10mm    (G0 Z0)',  'G0 Z0 F1500'),
  @('A3  Z DOWN 10mm', 'G0 Z10 F1500'),
  @('A4  Z UP 10mm',   'G0 Z0 F1500'),
  @('B1  SERVO S1000  (M3 S1000)', 'M3 S1000'),
  @('B2  SERVO S0     (M3 S0)',    'M3 S0'),
  @('B3  SERVO S1000', 'M3 S1000'),
  @('B4  SERVO S0',     'M3 S0'),
  @('C   END: Z UP + S1000', 'G0 Z0 F1500')
)

try {
  $sp.Open()
  Start-Sleep -Milliseconds 800
  Drain 400
  foreach ($s in $steps) {
    $stamp = (Get-Date).ToString('HH:mm:ss')
    Write-Output ("{0}   {1}" -f $stamp, $s[0])
    $sp.Write($s[1] + "`n")
    Drain 3000
  }
  $sp.Write("M3 S1000`n")
  Drain 500
  $sp.Close()
  Write-Output "DONE"
}
catch {
  Write-Output ("ERROR: " + $_.Exception.Message)
  if ($sp.IsOpen) { $sp.Close() }
}
