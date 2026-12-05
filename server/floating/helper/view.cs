
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shell;
using System.Windows.Threading;
using Microsoft.Win32;

namespace BetterAlerts
{
    public sealed class CardStack
    {
        private const double CardWidth = 364;
        private const double ScreenMargin = 12;
        private const double Gap = 12;
        private const double LineHeight = 19;
        private const int EnterMs = 260;
        private const int ExitMs = 200;
        private const int MoveMs = 200;

        private readonly ICardEvents events;
        private readonly List<Card> cards = new List<Card>();
        private readonly List<Card> leaving = new List<Card>();

        public CardStack(ICardEvents events)
        {
            this.events = events;
        }

        public void Show(CardSpec spec)
        {
            Card card = new Card(spec.Key, spec.Corner == "top-right");
            card.Window = BuildWindow(spec, card);
            cards.Insert(0, card);
            try
            {
                Layout(card);
                card.Window.Show();
            }
            catch
            {
                cards.Remove(card);
                card.Window.Close();
                Layout(null);
                throw;
            }
            Animate(card.Window, Window.LeftProperty, card.OffScreen, card.X, EnterMs, new CubicEase { EasingMode = EasingMode.EaseOut }, null);
            StartTimer(card, spec.DurationMs);
            while (cards.Count > spec.MaxCards)
            {
                Leave(cards[cards.Count - 1], "evicted");
            }
        }

        public void Dismiss(string key, string reason)
        {
            Card card = Find(key);
            if (card != null)
            {
                Leave(card, reason);
            }
        }

        public void DismissAll(string reason)
        {
            foreach (Card card in leaving.ToArray())
            {
                Finish(card, card.Reason);
            }
            foreach (Card card in cards.ToArray())
            {
                cards.Remove(card);
                card.Timer.Stop();
                Finish(card, reason);
            }
        }

        private Card Find(string key)
        {
            foreach (Card card in cards)
            {
                if (card.Key == key)
                {
                    return card;
                }
            }
            return null;
        }

        private void Leave(Card card, string reason)
        {
            cards.Remove(card);
            card.Timer.Stop();
            card.Reason = reason;
            leaving.Add(card);
            card.Window.IsHitTestVisible = false;
            Layout(null);
            IEasingFunction ease = new CubicEase { EasingMode = EasingMode.EaseIn };
            Animate(card.Window, Window.LeftProperty, null, card.OffScreen, ExitMs, ease, delegate { Finish(card, reason); });
        }

        private void Finish(Card card, string reason)
        {
            if (card.Finished)
            {
                return;
            }
            card.Finished = true;
            leaving.Remove(card);
            card.Window.Close();
            events.Closed(card.Key, reason);
        }

        private void Layout(Card fresh)
        {
            Rect area = SystemParameters.WorkArea;
            double x = area.Right - ScreenMargin - CardWidth;
            double fromTop = 0;
            double fromBottom = 0;
            foreach (Card card in cards)
            {
                double height = card.Window.Height;
                double y;
                if (card.TopCorner)
                {
                    y = area.Top + ScreenMargin + fromTop;
                    fromTop += height + Gap;
                }
                else
                {
                    y = area.Bottom - ScreenMargin - fromBottom - height;
                    fromBottom += height + Gap;
                }
                card.X = x;
                card.OffScreen = area.Right;
                if (card == fresh)
                {
                    card.Window.Left = card.OffScreen;
                    card.Window.Top = y;
                }
                else
                {
                    Animate(card.Window, Window.TopProperty, null, y, MoveMs, new CubicEase { EasingMode = EasingMode.EaseInOut }, null);
                }
            }
        }

        private void StartTimer(Card card, int durationMs)
        {
            card.Remaining = TimeSpan.FromMilliseconds(durationMs);
            card.Timer.Tick += delegate { Leave(card, "timeout"); };
            Resume(card);
        }

