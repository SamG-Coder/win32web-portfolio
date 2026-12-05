// LawnGrass: a procedural lawn (after SamG-Coder/LawnGrass), in C# and OpenGL 3.3.
//
// Every blade is real geometry: one instanced draw of a 5-segment blade, the instance number picking a
// cell of a grid that follows the camera (each blade hashed from its world cell, so blades stay put as
// the grid moves). The vertex shader shapes, bends and sways each blade (wind from scrolling noise);
// the fragment shader lights it with sunlight transmitted through the blade when it is backlit, and
// darkens it towards the root where the lawn shades itself. No CPU work per frame beyond a few uniforms.
using System;
using System.Drawing;
using OpenTK.Graphics.OpenGL4;
using OpenTK.Mathematics;
using Portfolio.Graphics;

namespace Portfolio.Demos;

sealed class LawnDemo : GLDemoForm
{
    const int Segments = 5, VerticesPerBlade = (Segments - 1) * 6 + 3;
    ShaderProgram blades, ground, sky;
    int side = 500;
    float spacing = 0.075f, wind = 1.0f, bladeHeight = 0.32f, sunAngle = 200, sunHeight = 14;
    bool stripes = true;

    public LawnDemo() : base("LawnGrass - Procedural Lawn", new Size(960, 600))
    {
        Camera.Target = new Vector3(0, 0.25f, 0);
        Camera.Distance = 4.5f; Camera.Pitch = 0.32f; Camera.MinPitch = 0.04f; Camera.MaxPitch = 1.5f;
        Camera.MinDistance = 0.6f; Camera.MaxDistance = 25; Camera.Near = 0.02f; Camera.Far = 600;
        AddSection("Lawn");
        AddSlider("Blades", 200, 700, side, v => $"{v * v / 1000:N0}k", v => side = v);
        AddSlider("Wind", 0, 30, (int)(wind * 10), v => $"{v / 10f:F1}", v => wind = v / 10f);
        AddSlider("Blade height", 10, 80, (int)(bladeHeight * 100), v => $"{v} cm", v => bladeHeight = v / 100f);
        AddSlider("Sun direction", 0, 359, (int)sunAngle, v => $"{v} deg", v => sunAngle = v);
        AddSlider("Sun elevation", 3, 70, (int)sunHeight, v => $"{v} deg", v => sunHeight = v);
        AddCheck("Mowing stripes", stripes, v => stripes = v);
        AddNote("Look towards the sun: blades glow where light passes through them.");
    }

    protected override void Setup()
    {
        blades = new ShaderProgram("grass blades", BladeVertex, BladeFragment);
        ground = new ShaderProgram("lawn ground", GroundVertex, GroundFragment);
        sky = new ShaderProgram("lawn sky", Gl.FullScreenVertex, SkyFragment);
    }

    protected override void RenderFrame(float time, float dt, int width, int height)
    {
        if (IdleSeconds > 6) Camera.Yaw += dt * 0.04f;
        Camera.Target.Y = 0.25f;
        var eye = Camera.Position;
        float az = MathHelper.DegreesToRadians(sunAngle), el = MathHelper.DegreesToRadians(sunHeight);
        var sun = new Vector3(MathF.Cos(el) * MathF.Cos(az), MathF.Sin(el), MathF.Cos(el) * MathF.Sin(az));
        var viewProjection = Camera.ViewProjection(width, height);

        GL.BindFramebuffer(FramebufferTarget.Framebuffer, 0);
        GL.Viewport(0, 0, width, height);
        GL.Disable(EnableCap.DepthTest);
        sky.Use().Set("uInvViewProj", viewProjection.Inverted()).Set("uCamera", eye).Set("uSun", sun);
        Gl.DrawFullScreen();
        GL.Clear(ClearBufferMask.DepthBufferBit);
        GL.Enable(EnableCap.DepthTest);
        GL.Disable(EnableCap.CullFace);

        float reach = side * spacing * 0.5f;
        ground.Use().Set("uViewProj", viewProjection).Set("uCamera", eye).Set("uSun", sun).Set("uStripes", stripes ? 1f : 0f).Set("uReach", reach);
        Gl.DrawFullScreen(); // the vertex shader turns the triangle into the ground plane (see GroundVertex)

        blades.Use().Set("uViewProj", viewProjection).Set("uCamera", eye).Set("uSun", sun).Set("uTime", time)
            .Set("uSide", (float)side).Set("uSpacing", spacing).Set("uWind", wind).Set("uHeight", bladeHeight)
            .Set("uStripes", stripes ? 1f : 0f);
        GL.BindVertexArray(Gl.EmptyVertexArray);
        GL.DrawArraysInstanced(PrimitiveType.Triangles, 0, VerticesPerBlade, side * side);
        SetInfo($"{side * side:N0} blades, {VerticesPerBlade} vertices each | one instanced draw");
    }

