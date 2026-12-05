// ClearWater: an infinite FFT ocean (after SamG-Coder/clearwater and directed-ocean), in C# and OpenGL 3.3.
//
// Tessendorf's method on the GPU, three cascades (250 m, 37 m and 7 m tiles) so the surface does not
// visibly repeat:
//   1. once (and when the wind changes): a Phillips spectrum h0(k) per cascade, each cascade keeping its
//      own band of wavenumbers;
//   2. every frame: the spectrum at time t, packed as two complex signals per texel: height + i * the
//      choppy x displacement, and the z displacement;
//   3. an inverse FFT as 2 x 8 Stockham radix-2 passes over 256 x 256 RGBA32F textures, all three cascades
//      at once (three colour attachments per pass);
//   4. displacement maps, then normals and the Jacobian (where it falls below 1 the surface folds: foam).
// The surface is a camera-centred grid, denser near the camera, displaced in the vertex shader.
using System;
using System.Drawing;
using OpenTK.Graphics.OpenGL4;
using OpenTK.Mathematics;
using Portfolio.Graphics;

namespace Portfolio.Demos;

sealed class OceanDemo : GLDemoForm
{
    const int N = 256, Grid = 256;
    static readonly Vector3 Sizes = new(250f, 37f, 7f);

    ShaderProgram initial, spectrum, fft, finalize, normals, sky, water;
    RenderTarget h0, pingA, pingB, displacement, slopes;
    float windSpeed = 11, windAngle = 30, choppiness = 1.3f, sunHeight = 14;
    bool spectrumDirty = true;

    public OceanDemo() : base("ClearWater - FFT Ocean", new Size(960, 600))
    {
        Camera.Target = new Vector3(0, 7, 0);
        Camera.Distance = 45; Camera.Pitch = 0.12f; Camera.MinPitch = 0.03f; Camera.MaxPitch = 1.3f;
        Camera.MinDistance = 8; Camera.MaxDistance = 600; Camera.Far = 20000;
        AddSection("Ocean");
        AddSlider("Wind speed", 2, 30, (int)windSpeed, v => $"{v} m/s", v => { windSpeed = v; spectrumDirty = true; });
        AddSlider("Wind direction", 0, 359, (int)windAngle, v => $"{v} deg", v => { windAngle = v; spectrumDirty = true; });
        AddSlider("Choppiness", 0, 25, (int)(choppiness * 10), v => $"{v / 10f:F1}", v => choppiness = v / 10f);
        AddSlider("Sun elevation", 2, 60, (int)sunHeight, v => $"{v} deg", v => sunHeight = v);
        AddNote("Three 256^2 FFT cascades (250 m, 37 m, 7 m), 19 GPU passes per frame. Foam where the surface folds (Jacobian < 1).");
    }

    protected override void Setup()
    {
        initial = new ShaderProgram("ocean h0", Gl.FullScreenVertex, InitialSpectrum);
        spectrum = new ShaderProgram("ocean spectrum", Gl.FullScreenVertex, TimeSpectrum);
        fft = new ShaderProgram("ocean fft", Gl.FullScreenVertex, FftPass);
        finalize = new ShaderProgram("ocean displacement", Gl.FullScreenVertex, Finalize);
        normals = new ShaderProgram("ocean normals", Gl.FullScreenVertex, Normals);
        sky = new ShaderProgram("ocean sky", Gl.FullScreenVertex, SkyShader);
        water = new ShaderProgram("ocean water", WaterVertex, WaterFragment);
        h0 = new RenderTarget(N, N, PixelInternalFormat.Rgba32f, 3, filter: TextureMinFilter.Nearest);
        pingA = new RenderTarget(N, N, PixelInternalFormat.Rgba32f, 3, filter: TextureMinFilter.Nearest);
        pingB = new RenderTarget(N, N, PixelInternalFormat.Rgba32f, 3, filter: TextureMinFilter.Nearest);
        displacement = new RenderTarget(N, N, PixelInternalFormat.Rgba16f, 3, filter: TextureMinFilter.LinearMipmapLinear, wrap: TextureWrapMode.Repeat);
        slopes = new RenderTarget(N, N, PixelInternalFormat.Rgba16f, 3, filter: TextureMinFilter.LinearMipmapLinear, wrap: TextureWrapMode.Repeat);
        foreach (var t in displacement.Textures) Mipmap(t);
        foreach (var t in slopes.Textures) Mipmap(t);
    }

