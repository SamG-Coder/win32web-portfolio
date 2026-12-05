// Procedural tree meshes: a broadleaf (recursive branching, leaf clusters at the twigs) and a spruce
// (a trunk with whorls of drooping branches carrying needle cards). Vertices: position, normal, uv,
// kind (0 bark, 1 broadleaf leaves, 2 needles).
using System;
using System.Collections.Generic;
using OpenTK.Mathematics;

namespace Portfolio.Demos;

sealed class TreeMesh
{
    public readonly List<float> Vertices = new();
    public readonly List<uint> Indices = new();
    public float Height, Radius;   // the bounding cylinder, for impostor framing
    public const int Stride = 9;

    uint Add(Vector3 p, Vector3 n, Vector2 uv, float kind)
    {
        Vertices.Add(p.X); Vertices.Add(p.Y); Vertices.Add(p.Z);
        Vertices.Add(n.X); Vertices.Add(n.Y); Vertices.Add(n.Z);
        Vertices.Add(uv.X); Vertices.Add(uv.Y); Vertices.Add(kind);
        Height = Math.Max(Height, p.Y);
        Radius = Math.Max(Radius, MathF.Sqrt(p.X * p.X + p.Z * p.Z));
        return (uint)(Vertices.Count / Stride - 1);
    }

    static (Vector3, Vector3) Basis(Vector3 axis)
    {
        var helper = MathF.Abs(axis.Y) < 0.95f ? Vector3.UnitY : Vector3.UnitX;
        var u = Vector3.Normalize(Vector3.Cross(axis, helper));
        return (u, Vector3.Cross(axis, u));
    }

    // A tapered cylinder (sides around), from a to b.
    public void Branch(Vector3 a, Vector3 b, float ra, float rb, int sides)
    {
        var axis = Vector3.Normalize(b - a);
        var (u, v) = Basis(axis);
        uint start = (uint)(Vertices.Count / Stride);
        for (int i = 0; i <= sides; i++)
        {
            float t = i / (float)sides * MathF.Tau;
            var n = MathF.Cos(t) * u + MathF.Sin(t) * v;
            Add(a + n * ra, n, new Vector2(i / (float)sides, 0), 0);
            Add(b + n * rb, n, new Vector2(i / (float)sides, 1), 0);
        }
        for (uint i = 0; i < sides; i++)
        {
            uint k = start + 2 * i;
            Indices.Add(k); Indices.Add(k + 2); Indices.Add(k + 1);
            Indices.Add(k + 1); Indices.Add(k + 2); Indices.Add(k + 3);
        }
    }

    // A two-sided card centred at c, spanning right and up; its normal leans outward from the trunk.
    public void Card(Vector3 c, Vector3 right, Vector3 up, Vector3 outward, float kind)
    {
        var n = Vector3.Normalize(Vector3.Normalize(Vector3.Cross(right, up)) * 0.3f + outward);
        uint a = Add(c - right - up, n, new Vector2(0, 0), kind), b = Add(c + right - up, n, new Vector2(1, 0), kind);
        uint d = Add(c + right + up, n, new Vector2(1, 1), kind), e = Add(c - right + up, n, new Vector2(0, 1), kind);
        Indices.Add(a); Indices.Add(b); Indices.Add(d);
        Indices.Add(a); Indices.Add(d); Indices.Add(e);
    }
}

