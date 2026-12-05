// SmartImposter: a forest of tens of thousands of trees (after SamG-Coder/SmartImposter), in C# and OpenGL 3.3.
//
// Two procedural species (TreeBuilder) are baked once on the GPU into octahedral impostor atlases: 8 x 8
// views over the upper hemisphere, each 128 x 128, holding colour + coverage and normal + depth. Far
// trees are one camera-facing quad each; per pixel the shader finds the three views nearest the viewing
// direction, intersects the view ray with each view's plane (so the views line up: parallax-corrected
// blending) and blends them by their barycentric weights, writing the depth the view recorded. Trees
// near the camera are the real meshes, and the two cross-fade (dithered) over a band of distance.
using System;
using System.Collections.Generic;
using System.Drawing;
using OpenTK.Graphics.OpenGL4;
using OpenTK.Mathematics;
using Portfolio.Graphics;

namespace Portfolio.Demos;

sealed class ForestDemo : GLDemoForm
{
    const int Frames = 8, FrameSize = 128, AtlasSize = Frames * FrameSize;
    const float ForestHalf = 600f, TerrainHalf = 1400f;
    const int TerrainCells = 320;

    sealed class Species
    {
        public TreeMesh Mesh;
        public int Vao, IndexCount, NearVao, NearBuffer, NearCount, ImpostorVao, InstanceBuffer, InstanceCount;
        public float[] Instances;          // x, z, scale, rotation
        public float[] Near = Array.Empty<float>();
        public RenderTarget Atlas;
        public float BoundRadius, CenterHeight;
    }

    readonly Species[] species = new Species[2];
    ShaderProgram bake, meshProgram, impostorProgram, terrainProgram, skyProgram;
    Vector3 lastNearCentre = new(float.MaxValue);
    float fadeStart = 55, fadeEnd = 75, sunAngle = 35, density = 100;
    bool showImpostorsOnly;
    int treeCount;

    public ForestDemo() : base("SmartImposter - Octahedral Impostor Forest", new Size(960, 600))
    {
        Camera.Distance = 90; Camera.Pitch = 0.32f; Camera.MinPitch = 0.05f; Camera.MaxPitch = 1.4f;
        Camera.MinDistance = 10; Camera.MaxDistance = 900; Camera.Far = 6000; Camera.Near = 0.5f;
        Camera.Target = new Vector3(0, TerrainHeight(0, 0) + 10, 0);
        AddSection("Forest");
        AddSlider("Mesh to impostor distance", 10, 200, (int)fadeStart, v => $"{v} m", v => { fadeStart = v; fadeEnd = v + 20; lastNearCentre = new(float.MaxValue); });
        AddSlider("Sun direction", 0, 359, (int)sunAngle, v => $"{v} deg", v => sunAngle = v);
        AddCheck("Impostors only (no meshes)", false, v => showImpostorsOnly = v);
        AddNote("Each far tree is one quad: three of 64 baked views, blended per pixel with parallax correction. Close trees are real meshes.");
    }

    static float TerrainHeight(float x, float z) => (Noise.Fbm(x * 0.0032f, z * 0.0032f, 5) - 0.42f) * 110f;

    protected override void Setup()
    {
        bake = new ShaderProgram("impostor bake", TreeVertex.Replace("#define BAKE 0", "#define BAKE 1"), TreeFragment.Replace("#define BAKE 0", "#define BAKE 1"));
        meshProgram = new ShaderProgram("tree mesh", TreeVertex, TreeFragment);
        impostorProgram = new ShaderProgram("impostor", ImpostorVertex, ImpostorFragment);
        terrainProgram = new ShaderProgram("terrain", TerrainVertex, TerrainFragment);
        skyProgram = new ShaderProgram("sky", Gl.FullScreenVertex, SkyFragment);

        species[0] = new Species { Mesh = TreeBuilder.Spruce(11) };
        species[1] = new Species { Mesh = TreeBuilder.Broadleaf(5) };
        foreach (var s in species) BuildMesh(s);
        Scatter();
        foreach (var s in species) Bake(s);
        SetInfo($"{treeCount:N0} trees, 2 species, 8x8 views x 128^2 per species");
    }

