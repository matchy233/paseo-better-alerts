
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
using System.Windows.Media.Effects;
using System.Windows.Threading;
using Microsoft.Win32;

namespace BetterAlerts
{
    public sealed class CardStack
    {
        private const double CardWidth = 360;
        private const double ShadowPad = 14;
        private const double ScreenMargin = 16;
        private const double Gap = 10;
        private const double SlideOffset = 28;
        private const double Radius = 10;
        private const int EnterMs = 180;
        private const int ExitMs = 150;
        private const int MoveMs = 180;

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
            Animate(card.Window, UIElement.OpacityProperty, 0, 1, EnterMs, new CubicEase { EasingMode = EasingMode.EaseOut }, null);
            Animate(card.Window, Window.LeftProperty, card.X + SlideOffset, card.X, EnterMs, new CubicEase { EasingMode = EasingMode.EaseOut }, null);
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
            Animate(card.Window, UIElement.OpacityProperty, null, 0, ExitMs, ease, null);
            Animate(card.Window, Window.LeftProperty, null, card.X + SlideOffset, ExitMs, ease, delegate { Finish(card, reason); });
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
            double x = area.Right - ScreenMargin - CardWidth - ShadowPad;
            double fromTop = 0;
            double fromBottom = 0;
            foreach (Card card in cards)
            {
                double visual = card.Window.Height - 2 * ShadowPad;
                double y;
                if (card.TopCorner)
                {
                    y = area.Top + ScreenMargin + fromTop - ShadowPad;
                    fromTop += visual + Gap;
                }
                else
                {
                    y = area.Bottom - ScreenMargin - fromBottom - visual - ShadowPad;
                    fromBottom += visual + Gap;
                }
                card.X = x;
                if (card == fresh)
                {
                    card.Window.Left = x + SlideOffset;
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
            Window window = new Window();
            window.Title = "";
            window.WindowStyle = WindowStyle.None;
            window.AllowsTransparency = true;
            window.Background = Brushes.Transparent;
            window.ResizeMode = ResizeMode.NoResize;
            window.ShowActivated = false;
            window.ShowInTaskbar = false;
            window.Topmost = true;
            window.Focusable = false;
            window.WindowStartupLocation = WindowStartupLocation.Manual;
            window.Opacity = 0;
            window.Language = ResolveLanguage();
            window.FontFamily = ResolveFontFamily(spec.FontFamily);
            TextOptions.SetTextFormattingMode(window, TextFormattingMode.Display);
            window.SourceInitialized += delegate { Native.MakeNoActivate(window); };
            window.ContentRendered += delegate { events.Shown(card.Key); };

            FrameworkElement root = BuildCard(spec, card);
            window.Content = root;
            window.Width = CardWidth + 2 * ShadowPad;
            root.Measure(new Size(window.Width, double.PositiveInfinity));
            window.Height = Math.Ceiling(root.DesiredSize.Height);
            return window;
        }

        private FrameworkElement BuildCard(CardSpec spec, Card card)
        {
            Brush surface = Paint(spec.Surface);
            Brush border = Paint(spec.Border);
            Brush foreground = Paint(spec.Foreground);
            Brush muted = Paint(spec.ForegroundMuted);
            Brush accent = Paint(spec.Accent);

            Border shadow = new Border();
            shadow.CornerRadius = new CornerRadius(Radius);
            shadow.Background = surface;
            DropShadowEffect effect = new DropShadowEffect();
            effect.Color = Colors.Black;
            effect.BlurRadius = 16;
            effect.ShadowDepth = 3;
            effect.Direction = 270;
            effect.Opacity = 0.3;
            shadow.Effect = effect;

            Border face = new Border();
            face.CornerRadius = new CornerRadius(Radius);
            face.Background = surface;
            face.BorderBrush = border;
            face.BorderThickness = new Thickness(1);
            face.Cursor = Cursors.Hand;

            Grid frame = new Grid();
            frame.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(4) });
            frame.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            Border stripe = new Border();
            stripe.Background = accent;
            stripe.CornerRadius = new CornerRadius(Radius - 1, 0, 0, Radius - 1);
            frame.Children.Add(stripe);

            Grid content = new Grid();
            content.Margin = new Thickness(12, 12, 8, 13);
            content.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            content.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            content.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            Grid.SetColumn(content, 1);
            frame.Children.Add(content);

