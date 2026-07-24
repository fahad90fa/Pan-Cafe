using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;

namespace PanCafe.Agent;

/// <summary>Fullscreen kiosk lock screen shown whenever no session is running.</summary>
public class LockWindow : Window
{
    private readonly TextBlock _cafe = Text(34, FontWeights.Bold, Brushes.Cyan);
    private readonly TextBlock _pc = Text(13, FontWeights.SemiBold, new SolidColorBrush(Color.FromRgb(0x8a, 0x8f, 0x9c)));
    private readonly TextBlock _clock = Text(60, FontWeights.Bold, Brushes.White);
    private readonly TextBlock _date = Text(14, FontWeights.Normal, new SolidColorBrush(Color.FromRgb(0x8a, 0x8f, 0x9c)));
    private readonly TextBlock _status = Text(12, FontWeights.SemiBold, new SolidColorBrush(Color.FromRgb(0xd0, 0x3b, 0x3b)));
    private readonly Border _msgBox;
    private readonly TextBlock _msg = Text(15, FontWeights.Normal, Brushes.White);
    public bool AllowClose { get; set; }

    public LockWindow()
    {
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.NoResize;
        WindowState = WindowState.Maximized;
        Topmost = true;
        ShowInTaskbar = false;
        Background = new SolidColorBrush(Color.FromRgb(0x0a, 0x0c, 0x10));
        Cursor = Cursors.Arrow;

        _cafe.HorizontalAlignment = HorizontalAlignment.Center;
        _pc.HorizontalAlignment = HorizontalAlignment.Center;
        _clock.HorizontalAlignment = HorizontalAlignment.Center;
        _date.HorizontalAlignment = HorizontalAlignment.Center;
        _pc.Margin = new Thickness(0, 6, 0, 0);
        _clock.Margin = new Thickness(0, 40, 0, 0);

        var cta = new Border
        {
            Background = new SolidColorBrush(Color.FromArgb(0xbf, 0x12, 0x15, 0x1c)),
            BorderBrush = new SolidColorBrush(Color.FromRgb(0x23, 0x28, 0x37)),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(16),
            Padding = new Thickness(30, 14, 30, 14),
            Margin = new Thickness(0, 30, 0, 0),
            HorizontalAlignment = HorizontalAlignment.Center,
            Child = Text(17, FontWeights.Normal, new SolidColorBrush(Color.FromRgb(0xc3, 0xc7, 0xd1)),
                "Ask the cashier to start your session"),
        };

        var center = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        center.Children.Add(_cafe);
        center.Children.Add(_pc);
        center.Children.Add(cta);
        center.Children.Add(_clock);
        center.Children.Add(_date);

        _msgBox = new Border
        {
            Background = new SolidColorBrush(Color.FromArgb(0x30, 0x22, 0xd3, 0xee)),
            BorderBrush = new SolidColorBrush(Color.FromRgb(0x22, 0xd3, 0xee)),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(14),
            Padding = new Thickness(22, 14, 22, 14),
            Margin = new Thickness(0, 26, 0, 0),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Top,
            Visibility = Visibility.Collapsed,
            MaxWidth = 640,
            Child = _msg,
        };
        _status.HorizontalAlignment = HorizontalAlignment.Center;
        _status.VerticalAlignment = VerticalAlignment.Bottom;
        _status.Margin = new Thickness(0, 0, 0, 22);

        var root = new Grid();
        root.Children.Add(center);
        root.Children.Add(_msgBox);
        root.Children.Add(_status);
        Content = root;

        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        timer.Tick += (_, _) => UpdateClock();
        timer.Start();
        UpdateClock();

        // Swallow escape-hatch keys. OS-level Ctrl+Alt+Del needs group policy (see setup).
        PreviewKeyDown += BlockKeys;
    }

    private static TextBlock Text(double size, FontWeight weight, Brush brush, string text = "")
        => new()
        {
            Text = text, FontSize = size, FontWeight = weight, Foreground = brush,
            FontFamily = new FontFamily("Segoe UI"), TextAlignment = TextAlignment.Center,
        };

    private void UpdateClock()
    {
        _clock.Text = DateTime.Now.ToString("HH:mm");
        _date.Text = DateTime.Now.ToString("dddd, d MMMM yyyy");
    }

    public void SetState(string cafeName, string computerName, bool connected)
    {
        _cafe.Text = cafeName;
        _pc.Text = computerName.ToUpperInvariant();
        _status.Text = connected ? "CONNECTED" : "OFFLINE — WAITING FOR SERVER";
        _status.Foreground = connected
            ? new SolidColorBrush(Color.FromRgb(0x0c, 0xa3, 0x0c))
            : new SolidColorBrush(Color.FromRgb(0xd0, 0x3b, 0x3b));
    }

    public void ShowMessage(string text)
    {
        _msg.Text = text;
        _msgBox.Visibility = Visibility.Visible;
        var t = new DispatcherTimer { Interval = TimeSpan.FromSeconds(12) };
        t.Tick += (_, _) => { _msgBox.Visibility = Visibility.Collapsed; t.Stop(); };
        t.Start();
    }

    private void BlockKeys(object sender, KeyEventArgs e)
    {
        // Block Alt+F4, F11, browser-ish shortcuts. Windows key is handled at OS level.
        if ((e.Key == Key.System && (e.SystemKey == Key.F4 || e.SystemKey == Key.Tab))
            || e.Key is Key.F11 or Key.LWin or Key.RWin or Key.Apps)
        {
            e.Handled = true;
        }
    }

    protected override void OnClosing(System.ComponentModel.CancelEventArgs e)
    {
        if (!AllowClose) e.Cancel = true;
        base.OnClosing(e);
    }
}