    void BuildMesh(Species s)
    {
        s.Vao = GL.GenVertexArray();
        GL.BindVertexArray(s.Vao);
        Gl.StaticBuffer(s.Mesh.Vertices.ToArray());
        TreeAttributes();
        Gl.StaticIndexBuffer(s.Mesh.Indices.ToArray());
        s.IndexCount = s.Mesh.Indices.Count;
        s.CenterHeight = s.Mesh.Height * 0.5f;
        s.BoundRadius = MathF.Max(s.Mesh.Height * 0.5f, s.Mesh.Radius) * 1.04f;
        // The near-tree VAO: the same mesh, plus a per-instance buffer refilled as the camera moves.
        s.NearVao = GL.GenVertexArray();
        GL.BindVertexArray(s.NearVao);
        GL.BindBuffer(BufferTarget.ArrayBuffer, 0);
        int vertices = GL.GenBuffer();
        GL.BindBuffer(BufferTarget.ArrayBuffer, vertices);
        GL.BufferData(BufferTarget.ArrayBuffer, s.Mesh.Vertices.Count * sizeof(float), s.Mesh.Vertices.ToArray(), BufferUsageHint.StaticDraw);
        TreeAttributes();
        Gl.StaticIndexBuffer(s.Mesh.Indices.ToArray());
        s.NearBuffer = GL.GenBuffer();
        GL.BindBuffer(BufferTarget.ArrayBuffer, s.NearBuffer);
        GL.BufferData(BufferTarget.ArrayBuffer, 4 * sizeof(float), IntPtr.Zero, BufferUsageHint.DynamicDraw);
        GL.EnableVertexAttribArray(4);
        GL.VertexAttribPointer(4, 4, VertexAttribPointerType.Float, false, 4 * sizeof(float), 0);
        GL.VertexAttribDivisor(4, 1);
    }

    static void TreeAttributes()
    {
        int stride = TreeMesh.Stride * sizeof(float);
        GL.EnableVertexAttribArray(0); GL.VertexAttribPointer(0, 3, VertexAttribPointerType.Float, false, stride, 0);
        GL.EnableVertexAttribArray(1); GL.VertexAttribPointer(1, 3, VertexAttribPointerType.Float, false, stride, 3 * sizeof(float));
        GL.EnableVertexAttribArray(2); GL.VertexAttribPointer(2, 2, VertexAttribPointerType.Float, false, stride, 6 * sizeof(float));
        GL.EnableVertexAttribArray(3); GL.VertexAttribPointer(3, 1, VertexAttribPointerType.Float, false, stride, 8 * sizeof(float));
    }

    // Places the trees: dense forest with clearings, spruce on the heights and broadleaf below.
    void Scatter()
    {
        var random = new Random(1234);
        var lists = new[] { new List<float>(), new List<float>() };
        const int attempts = 60000;
        for (int i = 0; i < attempts; i++)
        {
            float x = (float)(random.NextDouble() * 2 - 1) * ForestHalf, z = (float)(random.NextDouble() * 2 - 1) * ForestHalf;
            float cover = Noise.Fbm(x * 0.006f + 40, z * 0.006f + 40, 3);
            if (cover < 0.42f + 0.1f * (float)random.NextDouble()) continue;
            float h = TerrainHeight(x, z);
            int kind = h + 12 * (float)random.NextDouble() > 2 ? 0 : 1;
            lists[kind].Add(x); lists[kind].Add(z);
            lists[kind].Add(0.75f + 0.55f * (float)random.NextDouble());
            lists[kind].Add((float)random.NextDouble() * MathF.Tau);
        }
        for (int k = 0; k < 2; k++)
        {
            var s = species[k];
            s.Instances = lists[k].ToArray();
            s.InstanceCount = s.Instances.Length / 4;
            treeCount += s.InstanceCount;
            s.ImpostorVao = GL.GenVertexArray();
            GL.BindVertexArray(s.ImpostorVao);
            s.InstanceBuffer = Gl.StaticBuffer(s.Instances);
            GL.EnableVertexAttribArray(4);
            GL.VertexAttribPointer(4, 4, VertexAttribPointerType.Float, false, 4 * sizeof(float), 0);
            GL.VertexAttribDivisor(4, 1);
        }
    }

