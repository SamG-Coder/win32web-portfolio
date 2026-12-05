// About: what the portfolio is and how it runs. Plain WinForms controls.
using System.Drawing;
using System.Windows.Forms;

namespace Portfolio.Desktop;

sealed class AboutForm : Form
{
    public AboutForm()
    {
        Text = "About this portfolio";
        ClientSize = new Size(560, 430);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        BackColor = SystemColors.Window;
        var title = new Label { Text = "C# Graphics Portfolio", Font = new Font("Segoe UI", 12f, FontStyle.Bold), AutoSize = true, Location = new Point(24, 20) };
        var subtitle = new Label
        {
            Text = "Real-time GPU demos written in C#, running in your browser.",
            ForeColor = SystemColors.GrayText, AutoSize = true, Location = new Point(26, 58),
        };
        var body = new Label
        {
            Location = new Point(26, 92), Size = new Size(510, 120),
            Text = "Every program here is an ordinary .NET WinForms application: Forms, a StatusStrip, TrackBars and " +
                   "OpenTK's GLControl, rendering with OpenGL 3.3. Nothing in it knows it is in a browser.\n\n" +
                   "Win32Web runs it: the CoreCLR runtime compiled to WebAssembly, the Win32 API (user32, gdi32, " +
                   "gdiplus, uxtheme...) implemented in JavaScript, and OpenGL 3.3 translated to WebGL2.",
        };
        var list = new ListView
        {
            Location = new Point(26, 222), Size = new Size(508, 140), View = View.Details, FullRowSelect = true,
            HeaderStyle = ColumnHeaderStyle.Nonclickable,
        };
        list.Columns.Add("App", 120);
        list.Columns.Add("Based on", 380);
        foreach (var app in Catalog.Apps)
            if (app.Inspiration.Length > 0) list.Items.Add(new ListViewItem(new[] { app.Name, app.Inspiration }));
        var close = new Button { Text = "Close", Location = new Point(454, 380), Size = new Size(80, 28), DialogResult = DialogResult.OK };
        close.Click += (_, _) => Close();
        AcceptButton = close;
        CancelButton = close;
        Controls.AddRange(new Control[] { title, subtitle, body, list, close });
    }
}
