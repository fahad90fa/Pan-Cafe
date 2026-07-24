using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Windows;

namespace PanCafe.Agent;

/// <summary>Captures the primary screen to a downscaled JPEG data URL.</summary>
public static class ScreenCapture
{
    public static string CaptureDataUrl(int maxWidth)
    {
        try
        {
            var bounds = System.Windows.Forms.Screen.PrimaryScreen?.Bounds
                         ?? new System.Drawing.Rectangle(0, 0, 1920, 1080);
            using var full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(full))
                g.CopyFromScreen(bounds.X, bounds.Y, 0, 0, full.Size);

            var scale = Math.Min(1.0, (double)maxWidth / bounds.Width);
            var w = Math.Max(1, (int)(bounds.Width * scale));
            var h = Math.Max(1, (int)(bounds.Height * scale));
            using var thumb = new Bitmap(full, new System.Drawing.Size(w, h));

            using var ms = new MemoryStream();
            var enc = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
            var p = new EncoderParameters(1);
            p.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 55L);
            thumb.Save(ms, enc, p);
            return "data:image/jpeg;base64," + Convert.ToBase64String(ms.ToArray());
        }
        catch
        {
            return "";
        }
    }
}
