// Win32Web Portfolio: a desktop of real-time graphics demos, written in C# with WinForms and OpenTK,
// running in the browser on Win32Web. Portfolio.exe [--open <app id>]
using System;
using System.Linq;
using System.Windows.Forms;
using Portfolio.Desktop;

namespace Portfolio;

static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.ThreadException += (_, e) => Console.WriteLine("Unhandled: " + e.Exception);
        var desktop = new DesktopForm(Catalog.Apps);
        int open = Array.IndexOf(args, "--open");
        if (open >= 0 && open + 1 < args.Length)
        {
            var app = Catalog.Apps.FirstOrDefault(a => a.Id.Equals(args[open + 1], StringComparison.OrdinalIgnoreCase));
            if (app == null) Console.WriteLine($"Portfolio: no app '{args[open + 1]}' (apps: {string.Join(", ", Catalog.Apps.Select(a => a.Id))})");
            else desktop.Shown += (_, _) => desktop.Launch(app);
        }
        Application.Run(desktop);
        return 0;
    }
}