    const string LawnGlsl = Gl.CommonGlsl + @"
float stripe(vec2 p) { return step(0.5, fract(p.x / 1.6)); }
vec3 lawnFog(vec3 col, vec3 pos, vec3 eye, vec3 sun) {
    float d = length(pos - eye);
    return mix(col, skyColor(normalize(vec3(pos.x - eye.x, 0.02, pos.z - eye.z)), sun) * 0.9, 1.0 - exp(-d * 0.012));
}
";

    const string BladeVertex = @"#version 330 core
uniform mat4 uViewProj;
uniform vec3 uCamera, uSun;
uniform float uTime, uSide, uSpacing, uWind, uHeight, uStripes;
out vec3 vWorld, vNormal;
out float vT, vSide, vShade;
out vec3 vTint;
" + LawnGlsl + @"
const int SEGMENTS = 5;
void main() {
    int id = gl_InstanceID;
    int n = int(uSide);
    vec2 snap = floor(uCamera.xz / uSpacing);
    vec2 cell = snap + vec2(id % n, id / n) - vec2(n / 2);
    vec2 r = hash22(cell);
    vec2 root = (cell + r) * uSpacing;
    vec2 toCam = root - uCamera.xz;
    float dist = length(toCam);
    // Fewer, then no blades towards the edge of the patch.
    float edge = float(n / 2) * uSpacing;
    if (dist > edge * 0.97 || hash12(cell + 7.7) > 1.15 - dist / edge * 0.55) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    int v = gl_VertexID, segment = v / 6, k = v - segment * 6;
    vec2 corner = (k == 0) ? vec2(0, 0) : (k == 1 || k == 3) ? vec2(1, 0) : (k == 2 || k == 5) ? vec2(0, 1) : vec2(1, 1);
    if (segment == SEGMENTS - 1) corner = (k == 0) ? vec2(0, 0) : (k == 1) ? vec2(1, 0) : vec2(0.5, 1);
    float t = (float(segment) + corner.y) / float(SEGMENTS);
    float side = corner.x - 0.5;
    float angle = hash12(cell * 1.31) * 6.2831;
    vec3 facing = vec3(cos(angle), 0.0, sin(angle));
    vec3 across = vec3(-facing.z, 0.0, facing.x);
    float height = uHeight * (0.55 + 0.75 * hash12(cell * 2.07)) * (uStripes > 0.5 ? mix(0.92, 1.0, stripe(root)) : 1.0);
    float width = 0.0055 + 0.004 * r.x;
    // Bend: a resting lean plus wind gusts travelling across the lawn.
    vec2 windDir = normalize(vec2(1.0, 0.35));
    float gust = fbm(root * 0.35 - windDir * uTime * 1.1, 3);
    float sway = sin(uTime * 2.3 + root.x * 3.1 + root.y * 2.3) * 0.12;
    vec2 lean = facing.xz * (0.25 + 0.3 * r.y) + windDir * uWind * (gust * 1.3 + sway) ;
    vec3 base = vec3(root.x, 0.0, root.y);
    float bend = t * t;
    vec3 p = base + vec3(lean.x * bend * height, height * t * (1.0 - 0.35 * bend * length(lean)), lean.y * bend * height);
    p += across * side * width * (1.0 - pow(t, 1.4)) * 2.0;
    vec3 tangent = normalize(vec3(lean.x * 2.0 * t * height, height, lean.y * 2.0 * t * height));
    vec3 normal = normalize(cross(across, tangent));
    if (dot(normal, uCamera - p) < 0.0) normal = -normal;
    vNormal = normalize(normal + across * side * 0.9);
    vWorld = p; vT = t; vSide = side;
    vShade = mix(0.82, 1.08, hash12(cell * 0.71));
    vTint = mix(vec3(0.16, 0.32, 0.06), vec3(0.32, 0.46, 0.1), hash12(cell * 3.3)) * (uStripes > 0.5 ? mix(0.82, 1.08, stripe(root)) : 1.0);
    gl_Position = uViewProj * vec4(p, 1.0);
}";