    static void Mipmap(int texture)
    {
        GL.BindTexture(TextureTarget.Texture2D, texture);
        GL.GenerateMipmap(GenerateMipmapTarget.Texture2D);
    }

    static void Inputs(ShaderProgram program, RenderTarget source)
    {
        program.Texture("uIn0", 0, source.Textures[0]).Texture("uIn1", 1, source.Textures[1]).Texture("uIn2", 2, source.Textures[2]);
    }

    protected override void RenderFrame(float time, float dt, int width, int height)
    {
        if (IdleSeconds > 6) Camera.Yaw += dt * 0.03f;
        GL.Disable(EnableCap.DepthTest);
        GL.Disable(EnableCap.Blend);
        float angle = MathHelper.DegreesToRadians(windAngle);
        if (spectrumDirty)
        {
            h0.Bind();
            initial.Use().Set("uN", (float)N).Set("uSizes", Sizes)
                .Set("uWind", new Vector2(MathF.Cos(angle), MathF.Sin(angle)) * windSpeed)
                .Set("uBands", new Vector4(0f, 2 * MathF.PI / Sizes.Y * 6, 2 * MathF.PI / Sizes.Z * 6, 1e9f));
            Gl.DrawFullScreen();
            spectrumDirty = false;
        }

        // 2. The spectrum at this time.
        pingA.Bind();
        spectrum.Use().Set("uN", (float)N).Set("uSizes", Sizes).Set("uTime", time);
        Inputs(spectrum, h0);
        Gl.DrawFullScreen();

        // 3. The inverse FFT: rows, then columns, ping-ponging between two sets of three targets.
        fft.Use().Set("uN", (float)N);
        RenderTarget source = pingA, target = pingB;
        for (int direction = 0; direction < 2; direction++)
        {
            fft.Set("uHorizontal", direction == 0 ? 1 : 0);
            for (int size = 2; size <= N; size *= 2)
            {
                target.Bind();
                fft.Set("uSubSize", (float)size);
                Inputs(fft, source);
                Gl.DrawFullScreen();
                (source, target) = (target, source);
            }
        }

        // 4. Displacement maps, then normals (slopes) and the Jacobian, with mipmaps for distant filtering.
        displacement.Bind();
        finalize.Use().Set("uChop", choppiness);
        Inputs(finalize, source);
        Gl.DrawFullScreen();
        slopes.Bind();
        normals.Use().Set("uN", (float)N).Set("uSizes", Sizes);
        Inputs(normals, displacement);
        Gl.DrawFullScreen();
        foreach (var t in displacement.Textures) Mipmap(t);
        foreach (var t in slopes.Textures) Mipmap(t);

        // The frame: sky, then the water over it.
        GL.BindFramebuffer(FramebufferTarget.Framebuffer, 0);
        GL.Viewport(0, 0, width, height);
        GL.Clear(ClearBufferMask.DepthBufferBit);
        float sunElevation = MathHelper.DegreesToRadians(sunHeight);
        var sun = Vector3.Normalize(new Vector3(MathF.Cos(sunElevation) * 0.4f, MathF.Sin(sunElevation), -MathF.Cos(sunElevation) * 0.92f));
        Matrix4 viewProjection = Camera.ViewProjection(width, height);
        Matrix4 inverse = viewProjection.Inverted();
        Vector3 eye = Camera.Position;
        sky.Use().Set("uInvViewProj", inverse).Set("uCamera", eye).Set("uSun", sun);
        Gl.DrawFullScreen();

        GL.Enable(EnableCap.DepthTest);
        GL.DepthFunc(DepthFunction.Less);
        water.Use().Set("uViewProj", viewProjection).Set("uCamera", eye).Set("uSun", sun).Set("uSizes", Sizes)
            .Set("uGrid", (float)Grid).Set("uRange", 6000f)
            .Texture("uDisp0", 0, displacement.Textures[0]).Texture("uDisp1", 1, displacement.Textures[1]).Texture("uDisp2", 2, displacement.Textures[2])
            .Texture("uSlope0", 3, slopes.Textures[0]).Texture("uSlope1", 4, slopes.Textures[1]).Texture("uSlope2", 5, slopes.Textures[2]);
        GL.BindVertexArray(Gl.EmptyVertexArray);
        GL.DrawArrays(PrimitiveType.Triangles, 0, Grid * Grid * 6);
    }