        private static void Resume(Card card)
        {
            card.StartedAt = DateTime.UtcNow;
            card.Timer.Interval = card.Remaining;
            card.Timer.Start();
        }

        private static void Pause(Card card)
        {
            if (!card.Timer.IsEnabled)
            {
                return;
            }
            card.Timer.Stop();
            TimeSpan left = card.Remaining - (DateTime.UtcNow - card.StartedAt);
            card.Remaining = left < TimeSpan.Zero ? TimeSpan.Zero : left;
        }

        private static void Animate(Window window, DependencyProperty property, double? from, double to, int ms, IEasingFunction ease, EventHandler completed)
        {
            DoubleAnimation animation = new DoubleAnimation();
            animation.From = from;
            animation.To = to;
            animation.Duration = new Duration(TimeSpan.FromMilliseconds(ms));
            animation.EasingFunction = ease;
            if (completed != null)
            {
                animation.Completed += completed;
            }
            window.BeginAnimation(property, animation);
        }

        private Window BuildWindow(CardSpec spec, Card card)
        {
            Look look = Look.FromSystem();
            Window window = new Window();
            window.Title = "";
            window.WindowStyle = WindowStyle.SingleBorderWindow;
            window.ResizeMode = ResizeMode.NoResize;
            window.Background = look.Surface;
            window.ShowActivated = false;
            window.ShowInTaskbar = false;
            window.Topmost = true;
            window.Focusable = false;
            window.WindowStartupLocation = WindowStartupLocation.Manual;
            window.Language = ResolveLanguage();
            window.FontFamily = ResolveFontFamily(spec.FontFamily);
            WindowChrome.SetWindowChrome(window, new WindowChrome {
                CaptionHeight = 0,
                ResizeBorderThickness = new Thickness(0),
                GlassFrameThickness = new Thickness(-1),
                CornerRadius = new CornerRadius(0),
                UseAeroCaptionButtons = false
            });
            window.SourceInitialized += delegate { Native.Decorate(window, look.Dark); };
            window.ContentRendered += delegate { events.Shown(card.Key); };

            FrameworkElement root = BuildCard(spec, card, look);
            window.Content = root;
            window.Width = CardWidth;
            root.Measure(new Size(CardWidth, double.PositiveInfinity));
            window.Height = Math.Ceiling(root.DesiredSize.Height);
            return window;
        }

        private FrameworkElement BuildCard(CardSpec spec, Card card, Look look)
        {
            Brush accent = Paint(spec.Accent);

            StackPanel lines = new StackPanel();
            lines.Children.Add(BuildHeader(spec, card, look, accent));

            Grid content = new Grid();
            content.Margin = new Thickness(16, 10, 16, 16);
            content.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            content.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            lines.Children.Add(content);

            Border glyph = new Border();
            glyph.Width = 32;
            glyph.Height = 32;
            glyph.CornerRadius = new CornerRadius(16);
            glyph.Background = accent;
            glyph.VerticalAlignment = VerticalAlignment.Top;
            glyph.Margin = new Thickness(0, 4, 12, 0);
            TextBlock glyphText = Text(spec.Glyph, 15, FontWeights.Bold, look.Surface);
            glyphText.HorizontalAlignment = HorizontalAlignment.Center;
            glyphText.VerticalAlignment = VerticalAlignment.Center;
            glyph.Child = glyphText;
            content.Children.Add(glyph);

            StackPanel message = new StackPanel();
            Grid.SetColumn(message, 1);
            content.Children.Add(message);

            message.Children.Add(Line(spec.Title, look.Primary));

            TextBlock status = Line("", look.Secondary);
            status.Inlines.Add(new System.Windows.Documents.Run(spec.Badge) { Foreground = accent, FontWeight = FontWeights.SemiBold });
            if (!string.IsNullOrEmpty(spec.HostLabel))
            {
                status.Inlines.Add(new System.Windows.Documents.Run(" · " + spec.HostLabel));
            }
            message.Children.Add(status);

            if (!string.IsNullOrEmpty(spec.Body))
            {
                TextBlock body = Line(spec.Body, look.Secondary);
                body.TextWrapping = TextWrapping.Wrap;
                body.MaxHeight = 2 * LineHeight;
                message.Children.Add(body);
            }

            Border ring = new Border();
            ring.CornerRadius = new CornerRadius(look.Radius);
            ring.BorderThickness = new Thickness(2);
            ring.BorderBrush = Brushes.Transparent;
            ring.IsHitTestVisible = false;

            Grid root = new Grid();
            root.Background = Brushes.Transparent;
            root.Cursor = Cursors.Hand;
            root.Children.Add(lines);
            root.Children.Add(ring);
            root.MouseEnter += delegate { root.Background = look.HoverFill; ring.BorderBrush = accent; Pause(card); };
            root.MouseLeave += delegate { root.Background = Brushes.Transparent; ring.BorderBrush = Brushes.Transparent; Resume(card); };
            root.MouseLeftButtonUp += delegate(object sender, MouseButtonEventArgs e)
            {
                e.Handled = true;
                events.Clicked(card.Key);
            };
            return root;
        }

