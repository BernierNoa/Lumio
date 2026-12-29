/**
 * Script chargé une fois par l'hôte PowerShell (Windows PowerShell 5.1, donc C# 5). Il ne contient aucune donnée
 * variable : chaque demande arrive ensuite en JSON encodé (`Invoke-Lumio '<base64>'`), jamais interprétée comme du code.
 */
const CSHARP = String.raw`
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace LumioPc {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  class DeviceEnumerator { }

  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IntPtr devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IDevice device);
  }

  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IDevice {
    [PreserveSig] int Activate(ref Guid iid, int context, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
  }

  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IEndpointVolume {
    void RegisterControlChangeNotify(IntPtr p);
    void UnregisterControlChangeNotify(IntPtr p);
    void GetChannelCount(out uint n);
    void SetMasterVolumeLevel(float v, ref Guid ctx);
    void SetMasterVolumeLevelScalar(float v, ref Guid ctx);
    void GetMasterVolumeLevel(out float v);
    void GetMasterVolumeLevelScalar(out float v);
    void SetChannelVolumeLevel(uint c, float v, ref Guid ctx);
    void SetChannelVolumeLevelScalar(uint c, float v, ref Guid ctx);
    void GetChannelVolumeLevel(uint c, out float v);
    void GetChannelVolumeLevelScalar(uint c, out float v);
    void SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
    void GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }

  public static class Audio {
    static IEndpointVolume Endpoint() {
      IDevice device;
      int hr = ((IDeviceEnumerator)(new DeviceEnumerator())).GetDefaultAudioEndpoint(0, 1, out device);
      if (hr != 0 || device == null) throw new Exception("Aucune sortie audio active.");
      Guid iid = typeof(IEndpointVolume).GUID;
      object o;
      Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out o));
      return (IEndpointVolume)o;
    }
    public static int Level() { float v; Endpoint().GetMasterVolumeLevelScalar(out v); return (int)Math.Round(v * 100); }
    public static bool Muted() { bool m; Endpoint().GetMute(out m); return m; }
    public static void SetLevel(int percent) {
      Guid ctx = Guid.Empty;
      Endpoint().SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, percent)) / 100f, ref ctx);
    }
    public static void SetMuted(bool m) { Guid ctx = Guid.Empty; Endpoint().SetMute(m, ref ctx); }
  }

  public class WindowInfo { public string id; public string title; public int pid; public string state; public bool active; }

  public static class Windows {
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int size);

    public static WindowInfo[] List() {
      List<WindowInfo> found = new List<WindowInfo>();
      IntPtr front = GetForegroundWindow();
      EnumWindows(delegate(IntPtr h, IntPtr l) {
        if (!IsWindowVisible(h) || (GetWindowLong(h, -20) & 0x80) != 0) return true;
        int cloaked;
        if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
        StringBuilder s = new StringBuilder(512);
        if (GetWindowText(h, s, s.Capacity) == 0 || s.ToString() == "Program Manager") return true;
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        WindowInfo w = new WindowInfo();
        w.id = h.ToInt64().ToString();
        w.title = s.ToString();
        w.pid = (int)pid;
        w.state = IsIconic(h) ? "minimized" : IsZoomed(h) ? "maximized" : "normal";
        w.active = h == front;
        found.Add(w);
        return true;
      }, IntPtr.Zero);
      return found.ToArray();
    }

    static IntPtr Handle(long id) {
      IntPtr h = new IntPtr(id);
      if (!IsWindow(h)) throw new Exception("Cette fenêtre n'existe plus.");
      return h;
    }
    public static bool IsActive(long id) { return GetForegroundWindow() == new IntPtr(id); }

    public static bool Focus(long id) {
      IntPtr h = Handle(id);
      if (IsIconic(h)) ShowWindowAsync(h, 9);
      // Windows réserve le premier plan au dernier processus ayant reçu une entrée : une entrée vide suffit.
      Keyboard.Nudge();
      SetForegroundWindow(h);
      if (WaitActive(id)) return true;
      uint pid;
      uint other = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
      uint mine = GetCurrentThreadId();
      AttachThreadInput(mine, other, true);
      try { BringWindowToTop(h); SetForegroundWindow(h); }
      finally { AttachThreadInput(mine, other, false); }
      return WaitActive(id);
    }
    static bool WaitActive(long id) {
      for (int i = 0; i < 15; i++) { if (IsActive(id)) return true; Thread.Sleep(30); }
      return false;
    }
    public static void Show(long id, int cmd) { ShowWindowAsync(Handle(id), cmd); }
    public static void Close(long id) {
      if (!PostMessage(Handle(id), 0x10, IntPtr.Zero, IntPtr.Zero)) throw new Exception("Windows refuse de fermer cette fenêtre.");
    }
  }

  [StructLayout(LayoutKind.Sequential)] struct MouseInput { public int dx; public int dy; public uint data; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KeyInput { public ushort vk; public ushort scan; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MouseInput mouse; [FieldOffset(0)] public KeyInput key; }
  [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public InputUnion u; }

  public static class Keyboard {
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, Input[] i, int size);

    static void Send(params Input[] inputs) {
      if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) != inputs.Length)
        throw new Exception("Windows a bloqué la saisie.");
    }
    static Input Key(int vk, bool up) {
      Input i = new Input();
      i.type = 1;
      i.u.key.vk = (ushort)vk;
      bool extended = (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || (vk >= 0xAD && vk <= 0xB3);
      i.u.key.flags = (extended ? 1u : 0u) | (up ? 2u : 0u);
      return i;
    }
    static Input Unicode(char c, bool up) {
      Input i = new Input();
      i.type = 1;
      i.u.key.scan = c;
      i.u.key.flags = 4u | (up ? 2u : 0u);
      return i;
    }
    public static void Nudge() { SendInput(1, new Input[] { new Input() }, Marshal.SizeOf(typeof(Input))); }
    public static void Chord(int[] vks) {
      List<Input> list = new List<Input>();
      foreach (int vk in vks) list.Add(Key(vk, false));
      for (int i = vks.Length - 1; i >= 0; i--) list.Add(Key(vks[i], true));
      Send(list.ToArray());
    }
    static void Guard(long id) {
      if (!Windows.IsActive(id)) throw new Exception("La fenêtre visée n'est plus au premier plan : saisie interrompue.");
    }
    public static void Type(long id, string text) {
      int n = 0;
      foreach (char c in text) {
        Guard(id);
        if (c == '\r') continue;
        if (c == '\n') Chord(new int[] { 0x0D });
        else if (c == '\t') Chord(new int[] { 0x09 });
        else Send(Unicode(c, false), Unicode(c, true));
        if (++n % 10 == 0) Thread.Sleep(5);
      }
    }
    public static void Shortcut(long id, int[] vks) { Guard(id); Chord(vks); Thread.Sleep(60); }
  }

  /** Luminosité des écrans externes (DDC/CI). */
  public static class Screens {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Physical { public IntPtr handle; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string name; }
    delegate bool MonitorProc(IntPtr m, IntPtr dc, IntPtr rect, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorProc cb, IntPtr data);
    [DllImport("dxva2.dll")] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr m, out uint n);
    [DllImport("dxva2.dll", CharSet = CharSet.Unicode)] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr m, uint n, [Out] Physical[] p);
    [DllImport("dxva2.dll")] static extern bool DestroyPhysicalMonitor(IntPtr h);
    [DllImport("dxva2.dll")] static extern bool GetMonitorBrightness(IntPtr h, out uint min, out uint cur, out uint max);
    [DllImport("dxva2.dll")] static extern bool SetMonitorBrightness(IntPtr h, uint v);

    /** Règle (si percent >= 0) puis renvoie la luminosité du premier écran compatible, ou -1. */
    public static int Brightness(int percent) {
      int result = -1;
      EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr m, IntPtr dc, IntPtr r, IntPtr d) {
        uint n;
        if (!GetNumberOfPhysicalMonitorsFromHMONITOR(m, out n) || n == 0) return true;
        Physical[] all = new Physical[n];
        if (!GetPhysicalMonitorsFromHMONITOR(m, n, all)) return true;
        foreach (Physical p in all) {
          uint min, cur, max;
          if (GetMonitorBrightness(p.handle, out min, out cur, out max) && max > min) {
            int now = (int)Math.Round((cur - min) * 100.0 / (max - min));
            if (percent >= 0 && SetMonitorBrightness(p.handle, min + (uint)Math.Round((max - min) * percent / 100.0))) now = percent;
            if (result < 0) result = now;
          }
          DestroyPhysicalMonitor(p.handle);
        }
        return true;
      }, IntPtr.Zero);
      return result;
    }
  }

  public static class Power {
    [DllImport("user32.dll")] static extern bool LockWorkStation();
    [DllImport("powrprof.dll")] static extern bool SetSuspendState(bool hibernate, bool force, bool noWake);
    public static void Lock() { if (!LockWorkStation()) throw new Exception("Windows refuse de verrouiller la session."); }
    /** Différée : la réponse part avant que la machine ne s'endorme. */
    public static void Sleep() {
      Thread t = new Thread(delegate() { Thread.Sleep(2000); SetSuspendState(false, false, false); });
      t.IsBackground = true;
      t.Start();
    }
  }
}
`;

