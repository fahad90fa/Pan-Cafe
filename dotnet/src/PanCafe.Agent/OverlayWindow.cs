using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

namespace PanCafe.Agent;

/// <summary>Small always-on-top timer chip shown top-right during a session.</summary>
public class OverlayWindow : Window
{
    private readonly TextBlock _label = new()
    {
        Text = "TIME LEFT", FontSize = 9, Foreground = new SolidColorBrush(Color.FromRgb(0x8a, 0x8f, 0x9c)),
        FontFamily = new FontFamily("Segoe UI"),
    };
    private readonly TextBlock _time = new()
    {
        Text = "--:--", FontSize = 22, FontWeight = FontWeights.Bold, Foreground = Brushes.White,
        FontFamily = new FontFamily("Segoe UI"),
    };
    private readonly Border _chip;

    private int? _remaining;
    private int _elapsed;
    private bool _openTime;
    private DateTime _lastSync = DateTime.Now;

    public OverlayWindow()
    {
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.NoResize;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        ShowInTaskbar = false;
        Topmost = true;
        Width = 260;
        Height = 76;
        var area = SystemParameters.WorkArea;
        Left = area.Right - Width - 12;
        Top = area.Top + 12;

        var dot = new System.Windows.Shapes.Ellipse
        {
            Width = 9, Height = 9, Fill = new SolidColorBrush(Color.FromRgb(0x0c, 0xa3, 0x0c)),
            VerticalAlignment = VerticalAlignment.Center,
        };
        var info = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(12, 0, 0, 0) };
        info.Children.Add(_label);
        info.Children.Add(_time);
        var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(16, 0, 16, 0) };
        row.Children.Add(dot);
        row.Children.Add(info);

        _chip = new Border
        {
            CornerRadius = new CornerRadius(16),
            Background = new SolidColorBrush(Color.FromArgb(0xe0, 0x0a, 0x0c, 0x10)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(0x59, 0x22, 0xd3, 0xee)),
            BorderThickness = new Thickness(1),
            Margin = new Thickness(8),
            Child = row,
        };
        Content = _chip;

        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        timer.Tick += (_, _) => Render();
        timer.Start();
    }

    public void SetSession(AgentSessionView v)
    {
        _openTime = v.RemainingSeconds is null;
        _remaining = v.RemainingSeconds;
        _elapsed = 0;
        _lastSync = DateTime.Now;
        _label.Text = _openTime ? "SESSION TIME" : "TIME LEFT";
    }

    public void ApplyTick(TickPayload p)
    {
        _remaining = p.RemainingSeconds;
        _elapsed = p.ElapsedSeconds ?? _elapsed;
        _openTime = p.RemainingSeconds is null;
        _lastSync = DateTime.Now;
    }

    public void FlashWarning() =>
        _chip.BorderBrush = new SolidColorBrush(Color.FromRgb(0xfa, 0xb2, 0x19));

    private void Render()
    {
        var drift = (DateTime.Now - _lastSync).TotalSeconds;
        if (_openTime) { _time.Text = Fmt(_elapsed + drift); return; }
        if (_remaining is int rem)
        {
            var left = rem - drift;
            _time.Text = Fmt(left);
            if (left <= 300) FlashWarning();
        }
    }

    private static string Fmt(double totalSeconds)
    {
        var total = Math.Max(0, (int)totalSeconds);
        var h = total / 3600;
        var m = total % 3600 / 60;
        var s = total % 60;
        return h > 0 ? $"{h}:{m:D2}:{s:D2}" : $"{m:D2}:{s:D2}";
    }
}