    const string BladeFragment = @"#version 330 core
in vec3 vWorld, vNormal;
in float vT, vSide, vShade;
in vec3 vTint;
uniform vec3 uCamera, uSun;
out vec4 fragColor;
" + LawnGlsl + @"
void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(uCamera - vWorld);
    vec3 albedo = mix(vTint * 0.55, vTint * 1.25 + vec3(0.05, 0.05, 0.0), vT) * vShade;
    float ao = mix(0.25, 1.0, smoothstep(0.0, 0.85, vT));
    float diffuse = max(dot(n, uSun), 0.0);
    // Transmission: sunlight through the blade towards the viewer, strongest at the thin tips.
    float through = pow(max(dot(-v, uSun), 0.0), 3.0) * (0.35 + 0.65 * vT);
    vec3 h = normalize(uSun + v);
    float sheen = pow(max(dot(n, h), 0.0), 40.0) * 0.25 * vT;
    vec3 sunCol = vec3(1.0, 0.92, 0.75) * 1.6;
    vec3 col = albedo * (sunCol * diffuse * 0.9 + vec3(0.32, 0.4, 0.52) * 0.7) * ao
             + vTint * vec3(0.95, 1.25, 0.35) * sunCol * through * 0.9 * ao
             + sunCol * sheen;
    fragColor = vec4(tonemap(lawnFog(col, vWorld, uCamera, uSun)), 1.0);
}";

    // The ground: the full-screen triangle's three vertices become a large ground triangle under the camera.
    const string GroundVertex = @"#version 330 core
uniform mat4 uViewProj;
uniform vec3 uCamera;
out vec3 vWorld;
void main() {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0;
    vec2 xz = uCamera.xz + vec2(p.x * 400.0, p.y * 400.0) - vec2(0.0, 0.0);
    vWorld = vec3(xz.x, 0.0, xz.y);
    gl_Position = uViewProj * vec4(vWorld, 1.0);
}";

    const string GroundFragment = @"#version 330 core
in vec3 vWorld;
uniform vec3 uCamera, uSun;
uniform float uStripes, uReach;
out vec4 fragColor;
" + LawnGlsl + @"
void main() {
    float d = fbm(vWorld.xz * 2.0, 4);
    float far = smoothstep(uReach * 0.4, uReach * 0.95, length(vWorld.xz - uCamera.xz));
    vec3 soil = vec3(0.07, 0.06, 0.03) * (0.7 + 0.6 * d);
    vec3 turf = mix(vec3(0.17, 0.3, 0.06), vec3(0.28, 0.42, 0.1), d) * (uStripes > 0.5 ? mix(0.82, 1.08, stripe(vWorld.xz)) : 1.0);
    vec3 albedo = mix(soil, turf, far);
    vec3 col = albedo * (vec3(1.0, 0.92, 0.75) * 1.5 * max(uSun.y, 0.0) + vec3(0.3, 0.38, 0.5) * 0.7);
    fragColor = vec4(tonemap(lawnFog(col, vWorld, uCamera, uSun)), 1.0);
}";

    const string SkyFragment = @"#version 330 core
in vec2 vUv;
uniform mat4 uInvViewProj;
uniform vec3 uCamera, uSun;
out vec4 fragColor;
" + Gl.CommonGlsl + @"
void main() {
    vec4 far = uInvViewProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 dir = normalize(far.xyz / far.w - uCamera);
    vec3 col = skyColor(dir, uSun);
    if (dir.y > 0.0) {
        vec2 p = dir.xz / (dir.y + 0.1) * 1.5;
        col = mix(col, vec3(1.0, 0.97, 0.93), smoothstep(0.5, 0.85, fbm(p, 5)) * 0.7 * smoothstep(0.0, 0.2, dir.y));
    }
    fragColor = vec4(tonemap(col), 1.0);
}";
}
