# C# Graphics Portfolio on Win32Web

**Live: <https://samg-coder.github.io/win32web-portfolio/>** (Edge or Chrome 137+, WebGL2 and JSPI).

Real-time GPU demos written in **C#**: ordinary .NET WinForms applications using **OpenTK's GLControl** and
OpenGL 3.3, running unchanged in the browser on **[Win32Web](https://github.com/SamG-Coder/runtime)**. Win32Web is
the CoreCLR runtime compiled to WebAssembly, with the Win32 API (user32, gdi32, GDI+, uxtheme, glfw3, opengl32)
implemented as JavaScript hosts, and OpenGL 3.3 translated to WebGL2.

The page opens on a desktop. Double-click an icon (or select it and press Enter) to start an app. Every app
runs at the display's frame rate (about 80-90 fps in headless Edge).

![Desktop](docs/screenshots/desktop.png)

| | |
|---|---|
| ![ClearWater](docs/icons/clearwater-256.png) | **ClearWater: FFT ocean.** Tessendorf waves on the GPU: three cascades (250 m, 37 m, 7 m), each a 256² inverse FFT done as 16 Stockham passes over RGBA32F textures, all cascades at once with multiple render targets. Choppy displacement, normals and the Jacobian (foam where the surface folds). Based on [clearwater](https://github.com/SamG-Coder/clearwater) and [directed-ocean](https://github.com/SamG-Coder/directed-ocean). |
| ![SmartImposter](docs/icons/smartimposter-256.png) | **SmartImposter: octahedral impostor forest.** About 27,000 trees of two procedural species. Each species is baked once on the GPU into 8×8 hemi-octahedral views (colour + coverage, normal + depth). Far trees are one quad each: the three nearest views, blended per pixel with parallax correction and written at their recorded depth. Near trees are real meshes, cross-faded by dithering. Based on [SmartImposter](https://github.com/SamG-Coder/SmartImposter). |
| ![LawnGrass](docs/icons/lawngrass-256.png) | **LawnGrass: procedural lawn.** A quarter of a million real blades in one instanced draw, placed by hashing world cells around the camera, bent by travelling wind gusts, lit with light transmitted through backlit blades, with optional mowing stripes. Based on [LawnGrass](https://github.com/SamG-Coder/LawnGrass). |
| ![PATC](docs/icons/patc-256.png) | **PATC: procedural ASCII path tracing.** A mountain lake path-traced on the GPU (sun with traced shadows, a diffuse bounce, a mirror lake), accumulated while the camera is still, then drawn as coloured characters. The glyph atlas is drawn with GDI+ (`Graphics.DrawString` into a `Bitmap`), sorted by measured ink and uploaded with `LockBits`. Based on [PATC](https://github.com/SamG-Coder/PATC). |

| ClearWater | SmartImposter |
|---|---|
| ![](docs/screenshots/clearwater.png) | ![](docs/screenshots/smartimposter.png) |
| **LawnGrass** | **PATC** |
| ![](docs/screenshots/lawngrass.png) | ![](docs/screenshots/patc.png) |

## How it is built

- `src/`: the C# application. `Desktop/` holds the desktop (a borderless WinForms window under the app windows,
  drawn with GDI+) and the app catalog. `Demos/` holds the demos (each a `GLDemoForm`: a GLControl, a settings
  panel of TrackBars, a StatusStrip). `Graphics/` holds the small GL helpers.
- `assets/icons/`: the desktop icons, rendered from WebGL scenes by `tools/icons.html` / `tools/render-icons.mjs`.
- `host/`: the Win32Web host the app runs on (`host/SOURCE.txt` says which version), and the page (`host/wwwroot`).

Building needs a Win32Web runtime checkout (SamG-Coder/runtime, branch `Win32Web/main`) with its browser-wasm
runtime pack built. Clone this repository into `src/mono/sample/wasm/Win32Web.Portfolio` of that checkout, then:

```powershell
.\dotnet.cmd publish -c Release src\mono\sample\wasm\Win32Web.Portfolio\Win32Web.Portfolio.csproj -o site
node win32web\serve.mjs site\wwwroot 5290
```

`?open=clearwater` (or `smartimposter`, `lawngrass`, `patc`, `about`) starts an app directly;
`?width=1600&height=900` picks the screen; `` ` `` opens the console.

Third-party components: see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
