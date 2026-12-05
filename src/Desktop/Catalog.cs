// The apps on the desktop: each has an icon (assets/icons/<id>.png, embedded), a name and a window.
using System;
using System.Collections.Generic;
using System.Windows.Forms;
using Portfolio.Demos;

namespace Portfolio.Desktop;

sealed record DesktopApp(string Id, string Name, string Description, string Inspiration, Func<Form> Create);

static class Catalog
{
    public static readonly IReadOnlyList<DesktopApp> Apps = new DesktopApp[]
    {
        new("clearwater", "ClearWater", "Infinite FFT ocean: three GPU FFT cascades, choppy waves and foam.",
            "SamG-Coder/clearwater, directed-ocean", () => new OceanDemo()),
        new("smartimposter", "SmartImposter", "A forest of thousands of trees: octahedral impostors baked on the GPU, real meshes up close.",
            "SamG-Coder/SmartImposter", () => new ForestDemo()),
        new("lawngrass", "LawnGrass", "A procedural lawn of a quarter of a million blades, swaying in the wind, lit through the blades.",
            "SamG-Coder/LawnGrass", () => new LawnDemo()),
        new("patc", "PATC", "Procedural ASCII path tracing: a path-traced landscape drawn in coloured characters.",
            "SamG-Coder/PATC", () => new AsciiDemo()),
        new("about", "About", "What this is and how it runs.", "", () => new AboutForm()),
    };
}
