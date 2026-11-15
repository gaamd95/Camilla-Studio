# Camilla Studio - lettore del volume di Windows (sola lettura).
# Avviato nascosto da server/services/volumeSync.ts. Scrive su stdout una riga JSON
# ogni volta che cambia il volume master, il mute o il dispositivo di uscita predefinito:
#   {"scalar":0.42,"muted":false,"device":"{0.0.0.00000000}.{...}"}
#   {"scalar":null,"muted":null,"device":null,"error":"no_device"}
# Ripete l'ultimo stato ogni 5 secondi (segnale di vita). Termina quando stdin si chiude,
# cioe' quando il processo Node che lo ha avviato non c'e' piu'.
# Il volume si modifica solo su comando esplicito dal server (sincronizzazione bidirezionale),
# con righe JSON su stdin: {"set":0.42} (scalare 0..1) e {"mute":true}. Senza comandi e' sola lettura.
param(
  [int]$IntervalMs = 150,
  [int]$HeartbeatMs = 5000,
  # Solo per le prove a mano: esce da solo dopo N secondi (0 = mai) e non sorveglia stdin.
  [int]$ExitAfterSeconds = 0
)
$ErrorActionPreference = 'Stop'

$source = @'
using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;

namespace CamillaStudio
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    internal class MMDeviceEnumeratorComObject { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
        [PreserveSig] int OpenPropertyStore(int access, out IntPtr properties);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    }

    // L'ordine dei metodi deve ricalcare la vtable COM. Si usano solo SetMasterVolumeLevelScalar
    // e SetMute (su comando); gli altri Set* servono solo a mantenere le posizioni.
    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int GetChannelCount(out uint count);
        [PreserveSig] int SetMasterVolumeLevel(float levelDb, ref Guid context);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid context);
        [PreserveSig] int GetMasterVolumeLevel(out float levelDb);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(uint channel, float levelDb, ref Guid context);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
        [PreserveSig] int GetChannelVolumeLevel(uint channel, out float levelDb);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    public static class VolumeReader
    {
        const int eRender = 0;
        const int eMultimedia = 1;
        const int CLSCTX_ALL = 23;
        const char Quote = (char)34;
        const char Backslash = (char)92;

        static IMMDeviceEnumerator enumerator;
        static IAudioEndpointVolume endpoint;
        static string deviceId;

        static void Release(object com)
        {
            if (com != null) { try { Marshal.ReleaseComObject(com); } catch { } }
        }

        static void Drop()
        {
            Release(endpoint);
            endpoint = null;
            deviceId = null;
        }

        // Riaggancia il dispositivo predefinito se e' cambiato. false = nessun dispositivo.
        static bool Refresh()
        {
            if (enumerator == null) enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
            IMMDevice device;
            if (enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia, out device) != 0 || device == null)
            {
                Drop();
                return false;
            }
            try
            {
                string id;
                if (device.GetId(out id) != 0) { Drop(); return false; }
                if (endpoint != null && id == deviceId) return true;
                Drop();
                Guid iid = typeof(IAudioEndpointVolume).GUID;
                object iface;
                if (device.Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out iface) != 0 || iface == null) return false;
                endpoint = (IAudioEndpointVolume)iface;
                deviceId = id;
                return true;
            }
            finally
            {
                Release(device);
            }
        }

        static string Json(string text)
        {
            var sb = new System.Text.StringBuilder();
            sb.Append(Quote);
            foreach (char c in text)
            {
                if (c == Quote || c == Backslash) { sb.Append(Backslash); sb.Append(c); }
                else if (c < 32) sb.Append(' ');
                else sb.Append(c);
            }
            sb.Append(Quote);
            return sb.ToString();
        }

        static string Field(string name)
        {
            return Json(name) + ":";
        }

        // Comandi dal server (una riga JSON ciascuno): {"set":0.42} e {"mute":true}.
        // Il thread di stdin li accoda; li esegue solo il ciclo principale (stesso thread COM).
        static readonly System.Collections.Concurrent.ConcurrentQueue<string> commands =
            new System.Collections.Concurrent.ConcurrentQueue<string>();

        static string Raw(string line, string key)
        {
            int at = line.IndexOf(Json(key));
            if (at < 0) return null;
            int colon = line.IndexOf(':', at);
            if (colon < 0) return null;
            int end = colon + 1;
            while (end < line.Length && line[end] != ',' && line[end] != '}') end++;
            return line.Substring(colon + 1, end - colon - 1).Trim();
        }

        static void Apply(string line)
        {
            if (!have0()) return;
            Guid context = Guid.Empty;
            string text = Raw(line, "set");
            double value;
            if (text != null && double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value)
                && !double.IsNaN(value))
            {
                endpoint.SetMasterVolumeLevelScalar((float)Math.Min(1.0, Math.Max(0.0, value)), ref context);
            }
            text = Raw(line, "mute");
            if (text == "true" || text == "false") endpoint.SetMute(text == "true", ref context);
        }

        static bool have0() { return endpoint != null; }

        static void Drain()
        {
            string line;
            while (commands.TryDequeue(out line))
            {
                try { Apply(line); } catch { Drop(); }
            }
        }

        static void WatchStdin()
        {
            try
            {
                var input = new System.IO.StreamReader(Console.OpenStandardInput(), System.Text.Encoding.UTF8);
                string line;
                while ((line = input.ReadLine()) != null)
                {
                    if (line.Length > 0 && line.Length < 512) commands.Enqueue(line);
                }
            }
            catch { }
            Environment.Exit(0);
        }

        public static void Run(int intervalMs, int heartbeatMs, int exitAfterSeconds, bool watchStdin)
        {
            if (watchStdin)
            {
                var watcher = new Thread(WatchStdin);
                watcher.IsBackground = true;
                watcher.Start();
            }
            var output = Console.Out;
            string last = null;
            DateTime lastWrite = DateTime.MinValue;
            DateTime started = DateTime.UtcNow;
            int sinceRefresh = 0;
            bool have = false;
            while (true)
            {
                string line;
                try
                {
                    // Il dispositivo predefinito si ricontrolla circa una volta al secondo.
                    sinceRefresh += intervalMs;
                    if (!have || sinceRefresh >= 1000)
                    {
                        have = Refresh();
                        sinceRefresh = 0;
                    }
                    float scalar = 0;
                    bool muted = false;
                    if (have && (endpoint.GetMasterVolumeLevelScalar(out scalar) != 0 || endpoint.GetMute(out muted) != 0))
                    {
                        Drop();
                        have = false;
                    }
                    if (have)
                    {
                        line = "{" + Field("scalar") + Math.Round(scalar, 4).ToString("0.####", CultureInfo.InvariantCulture)
                            + "," + Field("muted") + (muted ? "true" : "false")
                            + "," + Field("device") + Json(deviceId) + "}";
                    }
                    else
                    {
                        line = "{" + Field("scalar") + "null," + Field("muted") + "null," + Field("device") + "null,"
                            + Field("error") + Json("no_device") + "}";
                    }
                }
                catch (Exception ex)
                {
                    Drop();
                    Release(enumerator);
                    enumerator = null;
                    have = false;
                    line = "{" + Field("scalar") + "null," + Field("muted") + "null," + Field("device") + "null,"
                        + Field("error") + Json(ex.GetType().Name + ": " + ex.Message) + "}";
                }
                DateTime now = DateTime.UtcNow;
                if (line != last || (now - lastWrite).TotalMilliseconds >= heartbeatMs)
                {
                    output.WriteLine(line);
                    output.Flush();
                    last = line;
                    lastWrite = now;
                }
                if (exitAfterSeconds > 0 && (now - started).TotalSeconds >= exitAfterSeconds) return;
                // Dormire a pezzi da 10 ms: i comandi dal server partono subito.
                for (int slept = 0; slept < intervalMs; slept += 10)
                {
                    Drain();
                    Thread.Sleep(Math.Min(10, intervalMs - slept));
                }
            }
        }
    }
}
'@

Add-Type -TypeDefinition $source -Language CSharp
if ($IntervalMs -lt 20) { $IntervalMs = 20 }
[CamillaStudio.VolumeReader]::Run($IntervalMs, $HeartbeatMs, $ExitAfterSeconds, ($ExitAfterSeconds -le 0))