    // Renders the 8 x 8 views of a species into its atlas (colour + coverage, normal + depth).
    void Bake(Species s)
    {
        s.Atlas = new RenderTarget(AtlasSize, AtlasSize, PixelInternalFormat.Rgba8, 2, depth: true, filter: TextureMinFilter.LinearMipmapLinear);
        s.Atlas.Bind();
        GL.ClearColor(0.12f, 0.2f, 0.1f, 0f);
        GL.Clear(ClearBufferMask.ColorBufferBit | ClearBufferMask.DepthBufferBit);
        GL.Enable(EnableCap.DepthTest);
        GL.Disable(EnableCap.CullFace);
        bake.Use().Set("uRadius", s.BoundRadius).Set("uCenterHeight", s.CenterHeight).Set("uHeight", s.Mesh.Height);
        GL.BindVertexArray(s.Vao);
        for (int j = 0; j < Frames; j++)
            for (int i = 0; i < Frames; i++)
            {
                GL.Viewport(i * FrameSize, j * FrameSize, FrameSize, FrameSize);
                bake.Set("uFrame", new Vector2(i, j));
                GL.DrawElements(PrimitiveType.Triangles, s.IndexCount, DrawElementsType.UnsignedInt, 0);
            }
        foreach (var t in s.Atlas.Textures)
        {
            GL.BindTexture(TextureTarget.Texture2D, t);
            GL.GenerateMipmap(GenerateMipmapTarget.Texture2D);
        }
        GL.BindFramebuffer(FramebufferTarget.Framebuffer, 0);
    }

    // The near trees: those within the cross-fade's far end, gathered when the camera has moved.
    void GatherNear(Vector3 eye)
    {
        if ((eye - lastNearCentre).Length < 8) return;
        lastNearCentre = eye;
        float limit = fadeEnd + 12, limit2 = limit * limit;
        foreach (var s in species)
        {
            var near = new List<float>();
            var all = s.Instances;
            for (int i = 0; i < all.Length; i += 4)
            {
                float dx = all[i] - eye.X, dz = all[i + 1] - eye.Z;
                if (dx * dx + dz * dz < limit2) { near.Add(all[i]); near.Add(all[i + 1]); near.Add(all[i + 2]); near.Add(all[i + 3]); }
            }
            s.Near = near.ToArray();
            s.NearCount = s.Near.Length / 4;
            if (s.NearCount == 0) continue;
            GL.BindBuffer(BufferTarget.ArrayBuffer, s.NearBuffer);
            GL.BufferData(BufferTarget.ArrayBuffer, s.Near.Length * sizeof(float), s.Near, BufferUsageHint.DynamicDraw);
        }
    }

