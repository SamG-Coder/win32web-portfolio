// Win32Web: OpenGL on WebGL2 (the graphics path for OpenGL apps: OpenTK's GLControl, GLFW, WGL).
//
// The OpenGL 3.3 core profile entry points an app reaches through a GetProcAddress
// (glfwGetProcAddress, wglGetProcAddress), each a function in the runtime's table that calls the
// current context's WebGL2RenderingContext directly. A context draws into a WebGL2 canvas laid over
// its window's client area, inside the window's presenter element (presenter-page.mjs), so the
// browser composites it on the GPU with the window: no pixels pass through wasm memory or the GDI
// surface. Buffer and texture uploads read the app's memory in place (WebGL2's srcOffset overloads),
// with no intermediate copy.
//
// Mapping (OpenGL 3.3 core -> WebGL 2.0 = OpenGL ES 3.0):
//  - Object names (glGen*) are the app's integers; each maps to its WebGL object.
//  - GLSL "#version 330 core" (or 300-330) becomes "#version 300 es" with highp default precisions.
//    Other versions are refused with a named error (the info log says why).
//  - Client-side vertex and index arrays (a pointer with no buffer bound) do not exist in WebGL2:
//    named error. So do glPolygonMode other than GL_FILL, glMapBuffer*, and every entry not listed
//    here: GetProcAddress answers NULL for it, as a driver does for an entry it does not export.
//  - glGetString(GL_VERSION) answers "3.3.0 WebGL 2.0 (Win32Web)": the profile the entries implement.
//
// Frame accounting: each context counts SwapBuffers (frames the app drew) and, once per animation
// frame, whether a new frame was swapped since the last one (frames the browser presented), and the
// GL calls made per frame. stats() reports them; the probe logs them every two seconds.

const GL_VENDOR = 0x1F00, GL_RENDERER = 0x1F01, GL_VERSION = 0x1F02, GL_EXTENSIONS = 0x1F03, GL_SHADING_LANGUAGE_VERSION = 0x8B8C;
const GL_NUM_EXTENSIONS = 0x821D, GL_MAJOR_VERSION = 0x821B, GL_MINOR_VERSION = 0x821C, GL_CONTEXT_PROFILE_MASK = 0x9126, GL_CONTEXT_FLAGS = 0x821E;
const GL_FLOAT = 0x1406, GL_FILL = 0x1B02;
const GL_COMPILE_STATUS = 0x8B81, GL_LINK_STATUS = 0x8B82, GL_INFO_LOG_LENGTH = 0x8B84, GL_SHADER_SOURCE_LENGTH = 0x8B88;
const GL_ACTIVE_UNIFORMS = 0x8B86, GL_ACTIVE_ATTRIBUTES = 0x8B89, GL_SHADER_TYPE = 0x8B4F, GL_DELETE_STATUS = 0x8B80, GL_ATTACHED_SHADERS = 0x8B85, GL_VALIDATE_STATUS = 0x8B83;
const GL_ACTIVE_UNIFORM_MAX_LENGTH = 0x8B87, GL_ACTIVE_ATTRIBUTE_MAX_LENGTH = 0x8B8A;
const GL_ARRAY_BUFFER_BINDING = 0x8894, GL_ELEMENT_ARRAY_BUFFER_BINDING = 0x8895, GL_CURRENT_PROGRAM = 0x8B8D, GL_VERTEX_ARRAY_BINDING = 0x85B5;
const GL_TEXTURE_BINDING_2D = 0x8069, GL_FRAMEBUFFER_BINDING = 0x8CA6, GL_RENDERBUFFER_BINDING = 0x8CA7, GL_VIEWPORT = 0x0BA2, GL_SCISSOR_BOX = 0x0C10;

