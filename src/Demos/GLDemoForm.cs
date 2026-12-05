// The window every demo runs in: an OpenTK GLControl filling the form, a status bar with the frame rate
// and the controls, and an orbit camera driven by the mouse. Demos override Setup and RenderFrame.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using OpenTK.GLControl;
using OpenTK.Graphics.OpenGL4;
using OpenTK.Mathematics;
using OpenTK.Windowing.Common;
using Portfolio.Graphics;

namespace Portfolio.Demos;

abstract class GLDemoForm : Form
{
    protected readonly GLControl View;
    protected readonly OrbitCamera Camera = new();
    readonly ToolStripStatusLabel fpsLabel, sizeLabel, infoLabel;
    readonly Stopwatch clock = Stopwatch.StartNew();
    int emptyVertexArray;
    bool ready, failed;
    double lastTime, windowStart, gpuSeconds;
    int framesInWindow;
    Point lastMouse;
    MouseButtons dragging;
    double lastInput = -10;

    protected GLDemoForm(string title, Size clientSize)
    {
        Text = title;
        ClientSize = clientSize;
        StartPosition = FormStartPosition.CenterScreen;
        View = new GLControl(new GLControlSettings
        {
            API = ContextAPI.OpenGL,
            APIVersion = new Version(3, 3),
            Profile = ContextProfile.Core,
            Flags = ContextFlags.ForwardCompatible,
        }) { Dock = DockStyle.Fill };
        var status = new StatusStrip { SizingGrip = true };
        fpsLabel = new ToolStripStatusLabel("Starting...") { AutoSize = false, Width = 170, TextAlign = ContentAlignment.MiddleLeft };
        sizeLabel = new ToolStripStatusLabel("") { AutoSize = false, Width = 90, TextAlign = ContentAlignment.MiddleLeft };
        infoLabel = new ToolStripStatusLabel(Hint) { Spring = true, TextAlign = ContentAlignment.MiddleLeft };
        status.Items.AddRange(new ToolStripItem[] { fpsLabel, new ToolStripSeparator(), sizeLabel, new ToolStripSeparator(), infoLabel });
        Controls.Add(View);
        Controls.Add(status);

        View.MouseDown += (_, e) => { dragging = e.Button; lastMouse = e.Location; lastInput = Now; };
        View.MouseUp += (_, _) => dragging = MouseButtons.None;
        View.MouseMove += (_, e) =>
        {
            if (dragging == MouseButtons.None) return;
            int dx = e.X - lastMouse.X, dy = e.Y - lastMouse.Y;
            lastMouse = e.Location;
            lastInput = Now;
            if (dragging == MouseButtons.Left) Camera.Rotate(dx * 0.006f, dy * 0.006f);
            else Camera.Pan(dx, dy, View.ClientSize.Height);
        };
        View.MouseWheel += (_, e) => { Camera.Zoom(e.Delta > 0 ? 0.88f : 1 / 0.88f); lastInput = Now; };
        View.Paint += (_, _) => Frame();
        Shown += (_, _) => RenderLoop.Add(this);
        FormClosed += (_, _) => RenderLoop.Remove(this);
    }

    // The controls this demo answers to, shown in the status bar.
    protected virtual string Hint => "Drag to orbit | right-drag to pan | wheel to zoom";
    double Now => clock.Elapsed.TotalSeconds;
    // Seconds since the user last moved the camera; the demos drift the camera slowly when idle.
    protected double IdleSeconds => Now - lastInput;
    protected bool Ready => ready;

    protected abstract void Setup();
    protected abstract void RenderFrame(float time, float deltaTime, int width, int height);

    protected void SetInfo(string text) => infoLabel.Text = text;

    // A settings panel on the right with labelled sliders (TrackBars), created with the first slider.
    Panel side;
    int sideY = 14;
    protected void AddSection(string title)
    {
        EnsureSide();
        side.Controls.Add(new Label { Text = title, Location = new Point(12, sideY), AutoSize = true, Font = new Font(Font, FontStyle.Bold) });
        sideY += 26;
    }

