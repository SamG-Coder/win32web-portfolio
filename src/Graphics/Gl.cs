// Small OpenGL 3.3 helpers shared by the demos: shader programs with cached uniform locations,
// float render targets, and the full-screen triangle every post/simulation pass draws.
using System;
using System.Collections.Generic;
using OpenTK.Graphics.OpenGL4;
using OpenTK.Mathematics;

namespace Portfolio.Graphics;

sealed class ShaderProgram
{
    public readonly int Handle;
    readonly Dictionary<string, int> locations = new();
    readonly string name;

    public ShaderProgram(string name, string vertex, string fragment)
    {
        this.name = name;
        int vs = Compile(ShaderType.VertexShader, vertex), fs = Compile(ShaderType.FragmentShader, fragment);
        Handle = GL.CreateProgram();
        GL.AttachShader(Handle, vs);
        GL.AttachShader(Handle, fs);
        GL.LinkProgram(Handle);
        GL.GetProgram(Handle, GetProgramParameterName.LinkStatus, out int linked);
        if (linked == 0) throw new InvalidOperationException($"{name}: link failed: {GL.GetProgramInfoLog(Handle)}");
        GL.DetachShader(Handle, vs);
        GL.DetachShader(Handle, fs);
        GL.DeleteShader(vs);
        GL.DeleteShader(fs);
    }

    int Compile(ShaderType type, string source)
    {
        int shader = GL.CreateShader(type);
        GL.ShaderSource(shader, source);
        GL.CompileShader(shader);
        GL.GetShader(shader, ShaderParameter.CompileStatus, out int ok);
        if (ok == 0) throw new InvalidOperationException($"{name} {type}: {GL.GetShaderInfoLog(shader)}");
        return shader;
    }

    public ShaderProgram Use() { GL.UseProgram(Handle); return this; }

    int Location(string uniform)
    {
        if (!locations.TryGetValue(uniform, out int location))
            locations[uniform] = location = GL.GetUniformLocation(Handle, uniform);
        return location;
    }

    public ShaderProgram Set(string uniform, int value) { GL.Uniform1(Location(uniform), value); return this; }
    public ShaderProgram Set(string uniform, float value) { GL.Uniform1(Location(uniform), value); return this; }
    public ShaderProgram Set(string uniform, Vector2 value) { GL.Uniform2(Location(uniform), value); return this; }
    public ShaderProgram Set(string uniform, Vector3 value) { GL.Uniform3(Location(uniform), value); return this; }
    public ShaderProgram Set(string uniform, Vector4 value) { GL.Uniform4(Location(uniform), value); return this; }
    public ShaderProgram Set(string uniform, Matrix4 value) { GL.UniformMatrix4(Location(uniform), false, ref value); return this; }

    // Binds a texture to a unit and points a sampler uniform at it.
    public ShaderProgram Texture(string uniform, int unit, int texture, TextureTarget target = TextureTarget.Texture2D)
    {
        GL.ActiveTexture(TextureUnit.Texture0 + unit);
        GL.BindTexture(target, texture);
        GL.Uniform1(Location(uniform), unit);
        return this;
    }
}

// A texture with a framebuffer that renders into it (optionally with more colour attachments and a depth buffer).
sealed class RenderTarget
{
    public readonly int Framebuffer, Width, Height, Depth;
    public readonly int[] Textures;

    public RenderTarget(int width, int height, PixelInternalFormat format, int attachments = 1, bool depth = false,
        TextureMinFilter filter = TextureMinFilter.Linear, TextureWrapMode wrap = TextureWrapMode.ClampToEdge)
    {
        Width = width; Height = height;
        Framebuffer = GL.GenFramebuffer();
        GL.BindFramebuffer(FramebufferTarget.Framebuffer, Framebuffer);
        Textures = new int[attachments];
        var buffers = new DrawBuffersEnum[attachments];
        for (int i = 0; i < attachments; i++)
        {
            Textures[i] = Gl.CreateTexture(width, height, format, filter, wrap);
            GL.FramebufferTexture2D(FramebufferTarget.Framebuffer, FramebufferAttachment.ColorAttachment0 + i, TextureTarget.Texture2D, Textures[i], 0);
            buffers[i] = DrawBuffersEnum.ColorAttachment0 + i;
        }
        GL.DrawBuffers(attachments, buffers);
        if (depth)
        {
            Depth = GL.GenRenderbuffer();
            GL.BindRenderbuffer(RenderbufferTarget.Renderbuffer, Depth);
            GL.RenderbufferStorage(RenderbufferTarget.Renderbuffer, RenderbufferStorage.DepthComponent24, width, height);
            GL.FramebufferRenderbuffer(FramebufferTarget.Framebuffer, FramebufferAttachment.DepthAttachment, RenderbufferTarget.Renderbuffer, Depth);
        }
        var status = GL.CheckFramebufferStatus(FramebufferTarget.Framebuffer);
        if (status != FramebufferErrorCode.FramebufferComplete)
            throw new InvalidOperationException($"Render target {width}x{height} {format}: {status} (float colour buffers need EXT_color_buffer_float)");
        GL.BindFramebuffer(FramebufferTarget.Framebuffer, 0);
    }