    protected override void RenderFrame(float time, float dt, int width, int height)
    {
        if (IdleSeconds > 6) Camera.Yaw += dt * 0.025f;
        Camera.Target.Y = TerrainHeight(Camera.Target.X, Camera.Target.Z) + 10;
        var eye = Camera.Position;
        float minEye = TerrainHeight(eye.X, eye.Z) + 3;
        if (eye.Y < minEye) Camera.Pitch = Math.Min(Camera.MaxPitch, Camera.Pitch + 0.01f);
        GatherNear(eye);
        float sunRad = MathHelper.DegreesToRadians(sunAngle);
        var sun = Vector3.Normalize(new Vector3(MathF.Cos(sunRad), 0.55f, MathF.Sin(sunRad)));
        var viewProjection = Camera.ViewProjection(width, height);
        float pixelsPerRadian = height / (2 * MathF.Tan(Camera.FieldOfView / 2));

        GL.BindFramebuffer(FramebufferTarget.Framebuffer, 0);
        GL.Viewport(0, 0, width, height);
        GL.Disable(EnableCap.DepthTest);
        skyProgram.Use().Set("uInvViewProj", viewProjection.Inverted()).Set("uCamera", eye).Set("uSun", sun);
        Gl.DrawFullScreen();
        GL.Clear(ClearBufferMask.DepthBufferBit);
        GL.Enable(EnableCap.DepthTest);
        GL.DepthFunc(DepthFunction.Less);

        terrainProgram.Use().Set("uViewProj", viewProjection).Set("uCamera", eye).Set("uSun", sun)
            .Set("uHalf", TerrainHalf).Set("uCells", (float)TerrainCells);
        GL.BindVertexArray(Gl.EmptyVertexArray);
        GL.DrawArrays(PrimitiveType.Triangles, 0, TerrainCells * TerrainCells * 6);

        GL.Disable(EnableCap.CullFace);
        foreach (var s in species)
        {
            if (!showImpostorsOnly && s.NearCount > 0)
            {
                meshProgram.Use().Set("uViewProj", viewProjection).Set("uCamera", eye).Set("uSun", sun)
                    .Set("uFade", new Vector2(fadeStart, fadeEnd)).Set("uHeight", s.Mesh.Height);
                GL.BindVertexArray(s.NearVao);
                GL.DrawElementsInstanced(PrimitiveType.Triangles, s.IndexCount, DrawElementsType.UnsignedInt, IntPtr.Zero, s.NearCount);
            }
            impostorProgram.Use().Set("uViewProj", viewProjection).Set("uCamera", eye).Set("uSun", sun)
                .Set("uFade", showImpostorsOnly ? new Vector2(-2, -1) : new Vector2(fadeStart, fadeEnd))
                .Set("uRadius", s.BoundRadius).Set("uCenterHeight", s.CenterHeight).Set("uPixelsPerRadian", pixelsPerRadian)
                .Texture("uAlbedo", 0, s.Atlas.Textures[0]).Texture("uNormalDepth", 1, s.Atlas.Textures[1]);
            GL.BindVertexArray(s.ImpostorVao);
            GL.DrawArraysInstanced(PrimitiveType.Triangles, 0, 6, s.InstanceCount);
        }
    }

    // ---------------------------------------------------------------------------------------------------
    const string Shared = Gl.CommonGlsl + @"
float terrainHeight(vec2 p) { return (fbm(p * 0.0032, 5) - 0.42) * 110.0; }
const float FRAMES = 8.0;
// Hemi-octahedral mapping of the upper hemisphere to [-1, 1]^2.
vec2 octEncode(vec3 d) { d /= abs(d.x) + abs(d.y) + abs(d.z); return vec2(d.x + d.z, d.x - d.z); }
vec3 octDecode(vec2 e) { vec2 p = vec2(e.x + e.y, e.x - e.y) * 0.5; return normalize(vec3(p.x, 1.0 - abs(p.x) - abs(p.y), p.y)); }
vec3 frameDirection(vec2 cell) { return octDecode(cell / (FRAMES - 1.0) * 2.0 - 1.0); }
void frameBasis(vec3 d, out vec3 right, out vec3 up) {
    right = normalize(cross(abs(d.y) > 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0), d));
    up = cross(d, right);
}
mat3 rotationY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
vec3 lightTree(vec3 albedo, vec3 n, vec3 v, vec3 sun) {
    float wrap = max(dot(n, sun) * 0.6 + 0.4, 0.0);
    vec3 ambient = vec3(0.32, 0.4, 0.52) * (0.55 + 0.45 * n.y);
    vec3 through = vec3(0.9, 0.95, 0.45) * pow(max(dot(-v, sun), 0.0), 6.0) * 0.35;
    return albedo * (vec3(1.0, 0.93, 0.8) * 1.45 * wrap + ambient + through);
}
vec3 fogged(vec3 col, vec3 pos, vec3 eye, vec3 sun) {
    vec3 d = pos - eye; float dist = length(d);
    return mix(col, skyColor(normalize(vec3(d.x, max(d.y, 0.0) * 0.2, d.z)), sun) * 0.95, 1.0 - exp(-dist * 0.0011));
}
";

    const string LeafGlsl = @"