    // ---------------------------------------------------------------------------------------------------
    const string InitialSpectrum = @"#version 330 core
uniform float uN;
uniform vec3 uSizes;
uniform vec2 uWind;
uniform vec4 uBands;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;
" + Gl.CommonGlsl + @"
const float G = 9.81;
vec2 gauss(vec2 n, float seed) {
    float u1 = max(hash12(n * 1.731 + vec2(seed * 31.7, 7.3)), 1e-6);
    float u2 = hash12(n * 2.117 + vec2(-seed * 13.1, 91.7));
    return sqrt(-2.0 * log(u1)) * vec2(cos(2.0 * PI * u2), sin(2.0 * PI * u2));
}
float phillips(vec2 k, float lo, float hi) {
    float kl = length(k);
    if (kl < 1e-4 || kl < lo || kl >= hi) return 0.0;
    float v = max(length(uWind), 0.1);
    float lw = v * v / G;
    float c = dot(k / kl, uWind / v);
    float directional = c * c * (c < 0.0 ? 0.08 : 1.0);
    return exp(-1.0 / (kl * lw * kl * lw)) / (kl * kl * kl * kl) * directional * exp(-kl * kl * 0.0009);
}
vec4 h0For(vec2 n, float size, float lo, float hi, float seed) {
    float dk = 2.0 * PI / size;
    vec2 k = n * dk;
    const float amplitude = 0.06;
    vec2 a = gauss(n, seed) * sqrt(phillips(k, lo, hi) * 0.5) * dk * amplitude;
    vec2 b = gauss(-n, seed) * sqrt(phillips(-k, lo, hi) * 0.5) * dk * amplitude;
    return vec4(a, b.x, -b.y);   // h0(k) and conj(h0(-k))
}
void main() {
    vec2 p = floor(gl_FragCoord.xy);
    vec2 n = vec2(p.x < uN * 0.5 ? p.x : p.x - uN, p.y < uN * 0.5 ? p.y : p.y - uN);
    o0 = h0For(n, uSizes.x, uBands.x, uBands.y, 1.0);
    o1 = h0For(n, uSizes.y, uBands.y, uBands.z, 2.0);
    o2 = h0For(n, uSizes.z, uBands.z, uBands.w, 3.0);
}";

    const string TimeSpectrum = @"#version 330 core
uniform float uN;
uniform vec3 uSizes;
uniform float uTime;
uniform sampler2D uIn0, uIn1, uIn2;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;
const float PI = 3.14159265, G = 9.81;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec4 evolve(vec4 h0, vec2 n, float size) {
    vec2 k = n * 2.0 * PI / size;
    float kl = max(length(k), 1e-5);
    float w = sqrt(G * kl) * uTime;
    vec2 e = vec2(cos(w), sin(w));
    vec2 h = cmul(h0.xy, e) + cmul(h0.zw, vec2(e.x, -e.y));
    vec2 ih = vec2(-h.y, h.x);
    vec2 dx = ih * (k.x / kl), dz = ih * (k.y / kl);
    return vec4(h + vec2(-dx.y, dx.x), dz);   // (h + i dx), dz
}
void main() {
    ivec2 c = ivec2(gl_FragCoord.xy);
    vec2 p = vec2(c);
    vec2 n = vec2(p.x < uN * 0.5 ? p.x : p.x - uN, p.y < uN * 0.5 ? p.y : p.y - uN);
    o0 = evolve(texelFetch(uIn0, c, 0), n, uSizes.x);
    o1 = evolve(texelFetch(uIn1, c, 0), n, uSizes.y);
    o2 = evolve(texelFetch(uIn2, c, 0), n, uSizes.z);
}";