        private FrameworkElement BuildHeader(CardSpec spec, Card card, Look look, Brush accent)
        {
            Grid header = new Grid();
            header.Margin = new Thickness(16, 6, 8, 0);
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            FrameworkElement icon = BuildIcon(spec, accent, look);
            icon.VerticalAlignment = VerticalAlignment.Center;
            icon.Margin = new Thickness(0, 0, 8, 0);
            header.Children.Add(icon);

            TextBlock app = Text("Paseo", 12, FontWeights.Normal, look.Primary);
            app.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(app, 1);
            header.Children.Add(app);

            Border close = BuildClose(look, card);
            Grid.SetColumn(close, 2);
            header.Children.Add(close);
            return header;
        }

        private static FrameworkElement BuildIcon(CardSpec spec, Brush accent, Look look)
        {
            ImageSource owner = Native.WindowIcon(spec.Owner);
            if (owner != null)
            {
                Image image = new Image();
                image.Source = owner;
                image.Width = 16;
                image.Height = 16;
                RenderOptions.SetBitmapScalingMode(image, BitmapScalingMode.HighQuality);
                return image;
            }
            Border glyph = new Border();
            glyph.Width = 16;
            glyph.Height = 16;
            glyph.CornerRadius = new CornerRadius(4);
            glyph.Background = accent;
            TextBlock mark = Text(spec.Glyph, 10, FontWeights.Bold, look.Surface);
            mark.HorizontalAlignment = HorizontalAlignment.Center;
            mark.VerticalAlignment = VerticalAlignment.Center;
            glyph.Child = mark;
            return glyph;
        }

        private Border BuildClose(Look look, Card card)
        {
            Border close = new Border();
            close.Width = 32;
            close.Height = 32;
            close.CornerRadius = new CornerRadius(4);
            close.Background = Brushes.Transparent;
            close.Cursor = Cursors.Arrow;
            TextBlock mark = Text("", 10, FontWeights.Normal, look.Secondary);
            mark.FontFamily = new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets");
            mark.HorizontalAlignment = HorizontalAlignment.Center;
            mark.VerticalAlignment = VerticalAlignment.Center;
            close.Child = mark;
            close.MouseEnter += delegate { mark.Foreground = look.Primary; close.Background = look.HoverFill; };
            close.MouseLeave += delegate { mark.Foreground = look.Secondary; close.Background = Brushes.Transparent; };
            close.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs e) { e.Handled = true; };
            close.MouseLeftButtonUp += delegate(object sender, MouseButtonEventArgs e)
            {
                e.Handled = true;
                Dismiss(card.Key, "close");
            };
            return close;
        }

        private static TextBlock Line(string value, Brush brush)
        {
            TextBlock text = Text(value, 14, FontWeights.Normal, brush);
            text.LineStackingStrategy = LineStackingStrategy.BlockLineHeight;
            text.LineHeight = LineHeight;
            return text;
        }