// Coverage and colour of the leaf cards (kind 1: a cluster of leaves; kind 2: a spruce sprig).
float leafMask(vec2 uv, float kind) {
    if (kind < 1.5) {
        float m = 0.0;
        for (int i = 0; i < 7; i++) {
            vec2 c = vec2(hash12(vec2(float(i), 1.3)), hash12(vec2(float(i), 7.9))) * 0.6 + 0.2;
            float a = hash12(vec2(float(i), 4.1)) * 6.28;
            vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * (uv - c);
            m = max(m, step(length(q / vec2(0.2, 0.11)), 1.0));
        }
        return m;
    }
    vec2 q = uv - 0.5;
    float envelope = step(length(q / vec2(0.5, 0.48)), 1.0);
    float needles = step(fract((uv.x + abs(q.y) * 1.3) * 11.0), 0.55) * step(abs(q.y), 0.46 - abs(q.x) * 0.25);
    float stem = step(abs(q.y), 0.025);
    return envelope * max(needles, stem);
}
vec3 treeAlbedo(vec2 uv, float kind, float tint) {
    if (kind < 0.5) return vec3(0.25, 0.18, 0.12) * (0.75 + 0.5 * noise(uv * vec2(6.0, 30.0)));
    if (kind < 1.5) return mix(vec3(0.16, 0.3, 0.06), vec3(0.32, 0.45, 0.1), tint) * (0.8 + 0.4 * hash12(floor(uv * 5.0)));
    return mix(vec3(0.06, 0.17, 0.08), vec3(0.11, 0.25, 0.1), tint);
}
";

    // The tree mesh, either baked into an impostor view (BAKE 1) or drawn near the camera (BAKE 0).
    const string TreeVertex = @"#version 330 core
#define BAKE 0
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aKind;
layout(location = 4) in vec4 aInstance;
uniform mat4 uViewProj;
uniform vec3 uCamera;
uniform vec2 uFrame;
uniform float uRadius, uCenterHeight, uHeight;
out vec3 vNormal, vWorld;
out vec2 vUv;
out float vKind, vTint, vDepth, vAo;
" + Shared + @"
void main() {
    vUv = aUv; vKind = aKind;
    vAo = clamp(0.35 + 0.65 * (length(aPosition.xz) / 4.0 + aPosition.y / uHeight * 0.6), 0.35, 1.0);
#if BAKE
    vec3 d = frameDirection(uFrame), right, up;
    frameBasis(d, right, up);
    vec3 local = aPosition - vec3(0.0, uCenterHeight, 0.0);
    vNormal = aNormal; vTint = 0.5; vWorld = aPosition;
    vDepth = dot(local, d) / uRadius;
    gl_Position = vec4(dot(local, right) / uRadius, dot(local, up) / uRadius, -vDepth, 1.0);
#else
    mat3 r = rotationY(aInstance.w);
    vec3 base = vec3(aInstance.x, terrainHeight(aInstance.xy), aInstance.y);
    vWorld = base + r * (aPosition * aInstance.z);
    vNormal = r * aNormal;
    vTint = hash12(aInstance.xy);
    vDepth = 0.0;
    gl_Position = uViewProj * vec4(vWorld, 1.0);
#endif
}";

    const string TreeFragment = @"#version 330 core
#define BAKE 0
in vec3 vNormal, vWorld;
in vec2 vUv;
in float vKind, vTint, vDepth, vAo;
uniform vec3 uCamera, uSun;
uniform vec2 uFade;
layout(location = 0) out vec4 outColor;
#if BAKE
layout(location = 1) out vec4 outNormalDepth;
#endif
" + Shared + LeafGlsl + @"
void main() {
    if (vKind > 0.5 && leafMask(vUv, vKind) < 0.5) discard;
    vec3 albedo = treeAlbedo(vUv, vKind, vTint) * vAo;
    vec3 n = normalize(vNormal);
#if BAKE
    outColor = vec4(albedo, 1.0);
    outNormalDepth = vec4(n * 0.5 + 0.5, vDepth * 0.5 + 0.5);
#else
    // Cross-fade to the impostor: dithered, the mesh leaves as the impostor arrives.
    float dist = length(vWorld.xz - uCamera.xz);
    float fade = clamp((dist - uFade.x) / (uFade.y - uFade.x), 0.0, 1.0);
    if (fade > hash12(gl_FragCoord.xy)) discard;
    vec3 v = normalize(uCamera - vWorld);
    if (vKind < 0.5 && dot(n, v) < 0.0) n = -n;
    outColor = vec4(tonemap(fogged(lightTree(albedo, n, v, uSun), vWorld, uCamera, uSun)), 1.0);
#endif
}";

    const string ImpostorVertex = @"#version 330 core
