// The desktop: a borderless window filling the work area, under every app window (the apps are owned by
// it, and an owned window stays above its owner). It paints a wallpaper and a column of app icons, as
// the Windows desktop does: click selects, double-click or Enter opens, the arrow keys move the selection.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Reflection;
using System.Windows.Forms;

namespace Portfolio.Desktop;

sealed class DesktopForm : Form
{
    const int CellWidth = 96, CellHeight = 108, IconSize = 64, Margin0 = 10;
    readonly IReadOnlyList<DesktopApp> apps;
    readonly Bitmap[] icons;
    readonly Dictionary<DesktopApp, Form> open = new();
    Bitmap wallpaper;
    int selected = -1, hover = -1, launches;

    public DesktopForm(IReadOnlyList<DesktopApp> apps)
    {
        this.apps = apps;
        Text = "Desktop";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        Bounds = Screen.PrimaryScreen.WorkingArea;
        DoubleBuffered = true;
        KeyPreview = true;
        BackColor = Color.FromArgb(12, 44, 96);
        icons = new Bitmap[apps.Count];
        var assembly = Assembly.GetExecutingAssembly();
        for (int i = 0; i < apps.Count; i++)
        {
            using var stream = assembly.GetManifestResourceStream($"icons.{apps[i].Id}.png");
            if (stream == null) throw new InvalidOperationException($"The icon for '{apps[i].Id}' is not embedded (assets/icons/{apps[i].Id}.png)");
            icons[i] = new Bitmap(stream);
        }
    }

    Rectangle Cell(int index) => new(Margin0, Margin0 + index * CellHeight, CellWidth, CellHeight - 6);

    int HitTest(Point p)
    {
        for (int i = 0; i < apps.Count; i++) if (Cell(i).Contains(p)) return i;
        return -1;
    }

    public void Launch(DesktopApp app)
    {
        if (open.TryGetValue(app, out var existing) && !existing.IsDisposed)
        {
            if (existing.WindowState == FormWindowState.Minimized) existing.WindowState = FormWindowState.Normal;
            existing.Activate();
            return;
        }
        Form form;
        try { form = app.Create(); }
        catch (Exception e) { Console.WriteLine($"Portfolio: {app.Name} could not start: {e}"); return; }
        form.Owner = this;
        form.StartPosition = FormStartPosition.Manual;
        // Cascade from the centre, kept on the work area (right of the icons when there is room).
        var area = Bounds;
        int step = 36 * (launches++ % 5);
        form.Size = new Size(Math.Min(form.Width, area.Width), Math.Min(form.Height, area.Height));
        int x = (area.Width - form.Width) / 2 - 72 + step, y = (area.Height - form.Height) / 2 - 72 + step;
        x = Math.Clamp(Math.Max(x, CellWidth + 40), 0, area.Width - form.Width);
        y = Math.Clamp(y, 0, area.Height - form.Height);
        form.Location = new Point(area.Left + x, area.Top + y);
        open[app] = form;
        form.FormClosed += (_, _) => open.Remove(app);
        form.Show();
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        int hit = HitTest(e.Location);
        if (hit != selected) { InvalidateCell(selected); selected = hit; InvalidateCell(selected); }
    }

    protected override void OnMouseDoubleClick(MouseEventArgs e)
    {
        base.OnMouseDoubleClick(e);
        int hit = HitTest(e.Location);
        if (hit >= 0 && e.Button == MouseButtons.Left) Launch(apps[hit]);
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        int hit = HitTest(e.Location);
        if (hit != hover) { InvalidateCell(hover); hover = hit; InvalidateCell(hover); }
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        base.OnMouseLeave(e);
        if (hover != -1) { InvalidateCell(hover); hover = -1; }
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        int before = selected;
        if (e.KeyCode == Keys.Down) selected = Math.Min(apps.Count - 1, selected + 1);
        else if (e.KeyCode == Keys.Up) selected = Math.Max(0, selected - 1);
        else if (e.KeyCode == Keys.Enter && selected >= 0) { Launch(apps[selected]); return; }
        else return;
        InvalidateCell(before);
        InvalidateCell(selected);
    }