    public int Texture => Textures[0];

    public void Bind()
    {
        GL.BindFramebuffer(FramebufferTarget.Framebuffer, Framebuffer);
        GL.Viewport(0, 0, Width, Height);
    }

    public void Delete()
    {
        GL.DeleteFramebuffer(Framebuffer);
        foreach (int t in Textures) GL.DeleteTexture(t);
        if (Depth != 0) GL.DeleteRenderbuffer(Depth);
    }
}

static class Gl
{
    // An empty vertex array per GL context (each demo window has its own context): the demo window
    // sets it whenever it makes its context current.
    public static int EmptyVertexArray;

    // The full-screen pass: one triangle generated from gl_VertexID (Gl.FullScreenVertex), no buffers.
    public static void DrawFullScreen()
    {
        GL.BindVertexArray(EmptyVertexArray);
        GL.DrawArrays(PrimitiveType.Triangles, 0, 3);
    }

    public const string FullScreenVertex = @"#version 330 core
out vec2 vUv;
void main() {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    vUv = p;
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}";

    public static int CreateTexture(int width, int height, PixelInternalFormat format, TextureMinFilter filter, TextureWrapMode wrap)
    {
        int texture = GL.GenTexture();
        GL.BindTexture(TextureTarget.Texture2D, texture);
        var (pixelFormat, type) = format switch
        {
            PixelInternalFormat.Rgba32f => (PixelFormat.Rgba, PixelType.Float),
            PixelInternalFormat.Rgba16f => (PixelFormat.Rgba, PixelType.HalfFloat),
            PixelInternalFormat.Rg32f => (PixelFormat.Rg, PixelType.Float),
            PixelInternalFormat.Rg16f => (PixelFormat.Rg, PixelType.HalfFloat),
            PixelInternalFormat.R32f => (PixelFormat.Red, PixelType.Float),
            PixelInternalFormat.R16f => (PixelFormat.Red, PixelType.HalfFloat),
            _ => (PixelFormat.Rgba, PixelType.UnsignedByte),
        };
        GL.TexImage2D(TextureTarget.Texture2D, 0, format, width, height, 0, pixelFormat, type, IntPtr.Zero);
        GL.TexParameter(TextureTarget.Texture2D, TextureParameterName.TextureMinFilter, (int)filter);
        GL.TexParameter(TextureTarget.Texture2D, TextureParameterName.TextureMagFilter,
            (int)(filter == TextureMinFilter.Nearest ? TextureMagFilter.Nearest : TextureMagFilter.Linear));
        GL.TexParameter(TextureTarget.Texture2D, TextureParameterName.TextureWrapS, (int)wrap);
        GL.TexParameter(TextureTarget.Texture2D, TextureParameterName.TextureWrapT, (int)wrap);
        return texture;
    }

    public static int StaticBuffer(float[] data)
    {
        int buffer = GL.GenBuffer();
        GL.BindBuffer(BufferTarget.ArrayBuffer, buffer);
        GL.BufferData(BufferTarget.ArrayBuffer, data.Length * sizeof(float), data, BufferUsageHint.StaticDraw);
        return buffer;
    }

    public static int StaticIndexBuffer(uint[] data)
    {
        int buffer = GL.GenBuffer();
        GL.BindBuffer(BufferTarget.ElementArrayBuffer, buffer);
        GL.BufferData(BufferTarget.ElementArrayBuffer, data.Length * sizeof(uint), data, BufferUsageHint.StaticDraw);
        return buffer;
    }

    // Shared GLSL: hashing, value noise and fbm, and an analytic sky with a sun, used by several demos.
    public const string CommonGlsl = @"
const float PI = 3.14159265;
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p, int octaves) {
    float a = 0.5, s = 0.0;
    mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 8; i++) { if (i >= octaves) break; s += a * noise(p); p = r * p * 2.03 + 17.1; a *= 0.5; }
    return s;
}
vec3 skyColor(vec3 dir, vec3 sun) {
    float h = max(dir.y, 0.0);
    vec3 zenith = vec3(0.16, 0.36, 0.72), horizon = vec3(0.72, 0.82, 0.92);
    vec3 col = mix(horizon, zenith, pow(h, 0.45));
    float s = max(dot(dir, sun), 0.0);
    col += vec3(1.0, 0.75, 0.45) * (pow(s, 8.0) * 0.25 + pow(s, 64.0) * 0.6);
    col += vec3(1.0, 0.95, 0.85) * smoothstep(0.9994, 0.9997, s) * 12.0;
    if (dir.y < 0.0) col = mix(col, horizon * 0.85, clamp(-dir.y * 4.0, 0.0, 1.0));
    return col;
}
vec3 tonemap(vec3 c) { c = max(c, 0.0); vec3 x = c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14); return pow(clamp(x, 0.0, 1.0), vec3(1.0 / 2.2)); }
";
}