layout(location = 4) in vec4 aInstance;
uniform mat4 uViewProj;
uniform vec3 uCamera;
uniform vec2 uFade;
uniform float uRadius, uCenterHeight, uPixelsPerRadian;
out vec3 vWorld;
flat out vec3 vCenter;
flat out vec2 vRotationScale;
flat out float vLod, vTint;
" + Shared + @"
void main() {
    int k = gl_VertexID;
    vec2 corner = (k == 0) ? vec2(-1, -1) : (k == 1 || k == 3) ? vec2(1, -1) : (k == 2 || k == 5) ? vec2(-1, 1) : vec2(1, 1);
    float scale = aInstance.z;
    vec3 base = vec3(aInstance.x, terrainHeight(aInstance.xy), aInstance.y);
    vec3 center = base + vec3(0.0, uCenterHeight * scale, 0.0);
    vCenter = center; vRotationScale = vec2(aInstance.w, scale); vTint = hash12(aInstance.xy);
    float dist = length(center.xz - uCamera.xz);
    if (dist < uFade.x) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec3 toCamera = normalize(uCamera - center);
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCamera));
    vec3 up = cross(toCamera, right);
    float r = uRadius * scale;
    vWorld = center + (corner.x * right + corner.y * up) * r * 1.05;
    // Mip level: atlas texels per screen pixel for this tree.
    float pixels = 2.0 * r / length(uCamera - center) * uPixelsPerRadian;
    vLod = max(log2(128.0 / max(pixels, 1.0)), 0.0);
    gl_Position = uViewProj * vec4(vWorld, 1.0);
}";

    const string ImpostorFragment = @"#version 330 core
in vec3 vWorld;
flat in vec3 vCenter;
flat in vec2 vRotationScale;
flat in float vLod, vTint;
uniform mat4 uViewProj;
uniform vec3 uCamera, uSun;
uniform vec2 uFade;
uniform float uRadius;
uniform sampler2D uAlbedo, uNormalDepth;
out vec4 fragColor;
" + Shared + @"
// One baked view: where the view ray meets that view's plane, its colour/coverage and normal/depth.
void sampleFrame(vec2 cell, vec3 o, vec3 dir, float weight, inout vec4 color, inout vec4 normalDepth, inout float best, inout vec4 bestNd, inout vec3 bestPoint, inout vec3 bestDir) {
    vec3 d = frameDirection(cell), right, up;
    frameBasis(d, right, up);
    float t = -dot(o, d) / dot(dir, d);
    vec3 p = o + dir * t;
    vec2 q = vec2(dot(p, right), dot(p, up)) / uRadius;
    if (any(greaterThan(abs(q), vec2(1.0)))) return;
    vec2 uv = (cell + q * 0.5 + 0.5) / FRAMES;
    vec4 c = textureLod(uAlbedo, uv, vLod);
    vec4 nd = textureLod(uNormalDepth, uv, vLod);
    color += vec4(c.rgb * c.a, c.a) * weight;
    normalDepth += nd * c.a * weight;
    if (c.a * weight > best) { best = c.a * weight; bestNd = nd; bestPoint = p; bestDir = d; }
}
void main() {
    float dist = length(vCenter.xz - uCamera.xz);
    float fade = clamp((dist - uFade.x) / (uFade.y - uFade.x), 0.0, 1.0);
    if (fade < hash12(gl_FragCoord.xy)) discard;
    float rotation = vRotationScale.x, scale = vRotationScale.y;
    mat3 toLocal = rotationY(-rotation);
    vec3 o = toLocal * (uCamera - vCenter) / scale;
    vec3 dir = normalize(toLocal * (vWorld - uCamera));
    vec3 view = normalize(o);
    view.y = max(view.y, 0.0);
    vec2 g = (octEncode(normalize(view)) * 0.5 + 0.5) * (FRAMES - 1.0);
    vec2 base = min(floor(g), vec2(FRAMES - 2.0)), f = g - base;
    vec4 color = vec4(0.0), nd = vec4(0.0), bestNd = vec4(0.5);
    float best = 0.0; vec3 bestPoint = vec3(0.0), bestDir = vec3(0.0, 1.0, 0.0);
    if (f.x + f.y < 1.0) {
        sampleFrame(base, o, dir, 1.0 - f.x - f.y, color, nd, best, bestNd, bestPoint, bestDir);
        sampleFrame(base + vec2(1, 0), o, dir, f.x, color, nd, best, bestNd, bestPoint, bestDir);
        sampleFrame(base + vec2(0, 1), o, dir, f.y, color, nd, best, bestNd, bestPoint, bestDir);
    } else {
        sampleFrame(base + vec2(1, 1), o, dir, f.x + f.y - 1.0, color, nd, best, bestNd, bestPoint, bestDir);
        sampleFrame(base + vec2(1, 0), o, dir, 1.0 - f.y, color, nd, best, bestNd, bestPoint, bestDir);
        sampleFrame(base + vec2(0, 1), o, dir, 1.0 - f.x, color, nd, best, bestNd, bestPoint, bestDir);
    }
    if (color.a < 0.45) discard;
    vec3 albedo = color.rgb / color.a;
    albedo *= mix(0.85, 1.15, vTint);
    vec3 n = normalize(rotationY(rotation) * (nd.xyz / color.a * 2.0 - 1.0));
    // The depth the best view recorded, back in the world.
    vec3 local = bestPoint + bestDir * (bestNd.w * 2.0 - 1.0) * uRadius;
    vec3 world = vCenter + rotationY(rotation) * local * scale;
    vec4 clip = uViewProj * vec4(world, 1.0);
    gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;
    vec3 v = normalize(uCamera - world);
    fragColor = vec4(tonemap(fogged(lightTree(albedo, n, v, uSun), world, uCamera, uSun)), 1.0);
}";

    const string TerrainVertex = @"#version 330 core
