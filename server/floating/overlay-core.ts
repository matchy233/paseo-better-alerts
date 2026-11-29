export const OVERLAY_CORE_CSHARP = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;

namespace BetterAlerts
{
    public sealed class CardSpec
    {
        public string Key, Glyph, Badge, Title, Body, HostLabel;
        public string Surface, Border, Foreground, ForegroundMuted, Accent;
        public string Corner;
        public int DurationMs;
        public int MaxCards;
    }

    public interface ICardEvents
    {
        void Shown(string key);
        void Clicked(string key);
        void Closed(string key, string reason);
    }

    public static class Program
    {
        public static int Run()
        {
            Application app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            return new Helper(app).Run();
        }
    }

    internal sealed class Helper : ICardEvents
    {
        private readonly Application app;
        private readonly CardStack cards;
        private readonly Dictionary<string, IntPtr> targets = new Dictionary<string, IntPtr>();
        private readonly object outputLock = new object();
        private readonly JavaScriptSerializer outputJson = new JavaScriptSerializer();
        private readonly StreamWriter output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) {
            AutoFlush = true,
            NewLine = "\n"
        };

        public Helper(Application app)
        {
            this.app = app;
            cards = new CardStack(this);
        }

        public int Run()
        {
            new Thread(ReadCommands) { IsBackground = true }.Start();
            Send(new { type = "ready" });
            return app.Run();
        }

        private void ReadCommands()
        {
            JavaScriptSerializer inputJson = new JavaScriptSerializer();
            try
            {
                using (StreamReader input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)))
                {
                    string line;
                    while ((line = input.ReadLine()) != null)
                    {
                        Dictionary<string, object> command = inputJson.Deserialize<Dictionary<string, object>>(line);
                        switch ((string)command["type"])
                        {
                            case "capture":
                                string token = (string)command["token"];
                                ThreadPool.QueueUserWorkItem(_ => Capture(token));
                                break;
                            case "show":
                                app.Dispatcher.BeginInvoke(new Action(() => Show(command)));
                                break;
                            case "dismiss":
                                app.Dispatcher.BeginInvoke(new Action(() => cards.Dismiss((string)command["key"], "command")));
                                break;
                            case "shutdown":
                                return;
                        }
                    }
                }
            }
            finally
            {
                app.Dispatcher.BeginInvoke(new Action(() => {
                    cards.DismissAll("shutdown");
                    app.Shutdown();
                }));
            }
        }

        private void Send(object message)
        {
            lock (outputLock)
            {
                output.WriteLine(outputJson.Serialize(message));
            }
        }

        private void Capture(string token)
        {
            Stopwatch elapsed = Stopwatch.StartNew();
            IntPtr handle;
            do
            {
                handle = Native.Find(token);
                if (handle != IntPtr.Zero || elapsed.ElapsedMilliseconds >= 1000) break;
                Thread.Sleep(50);
            } while (true);
            string hwnd = handle == IntPtr.Zero ? null : handle.ToInt64().ToString(CultureInfo.InvariantCulture);
            Send(new { type = "captured", token = token, hwnd = hwnd });
        }

        private void Show(Dictionary<string, object> command)
        {
            string key = (string)command["key"];
            try
            {
                Dictionary<string, object> colors = (Dictionary<string, object>)command["colors"];
                CardSpec spec = new CardSpec {
                    Key = key,
                    Glyph = (string)command["glyph"],
                    Badge = (string)command["badge"],
                    Title = (string)command["title"],
                    Body = (string)command["body"],
                    HostLabel = (string)command["hostLabel"],
                    Surface = (string)colors["surface"],
                    Border = (string)colors["border"],
                    Foreground = (string)colors["foreground"],
                    ForegroundMuted = (string)colors["foregroundMuted"],
                    Accent = (string)colors["accent"],
                    Corner = (string)command["corner"],
                    DurationMs = (int)command["durationMs"],
                    MaxCards = (int)command["maxCards"]
                };
                targets.Add(key, new IntPtr(long.Parse((string)command["activate"], CultureInfo.InvariantCulture)));
                cards.Show(spec);
            }
            catch (Exception error)
            {
                targets.Remove(key);
                Send(new { type = "failed", key = key, message = error.Message });
            }
        }

        public void Shown(string key)
        {
            Send(new { type = "shown", key = key });
        }

        public void Clicked(string key)
        {
            IntPtr target;
            if (!targets.TryGetValue(key, out target)) return;
            targets.Remove(key);
            bool activated = Native.Activate(target);
            Send(new { type = "clicked", key = key, activated = activated });
            cards.Dismiss(key, "click");
        }

        public void Closed(string key, string reason)
        {
            targets.Remove(key);
            Send(new { type = "dismissed", key = key, reason = reason });
        }
    }

    internal static class Native
    {
        private const int Restore = 9;
        private const uint FlashTray = 0x2;

        private delegate bool EnumWindowsCallback(IntPtr hwnd, IntPtr data);

        [StructLayout(LayoutKind.Sequential)]
        private struct FlashInfo
        {
            public uint Size;
            public IntPtr Window;
            public uint Flags;
            public uint Count;
            public uint Timeout;
        }

        [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr data);
        [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int maxCount);
        [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int command);
        [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] private static extern bool FlashWindowEx(ref FlashInfo info);

        public static IntPtr Find(string token)
        {
            IntPtr match = IntPtr.Zero;
            StringBuilder title = new StringBuilder(32768);
            EnumWindows((hwnd, data) => {
                if (!IsWindowVisible(hwnd) || GetWindowText(hwnd, title, title.Capacity) == 0) return true;
                if (title.ToString().IndexOf(token, StringComparison.Ordinal) < 0) return true;
                match = hwnd;
                return false;
            }, IntPtr.Zero);
            return match;
        }

        public static bool Activate(IntPtr hwnd)
        {
            if (!IsWindow(hwnd)) return false;
            if (IsIconic(hwnd)) ShowWindow(hwnd, Restore);
            SetForegroundWindow(hwnd);
            if (GetForegroundWindow() == hwnd) return true;
            FlashInfo info = new FlashInfo {
                Size = (uint)Marshal.SizeOf(typeof(FlashInfo)), Window = hwnd, Flags = FlashTray, Count = 3
            };
            FlashWindowEx(ref info);
            return false;
        }
    }
}
`;

export const HELPER_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
try {
    Add-Type -Path (Join-Path $PSScriptRoot 'core.cs'), (Join-Path $PSScriptRoot 'view.cs') -ReferencedAssemblies PresentationFramework, PresentationCore, WindowsBase, System.Xaml, System.Web.Extensions
    exit [BetterAlerts.Program]::Run()
}
finally {
    foreach ($source in 'core.cs', 'view.cs', 'helper.ps1') {
        Remove-Item -LiteralPath (Join-Path $PSScriptRoot $source) -Force -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath $PSScriptRoot -Force -ErrorAction SilentlyContinue
}
`;