/** Préfixe des lignes de réponse : tout le reste de la sortie de PowerShell est ignoré. */
export const REPLY_PREFIX = '@@lumio:';

export const HOST_SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
function Write-LumioReply($reply) {
  $json = ConvertTo-Json -InputObject $reply -Compress -Depth 5
  [Console]::Out.WriteLine('${REPLY_PREFIX}' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json)))
  [Console]::Out.Flush()
}
function Get-LumioError($e) {
  $x = $e.Exception
  while ($x.InnerException) { $x = $x.InnerException }
  $x.Message
}
function Get-LumioBrightness {
  try {
    $b = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness -ErrorAction Stop)
    if ($b.Count) { return [int]$b[0].CurrentBrightness }
  } catch { }
  $v = [LumioPc.Screens]::Brightness(-1)
  if ($v -ge 0) { return $v }
  return $null
}
function Set-LumioBrightness([int]$level) {
  try {
    $m = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop)
    if ($m.Count) {
      $m | ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]0; Brightness = [byte]$level } | Out-Null }
      return $level
    }
  } catch { }
  $v = [LumioPc.Screens]::Brightness($level)
  if ($v -lt 0) { throw "Aucun écran ne permet de régler la luminosité (DDC/CI désactivé ou non pris en charge)." }
  return $v
}
function Get-LumioWindows {
  @([LumioPc.Windows]::List() | ForEach-Object {
    $p = Get-Process -Id $_.pid -ErrorAction SilentlyContinue
    @{ id = $_.id; title = $_.title; app = $(if ($p) { $p.ProcessName } else { '' }); state = $_.state; active = $_.active }
  })
}
function Start-LumioTarget([string]$target) {
  $i = New-Object Diagnostics.ProcessStartInfo $target
  $i.UseShellExecute = $true
  [Diagnostics.Process]::Start($i) | Out-Null
}
function Invoke-LumioOp([string]$op, $a) {
  switch ($op) {
    'status' {
      $r = @{ volume = $null; muted = $null; battery = $null }
      try { $r.volume = [LumioPc.Audio]::Level(); $r.muted = [LumioPc.Audio]::Muted() } catch { $r.audioError = Get-LumioError $_ }
      $r.brightness = Get-LumioBrightness
      try {
        $b = @(Get-CimInstance Win32_Battery)
        if ($b.Count) { $r.battery = @{ percent = [int]$b[0].EstimatedChargeRemaining; charging = ($b[0].BatteryStatus -ne 1) } }
      } catch { }
      $r.windows = @(Get-LumioWindows)
      return $r
    }
    'apps' { return @{ apps = @(Get-StartApps | ForEach-Object { @{ name = [string]$_.Name; id = [string]$_.AppID } }) } }
    'launch' {
      $q = [char]34
      [Diagnostics.Process]::Start((Join-Path $env:SystemRoot 'explorer.exe'), $q + 'shell:AppsFolder\\' + $a.id + $q) | Out-Null
      return @{ done = $true }
    }
    'open' { Start-LumioTarget $a.target; return @{ done = $true } }
    'volume' {
      if ($null -ne $a.level) { [LumioPc.Audio]::SetLevel([int]$a.level) }
      elseif ($null -ne $a.delta) { [LumioPc.Audio]::SetLevel([LumioPc.Audio]::Level() + [int]$a.delta) }
      if ($null -ne $a.muted) { [LumioPc.Audio]::SetMuted([bool]$a.muted) }
      return @{ volume = [LumioPc.Audio]::Level(); muted = [LumioPc.Audio]::Muted() }
    }
    'brightness' {
      $level = $a.level
      if ($null -eq $level) {
        $now = Get-LumioBrightness
        if ($null -eq $now) { throw "Aucun écran ne permet de régler la luminosité (DDC/CI désactivé ou non pris en charge)." }
        $level = $now + [int]$a.delta
      }
      return @{ brightness = Set-LumioBrightness ([Math]::Max(0, [Math]::Min(100, [int]$level))) }
    }
    'press' { [LumioPc.Keyboard]::Chord([int[]]@($a.keys)); return @{ done = $true } }
    'windows' { return @{ windows = @(Get-LumioWindows) } }
    'window' {
      $id = [long]$a.id
      switch ($a.action) {
        'focus' { if (-not [LumioPc.Windows]::Focus($id)) { throw "Windows a refusé de passer cette fenêtre au premier plan." } }
        'minimize' { [LumioPc.Windows]::Show($id, 6) }
        'maximize' { [LumioPc.Windows]::Show($id, 3) }
        'restore' { [LumioPc.Windows]::Show($id, 9) }
        'close' { [LumioPc.Windows]::Close($id) }
        default { throw 'Action de fenêtre inconnue.' }
      }
      return @{ done = $true }
    }
    'type' {
      $id = [long]$a.id
      if (-not [LumioPc.Windows]::Focus($id)) { throw "Windows a refusé de passer cette fenêtre au premier plan : rien n'a été saisi." }
      if ($a.text) { [LumioPc.Keyboard]::Type($id, [string]$a.text) }
      foreach ($s in @($a.shortcuts)) { if ($s) { [LumioPc.Keyboard]::Shortcut($id, [int[]]@($s.keys)) } }
      return @{ done = $true }
    }
    'clipboardRead' { return @{ text = [string](Get-Clipboard -Raw) } }
    'clipboardWrite' { Set-Clipboard -Value ([string]$a.text); return @{ done = $true } }
    'power' {
      $exe = Join-Path $env:SystemRoot 'System32\\shutdown.exe'
      switch ($a.action) {
        'lock' { [LumioPc.Power]::Lock() }
        'sleep' { [LumioPc.Power]::Sleep() }
        default {
          $flags = @{ shutdown = @('/s', '/t', '60'); restart = @('/r', '/t', '60'); cancel = @('/a') }[[string]$a.action]
          if (-not $flags) { throw 'Action inconnue.' }
          $p = Start-Process -FilePath $exe -ArgumentList $flags -WindowStyle Hidden -Wait -PassThru
          if ($p.ExitCode -ne 0) { throw $(if ($a.action -eq 'cancel') { "Aucun arrêt n'était programmé." } else { "Windows a refusé (code $($p.ExitCode))." }) }
        }
      }
      return @{ done = $true }
    }
    default { throw 'Commande inconnue.' }
  }
}
function Invoke-Lumio([string]$request) {
  $id = 0
  try {
    $r = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($request)) | ConvertFrom-Json
    $id = $r.id
    $value = Invoke-LumioOp $r.op $r.args
    Write-LumioReply @{ id = $id; ok = $true; value = $value }
  } catch { Write-LumioReply @{ id = $id; ok = $false; error = (Get-LumioError $_) } }
}
try {
  Add-Type -TypeDefinition @'
${CSHARP}
'@
  Write-LumioReply @{ id = 0; ok = $true }
} catch { Write-LumioReply @{ id = 0; ok = $false; error = (Get-LumioError $_) } }
`;