        private static TextBlock Text(string value, double size, FontWeight weight, Brush brush)
        {
            TextBlock text = new TextBlock();
            text.Text = value;
            text.FontSize = size;
            text.FontWeight = weight;
            text.Foreground = brush;
            text.TextTrimming = TextTrimming.CharacterEllipsis;
            return text;
        }

        private static Brush Paint(string argb)
        {
            SolidColorBrush brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(argb));
            brush.Freeze();
            return brush;
        }

        private static FontFamily ResolveFontFamily(string custom)
        {
            FontFamily fallback = new FontFamily("Segoe UI Variable Text, " + SystemFonts.MessageFontFamily.Source);
            if (string.IsNullOrWhiteSpace(custom))
            {
                return fallback;
            }
            try
            {
                return new FontFamily(custom + ", " + fallback.Source);
            }
            catch
            {
                return fallback;
            }
        }

        private static bool IsPrimarySubtag(string tag, string subtag)
        {
            return tag.Equals(subtag, StringComparison.OrdinalIgnoreCase)
                || (tag.Length > subtag.Length
                    && tag.StartsWith(subtag, StringComparison.OrdinalIgnoreCase)
                    && tag[subtag.Length] == '-');
        }

        private static bool IsCjkLanguage(string tag)
        {
            if (string.IsNullOrEmpty(tag)) return false;
            return IsPrimarySubtag(tag, "zh")
                || IsPrimarySubtag(tag, "ja")
                || IsPrimarySubtag(tag, "ko");
        }

        private static XmlLanguage ResolveLanguage()
        {
            string ui = CultureInfo.CurrentUICulture.IetfLanguageTag;
            if (!IsCjkLanguage(ui))
            {
                try
                {
                    using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Control Panel\International\User Profile"))
                    {
                        string[] languages = key == null ? null : key.GetValue("Languages") as string[];
                        if (languages != null)
                        {
                            foreach (string tag in languages)
                            {
                                if (!string.IsNullOrEmpty(tag) && IsCjkLanguage(tag))
                                {
                                    return XmlLanguage.GetLanguage(tag);
                                }
                            }
                        }
                    }
                }
                catch
                {
                }
            }
            return XmlLanguage.GetLanguage(ui);
        }

        private sealed class Card
        {
            public readonly string Key;
            public readonly bool TopCorner;
            public readonly DispatcherTimer Timer = new DispatcherTimer();
            public Window Window;
            public double X;
            public double OffScreen;
            public TimeSpan Remaining;
            public DateTime StartedAt;
            public string Reason;
            public bool Finished;

            public Card(string key, bool topCorner)
            {
                Key = key;
                TopCorner = topCorner;
            }
        }

        private sealed class Look
        {
            public bool Dark;
            public double Radius;
            public Brush Surface;
            public Brush Primary;
            public Brush Secondary;
            public Brush HoverFill;

            public static Look FromSystem()
            {
                bool dark = ReadDword(Registry.CurrentUser, @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "SystemUsesLightTheme", 1) == 0;
                int build = WindowsBuild();
                return new Look {
                    Dark = dark,
                    Radius = build >= 22000 ? 8 : 0,
                    Surface = Paint(dark ? "#FF2C2C2C" : "#FFF7F7F7"),
                    Primary = Paint(dark ? "#FFFFFFFF" : "#E4000000"),
                    Secondary = Paint(dark ? "#C5FFFFFF" : "#9E000000"),
                    HoverFill = Paint(dark ? "#17FFFFFF" : "#0F000000")
                };
            }

            private static int ReadDword(RegistryKey root, string path, string name, int fallback)
            {
                try
                {
                    using (RegistryKey key = root.OpenSubKey(path))
                    {
                        object value = key == null ? null : key.GetValue(name);
                        return value is int ? (int)value : fallback;
                    }
                }
                catch
                {
                    return fallback;
                }
            }

            private static int WindowsBuild()
            {
                try
                {
                    using (RegistryKey key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion"))
                    {
                        int build;
                        string value = key == null ? null : key.GetValue("CurrentBuildNumber") as string;
                        return int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out build) ? build : 0;
                    }
                }
                catch
                {
                    return 0;
                }
            }
        }

        private static class Native
        {
            private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
            private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
            private const int DWMWCP_ROUND = 2;
            private const uint WM_GETICON = 0x007F;
            private const uint SMTO_ABORTIFHUNG = 0x0002;
            private const int ICON_BIG = 1;
            private const int ICON_SMALL2 = 2;
            private const int GCLP_HICON = -14;
            private const int GCLP_HICONSM = -34;
            private const int GWL_STYLE = -16;
            private const int GWL_EXSTYLE = -20;
            private const int WS_SYSMENU = 0x00080000;
            private const int WS_EX_TOPMOST = 0x00000008;
            private const int WS_EX_TOOLWINDOW = 0x00000080;
            private const int WS_EX_NOACTIVATE = 0x08000000;

            [DllImport("user32.dll", SetLastError = true)]
            private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

            [DllImport("user32.dll", SetLastError = true)]
            private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

            [DllImport("dwmapi.dll")]
            private static extern int DwmSetWindowAttribute(IntPtr hWnd, int attribute, ref int value, int size);

            [DllImport("user32.dll", CharSet = CharSet.Unicode)]
            private static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);

            [DllImport("user32.dll", EntryPoint = "GetClassLongPtrW")]
            private static extern IntPtr GetClassLongPtr64(IntPtr hWnd, int index);

            [DllImport("user32.dll", EntryPoint = "GetClassLongW")]
            private static extern uint GetClassLong32(IntPtr hWnd, int index);

            public static void Decorate(Window window, bool dark)
            {
                IntPtr hwnd = new WindowInteropHelper(window).Handle;
                SetWindowLong(hwnd, GWL_STYLE, GetWindowLong(hwnd, GWL_STYLE) & ~WS_SYSMENU);
                int style = GetWindowLong(hwnd, GWL_EXSTYLE);
                SetWindowLong(hwnd, GWL_EXSTYLE, style | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST);
                SetAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, dark ? 1 : 0);
                SetAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND);
            }

            public static ImageSource WindowIcon(IntPtr hwnd)
            {
                if (hwnd == IntPtr.Zero)
                {
                    return null;
                }
                IntPtr icon = MessageIcon(hwnd, ICON_BIG);
                if (icon == IntPtr.Zero) icon = MessageIcon(hwnd, ICON_SMALL2);
                if (icon == IntPtr.Zero) icon = ClassIcon(hwnd, GCLP_HICON);
                if (icon == IntPtr.Zero) icon = ClassIcon(hwnd, GCLP_HICONSM);
                if (icon == IntPtr.Zero)
                {
                    return null;
                }
                try
                {
                    BitmapSource bitmap = Imaging.CreateBitmapSourceFromHIcon(icon, Int32Rect.Empty, BitmapSizeOptions.FromEmptyOptions());
                    bitmap.Freeze();
                    return bitmap;
                }
                catch
                {
                    return null;
                }
            }

            private static void SetAttribute(IntPtr hwnd, int attribute, int value)
            {
                DwmSetWindowAttribute(hwnd, attribute, ref value, sizeof(int));
            }

            private static IntPtr MessageIcon(IntPtr hwnd, int kind)
            {
                IntPtr icon;
                SendMessageTimeout(hwnd, WM_GETICON, new IntPtr(kind), IntPtr.Zero, SMTO_ABORTIFHUNG, 200, out icon);
                return icon;
            }

            private static IntPtr ClassIcon(IntPtr hwnd, int index)
            {
                return IntPtr.Size == 8 ? GetClassLongPtr64(hwnd, index) : new IntPtr(GetClassLong32(hwnd, index));
            }
        }
    }
}
