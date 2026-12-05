// An orbit camera: yaw and pitch around a target, a distance, a vertical field of view.
using System;
using OpenTK.Mathematics;

namespace Portfolio.Graphics;

sealed class OrbitCamera
{
    public Vector3 Target = Vector3.Zero;
    public float Yaw = 0.6f, Pitch = 0.25f, Distance = 10f;
    public float MinPitch = -0.2f, MaxPitch = 1.45f, MinDistance = 1f, MaxDistance = 500f;
    public float FieldOfView = MathHelper.DegreesToRadians(55f), Near = 0.1f, Far = 5000f;

    public Vector3 Position => Target + Distance * new Vector3(MathF.Cos(Pitch) * MathF.Sin(Yaw), MathF.Sin(Pitch), MathF.Cos(Pitch) * MathF.Cos(Yaw));
    public Vector3 Forward => Vector3.Normalize(Target - Position);

    public void Rotate(float yaw, float pitch)
    {
        Yaw -= yaw;
        Pitch = Math.Clamp(Pitch + pitch, MinPitch, MaxPitch);
    }

    public void Zoom(float factor) => Distance = Math.Clamp(Distance * factor, MinDistance, MaxDistance);

    public void Pan(int dx, int dy, int viewHeight)
    {
        float scale = 2 * Distance * MathF.Tan(FieldOfView / 2) / Math.Max(viewHeight, 1);
        var right = Vector3.Normalize(Vector3.Cross(Forward, Vector3.UnitY));
        var forwardFlat = Vector3.Normalize(new Vector3(Forward.X, 0, Forward.Z));
        Target += (-dx * right + dy * forwardFlat) * scale;
    }

    public Matrix4 View => Matrix4.LookAt(Position, Target, Vector3.UnitY);
    public Matrix4 Projection(int width, int height) => Matrix4.CreatePerspectiveFieldOfView(FieldOfView, width / (float)Math.Max(height, 1), Near, Far);
    // OpenTK matrices are row-vector style (v * M); GLSL's column-vector M * v uses the same memory.
    public Matrix4 ViewProjection(int width, int height) => View * Projection(width, height);
}