export function createOpenGLHost({ memory, log, scale = () => 1 } = {}) {
    // Views of the app's memory, renewed when it grows.
    let buffer = null, u8, i32, u32, f32;
    const heap = () => {
        if (buffer !== memory.buffer) { buffer = memory.buffer; u8 = new Uint8Array(buffer); i32 = new Int32Array(buffer); u32 = new Uint32Array(buffer); f32 = new Float32Array(buffer); }
    };
    const cString = address => { heap(); let end = address >>> 0; while (u8[end]) end++; return new TextDecoder().decode(u8.subarray(address >>> 0, end)); };
    const writeInts = (address, values) => { heap(); values.forEach((v, i) => { i32[(address >>> 2) + i] = v; }); };
    // Constant strings glGetString returns, in the app's memory (allocated once, as a driver's are).
    const strings = new Map();
    let stringArena = 0, stringNext = 0;
    function constantString(text) {
        if (strings.has(text)) return strings.get(text);
        const bytes = new TextEncoder().encode(text + '\0');
        if (!stringArena || stringNext + bytes.length > stringArena + 65536) { stringArena = memory.grow(1) * 65536; stringNext = stringArena; }
        const at = stringNext; stringNext += (bytes.length + 3) & ~3;
        heap(); u8.set(bytes, at);
        strings.set(text, at);
        return at;
    }

    // ---- contexts ----------------------------------------------------------------------------
    let current = null;
    const contexts = new Set();
    const noContext = name => { throw Error(`opengl32: ${name} called with no current OpenGL context`); };
    // attributes: { depth, stencil, antialias, alpha }. The caller places the canvas (attach()).
    function createContext(attributes = {}) {
        const canvas = document.createElement('canvas');
        canvas.width = 1; canvas.height = 1;
        canvas.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;display:none';
        const gl = canvas.getContext('webgl2', { depth: attributes.depth ?? true, stencil: attributes.stencil ?? false,
            antialias: attributes.antialias ?? false, alpha: attributes.alpha ?? false, premultipliedAlpha: false,
            preserveDrawingBuffer: false, powerPreference: 'high-performance' });
        if (!gl) throw Error('opengl32: this browser has no WebGL2 (Edge/Chrome 56+ required)');
        // OpenGL 3.3 core makes the float formats (R/RG/RGBA 16F and 32F, R11F_G11F_B10F) colour-renderable
        // and filterable; WebGL2 has them behind extensions. A framebuffer with one attached is
        // incomplete without them, so a browser lacking them reports it when the app checks, as GL would.
        gl.getExtension('EXT_color_buffer_float');
        gl.getExtension('OES_texture_float_linear');
        gl.getExtension('EXT_float_blend');
        const context = {
            canvas, gl,
            names: { buffer: new Map(), texture: new Map(), vertexArray: new Map([[0, null]]), program: new Map(), framebuffer: new Map(), renderbuffer: new Map(), sampler: new Map(), query: new Map() },
            next: 1,
            uniforms: new Map(),     // program name -> { byName: Map(name -> location int), byInt: Map(int -> WebGLUniformLocation) }
            shaderSources: new Map(),
            frames: 0, presented: 0, calls: 0, lastFrame: 0, lastPresented: 0, callsAtFrame: 0, callsPerFrame: 0,
            swapInterval: 1,
        };
        // Presented frames: once per animation frame, whether the app swapped a new frame since the last.
        const tick = () => { if (!contexts.has(context)) return;
            if (context.frames !== context.lastPresented) { context.presented++; context.lastPresented = context.frames; }
            requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
        contexts.add(context);
        return context;
    }
    function destroyContext(context) {
        contexts.delete(context);
        if (current === context) current = null;
        context.gl.getExtension('WEBGL_lose_context')?.loseContext();
        context.canvas.remove();
    }
    const makeCurrent = context => { current = context ?? null; };
    // A swap: the canvas presents what was drawn when the page next composites (preserveDrawingBuffer
    // false), as a double-buffered swap shows the back buffer at the next refresh.
    function swap(context) {
        context.frames++;
        context.callsPerFrame = context.calls - context.callsAtFrame;
        context.callsAtFrame = context.calls;
    }
    // Places a context's canvas over a client rectangle: element is the window's presenter element,
    // left/top the client area's offset from it and width/height its size, in device pixels.
    function place(context, element, left, top, width, height, visible) {
        const { canvas } = context, s = scale();
        if (!element || !visible) { canvas.style.display = 'none'; return; }
        if (canvas.parentNode !== element) element.append(canvas);
        if (canvas.width !== width || canvas.height !== height) { canvas.width = Math.max(1, width); canvas.height = Math.max(1, height); }
        const style = canvas.style;
        style.left = left / s + 'px'; style.top = top / s + 'px';
        style.width = width / s + 'px'; style.height = height / s + 'px';
        style.display = 'block';
    }
    function stats() {
        return [...contexts].map(c => ({ frames: c.frames, presented: c.presented, callsPerFrame: c.callsPerFrame, width: c.canvas.width, height: c.canvas.height }));
    }

    // ---- object names ------------------------------------------------------------------------
    const objectOf = (kind, name) => {
        if ((name >>> 0) === 0) return null;
        const object = current.names[kind].get(name >>> 0);
        if (object === undefined) throw Error(`opengl32: ${kind} ${name >>> 0} was not generated by glGen* in this context`);
        return object;
    };
    function generate(kind, count, pointer, create) {
        heap();
        for (let i = 0; i < count; i++) { const name = current.next++; current.names[kind].set(name, create()); i32[(pointer >>> 2) + i] = name; }
    }
    function remove(kind, count, pointer, destroy) {
        heap();
        for (let i = 0; i < count; i++) {
            const name = u32[(pointer >>> 2) + i];
            const object = current.names[kind].get(name);
            if (object) destroy(object);
            current.names[kind].delete(name);
        }
    }

    // ---- GLSL --------------------------------------------------------------------------------
    const translateShader = source => {
        const match = /^\s*#version\s+(\d+)(\s+\w+)?/m.exec(source);
        const version = match ? +match[1] : 110;
        if (match && /\bes\b/.test(match[2] ?? '') && version === 300) return source;
        if (version < 130 || version > 330)
            return { error: `Win32Web OpenGL: GLSL #version ${version}${match?.[2] ?? ''} is not translated to WebGL2 (GLSL ES 3.00); versions 130-330 are` };
        const body = match ? source.slice(0, match.index) + source.slice(match.index + match[0].length) : source;
        return '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler3D;\nprecision highp samplerCube;\nprecision highp sampler2DArray;\nprecision highp sampler2DShadow;\n'
            + body.replace(/\blayout\s*\(\s*location\s*=\s*(\d+)\s*\)\s*out\b/g, 'layout(location = $1) out');
    };

    // ---- entry points ------------------------------------------------------------------------
    // name -> [result type, parameter types, implementation]. Types: i32, u32, p32, f32, f64.
    const g = () => current.gl;
    const entries = {
        // state
        glGetError: ['u32', '', () => g().getError()],
        glEnable: ['void', 'u32', cap => g().enable(cap)],
        glDisable: ['void', 'u32', cap => g().disable(cap)],
        glIsEnabled: ['i32', 'u32', cap => g().isEnabled(cap) ? 1 : 0],
        glViewport: ['void', 'i32,i32,i32,i32', (x, y, w, h) => g().viewport(x, y, w, h)],
        glScissor: ['void', 'i32,i32,i32,i32', (x, y, w, h) => g().scissor(x, y, w, h)],
        glClear: ['void', 'u32', mask => g().clear(mask)],
        glClearColor: ['void', 'f32,f32,f32,f32', (r, gg, b, a) => g().clearColor(r, gg, b, a)],
        glClearDepth: ['void', 'f64', d => g().clearDepth(d)],
        glClearDepthf: ['void', 'f32', d => g().clearDepth(d)],
        glClearStencil: ['void', 'i32', s => g().clearStencil(s)],
        glColorMask: ['void', 'i32,i32,i32,i32', (r, gg, b, a) => g().colorMask(!!r, !!gg, !!b, !!a)],
        glDepthMask: ['void', 'i32', f => g().depthMask(!!f)],
        glDepthFunc: ['void', 'u32', f => g().depthFunc(f)],
        glDepthRange: ['void', 'f64,f64', (n, f) => g().depthRange(n, f)],
        glDepthRangef: ['void', 'f32,f32', (n, f) => g().depthRange(n, f)],
        glBlendFunc: ['void', 'u32,u32', (s, d) => g().blendFunc(s, d)],
        glBlendFuncSeparate: ['void', 'u32,u32,u32,u32', (a, b, c, d) => g().blendFuncSeparate(a, b, c, d)],
        glBlendEquation: ['void', 'u32', m => g().blendEquation(m)],
        glBlendEquationSeparate: ['void', 'u32,u32', (a, b) => g().blendEquationSeparate(a, b)],
        glBlendColor: ['void', 'f32,f32,f32,f32', (r, gg, b, a) => g().blendColor(r, gg, b, a)],
        glCullFace: ['void', 'u32', m => g().cullFace(m)],
        glFrontFace: ['void', 'u32', m => g().frontFace(m)],
        glLineWidth: ['void', 'f32', w => g().lineWidth(w)],
        glPolygonOffset: ['void', 'f32,f32', (f, u) => g().polygonOffset(f, u)],
        glPolygonMode: ['void', 'u32,u32', (face, mode) => { if (mode !== GL_FILL) throw Error('opengl32: glPolygonMode other than GL_FILL has no WebGL2 equivalent'); }],
        glStencilFunc: ['void', 'u32,i32,u32', (f, r, m) => g().stencilFunc(f, r, m)],
        glStencilFuncSeparate: ['void', 'u32,u32,i32,u32', (face, f, r, m) => g().stencilFuncSeparate(face, f, r, m)],
        glStencilOp: ['void', 'u32,u32,u32', (a, b, c) => g().stencilOp(a, b, c)],
        glStencilOpSeparate: ['void', 'u32,u32,u32,u32', (face, a, b, c) => g().stencilOpSeparate(face, a, b, c)],
        glStencilMask: ['void', 'u32', m => g().stencilMask(m)],
        glHint: ['void', 'u32,u32', (t, m) => g().hint(t, m)],
        glPixelStorei: ['void', 'u32,i32', (p, v) => g().pixelStorei(p, v)],
        glFlush: ['void', '', () => g().flush()],
        glFinish: ['void', '', () => g().finish()],
        glGetString: ['p32', 'u32', name => {
            switch (name) {
                case GL_VENDOR: return constantString('Win32Web');
                case GL_RENDERER: return constantString('WebGL 2.0 (' + (g().getParameter(g().RENDERER)) + ')');
                case GL_VERSION: return constantString('3.3.0 WebGL 2.0 (Win32Web)');
                case GL_SHADING_LANGUAGE_VERSION: return constantString('3.30 (translated to GLSL ES 3.00)');
                case GL_EXTENSIONS: return constantString('');
                default: g().getString?.(name); return 0;
            }
        }],
        glGetStringi: ['p32', 'u32,u32', (name, index) => { throw Error(`opengl32: glGetStringi(0x${name.toString(16)}, ${index}): no extensions are exposed`); }],
        glGetIntegerv: ['void', 'u32,p32', (name, pointer) => getv(name, pointer, false)],
        glGetFloatv: ['void', 'u32,p32', (name, pointer) => getv(name, pointer, true)],
        glGetBooleanv: ['void', 'u32,p32', (name, pointer) => { heap(); const v = g().getParameter(name); u8[pointer >>> 0] = v ? 1 : 0; }],
        // buffers
        glGenBuffers: ['void', 'i32,p32', (n, p) => generate('buffer', n, p, () => g().createBuffer())],
        glDeleteBuffers: ['void', 'i32,p32', (n, p) => remove('buffer', n, p, o => g().deleteBuffer(o))],
        glBindBuffer: ['void', 'u32,u32', (t, b) => g().bindBuffer(t, objectOf('buffer', b))],
        glBindBufferBase: ['void', 'u32,u32,u32', (t, i, b) => g().bindBufferBase(t, i, objectOf('buffer', b))],
        glBindBufferRange: ['void', 'u32,u32,u32,i32,i32', (t, i, b, o, s) => g().bindBufferRange(t, i, objectOf('buffer', b), o, s)],
        glBufferData: ['void', 'u32,i32,p32,u32', (t, size, data, usage) => { heap();
            if ((data >>> 0) === 0) g().bufferData(t, size, usage); else g().bufferData(t, u8, usage, data >>> 0, size); }],
        glBufferSubData: ['void', 'u32,i32,i32,p32', (t, offset, size, data) => { heap(); g().bufferSubData(t, offset, u8, data >>> 0, size); }],
        glIsBuffer: ['i32', 'u32', b => current.names.buffer.has(b >>> 0) ? 1 : 0],
        // vertex arrays
        glGenVertexArrays: ['void', 'i32,p32', (n, p) => generate('vertexArray', n, p, () => g().createVertexArray())],
        glDeleteVertexArrays: ['void', 'i32,p32', (n, p) => remove('vertexArray', n, p, o => g().deleteVertexArray(o))],
        glBindVertexArray: ['void', 'u32', a => g().bindVertexArray(objectOf('vertexArray', a))],
        glEnableVertexAttribArray: ['void', 'u32', i => g().enableVertexAttribArray(i)],
        glDisableVertexAttribArray: ['void', 'u32', i => g().disableVertexAttribArray(i)],
        glVertexAttribPointer: ['void', 'u32,i32,u32,i32,i32,p32', (i, size, type, normalized, stride, offset) => {
            if (!g().getParameter(g().ARRAY_BUFFER_BINDING)) throw Error('opengl32: glVertexAttribPointer with no GL_ARRAY_BUFFER bound (client-side arrays) has no WebGL2 equivalent');
            g().vertexAttribPointer(i, size, type, !!normalized, stride, offset >>> 0); }],
        glVertexAttribIPointer: ['void', 'u32,i32,u32,i32,p32', (i, size, type, stride, offset) => g().vertexAttribIPointer(i, size, type, stride, offset >>> 0)],
        glVertexAttribDivisor: ['void', 'u32,u32', (i, d) => g().vertexAttribDivisor(i, d)],
        glVertexAttrib1f: ['void', 'u32,f32', (i, x) => g().vertexAttrib1f(i, x)],
        glVertexAttrib2f: ['void', 'u32,f32,f32', (i, x, y) => g().vertexAttrib2f(i, x, y)],
        glVertexAttrib3f: ['void', 'u32,f32,f32,f32', (i, x, y, z) => g().vertexAttrib3f(i, x, y, z)],
        glVertexAttrib4f: ['void', 'u32,f32,f32,f32,f32', (i, x, y, z, w) => g().vertexAttrib4f(i, x, y, z, w)],
        // drawing
        glDrawArrays: ['void', 'u32,i32,i32', (m, first, count) => g().drawArrays(m, first, count)],
        glDrawArraysInstanced: ['void', 'u32,i32,i32,i32', (m, first, count, n) => g().drawArraysInstanced(m, first, count, n)],
        glDrawElements: ['void', 'u32,i32,u32,p32', (m, count, type, offset) => {
            if (!g().getParameter(g().ELEMENT_ARRAY_BUFFER_BINDING)) throw Error('opengl32: glDrawElements with no GL_ELEMENT_ARRAY_BUFFER bound (client-side indices) has no WebGL2 equivalent');
            g().drawElements(m, count, type, offset >>> 0); }],
        glDrawElementsInstanced: ['void', 'u32,i32,u32,p32,i32', (m, count, type, offset, n) => g().drawElementsInstanced(m, count, type, offset >>> 0, n)],
        glDrawRangeElements: ['void', 'u32,u32,u32,i32,u32,p32', (m, s, e, count, type, offset) => g().drawRangeElements(m, s, e, count, type, offset >>> 0)],
        glDrawBuffers: ['void', 'i32,p32', (n, p) => { heap(); g().drawBuffers([...u32.subarray(p >>> 2, (p >>> 2) + n)]); }],
        glReadBuffer: ['void', 'u32', m => g().readBuffer(m)],
        glReadPixels: ['void', 'i32,i32,i32,i32,u32,u32,p32', (x, y, w, h, format, type, p) => { heap();
            g().readPixels(x, y, w, h, format, type, type === GL_FLOAT ? f32 : u8, type === GL_FLOAT ? (p >>> 2) : p >>> 0); }],
        // textures
        glGenTextures: ['void', 'i32,p32', (n, p) => generate('texture', n, p, () => g().createTexture())],
        glDeleteTextures: ['void', 'i32,p32', (n, p) => remove('texture', n, p, o => g().deleteTexture(o))],
        glBindTexture: ['void', 'u32,u32', (t, tex) => g().bindTexture(t, objectOf('texture', tex))],
        glActiveTexture: ['void', 'u32', u => g().activeTexture(u)],
        glTexParameteri: ['void', 'u32,u32,i32', (t, p, v) => g().texParameteri(t, p, v)],
        glTexParameterf: ['void', 'u32,u32,f32', (t, p, v) => g().texParameterf(t, p, v)],
        glTexParameteriv: ['void', 'u32,u32,p32', (t, p, v) => { heap(); g().texParameteri(t, p, i32[v >>> 2]); }],
        glTexParameterfv: ['void', 'u32,u32,p32', (t, p, v) => { heap(); g().texParameterf(t, p, f32[v >>> 2]); }],
        glTexImage2D: ['void', 'u32,i32,i32,i32,i32,i32,u32,u32,p32', (t, level, internal, w, h, border, format, type, p) => { heap();
            if ((p >>> 0) === 0) g().texImage2D(t, level, internal, w, h, border, format, type, null);
            else g().texImage2D(t, level, internal, w, h, border, format, type, type === GL_FLOAT ? f32 : u8, type === GL_FLOAT ? (p >>> 2) : p >>> 0); }],
        glTexSubImage2D: ['void', 'u32,i32,i32,i32,i32,i32,u32,u32,p32', (t, level, x, y, w, h, format, type, p) => { heap();
            g().texSubImage2D(t, level, x, y, w, h, format, type, type === GL_FLOAT ? f32 : u8, type === GL_FLOAT ? (p >>> 2) : p >>> 0); }],
        glTexImage3D: ['void', 'u32,i32,i32,i32,i32,i32,i32,u32,u32,p32', (t, level, internal, w, h, d, border, format, type, p) => { heap();
            if ((p >>> 0) === 0) g().texImage3D(t, level, internal, w, h, d, border, format, type, null);
            else g().texImage3D(t, level, internal, w, h, d, border, format, type, type === GL_FLOAT ? f32 : u8, type === GL_FLOAT ? (p >>> 2) : p >>> 0); }],
        glTexStorage2D: ['void', 'u32,i32,u32,i32,i32', (t, levels, internal, w, h) => g().texStorage2D(t, levels, internal, w, h)],
        glGenerateMipmap: ['void', 'u32', t => g().generateMipmap(t)],
        glCopyTexSubImage2D: ['void', 'u32,i32,i32,i32,i32,i32,i32,i32', (t, l, xo, yo, x, y, w, h) => g().copyTexSubImage2D(t, l, xo, yo, x, y, w, h)],
        glIsTexture: ['i32', 'u32', t => current.names.texture.has(t >>> 0) ? 1 : 0],
        // samplers
        glGenSamplers: ['void', 'i32,p32', (n, p) => generate('sampler', n, p, () => g().createSampler())],
        glDeleteSamplers: ['void', 'i32,p32', (n, p) => remove('sampler', n, p, o => g().deleteSampler(o))],
        glBindSampler: ['void', 'u32,u32', (u, s) => g().bindSampler(u, objectOf('sampler', s))],
        glSamplerParameteri: ['void', 'u32,u32,i32', (s, p, v) => g().samplerParameteri(objectOf('sampler', s), p, v)],
        glSamplerParameterf: ['void', 'u32,u32,f32', (s, p, v) => g().samplerParameterf(objectOf('sampler', s), p, v)],
        // shaders and programs (one namespace, as in OpenGL)
        glCreateShader: ['u32', 'u32', type => { const name = current.next++; current.names.program.set(name, g().createShader(type)); return name; }],
        glDeleteShader: ['void', 'u32', s => { if (s) { g().deleteShader(objectOf('program', s)); current.names.program.delete(s); } }],
        glShaderSource: ['void', 'u32,i32,p32,p32', (s, count, strings, lengths) => {
            heap(); let source = '';
            for (let i = 0; i < count; i++) {
                const at = u32[(strings >>> 2) + i], length = lengths ? i32[(lengths >>> 2) + i] : -1;
                source += length < 0 ? cString(at) : new TextDecoder().decode(u8.subarray(at, at + length));
            }
            const translated = translateShader(source);
            current.shaderSources.set(s >>> 0, translated);
            g().shaderSource(objectOf('program', s), typeof translated === 'string' ? translated : '#version 300 es\n#error ' + translated.error + '\n');
        }],
        glCompileShader: ['void', 'u32', s => g().compileShader(objectOf('program', s))],
        glGetShaderiv: ['void', 'u32,u32,p32', (s, name, p) => { const shader = objectOf('program', s), gl = g(); let v;
            switch (name) {
                case GL_INFO_LOG_LENGTH: { const log = shaderLog(s); v = log ? log.length + 1 : 0; break; }
                case GL_SHADER_SOURCE_LENGTH: v = (gl.getShaderSource(shader) ?? '').length + 1; break;
                case GL_COMPILE_STATUS: v = gl.getShaderParameter(shader, name) ? 1 : 0; break;
                default: { const r = gl.getShaderParameter(shader, name); v = typeof r === 'boolean' ? +r : r; }
            }
            writeInts(p, [v]); }],
        glGetShaderInfoLog: ['void', 'u32,i32,p32,p32', (s, size, lengthOut, logOut) => writeLog(shaderLog(s), size, lengthOut, logOut)],
        glCreateProgram: ['u32', '', () => { const name = current.next++; current.names.program.set(name, g().createProgram()); return name; }],
        glDeleteProgram: ['void', 'u32', p => { if (p) { g().deleteProgram(objectOf('program', p)); current.names.program.delete(p); current.uniforms.delete(p); } }],
        glAttachShader: ['void', 'u32,u32', (p, s) => g().attachShader(objectOf('program', p), objectOf('program', s))],
        glDetachShader: ['void', 'u32,u32', (p, s) => g().detachShader(objectOf('program', p), objectOf('program', s))],
        glLinkProgram: ['void', 'u32', p => { g().linkProgram(objectOf('program', p)); current.uniforms.set(p >>> 0, { byName: new Map(), byInt: new Map(), next: 0 }); }],
        glValidateProgram: ['void', 'u32', p => g().validateProgram(objectOf('program', p))],
        glUseProgram: ['void', 'u32', p => g().useProgram(objectOf('program', p))],
        glGetProgramiv: ['void', 'u32,u32,p32', (p, name, out) => { const program = objectOf('program', p), gl = g(); let v;
            switch (name) {
                case GL_INFO_LOG_LENGTH: { const log = gl.getProgramInfoLog(program); v = log ? log.length + 1 : 0; break; }
                case GL_ACTIVE_UNIFORM_MAX_LENGTH: case GL_ACTIVE_ATTRIBUTE_MAX_LENGTH: {
                    const uniform = name === GL_ACTIVE_UNIFORM_MAX_LENGTH, n = gl.getProgramParameter(program, uniform ? GL_ACTIVE_UNIFORMS : GL_ACTIVE_ATTRIBUTES);
                    v = 0; for (let i = 0; i < n; i++) v = Math.max(v, ((uniform ? gl.getActiveUniform(program, i) : gl.getActiveAttrib(program, i))?.name.length ?? 0) + 1); break; }
                default: { const r = gl.getProgramParameter(program, name); v = typeof r === 'boolean' ? +r : r; }
            }
            writeInts(out, [v]); }],
        glGetProgramInfoLog: ['void', 'u32,i32,p32,p32', (p, size, lengthOut, logOut) => writeLog(g().getProgramInfoLog(objectOf('program', p)), size, lengthOut, logOut)],
        glGetAttribLocation: ['i32', 'u32,p32', (p, name) => g().getAttribLocation(objectOf('program', p), cString(name))],
        glBindAttribLocation: ['void', 'u32,u32,p32', (p, i, name) => g().bindAttribLocation(objectOf('program', p), i, cString(name))],
        glGetUniformLocation: ['i32', 'u32,p32', (p, nameAt) => {
            const table = current.uniforms.get(p >>> 0), name = cString(nameAt);
            if (!table) throw Error(`opengl32: glGetUniformLocation on program ${p} before glLinkProgram`);
            if (table.byName.has(name)) return table.byName.get(name);
            const location = g().getUniformLocation(objectOf('program', p), name);
            if (!location) { table.byName.set(name, -1); return -1; }
            // Locations are per program in OpenGL; one integer space per context here, so a location
            // used with the wrong program is caught rather than silently reaching another uniform.
            const id = current.nextUniform = (current.nextUniform ?? 0) + 1;
            table.byName.set(name, id); (current.uniformObjects ??= new Map()).set(id, location);
            return id;
        }],
        glGetUniformBlockIndex: ['u32', 'u32,p32', (p, name) => g().getUniformBlockIndex(objectOf('program', p), cString(name))],
        glUniformBlockBinding: ['void', 'u32,u32,u32', (p, i, b) => g().uniformBlockBinding(objectOf('program', p), i, b)],
        glUniform1i: ['void', 'i32,i32', (l, a) => g().uniform1i(uniform(l), a)],
        glUniform2i: ['void', 'i32,i32,i32', (l, a, b) => g().uniform2i(uniform(l), a, b)],
        glUniform3i: ['void', 'i32,i32,i32,i32', (l, a, b, c) => g().uniform3i(uniform(l), a, b, c)],
        glUniform4i: ['void', 'i32,i32,i32,i32,i32', (l, a, b, c, d) => g().uniform4i(uniform(l), a, b, c, d)],
        glUniform1f: ['void', 'i32,f32', (l, a) => g().uniform1f(uniform(l), a)],
        glUniform2f: ['void', 'i32,f32,f32', (l, a, b) => g().uniform2f(uniform(l), a, b)],
        glUniform3f: ['void', 'i32,f32,f32,f32', (l, a, b, c) => g().uniform3f(uniform(l), a, b, c)],
        glUniform4f: ['void', 'i32,f32,f32,f32,f32', (l, a, b, c, d) => g().uniform4f(uniform(l), a, b, c, d)],
        glUniform1iv: ['void', 'i32,i32,p32', (l, n, p) => { heap(); g().uniform1iv(uniform(l), i32, p >>> 2, n); }],
        glUniform1fv: ['void', 'i32,i32,p32', (l, n, p) => { heap(); g().uniform1fv(uniform(l), f32, p >>> 2, n); }],
        glUniform2fv: ['void', 'i32,i32,p32', (l, n, p) => { heap(); g().uniform2fv(uniform(l), f32, p >>> 2, 2 * n); }],
        glUniform3fv: ['void', 'i32,i32,p32', (l, n, p) => { heap(); g().uniform3fv(uniform(l), f32, p >>> 2, 3 * n); }],
        glUniform4fv: ['void', 'i32,i32,p32', (l, n, p) => { heap(); g().uniform4fv(uniform(l), f32, p >>> 2, 4 * n); }],
        glUniformMatrix2fv: ['void', 'i32,i32,i32,p32', (l, n, t, p) => { heap(); g().uniformMatrix2fv(uniform(l), !!t, f32, p >>> 2, 4 * n); }],
        glUniformMatrix3fv: ['void', 'i32,i32,i32,p32', (l, n, t, p) => { heap(); g().uniformMatrix3fv(uniform(l), !!t, f32, p >>> 2, 9 * n); }],
        glUniformMatrix4fv: ['void', 'i32,i32,i32,p32', (l, n, t, p) => { heap(); g().uniformMatrix4fv(uniform(l), !!t, f32, p >>> 2, 16 * n); }],
        // framebuffers
        glGenFramebuffers: ['void', 'i32,p32', (n, p) => generate('framebuffer', n, p, () => g().createFramebuffer())],
        glDeleteFramebuffers: ['void', 'i32,p32', (n, p) => remove('framebuffer', n, p, o => g().deleteFramebuffer(o))],
        glBindFramebuffer: ['void', 'u32,u32', (t, f) => g().bindFramebuffer(t, objectOf('framebuffer', f))],
        glFramebufferTexture2D: ['void', 'u32,u32,u32,u32,i32', (t, a, tt, tex, l) => g().framebufferTexture2D(t, a, tt, objectOf('texture', tex), l)],
        glFramebufferRenderbuffer: ['void', 'u32,u32,u32,u32', (t, a, rt, rb) => g().framebufferRenderbuffer(t, a, rt, objectOf('renderbuffer', rb))],
        glCheckFramebufferStatus: ['u32', 'u32', t => g().checkFramebufferStatus(t)],
        glBlitFramebuffer: ['void', 'i32,i32,i32,i32,i32,i32,i32,i32,u32,u32', (a, b, c, d, e, f, gg, h, mask, filter) => g().blitFramebuffer(a, b, c, d, e, f, gg, h, mask, filter)],
        glGenRenderbuffers: ['void', 'i32,p32', (n, p) => generate('renderbuffer', n, p, () => g().createRenderbuffer())],
        glDeleteRenderbuffers: ['void', 'i32,p32', (n, p) => remove('renderbuffer', n, p, o => g().deleteRenderbuffer(o))],
        glBindRenderbuffer: ['void', 'u32,u32', (t, r) => g().bindRenderbuffer(t, objectOf('renderbuffer', r))],
        glRenderbufferStorage: ['void', 'u32,u32,i32,i32', (t, f, w, h) => g().renderbufferStorage(t, f, w, h)],
        glRenderbufferStorageMultisample: ['void', 'u32,i32,u32,i32,i32', (t, s, f, w, h) => g().renderbufferStorageMultisample(t, s, f, w, h)],
    };
    function uniform(location) {
        if (location === -1) return null; // OpenGL ignores location -1
        const object = current.uniformObjects?.get(location);
        if (!object) throw Error(`opengl32: uniform location ${location} was not returned by glGetUniformLocation`);
        return object;
    }
    function shaderLog(s) {
        const translated = current.shaderSources.get(s >>> 0);
        if (translated && typeof translated !== 'string') return translated.error;
        return g().getShaderInfoLog(objectOf('program', s)) ?? '';
    }
    function writeLog(text, size, lengthOut, logOut) {
        heap();
        const bytes = new TextEncoder().encode(text ?? '').subarray(0, Math.max(0, size - 1));
        if (logOut && size > 0) { u8.set(bytes, logOut >>> 0); u8[(logOut >>> 0) + bytes.length] = 0; }
        if (lengthOut) i32[lengthOut >>> 2] = bytes.length;
    }
    function getv(name, pointer, float) {
        heap();
        const put = values => values.forEach((v, i) => { if (float) f32[(pointer >>> 2) + i] = v; else i32[(pointer >>> 2) + i] = Math.trunc(v); });
        const nameOf = (kind, object) => { if (!object) return 0; for (const [n, o] of current.names[kind]) if (o === object) return n; return 0; };
        switch (name) {
            case GL_MAJOR_VERSION: return put([3]);
            case GL_MINOR_VERSION: return put([3]);
            case GL_NUM_EXTENSIONS: return put([0]);
            case GL_CONTEXT_PROFILE_MASK: return put([1]); // GL_CONTEXT_CORE_PROFILE_BIT
            case GL_CONTEXT_FLAGS: return put([0]);
            case GL_ARRAY_BUFFER_BINDING: case GL_ELEMENT_ARRAY_BUFFER_BINDING: return put([nameOf('buffer', g().getParameter(name))]);
            case GL_CURRENT_PROGRAM: return put([nameOf('program', g().getParameter(name))]);
            case GL_VERTEX_ARRAY_BINDING: return put([nameOf('vertexArray', g().getParameter(name))]);
            case GL_TEXTURE_BINDING_2D: return put([nameOf('texture', g().getParameter(name))]);
            case GL_FRAMEBUFFER_BINDING: return put([nameOf('framebuffer', g().getParameter(name))]);
            case GL_RENDERBUFFER_BINDING: return put([nameOf('renderbuffer', g().getParameter(name))]);
        }
        const value = g().getParameter(name);
        if (value === null && g().getError() !== 0) throw Error(`opengl32: glGet 0x${name.toString(16)} is not a WebGL2 parameter`);
        if (typeof value === 'number' || typeof value === 'boolean') return put([+value]);
        if (value && typeof value.length === 'number') return put([...value].map(Number));
        throw Error(`opengl32: glGet 0x${name.toString(16)} answers an object WebGL2 does not name`);
    }

    // Each entry, counted and guarded by the current context, as a table function of its signature.
    const exports = new Map();
    for (const [name, [result, parameters, implementation]] of Object.entries(entries)) {
        const signature = `cdecl:${result}(${parameters})`;
        exports.set(name, { signature, invoke: (...args) => {
            if (!current) noContext(name);
            current.calls++;
            return implementation(...args);
        } });
    }
    return { exports, createContext, destroyContext, makeCurrent, current: () => current, swap, place, stats, cString };
}