uniform mat4 uViewProj;
uniform float uHalf, uCells;
out vec3 vWorld;
" + Shared + @"
void main() {
    int q = gl_VertexID / 6, k = gl_VertexID - q * 6;
    int n = int(uCells);
    ivec2 corner = (k == 0) ? ivec2(0, 0) : (k == 1 || k == 3) ? ivec2(1, 0) : (k == 2 || k == 5) ? ivec2(0, 1) : ivec2(1, 1);
    vec2 xz = (vec2(ivec2(q % n, q / n) + corner) / uCells * 2.0 - 1.0) * uHalf;
    vWorld = vec3(xz.x, terrainHeight(xz), xz.y);
    gl_Position = uViewProj * vec4(vWorld, 1.0);
}";

    const string TerrainFragment = @"#version 330 core
in vec3 vWorld;
uniform vec3 uCamera, uSun;
out vec4 fragColor;
" + Shared + @"
void main() {
    vec2 e = vec2(1.5, 0.0);
    vec3 n = normalize(vec3(terrainHeight(vWorld.xz - e.xy) - terrainHeight(vWorld.xz + e.xy), 2.0 * e.x,
                            terrainHeight(vWorld.xz - e.yx) - terrainHeight(vWorld.xz + e.yx)));
    float cover = fbm(vWorld.xz * 0.006 + 40.0, 3);
    float detail = fbm(vWorld.xz * 0.15, 4);
    vec3 grass = mix(vec3(0.17, 0.27, 0.08), vec3(0.3, 0.36, 0.12), detail);
    vec3 litter = vec3(0.13, 0.11, 0.07) * (0.8 + 0.4 * detail);
    vec3 albedo = mix(grass, litter, smoothstep(0.4, 0.5, cover) * step(abs(vWorld.x), 600.0) * step(abs(vWorld.z), 600.0));
    albedo = mix(albedo, vec3(0.32, 0.3, 0.27), smoothstep(0.55, 0.8, 1.0 - n.y));
    float dif = max(dot(n, uSun), 0.0);
    vec3 col = albedo * (vec3(1.0, 0.93, 0.8) * 1.4 * dif + vec3(0.3, 0.38, 0.5) * (0.5 + 0.5 * n.y));
    fragColor = vec4(tonemap(fogged(col, vWorld, uCamera, uSun)), 1.0);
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
        vec2 p = dir.xz / (dir.y + 0.1) * 1.3;
        col = mix(col, vec3(1.0), smoothstep(0.55, 0.85, fbm(p, 5)) * 0.6 * smoothstep(0.0, 0.2, dir.y));
    }
    fragColor = vec4(tonemap(col), 1.0);
}";
}
