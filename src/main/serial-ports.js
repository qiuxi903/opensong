import { execFile } from 'node:child_process';

/** 枚举串口（Windows 用 .NET SerialPort，避免引入原生依赖） */
export function listPorts() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve([]);
    const script = '[System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object';
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 4000, windowsHide: true }, (err, stdout) => {
        if (err) return resolve([]);
        const ports = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        resolve(ports);
      });
  });
}
