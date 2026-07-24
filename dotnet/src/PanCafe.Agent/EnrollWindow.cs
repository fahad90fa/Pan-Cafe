using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace PanCafe.Agent;

/// <summary>First-run setup: server URL + one-time enrollment token.</summary>
public class EnrollWindow : Window
{
    private readonly TextBox _url = Input("http://192.168.1.10:4000");
    private readonly TextBox _token = Input("Paste token here");
    private readonly Button _go = new() { Content = "Connect & lock this PC", Height = 44, Margin = new Thickness(0, 22, 0, 0) };
    private readonly TextBlock _err = new()
    {
        Foreground = new SolidColorBrush(Color.FromRgb(0xff, 0x8f, 0x8f)), FontSize = 12,
        Margin = new Thickness(0, 12, 0, 0), TextWrapping = TextWrapping.Wrap, MinHeight = 16,
    };

    /// <summary>Raised with (serverUrl, token) when the user clicks connect.</summary>
    public event Func<string, string, Task<string?>>? OnSubmit;

    public EnrollWindow()
    {
        Title = "PanCafe Agent — Setup";
        Width = 460; Height = 460;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        ResizeMode = ResizeMode.NoResize;
        Background = new SolidColorBrush(Color.FromRgb(0x0a, 0x0c, 0x10));

        var panel = new StackPanel { Margin = new Thickness(30), VerticalAlignment = VerticalAlignment.Center };
        panel.Children.Add(new TextBlock
        {
            Text = "Connect this PC", FontSize = 20, FontWeight = FontWeights.Bold, Foreground = Brushes.White,
            FontFamily = new FontFamily("Segoe UI"), HorizontalAlignment = HorizontalAlignment.Center,
        });
        panel.Children.Add(new TextBlock
        {
            Text = "Enter the server address and the one-time enrollment token from the dashboard.",
            FontSize = 12, Foreground = new SolidColorBrush(Color.FromRgb(0x8a, 0x8f, 0x9c)),
            TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center,
            Margin = new Thickness(0, 6, 0, 20), FontFamily = new FontFamily("Segoe UI"),
        });
        panel.Children.Add(Label("Server URL"));
        panel.Children.Add(_url);
        panel.Children.Add(Label("Enrollment token"));
        panel.Children.Add(_token);

        _go.Background = new SolidColorBrush(Color.FromArgb(0x26, 0x22, 0xd3, 0xee));
        _go.Foreground = new SolidColorBrush(Color.FromRgb(0x22, 0xd3, 0xee));
        _go.BorderBrush = new SolidColorBrush(Color.FromArgb(0x66, 0x22, 0xd3, 0xee));
        _go.FontWeight = FontWeights.SemiBold;
        _go.Click += async (_, _) => await SubmitAsync();
        panel.Children.Add(_go);
        panel.Children.Add(_err);

        Content = panel;
    }

    private async Task SubmitAsync()
    {
        _err.Text = "";
        var url = _url.Text.Trim();
        var token = _token.Text.Trim();
        if (url.Length == 0 || token.Length == 0) { _err.Text = "Both fields are required."; return; }
        _go.IsEnabled = false; _go.Content = "Connecting…";
        var error = OnSubmit is null ? "Not wired" : await OnSubmit(url, token);
        if (error != null)
        {
            _err.Text = error;
            _go.IsEnabled = true; _go.Content = "Connect & lock this PC";
        }
    }

    private static TextBlock Label(string t) => new()
    {
        Text = t, FontSize = 11, FontWeight = FontWeights.SemiBold,
        Foreground = new SolidColorBrush(Color.FromRgb(0xc3, 0xc7, 0xd1)),
        Margin = new Thickness(0, 14, 0, 6), FontFamily = new FontFamily("Segoe UI"),
    };

    private static TextBox Input(string placeholder) => new()
    {
        Height = 42, FontSize = 14, Padding = new Thickness(10, 8, 10, 8),
        Background = new SolidColorBrush(Color.FromRgb(0x18, 0x1c, 0x26)),
        Foreground = Brushes.White, BorderBrush = new SolidColorBrush(Color.FromRgb(0x23, 0x28, 0x37)),
        FontFamily = new FontFamily("Segoe UI"), Tag = placeholder,
    };
}