static class TreeBuilder
{
    public static TreeMesh Broadleaf(int seed)
    {
        var random = new Random(seed);
        var mesh = new TreeMesh();
        float R() => (float)random.NextDouble();
        var crown = new Vector3(0, 7.5f, 0);
        void Grow(Vector3 start, Vector3 direction, float length, float radius, int depth)
        {
            var end = start + direction * length;
            mesh.Branch(start, end, radius, radius * 0.68f, depth == 0 ? 7 : 5);
            if (depth == 3)
            {
                for (int i = 0; i < 6; i++)
                {
                    var c = end + new Vector3(R() - 0.5f, R() - 0.3f, R() - 0.5f) * 1.6f;
                    var outward = Vector3.Normalize(c - crown + new Vector3(0, 0.6f, 0));
                    float angle = R() * MathF.Tau, tilt = (R() - 0.5f) * 1.2f;
                    var right = new Vector3(MathF.Cos(angle), tilt * 0.3f, MathF.Sin(angle)) * 0.95f;
                    var up = Vector3.Normalize(Vector3.Cross(right, new Vector3(MathF.Sin(angle), tilt, -MathF.Cos(angle)))) * 0.95f;
                    mesh.Card(c, right, up, outward, 1);
                }
                return;
            }
            int children = depth == 0 ? 4 : 3;
            for (int i = 0; i < children; i++)
            {
                float around = (i + R() * 0.6f) / children * MathF.Tau;
                float spread = depth == 0 ? 0.75f : 0.6f + R() * 0.3f;
                var (u, v) = (Vector3.Normalize(Vector3.Cross(direction, MathF.Abs(direction.Y) < 0.9f ? Vector3.UnitY : Vector3.UnitX)), Vector3.Zero);
                v = Vector3.Cross(direction, u);
                var child = Vector3.Normalize(direction * MathF.Cos(spread) + (MathF.Cos(around) * u + MathF.Sin(around) * v) * MathF.Sin(spread) + new Vector3(0, 0.25f, 0));
                var from = start + direction * length * (depth == 0 ? 0.75f + 0.25f * i / children : 1f);
                Grow(from, child, length * (0.62f + R() * 0.12f), radius * 0.55f, depth + 1);
            }
        }
        Grow(Vector3.Zero, Vector3.UnitY, 5.2f, 0.38f, 0);
        return mesh;
    }

    public static TreeMesh Spruce(int seed)
    {
        var random = new Random(seed);
        var mesh = new TreeMesh();
        float R() => (float)random.NextDouble();
        const float height = 16f;
        mesh.Branch(Vector3.Zero, new Vector3(0, height * 0.55f, 0), 0.32f, 0.2f, 7);
        mesh.Branch(new Vector3(0, height * 0.55f, 0), new Vector3(0, height, 0), 0.2f, 0.02f, 5);
        int whorls = 13;
        for (int w = 0; w < whorls; w++)
        {
            float t = w / (float)(whorls - 1);
            float y = height * (0.18f + 0.78f * t);
            float reach = (1 - t) * 3.4f + 0.45f;
            int count = 6;
            for (int i = 0; i < count; i++)
            {
                float around = (i + R() * 0.5f + w * 0.37f) / count * MathF.Tau;
                var dir = new Vector3(MathF.Cos(around), -0.12f - 0.15f * R(), MathF.Sin(around));
                var start = new Vector3(0, y, 0);
                var end = start + dir * reach;
                mesh.Branch(start, end, 0.07f * (1 - t) + 0.02f, 0.015f, 3);
                // Needle cards along the branch, hanging slightly.
                int cards = Math.Max(1, (int)(reach / 0.9f));
                for (int c = 0; c < cards; c++)
                {
                    float along = (c + 0.6f) / cards;
                    var p = start + (end - start) * along + new Vector3(0, -0.15f * along, 0);
                    var side = Vector3.Normalize(Vector3.Cross(dir, Vector3.UnitY));
                    float size = 0.75f * (1 - along * 0.35f) * (0.75f + 0.5f * (1 - t));
                    var outward = Vector3.Normalize(new Vector3(dir.X, 0.35f, dir.Z));
                    mesh.Card(p, side * size, Vector3.Normalize(dir + new Vector3(0, 0.25f, 0)) * size * 0.75f, outward, 2);
                    mesh.Card(p + new Vector3(0, 0.12f, 0), Vector3.Normalize(dir) * size * 0.8f, new Vector3(0, 0.55f, 0) * size, outward, 2);
                }
            }
        }
        // A tip.
        mesh.Card(new Vector3(0, height - 0.4f, 0), new Vector3(0.45f, 0, 0), new Vector3(0, 0.7f, 0), Vector3.UnitY, 2);
        mesh.Card(new Vector3(0, height - 0.4f, 0), new Vector3(0, 0, 0.45f), new Vector3(0, 0.7f, 0), Vector3.UnitY, 2);
        return mesh;
    }
}