    // One Stockham radix-2 pass of an inverse FFT along rows or columns.
    const string FftPass = @"#version 330 core
uniform float uN, uSubSize;
uniform int uHorizontal;
uniform sampler2D uIn0, uIn1, uIn2;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;
const float PI = 3.14159265;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec4 butterfly(vec4 even, vec4 odd, vec2 t) { return vec4(even.xy + cmul(t, odd.xy), even.zw + cmul(t, odd.zw)); }
void main() {
    ivec2 c = ivec2(gl_FragCoord.xy);
    float index = float(uHorizontal == 1 ? c.x : c.y);
    float halfSize = uSubSize * 0.5;
    int even = int(floor(index / uSubSize) * halfSize + mod(index, halfSize));
    int odd = even + int(uN * 0.5);
    ivec2 e = uHorizontal == 1 ? ivec2(even, c.y) : ivec2(c.x, even);
    ivec2 o = uHorizontal == 1 ? ivec2(odd, c.y) : ivec2(c.x, odd);
    float a = 2.0 * PI * index / uSubSize;
    vec2 t = vec2(cos(a), sin(a));
    o0 = butterfly(texelFetch(uIn0, e, 0), texelFetch(uIn0, o, 0), t);
    o1 = butterfly(texelFetch(uIn1, e, 0), texelFetch(uIn1, o, 0), t);
    o2 = butterfly(texelFetch(uIn2, e, 0), texelFetch(uIn2, o, 0), t);
}";

    const string Finalize = @"#version 330 core
uniform float uChop;
uniform sampler2D uIn0, uIn1, uIn2;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;
vec4 displace(vec4 r) { return vec4(-uChop * r.y, r.x, -uChop * r.z, 1.0); }
void main() {
    ivec2 c = ivec2(gl_FragCoord.xy);
    o0 = displace(texelFetch(uIn0, c, 0));
    o1 = displace(texelFetch(uIn1, c, 0));
    o2 = displace(texelFetch(uIn2, c, 0));
}";

    const string Normals = @"#version 330 core
uniform float uN;
uniform vec3 uSizes;
uniform sampler2D uIn0, uIn1, uIn2;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;
vec3 at(sampler2D t, ivec2 c) { int n = int(uN); return texelFetch(t, ivec2((c.x + n) % n, (c.y + n) % n), 0).xyz; }
vec4 slopes(sampler2D t, ivec2 c, float size) {
    float d = size / uN;
    vec3 xp = at(t, c + ivec2(1, 0)), xm = at(t, c - ivec2(1, 0)), zp = at(t, c + ivec2(0, 1)), zm = at(t, c - ivec2(0, 1));
    vec3 dx = vec3(2.0 * d, 0.0, 0.0) + (xp - xm);
    vec3 dz = vec3(0.0, 0.0, 2.0 * d) + (zp - zm);
    vec3 n = cross(dz, dx);
    float jxx = dx.x / (2.0 * d), jzz = dz.z / (2.0 * d), jxz = dz.x / (2.0 * d), jzx = dx.z / (2.0 * d);
    return vec4(n.x / n.y, n.z / n.y, jxx * jzz - jxz * jzx, 1.0);
}
void main() {
    ivec2 c = ivec2(gl_FragCoord.xy);
    o0 = slopes(uIn0, c, uSizes.x);
    o1 = slopes(uIn1, c, uSizes.y);
    o2 = slopes(uIn2, c, uSizes.z);
}";

    const string SkyShader = @"#version 330 core
in vec2 vUv;
uniform mat4 uInvViewProj;
uniform vec3 uCamera, uSun;
out vec4 fragColor;
" + Gl.CommonGlsl + @"
void main() {
    vec4 far = uInvViewProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 dir = normalize(far.xyz / far.w - uCamera);
    vec3 col = skyColor(dir, uSun);
    // A few soft clouds.
    if (dir.y > 0.0) {
        vec2 p = dir.xz / (dir.y + 0.08) * 1.6;
        float c = smoothstep(0.55, 0.85, fbm(p + vec2(0.0, 3.0), 5));
        col = mix(col, vec3(1.0, 0.98, 0.95) * (0.85 + 0.3 * max(uSun.y, 0.0)), c * 0.75 * smoothstep(0.0, 0.15, dir.y));
    }
    fragColor = vec4(tonemap(col), 1.0);
}";

