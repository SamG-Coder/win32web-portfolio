// PATC: procedural ASCII path tracing (after SamG-Coder/PATC), in C#, GDI+ and OpenGL 3.3.
//
// A procedural mountain landscape with a lake is path traced on the GPU at two samples per character
// cell each way: sun light with a traced shadow, one diffuse bounce, the lake's mirror reflection, sky
// light. While the camera is still, frames accumulate (progressive refinement). Each character cell
// then picks a glyph by its brightness and is tinted with its colour.
// The glyphs are drawn with GDI+ (WinForms' Graphics.DrawString into a Bitmap), measured for their ink
// coverage, sorted darkest to brightest, and uploaded as the GL glyph atlas with Bitmap.LockBits.
using System;
using System.Drawing;
using ImagingFormat = System.Drawing.Imaging.PixelFormat;
using ImageLockMode = System.Drawing.Imaging.ImageLockMode;
using System.Drawing.Text;
using System.Linq;
using System.Runtime.InteropServices;
using OpenTK.Graphics.OpenGL4;
using OpenTK.Mathematics;
using Portfolio.Graphics;

namespace Portfolio.Demos;

sealed class AsciiDemo : GLDemoForm
{
    const string Glyphs = " .'`,:;-~_=+<>!?ivxcrzjtfoaeun*#%&8@$WM";
    const int GlyphWidth = 10, GlyphHeight = 18;
    ShaderProgram trace, ascii;
    RenderTarget[] accumulation = new RenderTarget[2];
    int atlas, glyphCount, frame, current, cellWidth = 9, cellHeight = 16;
    Matrix4 lastViewProjection;
    float sunAngle = 220, sunHeight = 18, exposure = 1;
    bool colour = true, raw;

    public AsciiDemo() : base("PATC - Procedural ASCII Path Tracing", new Size(960, 600))
    {
        Camera.Target = new Vector3(0, 18, 0);
        Camera.Distance = 120; Camera.Pitch = 0.18f; Camera.MinPitch = 0.02f; Camera.MaxPitch = 1.3f;
        Camera.MinDistance = 30; Camera.MaxDistance = 400; Camera.Far = 3000;
        AddSection("Path tracer");
        AddSlider("Character size", 6, 16, cellWidth, v => $"{v}x{v * 16 / 9} px", v => { cellWidth = v; cellHeight = v * 16 / 9; frame = 0; });
        AddSlider("Sun direction", 0, 359, (int)sunAngle, v => $"{v} deg", v => { sunAngle = v; frame = 0; });
        AddSlider("Sun elevation", 3, 70, (int)sunHeight, v => $"{v} deg", v => { sunHeight = v; frame = 0; });
        AddSlider("Exposure", 3, 30, 10, v => $"{v / 10f:F1}", v => exposure = v / 10f);
        AddCheck("Coloured characters", colour, v => colour = v);
        AddCheck("Show the render (no characters)", raw, v => raw = v);
        AddNote("Hold the camera still and the image converges: every frame adds another path-traced sample per cell.");
    }

    protected override void Setup()
    {
        trace = new ShaderProgram("patc trace", Gl.FullScreenVertex, TraceFragment);
        ascii = new ShaderProgram("patc ascii", Gl.FullScreenVertex, AsciiFragment);
        atlas = BuildGlyphAtlas(out glyphCount);
    }