            Border glyph = new Border();
            glyph.Width = 28;
            glyph.Height = 28;
            glyph.CornerRadius = new CornerRadius(14);
            glyph.Background = accent;
            glyph.VerticalAlignment = VerticalAlignment.Top;
            glyph.Margin = new Thickness(0, 1, 12, 0);
            TextBlock glyphText = Text(spec.Glyph, 14, FontWeights.Bold, surface);
            glyphText.HorizontalAlignment = HorizontalAlignment.Center;
            glyphText.VerticalAlignment = VerticalAlignment.Center;
            glyph.Child = glyphText;
            content.Children.Add(glyph);

            StackPanel lines = new StackPanel();
            Grid.SetColumn(lines, 1);
            content.Children.Add(lines);

            Grid header = new Grid();
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            TextBlock badge = Text(spec.Badge, 11, FontWeights.SemiBold, accent);
            header.Children.Add(badge);
            TextBlock host = Text(spec.HostLabel, 11, FontWeights.Normal, muted);
            host.Margin = new Thickness(8, 0, 0, 0);
            Grid.SetColumn(host, 1);
            header.Children.Add(host);
            lines.Children.Add(header);

            TextBlock title = Text(spec.Title, 14, FontWeights.SemiBold, foreground);
            title.Margin = new Thickness(0, 3, 0, 0);
            lines.Children.Add(title);

            if (!string.IsNullOrEmpty(spec.Body))
            {
                TextBlock body = Text(spec.Body, 12.5, FontWeights.Normal, muted);
                body.TextWrapping = TextWrapping.Wrap;
                body.LineStackingStrategy = LineStackingStrategy.BlockLineHeight;
                body.LineHeight = 17;
                body.MaxHeight = 34;
                body.Margin = new Thickness(0, 3, 0, 0);
                lines.Children.Add(body);
            }

            Border close = BuildClose(muted, foreground, card);
            Grid.SetColumn(close, 2);
            content.Children.Add(close);

            face.Child = frame;
            face.MouseEnter += delegate { face.BorderBrush = accent; Pause(card); };
            face.MouseLeave += delegate { face.BorderBrush = border; Resume(card); };
            face.MouseLeftButtonUp += delegate(object sender, MouseButtonEventArgs e)
            {
                e.Handled = true;
                events.Clicked(card.Key);
            };

            Grid root = new Grid();
            root.Margin = new Thickness(ShadowPad);
            root.Children.Add(shadow);
            root.Children.Add(face);
            return root;
        }

        private Border BuildClose(Brush idle, Brush hover, Card card)
        {
            Border close = new Border();
            close.Width = 24;
            close.Height = 24;
            close.CornerRadius = new CornerRadius(6);
            close.Background = Brushes.Transparent;
            close.VerticalAlignment = VerticalAlignment.Top;
            close.Margin = new Thickness(8, -4, 0, 0);
            close.Cursor = Cursors.Arrow;
            TextBlock mark = Text("", 10, FontWeights.Normal, idle);
            mark.FontFamily = new FontFamily("Segoe MDL2 Assets");
            mark.HorizontalAlignment = HorizontalAlignment.Center;
            mark.VerticalAlignment = VerticalAlignment.Center;
            close.Child = mark;
            SolidColorBrush hoverFill = new SolidColorBrush(Color.FromArgb(0x26, 0x80, 0x80, 0x80));
            close.MouseEnter += delegate { mark.Foreground = hover; close.Background = hoverFill; };
            close.MouseLeave += delegate { mark.Foreground = idle; close.Background = Brushes.Transparent; };
            close.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs e) { e.Handled = true; };
            close.MouseLeftButtonUp += delegate(object sender, MouseButtonEventArgs e)
            {
                e.Handled = true;
                Dismiss(card.Key, "close");
            };
            return close;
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
            FontFamily fallback = SystemFonts.MessageFontFamily;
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

        private static class Native
        {
            private const int GWL_EXSTYLE = -20;
            private const int WS_EX_TOPMOST = 0x00000008;
            private const int WS_EX_TOOLWINDOW = 0x00000080;
            private const int WS_EX_NOACTIVATE = 0x08000000;

            [DllImport("user32.dll", SetLastError = true)]
            private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

            [DllImport("user32.dll", SetLastError = true)]
            private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

            public static void MakeNoActivate(Window window)
            {
                IntPtr hwnd = new WindowInteropHelper(window).Handle;
                int style = GetWindowLong(hwnd, GWL_EXSTYLE);
                SetWindowLong(hwnd, GWL_EXSTYLE, style | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST);
            }
        }
    }
}