    const string WaterVertex = @"#version 330 core
uniform mat4 uViewProj;
uniform vec3 uCamera, uSizes;
uniform float uGrid, uRange;
uniform sampler2D uDisp0, uDisp1, uDisp2;
out vec3 vWorld;
out vec2 vXZ;
out float vDistance;
void main() {
    int q = gl_VertexID / 6, k = gl_VertexID - q * 6;
    int g = int(uGrid);
    ivec2 corner = (k == 0) ? ivec2(0, 0) : (k == 1 || k == 3) ? ivec2(1, 0) : (k == 2 || k == 5) ? ivec2(0, 1) : ivec2(1, 1);
    vec2 cell = vec2(ivec2(q % g, q / g) + corner);
    vec2 u = cell / uGrid * 2.0 - 1.0;
    vec2 offset = sign(u) * pow(abs(u), vec2(3.0)) * uRange;
    vec2 xz = floor(uCamera.xz) + offset;
    float dist = length(offset);
    vec3 d = textureLod(uDisp0, xz / uSizes.x, 0.0).xyz * clamp(1.0 - dist / 4000.0, 0.0, 1.0)
           + textureLod(uDisp1, xz / uSizes.y, 0.0).xyz * clamp(1.0 - dist / 700.0, 0.0, 1.0)
           + textureLod(uDisp2, xz / uSizes.z, 0.0).xyz * clamp(1.0 - dist / 150.0, 0.0, 1.0);
    vec3 world = vec3(xz.x, 0.0, xz.y) + d;
    vWorld = world;
    vXZ = xz;
    vDistance = dist;
    gl_Position = uViewProj * vec4(world, 1.0);
}";

    const string WaterFragment = @"#version 330 core
in vec3 vWorld;
in vec2 vXZ;
in float vDistance;
uniform vec3 uCamera, uSun, uSizes;
uniform sampler2D uSlope0, uSlope1, uSlope2;
out vec4 fragColor;
" + Gl.CommonGlsl + @"
void main() {
    vec4 s0 = texture(uSlope0, vXZ / uSizes.x);
    vec4 s1 = texture(uSlope1, vXZ / uSizes.y);
    vec4 s2 = texture(uSlope2, vXZ / uSizes.z);
    vec2 slope = s0.xy + s1.xy + s2.xy;
    vec3 n = normalize(vec3(slope.x, 1.0, slope.y));
    float jacobian = min(min(s0.z, s1.z + 0.15), s2.z + 0.3);
    vec3 v = normalize(uCamera - vWorld);
    float nv = max(dot(n, v), 0.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
    vec3 r = reflect(-v, n);
    r.y = abs(r.y);
    vec3 reflection = skyColor(r, uSun);
    // Light scattered in the water: brighter in wave crests facing away from the sun.
    float crest = clamp(vWorld.y * 0.18 + 0.35, 0.0, 1.0);
    float through = pow(max(dot(v, -uSun) * 0.5 + 0.5, 0.0), 3.0);
    vec3 deep = vec3(0.004, 0.025, 0.05);
    vec3 scatter = vec3(0.02, 0.17, 0.19) * (0.3 + 0.7 * crest) * (0.45 + 0.9 * through) * (0.4 + 0.6 * max(uSun.y, 0.0));
    vec3 col = mix(deep + scatter, reflection, fresnel);
    vec3 h = normalize(uSun + v);
    float spec = pow(max(dot(n, h), 0.0), 720.0) * 60.0 + pow(max(dot(n, h), 0.0), 90.0) * 0.6;
    col += vec3(1.0, 0.9, 0.75) * spec * smoothstep(0.0, 0.1, uSun.y);
    // Foam where the surface folds.
    float foam = smoothstep(0.75, 0.15, jacobian) * (0.6 + 0.4 * noise(vXZ * 0.9));
    col = mix(col, vec3(0.92, 0.95, 0.97) * (0.55 + 0.45 * max(dot(n, uSun), 0.0)), clamp(foam, 0.0, 1.0) * 0.9);
    // Distance haze into the horizon.
    vec3 horizon = skyColor(normalize(vec3(-v.x, 0.0, -v.z)), uSun);
    col = mix(col, horizon, 1.0 - exp(-vDistance * 0.00035));
    fragColor = vec4(tonemap(col), 1.0);
}";
}