    // The glyphs, drawn by GDI+, sorted by their ink.
    static int BuildGlyphAtlas(out int count)
    {
        count = Glyphs.Length;
        using var bitmap = new Bitmap(GlyphWidth * count, GlyphHeight, ImagingFormat.Format32bppArgb);
        using (var g = System.Drawing.Graphics.FromImage(bitmap))
        {
            g.Clear(Color.Black);
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            using var font = new Font("Segoe UI", 13f, FontStyle.Bold, GraphicsUnit.Pixel);
            for (int i = 0; i < count; i++)
                if (Glyphs[i] != ' ') g.DrawString(Glyphs[i].ToString(), font, Brushes.White, new PointF(i * GlyphWidth - 1, 1));
        }
        var data = bitmap.LockBits(new Rectangle(0, 0, bitmap.Width, bitmap.Height), ImageLockMode.ReadOnly, ImagingFormat.Format32bppArgb);
        var pixels = new byte[data.Stride * data.Height];
        Marshal.Copy(data.Scan0, pixels, 0, pixels.Length);
        int stride = data.Stride;
        bitmap.UnlockBits(data);
        var ink = new int[count];
        for (int i = 0; i < count; i++)
            for (int y = 0; y < GlyphHeight; y++)
                for (int x = 0; x < GlyphWidth; x++)
                    ink[i] += pixels[y * stride + 4 * (i * GlyphWidth + x) + 2];
        var order = Enumerable.Range(0, count).OrderBy(i => ink[i]).ToArray();
        var sorted = new byte[GlyphWidth * count * GlyphHeight];
        for (int slot = 0; slot < count; slot++)
            for (int y = 0; y < GlyphHeight; y++)
                for (int x = 0; x < GlyphWidth; x++)
                    sorted[y * GlyphWidth * count + slot * GlyphWidth + x] = pixels[y * stride + 4 * (order[slot] * GlyphWidth + x) + 2];
        Console.WriteLine("PATC glyph ramp: " + new string(order.Select(i => Glyphs[i]).ToArray()));
        int texture = GL.GenTexture();
        GL.BindTexture(TextureTarget.Texture2D, texture);
        GL.PixelStore(PixelStoreParameter.UnpackAlignment, 1);
        GL.TexImage2D(TextureTarget.Texture2D, 0, PixelInternalFormat.R8, GlyphWidth * count, GlyphHeight, 0, PixelFormat.Red, PixelType.UnsignedByte, sorted);
        GL.PixelStore(PixelStoreParameter.UnpackAlignment, 4);
        GL.TexParameter(TextureTarget.Texture2D, TextureParameterName.TextureMinFilter, (int)TextureMinFilter.Linear);
        GL.TexParameter(TextureTarget.Texture2D, TextureParameterName.TextureMagFilter, (int)TextureMagFilter.Linear);
        GL.TexParameter(TextureTarget.Texture2D, TextureParameterName.TextureWrapS, (int)TextureWrapMode.ClampToEdge);
        GL.TexParameter(TextureTarget.Texture2D, TextureParameterName.TextureWrapT, (int)TextureWrapMode.ClampToEdge);
        return texture;
    }

    protected override void RenderFrame(float time, float dt, int width, int height)
    {
        if (IdleSeconds > 8) Camera.Yaw += dt * 0.02f;
        int cellsX = Math.Max(1, width / cellWidth), cellsY = Math.Max(1, height / cellHeight);
        int traceWidth = cellsX * 2, traceHeight = cellsY * 2;
        if (accumulation[0] == null || accumulation[0].Width != traceWidth || accumulation[0].Height != traceHeight)
        {
            foreach (var target in accumulation) target?.Delete();
            for (int i = 0; i < 2; i++) accumulation[i] = new RenderTarget(traceWidth, traceHeight, PixelInternalFormat.Rgba16f, filter: TextureMinFilter.Nearest);
            frame = 0;
        }
        var viewProjection = Camera.ViewProjection(width, height);
        if (viewProjection != lastViewProjection) { frame = 0; lastViewProjection = viewProjection; }
        float az = MathHelper.DegreesToRadians(sunAngle), el = MathHelper.DegreesToRadians(sunHeight);
        var sun = new Vector3(MathF.Cos(el) * MathF.Cos(az), MathF.Sin(el), MathF.Cos(el) * MathF.Sin(az));

        // One more path-traced sample per pixel of the trace target, averaged into the accumulation.
        GL.Disable(EnableCap.DepthTest);
        GL.Disable(EnableCap.Blend);
        int previous = current;
        current = 1 - current;
        accumulation[current].Bind();
        trace.Use().Set("uInvViewProj", viewProjection.Inverted()).Set("uCamera", Camera.Position).Set("uSun", sun)
            .Set("uFrame", (float)frame).Set("uResolution", new Vector2(traceWidth, traceHeight))
            .Texture("uPrevious", 0, accumulation[previous].Texture);
        Gl.DrawFullScreen();
        frame++;

        GL.BindFramebuffer(FramebufferTarget.Framebuffer, 0);
        GL.Viewport(0, 0, width, height);
        ascii.Use().Set("uCell", new Vector2(cellWidth, cellHeight)).Set("uCells", new Vector2(cellsX, cellsY))
            .Set("uGlyphs", (float)glyphCount).Set("uMode", raw ? 2 : colour ? 0 : 1).Set("uExposure", exposure)
            .Texture("uRadiance", 0, accumulation[current].Texture).Texture("uAtlas", 1, atlas);
        Gl.DrawFullScreen();
        SetInfo($"{cellsX}x{cellsY} characters | {traceWidth}x{traceHeight} paths per frame | {frame} samples accumulated");
    }