    protected void AddSlider(string name, int minimum, int maximum, int value, Func<int, string> format, Action<int> changed)
    {
        EnsureSide();
        var label = new Label { Location = new Point(12, sideY), Size = new Size(196, 18), Text = $"{name}: {format(value)}" };
        // TrackBar sizes itself to its tick area (45 px) unless AutoSize is off; it would cover the next label.
        var bar = new TrackBar { AutoSize = false, Location = new Point(6, sideY + 20), Size = new Size(204, 30), Minimum = minimum, Maximum = maximum, Value = value,
            TickStyle = TickStyle.None, SmallChange = 1, LargeChange = Math.Max(1, (maximum - minimum) / 10) };
        bar.ValueChanged += (_, _) => { label.Text = $"{name}: {format(bar.Value)}"; changed(bar.Value); };
        side.Controls.Add(label);
        side.Controls.Add(bar);
        sideY += 60;
    }

    protected void AddCheck(string name, bool value, Action<bool> changed)
    {
        EnsureSide();
        var box = new CheckBox { Text = name, Checked = value, Location = new Point(12, sideY), Size = new Size(196, 22) };
        box.CheckedChanged += (_, _) => changed(box.Checked);
        side.Controls.Add(box);
        sideY += 28;
    }

    protected void AddNote(string text)
    {
        EnsureSide();
        var note = new Label { Text = text, Location = new Point(12, sideY), Size = new Size(196, 120), ForeColor = SystemColors.GrayText };
        side.Controls.Add(note);
        sideY += 124;
    }

    void EnsureSide()
    {
        if (side != null) return;
        side = new Panel { Dock = DockStyle.Right, Width = 220, BackColor = SystemColors.Window };
        Controls.Add(side);
        ClientSize = new Size(ClientSize.Width + side.Width, ClientSize.Height);
    }

    // One frame: called by the shared render loop (RenderLoop) and on WM_PAINT.
    public void Frame()
    {
        if (failed || IsDisposed || WindowState == FormWindowState.Minimized) return;
        View.MakeCurrent();
        try
        {
            if (!ready)
            {
                emptyVertexArray = GL.GenVertexArray();
                Gl.EmptyVertexArray = emptyVertexArray;
                Console.WriteLine($"{GetType().Name}: {GL.GetString(StringName.Version)} on {GL.GetString(StringName.Renderer)}");
                var setupClock = Stopwatch.StartNew();
                Setup();
                Console.WriteLine($"{GetType().Name}: ready in {setupClock.ElapsedMilliseconds} ms, GL error {GL.GetError()}");
                ready = true;
                lastTime = windowStart = Now;
            }
            Gl.EmptyVertexArray = emptyVertexArray;
            double now = Now;
            float dt = (float)Math.Min(now - lastTime, 0.1);
            lastTime = now;
            long start = Stopwatch.GetTimestamp();
            int width = Math.Max(View.ClientSize.Width, 1), height = Math.Max(View.ClientSize.Height, 1);
            RenderFrame((float)now, dt, width, height);
            gpuSeconds += Stopwatch.GetElapsedTime(start).TotalSeconds;
            View.SwapBuffers();
            framesInWindow++;
            if (now - windowStart >= 1)
            {
                double fps = framesInWindow / (now - windowStart);
                fpsLabel.Text = $"{fps:F0} fps | {1000 * gpuSeconds / framesInWindow:F2} ms/frame";
                sizeLabel.Text = $"{width}x{height}";
                framesInWindow = 0; gpuSeconds = 0; windowStart = now;
            }
        }
        catch (Exception e)
        {
            failed = true;
            fpsLabel.Text = "Failed";
            infoLabel.Text = e.Message;
            Console.WriteLine($"{GetType().Name} failed: {e}");
        }
    }
}

// One render loop for every open demo window: a timer as fast as the message loop allows. The active
// window draws every tick; the others every fourth, so several open demos do not split the frame rate.
// Each swap waits for the display (Win32Web's glfwSwapBuffers waits for the next animation frame).
static class RenderLoop
{
    static readonly System.Collections.Generic.List<GLDemoForm> forms = new();
    static Timer timer;
    static int tick;

    public static void Add(GLDemoForm form)
    {
        forms.Add(form);
        if (timer == null)
        {
            timer = new Timer { Interval = 1 };
            timer.Tick += (_, _) => Tick();
        }
        timer.Start();
    }

    public static void Remove(GLDemoForm form)
    {
        forms.Remove(form);
        if (forms.Count == 0) timer?.Stop();
    }

    static void Tick()
    {
        tick++;
        var active = Form.ActiveForm;
        foreach (var form in forms.ToArray())
            if (form == active || forms.Count == 1 || tick % 4 == 0) form.Frame();
    }
}