    // Only the cells that change are repainted: the desktop is drawn with GDI+, on the CPU.
    void InvalidateCell(int index)
    {
        if (index < 0) return;
        var cell = Cell(index);
        cell.Inflate(2, 2);
        Invalidate(cell);
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        wallpaper?.Dispose();
        wallpaper = null;
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        wallpaper ??= Wallpaper.Create(ClientSize);
        var g = e.Graphics;
        var clip = e.ClipRectangle;
        g.DrawImage(wallpaper, clip, clip, GraphicsUnit.Pixel);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        using var font = new Font("Segoe UI", 9f);
        using var format = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Near, Trimming = StringTrimming.EllipsisWord };
        using var shadow = new SolidBrush(Color.FromArgb(150, 0, 0, 0));
        for (int i = 0; i < apps.Count; i++)
        {
            var cell = Cell(i);
            if (!cell.IntersectsWith(clip)) continue;
            if (i == selected || i == hover)
            {
                using var path = RoundedRectangle(cell, 4);
                using var fill = new SolidBrush(Color.FromArgb(i == selected ? 70 : 38, 200, 225, 255));
                using var edge = new Pen(Color.FromArgb(i == selected ? 120 : 60, 220, 235, 255));
                g.FillPath(fill, path);
                g.DrawPath(edge, path);
            }
            var iconRect = new Rectangle(cell.Left + (cell.Width - IconSize) / 2, cell.Top + 6, IconSize, IconSize);
            g.DrawImage(icons[i], iconRect);
            var text = new RectangleF(cell.Left + 2, iconRect.Bottom + 4, cell.Width - 4, 32);
            var offset = text; offset.Offset(1, 1);
            g.DrawString(apps[i].Name, font, shadow, offset, format);
            g.DrawString(apps[i].Name, font, Brushes.White, text, format);
        }
    }

    internal static GraphicsPath RoundedRectangle(Rectangle r, int radius)
    {
        var path = new GraphicsPath();
        int d = radius * 2;
        path.AddArc(r.Left, r.Top, d, d, 180, 90);
        path.AddArc(r.Right - d, r.Top, d, d, 270, 90);
        path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        path.AddArc(r.Left, r.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }
}

// The wallpaper, drawn once with GDI+: a deep blue night-to-dawn gradient with soft light blooms and a
// faint wave line, and the caption in the corner.
static class Wallpaper
{
    public static Bitmap Create(Size size)
    {
        var bitmap = new Bitmap(Math.Max(size.Width, 1), Math.Max(size.Height, 1));
        using var g = System.Drawing.Graphics.FromImage(bitmap);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
        var all = new Rectangle(Point.Empty, bitmap.Size);
        using (var sky = new LinearGradientBrush(all, Color.FromArgb(6, 18, 44), Color.FromArgb(18, 78, 140), LinearGradientMode.Vertical))
        {
            sky.InterpolationColors = new ColorBlend
            {
                Colors = new[] { Color.FromArgb(5, 14, 36), Color.FromArgb(14, 46, 104), Color.FromArgb(30, 102, 170), Color.FromArgb(10, 52, 98) },
                Positions = new[] { 0f, 0.45f, 0.72f, 1f },
            };
            g.FillRectangle(sky, all);
        }
        Bloom(g, new RectangleF(size.Width * 0.38f, size.Height * 0.38f, size.Width * 0.7f, size.Height * 0.55f), Color.FromArgb(110, 120, 200, 255));
        Bloom(g, new RectangleF(size.Width * 0.62f, size.Height * 0.55f, size.Width * 0.45f, size.Height * 0.4f), Color.FromArgb(70, 90, 230, 210));
        Bloom(g, new RectangleF(-size.Width * 0.1f, size.Height * 0.65f, size.Width * 0.5f, size.Height * 0.45f), Color.FromArgb(60, 60, 140, 255));
        // Wave lines across the lower half.
        for (int line = 0; line < 5; line++)
        {
            var points = new PointF[48];
            for (int i = 0; i < points.Length; i++)
            {
                float x = i / (float)(points.Length - 1) * size.Width;
                float y = size.Height * (0.66f + line * 0.035f) + MathF.Sin(x * 0.006f + line * 0.9f) * (18 - line * 2) + MathF.Sin(x * 0.0021f + line) * 26;
                points[i] = new PointF(x, y);
            }
            using var pen = new Pen(Color.FromArgb(34 - line * 5, 200, 235, 255), 1.4f);
            g.DrawCurve(pen, points);
        }
        using var font = new Font("Segoe UI", 9f);
        using var brush = new SolidBrush(Color.FromArgb(150, 220, 232, 255));
        const string caption = "C# + OpenTK on Win32Web";
        using var format = new StringFormat { Alignment = StringAlignment.Far, FormatFlags = StringFormatFlags.NoWrap };
        g.DrawString(caption, font, brush, new RectangleF(size.Width - 420, size.Height - 30, 404, 22), format);
        return bitmap;
    }

    static void Bloom(System.Drawing.Graphics g, RectangleF bounds, Color centre)
    {
        using var path = new GraphicsPath();
        path.AddEllipse(bounds);
        using var brush = new PathGradientBrush(path) { CenterColor = centre, SurroundColors = new[] { Color.FromArgb(0, centre) } };
        g.FillPath(brush, path);
    }
}