    const string TraceFragment = @"#version 330 core
in vec2 vUv;
uniform mat4 uInvViewProj;
uniform vec3 uCamera, uSun;
uniform float uFrame;
uniform vec2 uResolution;
uniform sampler2D uPrevious;
out vec4 fragColor;
" + Gl.CommonGlsl + @"
const float WATER = 0.0;
float terrain(vec2 p) {
    float ridge = 1.0 - abs(noise(p * 0.0045) * 2.0 - 1.0);
    float h = fbm(p * 0.009, 6);
    return (h * h * 1.9 + ridge * ridge * 0.55) * 62.0 - 22.0;
}
vec3 terrainNormal(vec2 p) {
    vec2 e = vec2(0.35, 0.0);
    return normalize(vec3(terrain(p - e.xy) - terrain(p + e.xy), 2.0 * e.x, terrain(p - e.yx) - terrain(p + e.yx)));
}
// Marches the heightfield; returns the hit distance or -1.
float march(vec3 ro, vec3 rd, float tmax) {
    float t = 0.5;
    for (int i = 0; i < 110; i++) {
        vec3 p = ro + rd * t;
        float h = p.y - terrain(p.xz);
        if (h < 0.002 * t) return t;
        t += max(h * 0.45, 0.02 * t);
        if (t > tmax) break;
    }
    return -1.0;
}
float shadow(vec3 p, vec3 l) {
    float t = 0.6;
    for (int i = 0; i < 48; i++) {
        vec3 q = p + l * t;
        float h = q.y - terrain(q.xz);
        if (h < 0.0) return 0.0;
        t += max(h * 0.6, 0.5);
        if (q.y > 90.0) break;
    }
    return 1.0;
}
vec3 sky(vec3 rd) { return skyColor(rd, uSun) * 1.1; }
vec3 albedoAt(vec3 p, vec3 n) {
    vec3 grass = mix(vec3(0.12, 0.26, 0.07), vec3(0.24, 0.32, 0.1), noise(p.xz * 0.2));
    vec3 rock = mix(vec3(0.3, 0.27, 0.24), vec3(0.42, 0.38, 0.33), noise(p.xz * 0.5));
    vec3 c = mix(grass, rock, smoothstep(0.62, 0.82, 1.0 - n.y + noise(p.xz * 0.1) * 0.15));
    c = mix(c, vec3(0.85, 0.88, 0.92), smoothstep(26.0, 32.0, p.y + n.y * 6.0) * step(0.55, n.y));
    c = mix(c, vec3(0.45, 0.4, 0.3), smoothstep(1.2, 0.2, p.y - WATER));
    return c;
}
vec3 cosineDirection(vec3 n, vec2 r) {
    float a = 6.2831853 * r.x, b = sqrt(r.y);
    vec3 u = normalize(cross(abs(n.y) > 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0), n)), v = cross(n, u);
    return normalize(u * cos(a) * b + v * sin(a) * b + n * sqrt(1.0 - r.y));
}
vec3 sunLight() { return vec3(1.0, 0.9, 0.75) * 3.2; }
// Radiance along a ray: up to one diffuse bounce, the lake as a mirror.
vec3 radiance(vec3 ro, vec3 rd, vec2 seed) {
    vec3 throughput = vec3(1.0), total = vec3(0.0);
    for (int bounce = 0; bounce < 3; bounce++) {
        float tWater = rd.y < 0.0 ? (WATER - ro.y) / rd.y : 1e9;
        float t = march(ro, rd, min(tWater, 900.0));
        if (t < 0.0 && tWater < 900.0) {
            // The lake: a Fresnel mirror over dark water.
            vec3 p = ro + rd * tWater;
            vec3 n = normalize(vec3(0.04 * (noise(p.xz * 0.6 + uFrame * 0.0) - 0.5), 1.0, 0.04 * (noise(p.xz * 0.6 + 9.0) - 0.5)));
            float f = 0.03 + 0.97 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
            total += throughput * vec3(0.01, 0.04, 0.05) * (1.0 - f);
            throughput *= f;
            ro = p + n * 0.01; rd = reflect(rd, n);
            continue;
        }
        if (t < 0.0) { total += throughput * sky(rd); break; }
        vec3 p = ro + rd * t, n = terrainNormal(p.xz);
        vec3 albedo = albedoAt(p, n);
        float direct = max(dot(n, uSun), 0.0);
        if (direct > 0.0) direct *= shadow(p + n * 0.3, uSun);
        total += throughput * albedo * sunLight() * direct / PI * 2.0;
        if (bounce == 2) break;
        throughput *= albedo;
        vec2 r = hash22(seed + float(bounce) * 17.3 + uFrame * 0.6180339);
        ro = p + n * 0.25; rd = cosineDirection(n, r);
        seed = r * 91.7 + seed.yx;
        if (bounce == 1) { total += throughput * sky(rd) * 0.5; break; }
    }
    return total;
}
void main() {
    vec2 jitter = hash22(gl_FragCoord.xy + uFrame * vec2(13.1, 7.7)) - 0.5;
    vec2 ndc = (gl_FragCoord.xy + jitter) / uResolution * 2.0 - 1.0;
    vec4 far = uInvViewProj * vec4(ndc, 1.0, 1.0);
    vec3 rd = normalize(far.xyz / far.w - uCamera);
    vec3 col = radiance(uCamera, rd, gl_FragCoord.xy * 0.37 + uFrame);
    col = mix(col, sky(normalize(vec3(rd.x, 0.02, rd.z))), 0.0);
    vec3 previous = texelFetch(uPrevious, ivec2(gl_FragCoord.xy), 0).rgb;
    fragColor = vec4(uFrame < 0.5 ? col : mix(previous, col, 1.0 / (uFrame + 1.0)), 1.0);
}";

    const string AsciiFragment = @"#version 330 core
