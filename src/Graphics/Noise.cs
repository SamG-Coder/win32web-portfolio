// The same hash, value noise and fbm as Gl.CommonGlsl, on the CPU, so the app can ask the terrain's
// height where the GPU draws it (tree placement, the camera's target).
using System;

namespace Portfolio.Graphics;

static class Noise
{
    static float Fract(float x) => x - MathF.Floor(x);

    public static float Hash12(float x, float y)
    {
        float a = Fract(x * 0.1031f), b = Fract(y * 0.1031f), c = Fract(x * 0.1031f);
        float d = a * (b + 33.33f) + b * (c + 33.33f) + c * (a + 33.33f);
        a += d; b += d; c += d;
        return Fract((a + b) * c);
    }

    public static float Value(float x, float y)
    {
        float ix = MathF.Floor(x), iy = MathF.Floor(y), fx = x - ix, fy = y - iy;
        float ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
        float a = Hash12(ix, iy), b = Hash12(ix + 1, iy), c = Hash12(ix, iy + 1), d = Hash12(ix + 1, iy + 1);
        return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy;
    }

    public static float Fbm(float x, float y, int octaves)
    {
        float amplitude = 0.5f, sum = 0;
        for (int i = 0; i < octaves; i++)
        {
            sum += amplitude * Value(x, y);
            // p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.03 + 17.1 (GLSL's mat2 is column-major)
            float nx = 0.8f * x + 0.6f * y, ny = -0.6f * x + 0.8f * y;
            x = nx * 2.03f + 17.1f; y = ny * 2.03f + 17.1f;
            amplitude *= 0.5f;
        }
        return sum;
    }
}