in vec2 vUv;
uniform vec2 uCell, uCells;
uniform float uGlyphs, uExposure;
uniform int uMode;
uniform sampler2D uRadiance, uAtlas;
out vec4 fragColor;
" + Gl.CommonGlsl + @"
void main() {
    vec2 cell = floor(gl_FragCoord.xy / uCell);
    if (cell.x >= uCells.x || cell.y >= uCells.y) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
    ivec2 t = ivec2(cell) * 2;
    vec3 c = (texelFetch(uRadiance, t, 0).rgb + texelFetch(uRadiance, t + ivec2(1, 0), 0).rgb
            + texelFetch(uRadiance, t + ivec2(0, 1), 0).rgb + texelFetch(uRadiance, t + ivec2(1, 1), 0).rgb) * 0.25;
    vec3 col = tonemap(c * uExposure);
    if (uMode == 2) { fragColor = vec4(texture(uRadiance, gl_FragCoord.xy / (uCell * uCells)).rgb * 0.0 + tonemap(texture(uRadiance, gl_FragCoord.xy / (uCell * uCells)).rgb * uExposure), 1.0); return; }
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    float index = floor(clamp(pow(lum, 0.85) * 1.08, 0.0, 0.999) * uGlyphs);
    vec2 local = fract(gl_FragCoord.xy / uCell);
    vec2 uv = vec2((index + local.x) / uGlyphs, 1.0 - local.y);
    float ink = texture(uAtlas, uv).r;
    vec3 tint = uMode == 0 ? col / max(max(col.r, max(col.g, col.b)), 0.08) * mix(0.55, 1.0, lum) : vec3(0.35, 1.0, 0.45) * (0.4 + 0.6 * lum);
    vec3 background = uMode == 0 ? col * 0.07 : vec3(0.0, 0.03, 0.0);
    fragColor = vec4(background + tint * ink, 1.0);
}";
}
