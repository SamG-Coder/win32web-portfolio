//! Licensed to the .NET Foundation under one or more agreements.
//! The .NET Foundation licenses this file to you under the MIT license.
//! This is generated file, see src/native/rollup.config.js

let e,t,o;const n={},r={},i={},s={},a={},l={},c={},u={},d={};function m(n,r){if(!Array.isArray(n))throw new Error("Expected internals to be an array");if(!Array.isArray(n[1]))throw new Error("Expected internal updates to be an array");if(void 0===e)e=n;else if(e!==n)throw new Error("Cannot replace internals");if(void 0===o&&(o=e[0]),"object"!=typeof o)throw new Error("Expected internals to have RuntimeAPI");void 0===t&&(t=o.Module);const i=e[1];r&&!i.includes(r)&&i.push(r);for(const t of e[1])t(e)}function f(){0===Object.keys(i).length&&e[3]&&function(e,t,o,n){const r={debug:e[0],info:e[1],warn:e[2],error:e[3]},i={check:e[4],fastCheck:e[5]},s={resolveRunMainPromise:e[6],rejectRunMainPromise:e[7],getRunMainPromise:e[8],createPromiseCompletionSource:e[9],isControllablePromise:e[10],getPromiseCompletionSource:e[11],isExited:e[12],isRuntimeRunning:e[13],addOnExitListener:e[14],abortStartup:e[15],quitNow:e[16],exit:e[17],normalizeException:e[18],fetchSatelliteAssemblies:e[19],fetchLazyAssembly:e[20]};Object.assign(n,s),Object.assign(t,r),Object.assign(o,i)}(e[3],n,r,i),0===Object.keys(s).length&&e[4]&&function(e,t){const o={bindJSImportST:e[0],invokeJSImportST:e[1],releaseCSOwnedObject:e[2],resolveOrRejectPromise:e[3],cancelPromise:e[4],invokeJSFunction:e[5],forceDisposeProxies:e[6],abortInteropTimers:e[7]};Object.assign(t,o)}(e[4],s),0===Object.keys(a).length&&e[5]&&function(e,t){const o={registerDllBytes:e[0],installVfsFile:e[1],loadIcuData:e[2],initializeCoreCLR:e[3],registerPdbBytes:e[4],instantiateWasm:e[5],instantiateWebcilModule:e[6]};Object.assign(t,o)}(e[5],a),0===Object.keys(u).length&&e[8]&&function(e,t){const o={utf16ToString:e[0],stringToUTF16:e[1],stringToUTF16Ptr:e[2],stringToUTF8Ptr:e[3],stringToUTF8:e[4],utf8ToStringRelaxed:e[5],zeroRegion:e[6],arrayBufferNeedsCopy:e[7],viewOrCopy:e[8],abortBackgroundTimers:e[9],abortPosix:e[10],getExitStatus:e[11],runBackgroundTimers:e[12]};Object.assign(t,o)}(e[8],u),0===Object.keys(l).length&&e[6]&&function(e,t){const o={SystemInteropJS_GetManagedStackTrace:e[0],SystemInteropJS_CallDelegate:e[1],SystemInteropJS_CompleteTask:e[2],SystemInteropJS_ReleaseJSOwnedObjectByGCHandle:e[3],SystemInteropJS_BindAssemblyExports:e[4],SystemInteropJS_CallJSExport:e[5]};Object.assign(t,o)}(e[6],l),0===Object.keys(c).length&&e[7]&&function(e,t){const o={getWasmMemory:e[0],getWasmTable:e[1],SystemJS_ScheduleDiagnosticServer:e[2],SystemJS_GetMethodName:e[3]};Object.assign(t,o)}(e[7],c),0===Object.keys(d).length&&e[9]&&function(e,t){const o={symbolicateStackTrace:e[0],installNativeSymbols:e[1],ds_rt_websocket_create:e[2],ds_rt_websocket_send:e[3],ds_rt_websocket_poll:e[4],ds_rt_websocket_recv:e[5],ds_rt_websocket_close:e[6],ds_rt_browser_performance_measure:e[7]};Object.assign(t,o)}(e[9],d)}const p={configLoaded:[]},h=globalThis,g="object"==typeof process&&"object"==typeof process.versions&&"string"==typeof process.versions.node,b="function"==typeof importScripts,y="object"==typeof window||b&&!g,v=!y&&!g,w="/",R={};function A(){return R}function E(){if(!R.mainAssemblyName)throw new Error("Loader configuration error: 'mainAssemblyName' is required.");if(!R.resources||!R.resources.coreAssembly||0===R.resources.coreAssembly.length)throw new Error("Loader configuration error: 'resources.coreAssembly' is required and must contain at least one assembly.")}function x(e){var t;void 0===(t=R).appendElementOnExit&&(t.appendElementOnExit=!1),void 0===t.logExitCode&&(t.logExitCode=!1),void 0===t.exitOnUnhandledError&&(t.exitOnUnhandledError=!1),void 0===t.loadAllSatelliteResources&&(t.loadAllSatelliteResources=!1),void 0===t.debugLevel&&(t.debugLevel=0),void 0===t.diagnosticTracing&&(t.diagnosticTracing=!1),void 0===t.virtualWorkingDirectory&&(t.virtualWorkingDirectory=w),void 0===t.maxParallelDownloads&&(t.maxParallelDownloads=16),void 0===t.enableDownloadRetry&&(t.enableDownloadRetry=!0),void 0===t.applicationEnvironment&&(t.applicationEnvironment="Production"),P(t),P(e),function(e,t){if(e===t||null==t)return e;(function(e,t){if(e===t||null==t)return e;t.hash=t.hash??e.hash,t.coreAssembly=[...e.coreAssembly,...t.coreAssembly||[]],t.assembly=[...e.assembly,...t.assembly||[]],t.lazyAssembly=[...e.lazyAssembly,...t.lazyAssembly||[]],t.corePdb=[...e.corePdb,...t.corePdb||[]],t.pdb=[...e.pdb,...t.pdb||[]],t.jsModuleNative=[...e.jsModuleNative,...t.jsModuleNative||[]],t.jsModuleDiagnostics=[...e.jsModuleDiagnostics,...t.jsModuleDiagnostics||[]],t.jsModuleRuntime=[...e.jsModuleRuntime,...t.jsModuleRuntime||[]],t.wasmSymbols=[...e.wasmSymbols,...t.wasmSymbols||[]],t.wasmNative=[...e.wasmNative,...t.wasmNative||[]],t.icu=[...e.icu,...t.icu||[]],t.vfs=[...e.vfs,...t.vfs||[]],t.appsettings=[...e.appsettings,...t.appsettings||[]],t.modulesAfterConfigLoaded=[...e.modulesAfterConfigLoaded,...t.modulesAfterConfigLoaded||[]],t.modulesAfterRuntimeReady=[...e.modulesAfterRuntimeReady,...t.modulesAfterRuntimeReady||[]],t.extensions={...e.extensions,...t.extensions||{}};for(const o in{...e.satelliteResources,...t.satelliteResources||{}})t.satelliteResources[o]=[...e.satelliteResources[o]||[],...t.satelliteResources[o]||[]];Object.assign(e,t)})(e.resources,t.resources),t.appendElementOnExit=void 0!==t.appendElementOnExit?t.appendElementOnExit:e.appendElementOnExit,t.logExitCode=void 0!==t.logExitCode?t.logExitCode:e.logExitCode,t.exitOnUnhandledError=void 0!==t.exitOnUnhandledError?t.exitOnUnhandledError:e.exitOnUnhandledError,t.loadAllSatelliteResources=void 0!==t.loadAllSatelliteResources?t.loadAllSatelliteResources:e.loadAllSatelliteResources,t.mainAssemblyName=void 0!==t.mainAssemblyName?t.mainAssemblyName:e.mainAssemblyName,t.virtualWorkingDirectory=void 0!==t.virtualWorkingDirectory?t.virtualWorkingDirectory:e.virtualWorkingDirectory,t.debugLevel=void 0!==t.debugLevel?t.debugLevel:e.debugLevel,t.diagnosticTracing=void 0!==t.diagnosticTracing?t.diagnosticTracing:e.diagnosticTracing,t.applicationEnvironment=void 0!==t.applicationEnvironment?t.applicationEnvironment:e.applicationEnvironment,t.environmentVariables={...e.environmentVariables,...t.environmentVariables},t.runtimeOptions=[...e.runtimeOptions,...t.runtimeOptions],t.runtimeConfig.runtimeOptions.configProperties={...e.runtimeConfig.runtimeOptions.configProperties,...t.runtimeConfig.runtimeOptions.configProperties};const o=e.resources;Object.assign(e,t),e.resources=o}(R,e)}function P(e){e.resources||(e.resources={}),function(e){e.coreAssembly||(e.coreAssembly=[]),e.assembly||(e.assembly=[]),e.lazyAssembly||(e.lazyAssembly=[]),e.corePdb||(e.corePdb=[]),e.pdb||(e.pdb=[]),e.jsModuleNative||(e.jsModuleNative=[]),e.jsModuleDiagnostics||(e.jsModuleDiagnostics=[]),e.jsModuleRuntime||(e.jsModuleRuntime=[]),e.wasmSymbols||(e.wasmSymbols=[]),e.wasmNative||(e.wasmNative=[]),e.icu||(e.icu=[]),e.modulesAfterConfigLoaded||(e.modulesAfterConfigLoaded=[]),e.modulesAfterRuntimeReady||(e.modulesAfterRuntimeReady=[]),e.satelliteResources||(e.satelliteResources={}),e.extensions||(e.extensions={}),e.vfs||(e.vfs=[]),e.appsettings||(e.appsettings=[])}(e.resources),e.environmentVariables||(e.environmentVariables={}),e.runtimeOptions||(e.runtimeOptions=[]),e.runtimeConfig?e.runtimeConfig.runtimeOptions?e.runtimeConfig.runtimeOptions.configProperties||(e.runtimeConfig.runtimeOptions.configProperties={}):e.runtimeConfig.runtimeOptions={configProperties:{}}:e.runtimeConfig={runtimeOptions:{configProperties:{}}}}const T={creatingRuntime:!1,nativeReady:!1,dotnetReady:!1,exitCode:void 0,exitReason:void 0,originalOnAbort:void 0,originalOnExit:void 0,onExitListeners:[]};function S(){return void 0!==T.exitCode}function O(){return T.dotnetReady&&!S()}function k(e){T.onExitListeners.push(e)}function C(e){T.originalOnExit&&T.originalOnExit(e),U(e,T.exitReason)}function j(e){T.originalOnAbort&&T.originalOnAbort(e||T.exitReason),U(1,e||T.exitReason)}function U(e,o){const r=o&&"object"==typeof o;e=r&&"number"==typeof o.status?o.status:void 0===e?-1:e;const a=r&&"string"==typeof o.message?o.message:""+o;o=r?o:function(e,t){const o=u.getExitStatus(),n="function"==typeof o?new o(e):new Error("Exit with code "+e+" "+t);return n.message=t,n.toString=()=>t,n}(e,a),o.status=e,o.message||(o.message=a);const l=!!o.silent,c=S();let d;d="function"==typeof o.getManageStack&&O()?o.getManageStack():o.stack||(new Error).stack||"",o.silent=!0;let m=!0;if(c||T.exitReason)l||n.debug(`dotnet.js exit() called after previous exit: ${a} ${d}`);else{T.exitReason=o;try{if(s&&s.abortInteropTimers&&s.abortInteropTimers(),u&&u.abortBackgroundTimers&&u.abortBackgroundTimers(),t.onAbort===j&&(t.onAbort=T.originalOnAbort),t.onExit===C&&(t.onExit=T.originalOnExit),T.creatingRuntime&&n.info(`Aborting startup, reason: ${o}`),!l){0!==T.onExitListeners.length||T.dotnetReady||(n.error("Exiting during runtime startup: ",a),n.debug(()=>d));for(const t of T.onExitListeners)try{t(e,o,l)||(m=!1)}catch{}}T.creatingRuntime&&i.abortStartup(o)}catch(e){n.warn("dotnet.js exit() failed: ",e)}T.exitCode=e,m&&L(e,o)}throw o}function L(e,o){throw T.dotnetReady&&(t.runtimeKeepalivePop(),u&&u.abortPosix&&u.abortPosix(e,o,T.dotnetReady)),0===e&&y||(v&&"function"==typeof h.quit&&h.quit(e),g&&globalThis.process&&"function"==typeof globalThis.process.exit&&(globalThis.process.exitCode=e,globalThis.process.exit(e))),o}const M=Symbol.for("wasm promise control");function D(e,t){let o=null;const n=new Promise((n,r)=>{o={isDone:!1,promise:null,resolve:t=>{o.isDone||(o.isDone=!0,n(t),e&&e())},reject:e=>{o.isDone||(o.isDone=!0,r(e),t&&t())},propagateFrom:e=>{e.then(o.resolve).catch(o.reject)}}});return o.promise=n,n[M]=o,o}function $(e){return e[M]}function N(e){return void 0!==e[M]}function z(e){return new Promise(t=>setTimeout(t,e))}const I=/*! webpackIgnore: true */import.meta.url,B=I.indexOf("?"),_=B>0?I.substring(B):"",W=(F=I.replace(/\\/g,"/").replace(/[?#].*/,"")).slice(0,F.lastIndexOf("/"))+"/";var F;function V(e,t=!1){let o;return o=G(e)?e:globalThis.URL?new globalThis.URL(e,W).href:W+e,t&&(o+=_),o}const J=/^[a-zA-Z][a-zA-Z\d+\-.]*?:\/\//,q=/[a-zA-Z]:[\\/]/;function G(e){return g||v?e.startsWith("/")||e.startsWith("\\")||-1!==e.indexOf("///")||q.test(e):J.test(e)}function H(e){return r.check("string"==typeof e,"url must be a string"),!G(e)&&0!==e.indexOf("./")&&0!==e.indexOf("../")&&globalThis.URL&&globalThis.document&&globalThis.document.baseURI?new URL(e,globalThis.document.baseURI).href:e}let K,Z,Q=!1;async function Y(e,t,o){try{if(g){const n=e.startsWith("file://");if(!n&&Q)return globalThis.fetch(e,t||{credentials:"same-origin"});n&&(e=Z.fileURLToPath(e));const r=await K.promises.readFile(e);return X(e,r,{status:200,statusText:"OK",headers:{"Content-Length":r.byteLength.toString(),"Content-Type":o||"application/octet-stream"}})}if(Q)return globalThis.fetch(e,t||{credentials:"same-origin"});if("function"==typeof read){const t=o&&(o.startsWith("application/json")||o.startsWith("text/plain")),n=read(e,t?"utf8":"binary");return X(e,n,{status:200,statusText:"OK",headers:{"Content-Length":t?n.length:n.byteLength.toString(),"Content-Type":o||"application/octet-stream"}})}}catch(t){return X(e,null,{status:500,statusText:"ERR28: "+t,headers:{}})}throw new Error("No fetch implementation available")}function X(e,t,o){if("function"==typeof globalThis.Response){const n=new Response(t,o);if(void 0===n.url)try{Object.defineProperty(n,"url",{value:e})}catch{}return n}return{ok:null!==t&&200===o.status,headers:{...o.headers,get:e=>o.headers[e]||null},url:e,arrayBuffer:()=>(r.check(null!==t&&t instanceof ArrayBuffer,"Response body is not a ArrayBuffer."),Promise.resolve(t)),json:()=>(r.check(null!==t&&"string"==typeof t,"Response body is not a string."),Promise.resolve(JSON.parse(t))),text:()=>{if("string"!=typeof t&&void 0!==globalThis.TextDecoder){const e=new globalThis.TextDecoder("utf-8");return Promise.resolve(e.decode(t||new Uint8Array))}return r.check(null!==t&&"string"==typeof t,"Response body is not a string."),Promise.resolve(t)}}}const ee=new Map;function te(){return[...ee.keys()].sort((e,t)=>e===t?0:"appsettings.json"===e?-1:"appsettings.json"===t?1:e.localeCompare(t))}function oe(e){return ee.get(e)}let ne,re,ie=0,se=0,ae=0;const le=new Set;let ce=null;const ue=D();let de;const me=D(),fe=D(()=>{m(e)});async function pe(e){return he(e)}async function he(e){const t=e;let o=await e.moduleExports;if(o&&(e.moduleExports=o),ae++,!o){if(t.name&&!e.resolvedUrl&&(e.resolvedUrl=V(t.name,!0)),t.behavior="js-module-dotnet","function"==typeof re){const o=De[t.behavior];r.check(o,`Unsupported asset behavior: ${t.behavior}`);const n=re(o,t.name,e.resolvedUrl,t.hash??"",t.behavior);r.check("string"==typeof n,"loadBootResourceCallback for JS modules must return string URL"),e.resolvedUrl=H(n)}if(!e.resolvedUrl)throw new Error("Invalid config, resources is not set");o=await import(e.resolvedUrl),e.moduleExports=o}return Le(t),o}async function ge(e){const t=await he(e),o=e.name||e.resolvedUrl||"unknown";try{return"function"==typeof t.onRuntimeConfigLoaded&&await t.onRuntimeConfigLoaded(R),t}catch(e){const t=e instanceof Error?e.message:String(e);throw new Error(`Failed to invoke 'onRuntimeConfigLoaded' on library initializer '${o}': ${t}`,{cause:e})}}async function be([e,t]){const n=await t,r=e.name||e.resolvedUrl||"unknown";try{"function"==typeof n.onRuntimeReady&&await n.onRuntimeReady(o)}catch(e){const t=e instanceof Error?e.message:String(e);throw new Error(`Failed to invoke 'onRuntimeReady' on library initializer '${r}': ${t}`,{cause:e})}}async function ye(e,t){const n=ce;let r,i;ce=null;try{const t=await a.instantiateWasm(de,e);r=t.instance,i=t.module}catch(e){throw o.exit(1,e),e}finally{Le(n)}t(r,i);const s=c.getWasmMemory();me.resolve(s)}async function ve(e){const t=e;let o;try{ae++,t.name&&!e.resolvedUrl&&(e.resolvedUrl=V(t.name)),t.behavior="icu",o=await Se(t)}finally{Le(t)}o&&(await fe.promise,a.loadIcuData(o))}async function we(e){const t=e;ae++,r.check(t.virtualPath,"Assembly asset must have virtualPath");const o=t.culture?`${t.culture}/${t.name}`:t.name;o&&!e.resolvedUrl&&(e.resolvedUrl=V(o));const n=t.virtualPath?.endsWith(".wasm")??!1;Me(t),n?await async function(e){try{e.behavior="webcil";const t=Oe(e),o=await me.promise,n=a.instantiateWebcilModule(t,o,e.virtualPath,e.tableSize,e.payloadSize);await n}finally{Le(e)}}(t):await async function(e){const t=e.virtualPath;let o;e.behavior="assembly";try{o=await Se(e)}finally{Le(e)}await fe.promise,o&&a.registerDllBytes(o,t,e.shortName)}(t)}async function Re(e){const t=e;let o;try{ae++,r.check(t.virtualPath,"PDB asset must have virtualPath"),t.name&&!e.resolvedUrl&&(e.resolvedUrl=V(t.name)),t.behavior="pdb",t.isOptional=t.isOptional||R.ignorePdbLoadErrors,Me(t),o=await Se(t)}finally{Le(t)}o&&(await fe.promise,a.registerPdbBytes(o,t.virtualPath,t.shortName))}async function Ae(e){const t=e;let o;try{ae++,t.name&&!e.resolvedUrl&&(e.resolvedUrl=V(t.name)),t.behavior="vfs",o=await Se(t)}finally{Le(t)}o&&(await fe.promise,a.installVfsFile(o,e))}async function Ee(e){const t=Object.assign(e,{behavior:"appsettings",cache:"no-cache",useCredentials:!0});try{ae++,e.resolvedUrl??(e.resolvedUrl=V(e.name));const o=await Se(t);o&&(function(e,t){ee.set(e,t)}(e.virtualPath,o),e.loadIntoVfs&&(await fe.promise,a.installVfsFile(o.slice(),e)))}finally{Le(t)}}async function xe(e){const t=R.resources?.satelliteResources;if(!t)return;const o=[];for(const n of e)if(Object.prototype.hasOwnProperty.call(t,n))for(const e of t[n])e.culture=n,o.push(we(e));await Promise.all(o)}function Pe(e){return e.substring(e.lastIndexOf("/")+1)}async function Te(e){const t=R.resources?.lazyAssembly;if(!t)throw new Error("No assemblies have been marked as lazy-loadable. Use the 'BlazorWebAssemblyLazyLoad' item group in your project file to enable lazy loading an assembly.");let o=e;if(e.endsWith(".dll")?o=e.substring(0,e.length-4):e.endsWith(".wasm")&&(o=e.substring(0,e.length-5)),le.has(o))return!1;const n=o+".dll",r=o+".wasm";let i=null;for(const e of t){const t=Pe(e.virtualPath);if(t===n||t===r){i=e;break}}if(!i)throw new Error(`${e} must be marked with 'BlazorWebAssemblyLazyLoad' item group in your project file to allow lazy-loading.`);if(await we(i),le.add(o),0!==R.debugLevel){const e=o+".pdb",n=R.resources?.pdb;let r;if(n)for(const t of n)if(Pe(t.virtualPath)===e){r=t;break}if(!r)for(const o of t)if(Pe(o.virtualPath)===e){r=o;break}r&&await Re(r)}return!0}async function Se(e){let t;r.check(e&&e.resolvedUrl,"Bad asset.resolvedUrl");try{t=await Oe(e)}catch(t){const o=t instanceof Error?t.message:String(t);throw new Error(`Failed to load resource '${e.name}' from '${e.resolvedUrl}': ${o}`,{cause:t})}if(!t.ok){if(e.isOptional)return n.warn(`Optional resource '${e.name}' failed to load from '${e.resolvedUrl}'. HTTP status: ${t.status} ${t.statusText}`),null;throw new Error(`Failed to load resource '${e.name}' from '${e.resolvedUrl}'. HTTP status: ${t.status} ${t.statusText}`)}const o=await(e.buffer||t.arrayBuffer());return new Uint8Array(o)}function Oe(e){if(v||g||e.resolvedUrl&&-1!==e.resolvedUrl.indexOf("file://"))return Ue(e);const t="dotnetwasm"===e.behavior&&"force-cache"===e.cache;return!R.enableDownloadRetry||Ne[e.behavior]&&!t?Ce(e):async function(e){let t;t=await r();const o="force-cache"===e.cache;if(t.ok||e.isOptional||!o&&ke.has(t.status))return t;if(o&&(e.cache="reload"),await ue.promise,429===t.status&&await z(100),n.debug(`Retrying download '${e.name}'`),t=await r(),t.ok||ke.has(t.status))return t;if(await z(100),n.debug(`Retrying download (2) '${e.name}' after delay`),t=await r(),t.ok)return t;throw new Error(`Failed to load resource '${e.name}' from '${e.resolvedUrl}' after multiple attempts. Last HTTP status: ${t.status} ${t.statusText}`);async function r(){let t;try{t=await Ce(e),t||(t=X(e.resolvedUrl,null,{status:404,statusText:"No response"}))}catch(o){t=X(e.resolvedUrl,null,{status:500,statusText:o.message||"Exception during fetch"})}return t}}(e)}const ke=new Set([400,401,403,404,405,406,409,410,411,413,414,415,422,426,501,505]);async function Ce(e){for(;ne&&!e.priority;)await ne.promise;try{!function(e){e.inprogress=!0,++ie,ie===R.maxParallelDownloads&&(n.debug("Throttling further parallel downloads"),ne=D())}(e);const t=Ue(e),o=await t;r.check(o,"Bad response in loadResourceThrottle");const i=o.ok&&("force-cache"===e.cache||"reload"===e.cache)&&"vfs"!==e.behavior&&"symbols"!==e.behavior;if(i&&"0"===o.headers.get("Content-Length"))throw new Error(`Failed to load resource '${e.name}': empty response`);if(!ze[e.behavior]){const t=await o.arrayBuffer();if(i&&0===t.byteLength)throw new Error(`Failed to load resource '${e.name}': empty response`);o.ok&&(e.buffer=t)}return o.ok&&Ie[e.behavior]||je(e),o}catch(t){throw je(e),t}}function je(e){if(r.check(e.inprogress,"Asset is not in progress in finishThrottling"),e.inprogress=!1,--ie,ne&&ie==R.maxParallelDownloads-1){n.debug("Resuming more parallel downloads");const e=ne;ne=void 0,e.resolve()}}async function Ue(e){const t=$e[e.behavior];if(r.check(t,`Unsupported asset behavior: ${e.behavior}`),e.buffer){const o=await e.buffer;return X(e.resolvedUrl,o,{status:200,statusText:"OK",headers:{"Content-Length":o.byteLength.toString(),"Content-Type":t}})}if(e.pendingDownload)return e.pendingDownload.response;if("function"==typeof re){const t=De[e.behavior];r.check(t,`Unsupported asset behavior: ${e.behavior}`);const o=re(t,e.name,e.resolvedUrl,e.hash??"",e.behavior);if("string"==typeof o)e.resolvedUrl=H(o);else if(null!==o&&"object"==typeof o)return o}r.check(e.resolvedUrl,"Bad asset.resolvedUrl");const o={};return e.cache?o.cache=e.cache:R.disableNoCacheFetch||(o.cache="no-cache"),e.useCredentials?o.credentials="include":!R.disableIntegrityCheck&&e.hash&&(o.integrity=e.hash),n.debug(`Attempting to download '${function(e){const t=e.indexOf("?");return t>=0?e.substring(0,t):e}(e.resolvedUrl)}'`),Y(e.resolvedUrl,o,t)}function Le(e){e.inprogress&&je(e),++se,p.downloadResourceProgress?.(se,ae),e.buffer=null,e.pendingDownload=void 0}function Me(e){r.check(e.virtualPath,"Asset must have virtualPath"),e.isCompositeImage||(e.virtualPath=e.virtualPath.replace(/\.wasm$/,".dll")),e.virtualPath=e.virtualPath.startsWith("/")?e.virtualPath:e.culture?`${w}${e.culture}/${e.virtualPath}`:w+e.virtualPath,e.shortName=e.virtualPath.startsWith(w)?e.virtualPath.substring(1):e.virtualPath.substring(e.virtualPath.lastIndexOf("/")+1)}const De={resource:"assembly",assembly:"assembly",pdb:"pdb",icu:"globalization",vfs:"configuration",appsettings:"configuration",manifest:"manifest",symbols:"pdb",dotnetwasm:"dotnetwasm",webcil:"assembly","js-module-dotnet":"dotnetjs","js-module-native":"dotnetjs","js-module-runtime":"dotnetjs"},$e={resource:"application/octet-stream",assembly:"application/octet-stream",pdb:"application/octet-stream",icu:"application/octet-stream",vfs:"application/octet-stream",appsettings:"application/json",manifest:"application/json",symbols:"text/plain; charset=utf-8",dotnetwasm:"application/wasm",webcil:"application/wasm"},Ne={dotnetwasm:1,symbols:1},ze={dotnetwasm:1,symbols:1,webcil:1},Ie={dotnetwasm:1,webcil:1};function Be(e){if(!y)return;const t=globalThis.document,o=t?.head;if(t&&o)for(const n of e)if(!n.resolvedUrl&&n.name&&(n.resolvedUrl=V(n.name,!0)),n.resolvedUrl){const e=t.createElement("link");e.rel="prefetch",e.href=n.resolvedUrl,e.as="script",o.appendChild(e)}}async function _e(e,t,o,n){if("function"==typeof re&&n&&o){const r=De[n];if(r){const i=re(r,o,e,t??"",n);if("string"==typeof i)e=H(i);else if(null!=i&&"object"==typeof i){const e=await i;return void("function"==typeof e?.arrayBuffer&&await e.arrayBuffer())}}}const r={};"appsettings"===n&&(r.cache="no-cache",r.credentials="include"),R.disableNoCacheFetch||(r.cache="no-cache"),!R.disableIntegrityCheck&&t&&(r.integrity=t);const i=await Y(e,r);i.ok&&await i.arrayBuffer()}const We=D();let Fe,Ve="none",Je=!1,qe=!1,Ge=[];async function He(o,i=!1){if(!R.resources||!R.resources.coreAssembly||!R.resources.coreAssembly.length)throw new Error("Invalid config, resources is not set");try{if(T.creatingRuntime=!0,o){if(Fe&&await Fe.promise,"intoMemory"===Ve||i&&"cacheOnly"===Ve)return;Fe=D()}if(Je&&!o){t.runtimeKeepalivePush(),await Ze(),await(p.dotnetReady?.());const e=tt(R.resources.modulesAfterRuntimeReady).map(e=>[e,he(e)]);return void await Promise.all([...Ge,...e].map(be))}const a=R.resources;let l=[];if(!qe){await async function(){if(r.check(await(async()=>{try{return new WebAssembly.Module(Uint8Array.from(atob("AGFzbQEAAAABBAFgAAADAgEAChABDgACaR9AAQMAAAsACxoL"),e=>e.codePointAt(0))),!0}catch(e){return!1}})(),"This browser/engine doesn't support WASM exception handling. Please use a modern version. See also https://learn.microsoft.com/aspnet/core/blazor/supported-platforms"),r.check(await(async()=>WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11])))(),"This browser/engine doesn't support WASM SIMD. Please use a modern version. See also https://learn.microsoft.com/aspnet/core/blazor/supported-platforms"),g){const e=parseInt(h.process.versions.node.split(".")[0],10);r.check(e>=18,`Node.js version ${h.process.versions.node} is not supported. Please use Node.js 18 or later.`)}else if(v&&"function"==typeof h.version&&h.d8){const e=h.version(),t=parseInt(e.split(".")[0],10);r.check(t>=14,"This V8 shell is too old. Please use a modern version.")}}();for(const e of[...p.configLoaded])await e(R);E(),l=tt(a.modulesAfterConfigLoaded).map(e=>[e,ge(e)]),await Promise.all(l.map(([,e])=>e)),t.out||(t.out=console.log.bind(console)),t.err||(t.err=console.error.bind(console)),t.print||(t.print=t.out),t.printErr||(t.printErr=t.err),await async function(){g&&(await async function(){return g&&!K&&(K=await import(/*! webpackIgnore: true */"fs")),K}(),await async function(){return g&&!Z&&(Z=await import(/*! webpackIgnore: true */"node:url")),Z}()),Q="function"==typeof globalThis.fetch,Q||(globalThis.fetch=Y)}(),qe=!0,Ge=l}const c=(s=R,(s.resources?.appsettings?.length?s.resources.appsettings:(s.appsettings||[]).map(e=>({name:e,virtualPath:e.substring(e.lastIndexOf("/")+1),loadIntoVfs:!0}))).filter(e=>"appsettings.json"===e.virtualPath||e.virtualPath===`appsettings.${s.applicationEnvironment}.json`));if(o&&i)return await async function(e){const t=R.resources;if(!t)return;const o=R.maxParallelDownloads??16,n=[],r=[];function i(e,t){!e.resolvedUrl&&e.name&&(e.resolvedUrl=V(e.name)),e.resolvedUrl&&e.name&&r.push({url:e.resolvedUrl,hash:e.hash,name:e.name,behavior:t})}if(t.coreAssembly&&t.coreAssembly.forEach(e=>i(e,"assembly")),t.assembly&&t.assembly.forEach(e=>i(e,"assembly")),t.vfs&&t.vfs.forEach(e=>i(e,"vfs")),e&&e.forEach(e=>i(e,"appsettings")),t.icu&&t.icu.forEach(e=>i(e,"icu")),t.wasmNative&&t.wasmNative.forEach(e=>i(e,"dotnetwasm")),t.corePdb&&t.corePdb.forEach(e=>i(e,"pdb")),t.pdb&&t.pdb.forEach(e=>i(e,"pdb")),t.wasmSymbols&&t.wasmSymbols.forEach(e=>i(e,"symbols")),R.loadAllSatelliteResources&&t.satelliteResources)for(const e of Object.keys(t.satelliteResources))for(const o of t.satelliteResources[e])!o.resolvedUrl&&o.name&&(o.resolvedUrl=V(`${e}/${o.name}`)),i(o,"assembly");Be([...t.jsModuleNative||[],...t.jsModuleRuntime||[],...t.jsModuleDiagnostics||[],...t.modulesAfterConfigLoaded||[],...t.modulesAfterRuntimeReady||[]]);let s=0;async function a(){for(;s<r.length;){const e=r[s++];try{await _e(e.url,e.hash,e.name,e.behavior)}catch{}}}const l=Math.min(o,r.length);for(let e=0;e<l;e++)n.push(a());await Promise.all(n)}(c),Ve="cacheOnly",void Fe?.resolve(void 0);a.jsModuleDiagnostics&&a.jsModuleDiagnostics.length>0&&((await pe(a.jsModuleDiagnostics[0])).dotnetInitializeModule(e),a.wasmSymbols&&a.wasmSymbols.length>0&&await async function(e){const t=e;let o;try{ae++,t.name&&!e.resolvedUrl&&(e.resolvedUrl=V(t.name)),t.behavior="symbols",t.isOptional=t.isOptional||R.ignorePdbLoadErrors,o=await async function(e){let t;r.check(e&&e.resolvedUrl,"Bad asset.resolvedUrl");try{t=await Oe(e)}catch(t){const o=t instanceof Error?t.message:String(t);throw new Error(`Failed to load resource '${e.name}' from '${e.resolvedUrl}': ${o}`,{cause:t})}if(!t.ok){if(e.isOptional)return n.warn(`Optional resource '${e.name}' failed to load from '${e.resolvedUrl}'. HTTP status: ${t.status} ${t.statusText}`),null;throw new Error(`Failed to load resource '${e.name}' from '${e.resolvedUrl}'. HTTP status: ${t.status} ${t.statusText}`)}return t.text()}(t)}finally{Le(t)}d.installNativeSymbols(o||"")}(a.wasmSymbols[0]));const u=pe(a.jsModuleNative[0]),m=pe(a.jsModuleRuntime[0]),f=function(e){ae++;const t=e;if(t.name&&!e.resolvedUrl&&(e.resolvedUrl=V(t.name)),t.behavior="dotnetwasm",t.priority=!0,!e.resolvedUrl)throw new Error("Invalid config, resources is not set");return ce=e,de=Oe(t),de}(a.wasmNative[0]),b=et(a.coreAssembly,we),w=function(){if(R.resources?.icu&&"invariant"!==R.globalizationMode){const e=R.applicationCulture||(y?globalThis.navigator&&globalThis.navigator.languages&&globalThis.navigator.languages[0]:Intl.DateTimeFormat().resolvedOptions().locale);R.applicationCulture||(R.applicationCulture=e),e&&void 0===R.environmentVariables.LANG&&(R.environmentVariables.LANG=`${e}.UTF-8`);const t=R.resources.icu;let o=null;if("custom"===R.globalizationMode){if(t.length>=1)return t[0].name}else e&&"all"!==R.globalizationMode?"sharded"===R.globalizationMode&&(o=function(e){const t=e.split("-")[0];return"en"===t||["fr","fr-FR","it","it-IT","de","de-DE","es","es-ES"].includes(e)?"icudt_EFIGS.dat":["zh","ko","ja"].includes(t)?"icudt_CJK.dat":"icudt_no_CJK.dat"}(e)):o="icudt.dat";if(o)for(let e=0;e<t.length;e++){const n=t[e];if(n.virtualPath===o)return n.name}}return R.globalizationMode="invariant",R.environmentVariables.DOTNET_SYSTEM_GLOBALIZATION_INVARIANT="1",null}(),A=et(a.icu,ve,e=>e.name===w),x=et(a.assembly,we),P=R.loadAllSatelliteResources&&a.satelliteResources?xe(Object.keys(a.satelliteResources)):Promise.resolve(),S=et(a.vfs,Ae),O=et(c,Ee),k=0!=R.debugLevel,C=et(a.corePdb,Re,()=>k),j=et(a.pdb,Re,()=>k);ue.resolve();let U=[];o?Be(tt(a.modulesAfterRuntimeReady)):U=tt(a.modulesAfterRuntimeReady).map(e=>[e,he(e)]);const L=(await u).dotnetInitializeModule(e);fe.propagateFrom(L);const M=(await m).dotnetInitializeModule(e);if(await fe.promise,T.nativeReady=!0,await b,await S,await O,await A,await f,o||(t.runtimeKeepalivePush(),await Ze()),await x,await P,await j,await C,await M,r.check(se===ae,`Not all assets were downloaded. Downloaded ${se} out of ${ae}`),o)return Ve="intoMemory",Je=!0,void Fe?.resolve(void 0);await(p.dotnetReady?.()),await Promise.all([...l,...U].map(be))}catch(e){Fe?.reject(e),U(1,e)}finally{T.creatingRuntime=!1}var s}function Ke(e){T.creatingRuntime&&fe.reject(e)}async function Ze(){r.check(!T.dotnetReady,"CoreCLR should be initialized just once");const e=a.initializeCoreCLR();if(0!=e){const t=new Error("Failed to initialize CoreCLR");We.reject(t),U(e,t)}T.dotnetReady=!0}function Qe(e){We.resolve(e)}function Ye(e){We.reject(e)}function Xe(){return We.promise}function et(e,t,o){if(!e)return Promise.resolve([]);const n=o?e.filter(o):e;return Promise.all(n.map(t))}function tt(e){return e||[]}let ot=[];async function nt(e,t){const o=[...R.resources?.modulesAfterConfigLoaded??[],...R.resources?.modulesAfterRuntimeReady??[]],n=[];for(const r of o)n.push(rt(r,e,t));await Promise.all(n)}async function rt(e,t,o){try{const n=await e.moduleExports;n&&(e.moduleExports=n),n&&"function"==typeof n[t]&&await n[t](...o)}catch(o){const r=e.name||e.resolvedUrl||"unknown",i=o instanceof Error?o.message:String(o),s=new Error(`Failed to invoke '${t}' on library initializer '${r}': ${i}`,{cause:o});throw n.warn(s.message),U(1,s),s}}function it(e,t){if(!e)throw new Error(`Assert failed: ${t}`)}function st(e,t){if(!e){const e=t();throw new Error(`Assert failed: ${e}`)}}const at="DOTNET: ";function lt(e,...t){R.diagnosticTracing&&("function"==typeof e&&(e=e()),console.debug(at+e,...t))}function ct(e,...t){console.info(at+e,...t)}function ut(e,...t){console.warn(at+e,...t)}function dt(e,t){t&&"object"==typeof t&&t.silent||console.error(at+e,mt(t))}function mt(e){let t,o="unknown exception";return e&&("object"==typeof e&&void 0===e.status&&(t=void 0!==e.stack?e.stack+"":(new Error).stack+""),o=e.message?e.message:"function"==typeof e.toString?e.toString():e+"",t?t.startsWith(o)?o=ft(t):o+="\n"+ft(t):o=ft(o)),o}function ft(e){return d.symbolicateStackTrace?d.symbolicateStackTrace(e):e}!function(){const e={INTERNAL:{getAppSettingsFiles:te,getAppSettingsBytes:oe},Module:{},runtimeId:void 0,runtimeBuildInfo:{productVersion:"12.0.0",gitHash:"a323065253b1c2cea98194db8e59f80906259623",buildConfiguration:"Release",wasmEnableThreads:!1,wasmEnableSIMD:!0,wasmEnableExceptionHandling:!0},getConfig:A,exit:U,invokeLibraryInitializers:nt},o=[e,[],R,void 0,void 0,void 0,void 0,void 0,void 0,void 0],s={getRunMainPromise:Xe,rejectRunMainPromise:Ye,resolveRunMainPromise:Qe,createPromiseCompletionSource:D,isControllablePromise:N,getPromiseCompletionSource:$,isExited:S,isRuntimeRunning:O,addOnExitListener:k,abortStartup:Ke,quitNow:L,exit:U,normalizeException:mt,fetchSatelliteAssemblies:xe,fetchLazyAssembly:Te};Object.assign(i,s);const a={debug:lt,info:ct,warn:ut,error:dt};Object.assign(n,a);const l={check:it,fastCheck:st};Object.assign(r,l);const c={instantiateWasm:ye};Object.assign(e.Module,c),o[3]=function(e,t,o){return[e.debug,e.info,e.warn,e.error,t.check,t.fastCheck,o.resolveRunMainPromise,o.rejectRunMainPromise,o.getRunMainPromise,o.createPromiseCompletionSource,o.isControllablePromise,o.getPromiseCompletionSource,o.isExited,o.isRuntimeRunning,o.addOnExitListener,o.abortStartup,o.quitNow,o.exit,o.normalizeException,o.fetchSatelliteAssemblies,o.fetchLazyAssembly]}(n,r,i),m(o,f),T.originalOnAbort=t.onAbort,T.originalOnExit=t.onExit,t.onAbort=j,t.onExit=C}(),await async function(){if(v&&"function"!=typeof globalThis.atob){const e="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";globalThis.atob=t=>{const o=String(t).replace(/=+$/,"");let n="";for(let t=0,r=0,i=0;i<o.length;i++){const s=e.indexOf(o.charAt(i));-1!==s&&(r=t%4?64*r+s:s,t++%4&&(n+=String.fromCharCode(255&r>>(-2*t&6))))}return n}}if(g){if(globalThis.crypto||(globalThis.crypto={}),!globalThis.crypto.getRandomValues){let e;try{e=await import(/*! webpackIgnore: true */"node:crypto")}catch(e){}if(e){if(e.webcrypto)globalThis.crypto=e.webcrypto;else if(e.randomBytes){const t=t=>{t&&t.set(e.randomBytes(t.length))};globalThis.crypto.getRandomValues=t}}else globalThis.crypto.getRandomValues=()=>{throw new Error("Using node without crypto support. To enable current operation, either provide polyfill for 'globalThis.crypto.getRandomValues' or enable 'node:crypto' module.")}}globalThis.performance||(globalThis.performance=(await import(/*! webpackIgnore: true */"perf_hooks")).performance)}}();const pt=new class{withConfig(e){return x(e),this}withConfigSrc(e){return this}withApplicationArguments(...e){return ot=e,this}withEnvironmentVariable(e,t){return x({environmentVariables:{[e]:t}}),this}withEnvironmentVariables(e){return x({environmentVariables:e}),this}withVirtualWorkingDirectory(e){return x({virtualWorkingDirectory:e}),this}withDiagnosticTracing(e){return x({diagnosticTracing:e}),this}withDebugging(e){return x({debugLevel:e}),this}withMainAssembly(e){return x({mainAssemblyName:e}),this}withApplicationArgumentsFromQuery(){if(!globalThis.window)throw new Error("Missing window to the query parameters from");if(void 0===globalThis.URLSearchParams)throw new Error("URLSearchParams is supported");const e=new URLSearchParams(globalThis.window.location.search).getAll("arg");return this.withApplicationArguments(...e)}withApplicationEnvironment(e){return x({applicationEnvironment:e}),this}withApplicationCulture(e){return x({applicationCulture:e}),this}withDownloadResourceProgress(e){return p.downloadResourceProgress=e,this}withConfigLoaded(e){return e&&p.configLoaded.push(e),this}withDotnetReady(e){return p.dotnetReady=e,this}withResourceLoader(e){return re=e,this}withModuleConfig(e){return Object.assign(t,function(e){const t=e;if(!t||void 0===t.onConfigLoaded&&void 0===t.onDotnetReady&&void 0===t.onDownloadResourceProgress)return e;const{onConfigLoaded:o,onDotnetReady:n,onDownloadResourceProgress:r,...i}=e;return void 0!==o&&(p.configLoaded=[o]),void 0!==n&&(p.dotnetReady=n),void 0!==r&&(p.downloadResourceProgress=r),i}(e)),this}async download(e){try{return E(),He(!0,e??!1)}catch(e){throw U(1,e),e}}async create(){try{return E(),await He(!1),this.dotnetApi=o,this.dotnetApi}catch(e){throw U(1,e),e}}run(){return this.runMain()}async runMain(){try{return this.dotnetApi?E():await this.create(),this.dotnetApi.runMain(R.mainAssemblyName,ot)}catch(e){throw U(1,e),e}}async runMainAndExit(){try{return this.dotnetApi?E():await this.create(),this.dotnetApi.runMainAndExit(R.mainAssemblyName,ot)}catch(e){throw U(1,e),e}}};pt.withConfig(/*json-start*/{
  "mainAssemblyName": "Portfolio",
  "resources": {
    "hash": "sha256-whm97QTjwas+8cRuZvFGjlb6wQ3mt68H785jmK/13Fg=",
    "jsModuleDiagnostics": [
      {
        "name": "dotnet.diagnostics.tif0jmyl62.js"
      }
    ],
    "jsModuleNative": [
      {
        "name": "dotnet.native.pps8ocmovz.js"
      }
    ],
    "jsModuleRuntime": [
      {
        "name": "dotnet.runtime.rwqsvg6seu.js"
      }
    ],
    "wasmNative": [
      {
        "name": "dotnet.native.ckuus0y6h3.wasm",
        "hash": "sha256-PDKWq+zXiz1DaYidzoP3zc+ZnbRnwunHJ0Y30L7hf0M=",
        "cache": "force-cache"
      }
    ],
    "wasmSymbols": [
      {
        "name": "dotnet.native.zt6kogcsgr.js.symbols",
        "hash": "sha256-aYjQSRXabxO2SVyxuW48EVxWw8XHOrFpdEoiyODKvGo=",
        "cache": "force-cache"
      }
    ],
    "icu": [
      {
        "virtualPath": "icudt_CJK.dat",
        "name": "icudt_CJK.5lgyv9xn0b.dat",
        "hash": "sha256-eZuX0pntrUwNrAmFCMwpxJjFA3/Myi/rW2x9mEZ+Mbg=",
        "cache": "force-cache"
      },
      {
        "virtualPath": "icudt_EFIGS.dat",
        "name": "icudt_EFIGS.xyuimhy3ww.dat",
        "hash": "sha256-SQcxb+bdx2UXUCU9tFdOWCr4Ctk64xghCnr0JGLWWKQ=",
        "cache": "force-cache"
      },
      {
        "virtualPath": "icudt_no_CJK.dat",
        "name": "icudt_no_CJK.h0en30vv0c.dat",
        "hash": "sha256-T8YllylpxyWp9Aq4AiF+BMAxKXqYyzWB9RA5RqY19vs=",
        "cache": "force-cache"
      }
    ],
    "coreAssembly": [
      {
        "payloadSize": 5726288,
        "virtualPath": "System.Private.CoreLib.wasm",
        "name": "System.Private.CoreLib.pdukdx2reb.wasm",
        "hash": "sha256-zQfkKxKQrhoO/Nk79GK3vyHEOmhCv3Omhum6Gp7lJbc=",
        "cache": "force-cache"
      }
    ],
    "assembly": [
      {
        "payloadSize": 10832,
        "virtualPath": "Accessibility.wasm",
        "name": "Accessibility.zd5timh44u.wasm",
        "hash": "sha256-ecXOBNqSmJnFt8RN/rSkLsh2G95Yup2kmB0Tlkzqo84=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 301136,
        "virtualPath": "Microsoft.CSharp.wasm",
        "name": "Microsoft.CSharp.duicadyrnw.wasm",
        "hash": "sha256-ZWhbHtVToIwq+sjOmxm6CXHFRr295aygFgX39DSUnq0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 32848,
        "virtualPath": "Microsoft.Extensions.Caching.Abstractions.wasm",
        "name": "Microsoft.Extensions.Caching.Abstractions.x2o2639uts.wasm",
        "hash": "sha256-aah7ng7nrL0WFsQ4vkEyRkMYnMoRYePCGWzjCSpNgAU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 16464,
        "virtualPath": "Microsoft.Extensions.Configuration.Abstractions.wasm",
        "name": "Microsoft.Extensions.Configuration.Abstractions.o7eym44or6.wasm",
        "hash": "sha256-dCLcVtSngZ5vYLGZMgg/AGliNBCvYsBjB6PvUshoSVs=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 56912,
        "virtualPath": "Microsoft.Extensions.DependencyInjection.Abstractions.wasm",
        "name": "Microsoft.Extensions.DependencyInjection.Abstractions.0g7e4l2bj9.wasm",
        "hash": "sha256-0AoOPRRIzpeZiPAg1EYfhc1q+uKU+gOR9JR1DRIhFd4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 17488,
        "virtualPath": "Microsoft.Extensions.Diagnostics.Abstractions.wasm",
        "name": "Microsoft.Extensions.Diagnostics.Abstractions.q0vga028xp.wasm",
        "hash": "sha256-9pQebHRTlTPohObvQoxYGMdnhvbzbE+bORVB6bqJEFM=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 11344,
        "virtualPath": "Microsoft.Extensions.FileProviders.Abstractions.wasm",
        "name": "Microsoft.Extensions.FileProviders.Abstractions.18slt7g0fd.wasm",
        "hash": "sha256-38R6c2BSVgmyo5t7kXvmLxhgn358xuO9D7cS5uzWa+4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 22096,
        "virtualPath": "Microsoft.Extensions.Hosting.Abstractions.wasm",
        "name": "Microsoft.Extensions.Hosting.Abstractions.2bxepjuuif.wasm",
        "hash": "sha256-4hpd4pYmYJ6xty0Ii0C0nzopnPIIm8Cw7b1rSuDg4RQ=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 56400,
        "virtualPath": "Microsoft.Extensions.Logging.Abstractions.wasm",
        "name": "Microsoft.Extensions.Logging.Abstractions.upygput6k3.wasm",
        "hash": "sha256-wlSWA5k13KhD2Aw9aZNrmHlJvuOMiv+zNrIOVuvGdKs=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 97872,
        "virtualPath": "Microsoft.Extensions.Options.wasm",
        "name": "Microsoft.Extensions.Options.lswmhlxv8d.wasm",
        "hash": "sha256-hUQ6gXRGP5Er+15/V/nrHKCx4s9eWydZm/kwiYmhins=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 35408,
        "virtualPath": "Microsoft.Extensions.Primitives.wasm",
        "name": "Microsoft.Extensions.Primitives.dzi7zlzz47.wasm",
        "hash": "sha256-Jz3Yg68k/m7Q423gG/q1HLi8Nw5Ey6M+u46PylHKDtU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 418384,
        "virtualPath": "Microsoft.VisualBasic.Core.wasm",
        "name": "Microsoft.VisualBasic.Core.c85ytas8dq.wasm",
        "hash": "sha256-BEwpFPi3wIP/1mOuOiAVbWU/Q+iv2JvpZjsSAzrES+4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 6736,
        "virtualPath": "Microsoft.VisualBasic.wasm",
        "name": "Microsoft.VisualBasic.16hcrted4l.wasm",
        "hash": "sha256-6ZAFEdcBS5xG3K7MOZxPPchEpTkgYutzBRt14Fq57DQ=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "Microsoft.Win32.Primitives.wasm",
        "name": "Microsoft.Win32.Primitives.6a3dq5zboh.wasm",
        "hash": "sha256-3s+gfvGRIAgvuyH345e1/j2QpO0macrEnIfzfIRf3vc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 44112,
        "virtualPath": "Microsoft.Win32.Registry.wasm",
        "name": "Microsoft.Win32.Registry.v2cesmed44.wasm",
        "hash": "sha256-pwiyQenFwHJElfnT2maTMdkmlXPuH0YJV5bcQ0hUej0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 71760,
        "virtualPath": "Microsoft.Win32.SystemEvents.wasm",
        "name": "Microsoft.Win32.SystemEvents.0vqln6ppc1.wasm",
        "hash": "sha256-PJqpR4G4MXgVXtT6lbZlcZoItcElyV2oUwFltfI0pxE=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 8272,
        "virtualPath": "OpenTK.Core.wasm",
        "name": "OpenTK.Core.e27z7sdhyq.wasm",
        "hash": "sha256-eor5bxxEZ5fin222D4lfpIzzUOwIib5j/zvhyCQ30I0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 27728,
        "virtualPath": "OpenTK.GLControl.wasm",
        "name": "OpenTK.GLControl.rceqeimdsd.wasm",
        "hash": "sha256-K8FteVIzCGc9D4Ir+YXryhZ9YJgeFXxiCpcmt0qBS3o=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5086800,
        "virtualPath": "OpenTK.Graphics.wasm",
        "name": "OpenTK.Graphics.ny26uf2iov.wasm",
        "hash": "sha256-gZF4duYsxGnEa7LlJz+I6tKaBM13+jXtNssBjpizxdg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 353360,
        "virtualPath": "OpenTK.Mathematics.wasm",
        "name": "OpenTK.Mathematics.1s8ct6sfkq.wasm",
        "hash": "sha256-j7MoRqo8AfaZK9eWTlbvtgOt2p2MqNNsVD4kUcXtwhg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 13392,
        "virtualPath": "OpenTK.Windowing.Common.wasm",
        "name": "OpenTK.Windowing.Common.prjowbz6pb.wasm",
        "hash": "sha256-66n7qBMpPQHn5ulLh/ksjU9Jb+8hDqbacvRZJyaul6M=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 59472,
        "virtualPath": "OpenTK.Windowing.Desktop.wasm",
        "name": "OpenTK.Windowing.Desktop.r3fw3fbkw1.wasm",
        "hash": "sha256-ibyFNcy4FQOkpxGVNg+CQxoSeHUd+wHO0jCFsm3SUWM=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 50768,
        "virtualPath": "OpenTK.Windowing.GraphicsLibraryFramework.wasm",
        "name": "OpenTK.Windowing.GraphicsLibraryFramework.aj6uwaaux0.wasm",
        "hash": "sha256-atso66OobpmucPc2flgJe2X+nyYE4xZtvWYIue6xjd4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 377424,
        "virtualPath": "Portfolio.wasm",
        "name": "Portfolio.vu2kgeah1d.wasm",
        "hash": "sha256-icwkbKH8gcjhPB+F46uH67WqBVAHEHBe9T/Bxaf3r5Q=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.AppContext.wasm",
        "name": "System.AppContext.25izv23wmt.wasm",
        "hash": "sha256-asJXMjN5qam0FQ3IFEF3f5XWzGiHVdoH7SQhhBcRmPA=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.Buffers.wasm",
        "name": "System.Buffers.fwbslcnz97.wasm",
        "hash": "sha256-wb/PXiIs56KxnpTknKDjkalQf+e2TTY8fRNEZ+Jgfow=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 53328,
        "virtualPath": "System.Collections.Concurrent.wasm",
        "name": "System.Collections.Concurrent.6uzk1g9mvn.wasm",
        "hash": "sha256-buPeOA3exRIMQ8M+UEvmvgeCZwPuv3tB4OeWDhqsivY=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 243280,
        "virtualPath": "System.Collections.Immutable.wasm",
        "name": "System.Collections.Immutable.z2bbtaz74r.wasm",
        "hash": "sha256-JV5TxQlx/jDoO6trG7zfsgjhhMRMqEwpFLdVTrGflKg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 37456,
        "virtualPath": "System.Collections.NonGeneric.wasm",
        "name": "System.Collections.NonGeneric.s5434tyhyv.wasm",
        "hash": "sha256-MFBitnVTn+yJrCDmBHJ6JAcjmAnunrBL81KjGUvZ3e4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 37456,
        "virtualPath": "System.Collections.Specialized.wasm",
        "name": "System.Collections.Specialized.1hjv7jvvb6.wasm",
        "hash": "sha256-VbczFpJcBo5a9ngoys9G2YcHqDCp4WyYVViZMWIcskk=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 102480,
        "virtualPath": "System.Collections.wasm",
        "name": "System.Collections.c21ihnsvqa.wasm",
        "hash": "sha256-5MJmi3midBoKu387offhHnYcRd+oWQ9O8N5p59iBfaI=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 98896,
        "virtualPath": "System.ComponentModel.Annotations.wasm",
        "name": "System.ComponentModel.Annotations.atqr2ggnep.wasm",
        "hash": "sha256-fgIsj9kouw1sh0OcR3ZUabEJ0HUkw0Sq6WJ/QgNGrIQ=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 6224,
        "virtualPath": "System.ComponentModel.DataAnnotations.wasm",
        "name": "System.ComponentModel.DataAnnotations.dju9fpy7lr.wasm",
        "hash": "sha256-J6pJyQKukJTDyBuP2a+d1jvbzEWD9V8ZCfVl0TKMryE=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 15952,
        "virtualPath": "System.ComponentModel.EventBasedAsync.wasm",
        "name": "System.ComponentModel.EventBasedAsync.bci79wwd37.wasm",
        "hash": "sha256-ZT6lRKliOcmP3sXBLAsFIv5SPy8eOumn4+bX3zJ78LA=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 31824,
        "virtualPath": "System.ComponentModel.Primitives.wasm",
        "name": "System.ComponentModel.Primitives.nnt8icvq8y.wasm",
        "hash": "sha256-3UWHp2xIp2CkZew4CnUwpU1jNkxU5Vrl3yrqO2XvpOU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 307280,
        "virtualPath": "System.ComponentModel.TypeConverter.wasm",
        "name": "System.ComponentModel.TypeConverter.jomucgtqnv.wasm",
        "hash": "sha256-rRUylyW97nKPiIeD3reHA9O783reCbRG0fsjTkObGFo=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5712,
        "virtualPath": "System.ComponentModel.wasm",
        "name": "System.ComponentModel.6zclqy2emg.wasm",
        "hash": "sha256-8vb+E8eHN5R8sPoUQLDgkEOok4CSRoQE3SYNQcKlaGg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 1028176,
        "virtualPath": "System.Configuration.ConfigurationManager.wasm",
        "name": "System.Configuration.ConfigurationManager.amp2jvm0as.wasm",
        "hash": "sha256-zuKHjjEJ6n2JikiNSTl+0tHW63K9bPx4CrTNRf9dVlk=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 8784,
        "virtualPath": "System.Configuration.wasm",
        "name": "System.Configuration.zmz6opc5xl.wasm",
        "hash": "sha256-6xWHCpVlpe0FVDOKhE3jt8GcmaMl/prXef73a9xRIzA=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 43088,
        "virtualPath": "System.Console.wasm",
        "name": "System.Console.54ma618s2r.wasm",
        "hash": "sha256-i4eu8aQJyXDYHLAJT3Yp41S0vsx2JWtvZ05/DJVzCFk=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 12368,
        "virtualPath": "System.Core.wasm",
        "name": "System.Core.x6la0c6kg1.wasm",
        "hash": "sha256-yZkSj4PqYKIUdcLzL5LMe1ncXatTctsM8Z9xsXlz+Wg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 997968,
        "virtualPath": "System.Data.Common.wasm",
        "name": "System.Data.Common.gi6cugwpzk.wasm",
        "hash": "sha256-CPai9rx6k4Ww9iwJZDNvS/vg/TKQAUAp30QrcapPpXk=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Data.DataSetExtensions.wasm",
        "name": "System.Data.DataSetExtensions.gbm0tp884j.wasm",
        "hash": "sha256-BM6DiF+yyVLCFBUGE0GjhgS9lkMLMtmn08E8ucdKqM8=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 14416,
        "virtualPath": "System.Data.wasm",
        "name": "System.Data.7xptn7ko1t.wasm",
        "hash": "sha256-haQK7EV0bGeZB8hnug8PinEjcMd/ZQ6s+Npk9hLMaIs=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5712,
        "virtualPath": "System.Diagnostics.Contracts.wasm",
        "name": "System.Diagnostics.Contracts.gzs5yomifr.wasm",
        "hash": "sha256-BDzuYf3AQdCM9VH45STHMVLfmX5rs+pTEIyqjAMvcy4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Diagnostics.Debug.wasm",
        "name": "System.Diagnostics.Debug.t2x9ujs0m3.wasm",
        "hash": "sha256-SyYGEBuSCG+gsDIuM0eNmkwp+/MjXpB1wmP5WJsZwfw=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 198736,
        "virtualPath": "System.Diagnostics.DiagnosticSource.wasm",
        "name": "System.Diagnostics.DiagnosticSource.hm2nch5gd2.wasm",
        "hash": "sha256-CS1dEWcxF9Iy0Y7B6voYODizI5c2nnNahicx3ywN3wQ=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 360528,
        "virtualPath": "System.Diagnostics.EventLog.wasm",
        "name": "System.Diagnostics.EventLog.12tk0hqyhn.wasm",
        "hash": "sha256-5yvzXLPA7A6fvCENYYXkLSf//i4bEd5lAJq8bGi75jo=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 13904,
        "virtualPath": "System.Diagnostics.FileVersionInfo.wasm",
        "name": "System.Diagnostics.FileVersionInfo.n2cece7dg0.wasm",
        "hash": "sha256-n2jFwa9CfMAT/eG5Vs/uHrPAuKyJKJt2Fz2bPNnEb2k=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 132688,
        "virtualPath": "System.Diagnostics.Process.wasm",
        "name": "System.Diagnostics.Process.3bl8zez3jt.wasm",
        "hash": "sha256-IfeClU8wUOHbPL2bTEr7A6DiWiJdFj3pwadqRQdHlUE=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 15440,
        "virtualPath": "System.Diagnostics.StackTrace.wasm",
        "name": "System.Diagnostics.StackTrace.n3e6phlqx8.wasm",
        "hash": "sha256-4/k5DHGjDC5Z7MOqti0Ghh/LCiHQUurP+Oi09fpbZsg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 21072,
        "virtualPath": "System.Diagnostics.TextWriterTraceListener.wasm",
        "name": "System.Diagnostics.TextWriterTraceListener.lkvk5h5b26.wasm",
        "hash": "sha256-KwpaZm48nmHhZG9A0nUFzfw/+EgDGxKzUNF99CUEaZ4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.Diagnostics.Tools.wasm",
        "name": "System.Diagnostics.Tools.ller7e8liu.wasm",
        "hash": "sha256-qaEZAYDUIYVNA7Pyo877ryMdtiqM9e3k43wlz3D/+i0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 48208,
        "virtualPath": "System.Diagnostics.TraceSource.wasm",
        "name": "System.Diagnostics.TraceSource.ej0zmrgvwb.wasm",
        "hash": "sha256-hjAdmzII56XcvMrVkGjflpdFWlhbpurA8cU+JQZtmP8=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5712,
        "virtualPath": "System.Diagnostics.Tracing.wasm",
        "name": "System.Diagnostics.Tracing.jm991d7nix.wasm",
        "hash": "sha256-BUJ+L30Ny8mKmldvpC3G6bpmYh89nzDLA3lvWH9lgqw=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 909392,
        "virtualPath": "System.Drawing.Common.wasm",
        "name": "System.Drawing.Common.cls831v9xh.wasm",
        "hash": "sha256-wPn1iCqCe59BFDad0Zw/YZkX2miNx0DCwzbnjF0vlrg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 54352,
        "virtualPath": "System.Drawing.Primitives.wasm",
        "name": "System.Drawing.Primitives.iuh0da2muv.wasm",
        "hash": "sha256-pnCWJC++VLT7DHfLQKjM+vieqr8O7vCOL1fhkDLS8AU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 9808,
        "virtualPath": "System.Drawing.wasm",
        "name": "System.Drawing.mfgv7noarg.wasm",
        "hash": "sha256-8odh7Z/2UO9FvHY8FI2jIvHPqSbO2rmaAow25HC+NvY=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5712,
        "virtualPath": "System.Dynamic.Runtime.wasm",
        "name": "System.Dynamic.Runtime.wq89k8flrr.wasm",
        "hash": "sha256-eIe/dKsP4ZbEZgZoi8SlpuzV3yAaZfyFAO7IVVdchIU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 96848,
        "virtualPath": "System.Formats.Asn1.wasm",
        "name": "System.Formats.Asn1.2n6gs1jzdo.wasm",
        "hash": "sha256-nrWxTsrkF2R2+S/5L/dDS8umYGNE6lICXQC2CbDTsVU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 151632,
        "virtualPath": "System.Formats.Nrbf.wasm",
        "name": "System.Formats.Nrbf.7bohr2yil4.wasm",
        "hash": "sha256-rYdkbMfbAPOJtkHs3rmRTbSdr4QtFwZ30xsn5frAEmo=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 30288,
        "virtualPath": "System.Formats.Tar.wasm",
        "name": "System.Formats.Tar.edit61lri0.wasm",
        "hash": "sha256-QnxoXqtj/qwEcY7W1iwPnI274bTdlGyHnuF6dFva6WU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Globalization.Calendars.wasm",
        "name": "System.Globalization.Calendars.j3nqz3w012.wasm",
        "hash": "sha256-b+ZuDddPZI5CRtS2vTr7CfbYiMOERqyvY+NSHJ5N7mw=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.Globalization.Extensions.wasm",
        "name": "System.Globalization.Extensions.41ib109eqq.wasm",
        "hash": "sha256-COEii+oktygdkGGvXcHDDBt30mM/HQ+94zoZArAGqDk=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Globalization.wasm",
        "name": "System.Globalization.dck830cr8k.wasm",
        "hash": "sha256-/Xtw8w9+L40AkavKeylXyISY8/PsK4K97gUPBYHOAAs=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 18000,
        "virtualPath": "System.IO.Compression.Brotli.wasm",
        "name": "System.IO.Compression.Brotli.h5b4n1v56k.wasm",
        "hash": "sha256-i6N013/Ep17hwydo/YGfVkMRT4dVEBBsfYQnERoX4uw=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.IO.Compression.FileSystem.wasm",
        "name": "System.IO.Compression.FileSystem.7r7m6ov6e4.wasm",
        "hash": "sha256-w2YvO3xDYYNzIiJG4gkIPFPbxD26gacKPm3c9Tp/FxY=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 40016,
        "virtualPath": "System.IO.Compression.ZipFile.wasm",
        "name": "System.IO.Compression.ZipFile.komm7jqxnc.wasm",
        "hash": "sha256-VI8CQWZCCtNI2LLjTTgwcv2y488F4MlAUhfUrsfhbGc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 155216,
        "virtualPath": "System.IO.Compression.wasm",
        "name": "System.IO.Compression.hpx9d6syqd.wasm",
        "hash": "sha256-5VdsXJZI5b1zXn+SGT7DW0Vmp7WIe9Pz/Bu0uhXxKlI=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 21584,
        "virtualPath": "System.IO.FileSystem.AccessControl.wasm",
        "name": "System.IO.FileSystem.AccessControl.8o4amiyn17.wasm",
        "hash": "sha256-KHRv4RZRXDhg95/+WPy7Cb4G0tWyyoss8B+b82vJEeg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 13392,
        "virtualPath": "System.IO.FileSystem.DriveInfo.wasm",
        "name": "System.IO.FileSystem.DriveInfo.hyvr4bmnes.wasm",
        "hash": "sha256-d3XvnATq+XOqc79VVF90UXkSDoQOGyZTa8Jr8U3COzo=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.IO.FileSystem.Primitives.wasm",
        "name": "System.IO.FileSystem.Primitives.y60ak7py37.wasm",
        "hash": "sha256-ej8Op25JRtQWm/7Lftk5Ptdq5bTj0iDTEbQkSLtwgqA=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 22608,
        "virtualPath": "System.IO.FileSystem.Watcher.wasm",
        "name": "System.IO.FileSystem.Watcher.rxet7xk7x3.wasm",
        "hash": "sha256-33t1/KlLBFNkd2Gs94xhcPR6oES34MQhv4lT2aMh2UI=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.IO.FileSystem.wasm",
        "name": "System.IO.FileSystem.pflpqbbjcy.wasm",
        "hash": "sha256-O/ElAuCNAVXj1rmtDkA72pbwd14tUr0hhwI8CgxST/Q=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 24144,
        "virtualPath": "System.IO.IsolatedStorage.wasm",
        "name": "System.IO.IsolatedStorage.zfonm1s860.wasm",
        "hash": "sha256-fxVtFWSO6c09FeGrxXmWlF2M4JxeNNNUzUF5TG50MsQ=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 38480,
        "virtualPath": "System.IO.MemoryMappedFiles.wasm",
        "name": "System.IO.MemoryMappedFiles.pjdyziwilv.wasm",
        "hash": "sha256-63sjQnGa9Sm2OddOoI6EwN307KawizXkxsn8qw6g78Q=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 307280,
        "virtualPath": "System.IO.Packaging.wasm",
        "name": "System.IO.Packaging.p6cdrvmuy3.wasm",
        "hash": "sha256-8TVsLuB8GjRLooq08AfvFNYTZ07WHa/1SU+IqZrF3eo=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 73296,
        "virtualPath": "System.IO.Pipelines.wasm",
        "name": "System.IO.Pipelines.q0v6k47w9a.wasm",
        "hash": "sha256-dond1nKhEa6F7rEflZezHFVmbgZI2k8allajKIoBu44=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 12880,
        "virtualPath": "System.IO.Pipes.AccessControl.wasm",
        "name": "System.IO.Pipes.AccessControl.qd5no939zt.wasm",
        "hash": "sha256-Ajlk0UkoanTZ8nLststG2vP2qN98K2G+p7TTde5FyTk=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 32336,
        "virtualPath": "System.IO.Pipes.wasm",
        "name": "System.IO.Pipes.25cz6k3orm.wasm",
        "hash": "sha256-Nu692uGE/S4bRZ9OsRVmTkhyP8epFZ++aLeewOdQ5vg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.IO.UnmanagedMemoryStream.wasm",
        "name": "System.IO.UnmanagedMemoryStream.5n4agz9u4a.wasm",
        "hash": "sha256-AcKka03k1W4zSBG8xntF1TsPI/kZwRi56HeLiDv5v/E=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.IO.wasm",
        "name": "System.IO.i7gxajhm7a.wasm",
        "hash": "sha256-siml5TgrAe3jqxTKR64SQG76r8oxwPZV77lnRYJT9+4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 504400,
        "virtualPath": "System.Linq.AsyncEnumerable.wasm",
        "name": "System.Linq.AsyncEnumerable.1tdtxhpdma.wasm",
        "hash": "sha256-25+4JUfaBMO25h3qdJitnhHHolCUMZzS38ihKmOI3c4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 565840,
        "virtualPath": "System.Linq.Expressions.wasm",
        "name": "System.Linq.Expressions.0ri4ypztl1.wasm",
        "hash": "sha256-FPJlUgGy60XhAHHO4z2LyxnWv731MJmDRd9u8ZPpNtM=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 214096,
        "virtualPath": "System.Linq.Parallel.wasm",
        "name": "System.Linq.Parallel.o34kzl2qc2.wasm",
        "hash": "sha256-xGgT1VlQoaBG35cD/3642hHPWzonzqUKdjwzhsxXPps=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 70736,
        "virtualPath": "System.Linq.Queryable.wasm",
        "name": "System.Linq.Queryable.wgv57rte9z.wasm",
        "hash": "sha256-kDHIYXUstr5BDL1aTz9KOIDEYYolFsj4e/aZuIfUogg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 202832,
        "virtualPath": "System.Linq.wasm",
        "name": "System.Linq.9jo5esx5r6.wasm",
        "hash": "sha256-i+ZvJCWLF4zZ0TFFs8IWVyg6p7mM2EccRVYYA9PSvVc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 49744,
        "virtualPath": "System.Memory.wasm",
        "name": "System.Memory.2wcwcbva1m.wasm",
        "hash": "sha256-QhEK+zToQgBbrhhhygx7xGltzv+0XK5a0UQhrOQHiFk=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 45648,
        "virtualPath": "System.Net.Http.Json.wasm",
        "name": "System.Net.Http.Json.4gn8tidw6c.wasm",
        "hash": "sha256-tL0uO+3R4TRDAO2NOK4vJvcK87AfW1CcAvwYuYyXLcg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 274512,
        "virtualPath": "System.Net.Http.wasm",
        "name": "System.Net.Http.pc1alxrzos.wasm",
        "hash": "sha256-pxHeu1pNn5ngpGdCw0MbXSoBAJ1TdVXQU8jd9fg5vas=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 45648,
        "virtualPath": "System.Net.HttpListener.wasm",
        "name": "System.Net.HttpListener.1j7y3u5iwp.wasm",
        "hash": "sha256-Y7rrfSTIDQLZS+SGRgtR9IUhUCFzJBbUOfMZjHFFRQA=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 122960,
        "virtualPath": "System.Net.Mail.wasm",
        "name": "System.Net.Mail.c9bxyz2loi.wasm",
        "hash": "sha256-wBoDigl2QwjEooBI+VUxAJv57b5jWz2YFfgSvCWnXN0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 20560,
        "virtualPath": "System.Net.NameResolution.wasm",
        "name": "System.Net.NameResolution.lp6irwup5h.wasm",
        "hash": "sha256-h3IJnk+7kHDXuzBuGXrmjh0j7Ox7blVrTQGnDPsS7Nk=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 31824,
        "virtualPath": "System.Net.NetworkInformation.wasm",
        "name": "System.Net.NetworkInformation.yo2sdee36v.wasm",
        "hash": "sha256-Xj5q9T4FidDsUNi8kx0MQyojKgvSJ80I/NXDRnn9k8Y=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 17488,
        "virtualPath": "System.Net.Ping.wasm",
        "name": "System.Net.Ping.skzn1ljxlh.wasm",
        "hash": "sha256-JGd4duRAujj3qcKAVAec95xqFwUe1AdiXNoFemhpLww=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 97872,
        "virtualPath": "System.Net.Primitives.wasm",
        "name": "System.Net.Primitives.x7xwklap5n.wasm",
        "hash": "sha256-06f8T1Bx/cvFEvT+LQixa8hc4uzsEWgT0ZZCpOLLV04=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 28752,
        "virtualPath": "System.Net.Quic.wasm",
        "name": "System.Net.Quic.93r401visb.wasm",
        "hash": "sha256-24kGOZ4UZK6EO/k9bAGH28xFC+Py9SpzHuLFByDAhNg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 55376,
        "virtualPath": "System.Net.Requests.wasm",
        "name": "System.Net.Requests.itbx7xkdd5.wasm",
        "hash": "sha256-6joOv89e+0aCTFgRcYgl1nhjfvzZchxxhvCiSXM/P/0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 113744,
        "virtualPath": "System.Net.Security.wasm",
        "name": "System.Net.Security.08thc6r7wy.wasm",
        "hash": "sha256-0H2tXUxEJVLAWAfC22nIG1M3lZb8iN6rhrnQdBvJ90o=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 31312,
        "virtualPath": "System.Net.ServerSentEvents.wasm",
        "name": "System.Net.ServerSentEvents.gtqmq8kxk4.wasm",
        "hash": "sha256-vNTIXVKyyJvt+sek+lLBIf+rc2WMQfxS8cK7/tgXvwA=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.Net.ServicePoint.wasm",
        "name": "System.Net.ServicePoint.0cm3zo4kg4.wasm",
        "hash": "sha256-MMmDuJg/bS+2mA/k5BspKbqMLI9ji0PS35YUPjRcF9w=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 64080,
        "virtualPath": "System.Net.Sockets.wasm",
        "name": "System.Net.Sockets.jc075vxuwi.wasm",
        "hash": "sha256-g45DdVBnotJLZNzTPUQZdqjNEv3+DbtD9OjTDpz8um0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 46672,
        "virtualPath": "System.Net.WebClient.wasm",
        "name": "System.Net.WebClient.gus997nqx0.wasm",
        "hash": "sha256-SA9mNwUTsOU50T0TTLWL6w8VacutZdS0teYOkD/GBXo=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 22608,
        "virtualPath": "System.Net.WebHeaderCollection.wasm",
        "name": "System.Net.WebHeaderCollection.u8n4yub3x1.wasm",
        "hash": "sha256-UqfwT6+CNX3n+Str/b9bmhtsjX3jH7FMs8+eokIqOKU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 11856,
        "virtualPath": "System.Net.WebProxy.wasm",
        "name": "System.Net.WebProxy.y39sk3yhiw.wasm",
        "hash": "sha256-Hv24DA59a7cXHEqoW1C1KLgGnr8DqZ9GWzQlimPR5tY=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 36944,
        "virtualPath": "System.Net.WebSockets.Client.wasm",
        "name": "System.Net.WebSockets.Client.prtvrwttls.wasm",
        "hash": "sha256-dTMWUbMHKTFpaZqkS5kbpyexB+GQ5SmwUyf5JlmOD1Y=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 89168,
        "virtualPath": "System.Net.WebSockets.wasm",
        "name": "System.Net.WebSockets.m5dkgvdr2q.wasm",
        "hash": "sha256-mvtgh0GRfoZxtQUyYrzvnC3oFdYlmIRQZaxekGLaBpM=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 6224,
        "virtualPath": "System.Net.wasm",
        "name": "System.Net.xh4tzvdrog.wasm",
        "hash": "sha256-+9QjD0uLUFG40oXvDWUMUp9mHF/v4N68S/hFAHiGpQw=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5712,
        "virtualPath": "System.Numerics.Vectors.wasm",
        "name": "System.Numerics.Vectors.n3pq9c729o.wasm",
        "hash": "sha256-bbV3Cyx+aem7CAJDvgB/qCRS24EQGGyu/iZ+yaRdz8A=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.Numerics.wasm",
        "name": "System.Numerics.w11y0fqar5.wasm",
        "hash": "sha256-LAqz3YHwtsvhR+dRV63mXCwcwxzN6JYdAC1qmhwf7Lc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 30800,
        "virtualPath": "System.ObjectModel.wasm",
        "name": "System.ObjectModel.6ry8jg32iq.wasm",
        "hash": "sha256-DrvkLgeKzQLXViJtCdjSdTJDU5ho+E1JqaP6mpvh3Yc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 829008,
        "virtualPath": "System.Private.DataContractSerialization.wasm",
        "name": "System.Private.DataContractSerialization.bwn5xikbrg.wasm",
        "hash": "sha256-xa65JO51WBS3LZDo8VNkl/ysuOuvi33gX4SmsIa8bdI=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 92752,
        "virtualPath": "System.Private.Uri.wasm",
        "name": "System.Private.Uri.qywrvwzool.wasm",
        "hash": "sha256-XvHLPmcuRjX8F8TZf1Jy2YeVOKOnfLG+zk8+u4VRhZg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 1929296,
        "virtualPath": "System.Private.Windows.Core.wasm",
        "name": "System.Private.Windows.Core.d13ugw76qa.wasm",
        "hash": "sha256-4erkhpLSxNw0fcXoOsV0HmmtFgIlm/IIL6SIJ45T/DM=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 421968,
        "virtualPath": "System.Private.Windows.GdiPlus.wasm",
        "name": "System.Private.Windows.GdiPlus.9x6l5kis4t.wasm",
        "hash": "sha256-s9QV3E5tpTT/Eu7632mDDk3oO8aJ1JnmVKCjz/42osc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 123472,
        "virtualPath": "System.Private.Xml.Linq.wasm",
        "name": "System.Private.Xml.Linq.si7rvhuvib.wasm",
        "hash": "sha256-1GFuOE7Zz6kWScYKzHlYL+6NlHH6wto/jtz/oc/etY8=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 2856528,
        "virtualPath": "System.Private.Xml.wasm",
        "name": "System.Private.Xml.dn93ndqccv.wasm",
        "hash": "sha256-Z0HbXyWx/D6Rj0mlcBF4k/nhJv50Ni45Wl7KabuSWwE=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 29264,
        "virtualPath": "System.Reflection.DispatchProxy.wasm",
        "name": "System.Reflection.DispatchProxy.pmvv429hxc.wasm",
        "hash": "sha256-4U2tWNY7EcIWnYIaNKyx7m7WiwWrk1MP/ZzIdD/TqwE=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Reflection.Emit.ILGeneration.wasm",
        "name": "System.Reflection.Emit.ILGeneration.zt8n0ysa5e.wasm",
        "hash": "sha256-d5RLoMA08h5/NTFmsQ5etm8Aj98zW6vvjy+/dVaSL50=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Reflection.Emit.Lightweight.wasm",
        "name": "System.Reflection.Emit.Lightweight.fsk8jaov0y.wasm",
        "hash": "sha256-wUndJl/pDqPY4nKt3ULGhNe339CxXBs+LcXu4ETcqWE=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 123984,
        "virtualPath": "System.Reflection.Emit.wasm",
        "name": "System.Reflection.Emit.9oa3vu78f5.wasm",
        "hash": "sha256-N4AF7lb3XF2MQ1WtYcQIMsuPsH9HKGnsxMFc2NJqC0w=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.Reflection.Extensions.wasm",
        "name": "System.Reflection.Extensions.8tn3hnr5yt.wasm",
        "hash": "sha256-TPjuqAEULWpvUnUpSZ3sABkRZnXD5lUHRUoQK3QrHb4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 495184,
        "virtualPath": "System.Reflection.Metadata.wasm",
        "name": "System.Reflection.Metadata.f8n9xzo7c1.wasm",
        "hash": "sha256-30pm3i3NfSp1b4zlhro0LGW/HejcuQiJOPKJzBHUkj0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Reflection.Primitives.wasm",
        "name": "System.Reflection.Primitives.rqdef09wkl.wasm",
        "hash": "sha256-7cNdQvS2Sxqk2cNu/ZcOu0q6dq2eaWIJAzXO0QAMVLc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 13904,
        "virtualPath": "System.Reflection.TypeExtensions.wasm",
        "name": "System.Reflection.TypeExtensions.17pvdcbz75.wasm",
        "hash": "sha256-syE5M7a6TqX4gGc3fyB7dlPbMrDV1ioBZ6c/5whfR+g=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5712,
        "virtualPath": "System.Reflection.wasm",
        "name": "System.Reflection.z6bympjx0v.wasm",
        "hash": "sha256-1UiZDWrWgmW8xEukHi4mMnbN+/eObJRpBbzKYvDyIxE=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 184400,
        "virtualPath": "System.Resources.Extensions.wasm",
        "name": "System.Resources.Extensions.9knx7bbe9a.wasm",
        "hash": "sha256-iZhu3lqLAzkRpOoItDdwyf/1J5cRD03IBqasrKbXwi0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.Resources.Reader.wasm",
        "name": "System.Resources.Reader.i0e96bqgdx.wasm",
        "hash": "sha256-MiGyJPXXrypeN3rmypZbcDWmhFeKhHVPvdacdIN7wys=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Resources.ResourceManager.wasm",
        "name": "System.Resources.ResourceManager.uxznrjbadp.wasm",
        "hash": "sha256-TpP7TClgNGXjgJ0QtXbb1W5FT0eTNqdWKy9cJbOVMkE=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 16464,
        "virtualPath": "System.Resources.Writer.wasm",
        "name": "System.Resources.Writer.x2nwofp6xx.wasm",
        "hash": "sha256-J//eVUOUvjqDLO8La4uqmtnJKZJtaV0bBJh7tuPvIyc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.Runtime.CompilerServices.Unsafe.wasm",
        "name": "System.Runtime.CompilerServices.Unsafe.3du0ac1w4s.wasm",
        "hash": "sha256-SVyUy0UT0gPhkOL93AxB22U7+LtWWlOUelQH+QT/28A=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 6736,
        "virtualPath": "System.Runtime.CompilerServices.VisualC.wasm",
        "name": "System.Runtime.CompilerServices.VisualC.1rz88sm7t7.wasm",
        "hash": "sha256-A4GKdscL3Di2uo+J/agg2fkCEg4AjJ92wqgljFC4Plo=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 7248,
        "virtualPath": "System.Runtime.Extensions.wasm",
        "name": "System.Runtime.Extensions.m1x2n55uv4.wasm",
        "hash": "sha256-yo6KT26BLcdew89Fzu+aqeuyHy6tTNO5m+ectGfwq4Y=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Runtime.Handles.wasm",
        "name": "System.Runtime.Handles.vhdj5n826v.wasm",
        "hash": "sha256-7VOG1Tv51Mr/ftjF0zL1mZAUlwYTFJmf0BTOy1er/fY=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 79440,
        "virtualPath": "System.Runtime.InteropServices.JavaScript.wasm",
        "name": "System.Runtime.InteropServices.JavaScript.puq4c870kc.wasm",
        "hash": "sha256-D4PmuZECf//a3k7Jz5UDWvnKGkRsqZbzcPzogdAxQRw=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Runtime.InteropServices.RuntimeInformation.wasm",
        "name": "System.Runtime.InteropServices.RuntimeInformation.t63063eh5b.wasm",
        "hash": "sha256-2x2QZqWYuXjvlV7M/SngbAyIj8oQwePDessRmB3vDsg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 52816,
        "virtualPath": "System.Runtime.InteropServices.wasm",
        "name": "System.Runtime.InteropServices.ypsmytglml.wasm",
        "hash": "sha256-5nDCZUdDIidBs7p1q7+DS+nMJjjdPSHk3WP10Mb+Iqo=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 8784,
        "virtualPath": "System.Runtime.Intrinsics.wasm",
        "name": "System.Runtime.Intrinsics.re877zis8x.wasm",
        "hash": "sha256-UxkHsRcw5N5ImMtnlSkuXY4YtIyq20oduZNIcjvvQ2s=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Runtime.Loader.wasm",
        "name": "System.Runtime.Loader.rttvyk8zfi.wasm",
        "hash": "sha256-vxr1bgn6ZYVyzGerg8xUHOHtKps9nWTzsVMmTtYMmIw=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 200272,
        "virtualPath": "System.Runtime.Numerics.wasm",
        "name": "System.Runtime.Numerics.9g6pihiyvk.wasm",
        "hash": "sha256-6cK2bH0D3mcJ7r14uv1UNvDVSqo/X0FapNhqEOCBOck=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 55888,
        "virtualPath": "System.Runtime.Serialization.Formatters.wasm",
        "name": "System.Runtime.Serialization.Formatters.g8sbl3k8n3.wasm",
        "hash": "sha256-UDtb5NSq48rVUqSY5NdVaa4KJ1gqMpSFOJP3HAKNnZ0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Runtime.Serialization.Json.wasm",
        "name": "System.Runtime.Serialization.Json.zcjo5icwuo.wasm",
        "hash": "sha256-/RqU2+WeCnb4e7MWI43+RljQ/yTnDzTV4ToQC02KEAo=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 12880,
        "virtualPath": "System.Runtime.Serialization.Primitives.wasm",
        "name": "System.Runtime.Serialization.Primitives.n359ijomcv.wasm",
        "hash": "sha256-7f8m8Cb/4fWSLPj+fmmOxOnvmPuPcI/vBWZ6DOMHH4k=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 6224,
        "virtualPath": "System.Runtime.Serialization.Xml.wasm",
        "name": "System.Runtime.Serialization.Xml.abjdnf2gau.wasm",
        "hash": "sha256-+ilFJEh61AXnGFff2TGX7xcUlE0stKTwDGXZ5reOew4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 6736,
        "virtualPath": "System.Runtime.Serialization.wasm",
        "name": "System.Runtime.Serialization.gsdfenl9bp.wasm",
        "hash": "sha256-kA0yf5bXZjJlLu8zlUmm2diDnu3yNaGp4cHbKdZS+QM=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 35408,
        "virtualPath": "System.Runtime.wasm",
        "name": "System.Runtime.4swa5l0qaw.wasm",
        "hash": "sha256-jCLcUpULRMrMTluRN2FWjVJxd5oR9JaurthjafPBW8Y=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 47184,
        "virtualPath": "System.Security.AccessControl.wasm",
        "name": "System.Security.AccessControl.378fdpboh4.wasm",
        "hash": "sha256-wUeR3A7reSLGqrQypvVelofLoLTS6c/2t3zANIsqOLA=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 44112,
        "virtualPath": "System.Security.Claims.wasm",
        "name": "System.Security.Claims.nfsbog8wjw.wasm",
        "hash": "sha256-szyN5xCakRBlkbXNHubmmWWWLQY8U7cvuMYJsD37Ki0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 6736,
        "virtualPath": "System.Security.Cryptography.Algorithms.wasm",
        "name": "System.Security.Cryptography.Algorithms.565gkko8sh.wasm",
        "hash": "sha256-051zGwzZVTHIQkWM3wusFBXhIUVWgaUy35QPPLvVFyU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5712,
        "virtualPath": "System.Security.Cryptography.Cng.wasm",
        "name": "System.Security.Cryptography.Cng.idh4dfxgyv.wasm",
        "hash": "sha256-CvY8x64/8mD8peZm4DC/jjwL72UPOMjsP+5N4JXB2Cg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5712,
        "virtualPath": "System.Security.Cryptography.Csp.wasm",
        "name": "System.Security.Cryptography.Csp.mdbt1ce1wq.wasm",
        "hash": "sha256-2k+nIz+YO5wRgmFOQ+RLcUHABXN0aALRNVUxl/GxtMI=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Security.Cryptography.Encoding.wasm",
        "name": "System.Security.Cryptography.Encoding.yxjsdos66v.wasm",
        "hash": "sha256-Ct/hDHdwY/LFhubjUR8ancStYSavIaeGD7bXqVn6fFQ=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Security.Cryptography.OpenSsl.wasm",
        "name": "System.Security.Cryptography.OpenSsl.cmjr3seiiz.wasm",
        "hash": "sha256-FM/Lj6Lr7Wws7OlCpcv1aVKi1q8K2gH8ygv5FYRo50s=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 806992,
        "virtualPath": "System.Security.Cryptography.Pkcs.wasm",
        "name": "System.Security.Cryptography.Pkcs.j4uyirrck3.wasm",
        "hash": "sha256-/eSoxfOxRVe9X61W1fDg7sYUjCfeDx096Lj8kvcY+Cc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Security.Cryptography.Primitives.wasm",
        "name": "System.Security.Cryptography.Primitives.s5051c560m.wasm",
        "hash": "sha256-8E6aWT7N2BDdz7ffeW3cHUjQPu/VvtG6dGJ3SPD5akQ=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 45136,
        "virtualPath": "System.Security.Cryptography.ProtectedData.wasm",
        "name": "System.Security.Cryptography.ProtectedData.6pw3aeyxl9.wasm",
        "hash": "sha256-tpX4X9Q0CvTA497ANhusZGcpj2V4KkPDEJgcNn2/53c=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 6736,
        "virtualPath": "System.Security.Cryptography.X509Certificates.wasm",
        "name": "System.Security.Cryptography.X509Certificates.wa21b2wfcl.wasm",
        "hash": "sha256-6LTHK6c+RotrizIDFM7mltNN45KJy5NRR8G41pZFHSg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 454736,
        "virtualPath": "System.Security.Cryptography.Xml.wasm",
        "name": "System.Security.Cryptography.Xml.5tyie5zqkd.wasm",
        "hash": "sha256-R82cQRGHqAihNtERI32CgzDGSKMi1oG18LkwUQL5XPU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 696912,
        "virtualPath": "System.Security.Cryptography.wasm",
        "name": "System.Security.Cryptography.ye95ria2g2.wasm",
        "hash": "sha256-Fp4NyZLfDaOiJAgCwsYJQV8mkqx6DMyZPprlHfKP3w0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 172112,
        "virtualPath": "System.Security.Permissions.wasm",
        "name": "System.Security.Permissions.xgsxq10i8l.wasm",
        "hash": "sha256-YYxZzxsIReFcOJkHZIlHdRkyu8E721PTY9PtqYXNIW0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 27216,
        "virtualPath": "System.Security.Principal.Windows.wasm",
        "name": "System.Security.Principal.Windows.qlciksnav4.wasm",
        "hash": "sha256-ToTfME8Sc+kVu9MTGqg+BJNc04p3W3IdAYjllRUd/z8=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.Security.Principal.wasm",
        "name": "System.Security.Principal.tzmtbixj5s.wasm",
        "hash": "sha256-qVwjTxZ7vB9qW0V7aWaR2D7iNwmEwOBg5cyFoxLGWC0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Security.SecureString.wasm",
        "name": "System.Security.SecureString.auz6p5sess.wasm",
        "hash": "sha256-8icUju5/FspAEJnvTuKNigbE+kvT18PhgyTFQZT9Sfg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 7760,
        "virtualPath": "System.Security.wasm",
        "name": "System.Security.ymjv0utdwm.wasm",
        "hash": "sha256-Kr37gvMCGNI7geceNuDeSZI8V9q5UXJBklrez2W6fys=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 6224,
        "virtualPath": "System.ServiceModel.Web.wasm",
        "name": "System.ServiceModel.Web.zjnblp6jq4.wasm",
        "hash": "sha256-/6TPtXZZB5U7B9AwEPpW0bU8S+ZYetY+mqi8K7ulQK4=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.ServiceProcess.wasm",
        "name": "System.ServiceProcess.mlwzf2ipqk.wasm",
        "hash": "sha256-yqYsbu5iYkx5vAEaCsKHG2SR6M+NS0nl72WoNBuSWLI=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 731728,
        "virtualPath": "System.Text.Encoding.CodePages.wasm",
        "name": "System.Text.Encoding.CodePages.t61b1rk009.wasm",
        "hash": "sha256-O/gdUiiWgm3TkFws5aKyRBCdHER7lQTNU70SHpphaGE=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Text.Encoding.Extensions.wasm",
        "name": "System.Text.Encoding.Extensions.b3nk2xuli6.wasm",
        "hash": "sha256-GciVOdFTVaLT3pUj55wWiQ6qFRfUEPPrp9XAIfuk/VM=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Text.Encoding.wasm",
        "name": "System.Text.Encoding.azn8nrho40.wasm",
        "hash": "sha256-Zv6cTjrWWPd5mEq3tZcDgad/N72l1I3QwF4P4f0PSoE=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 55888,
        "virtualPath": "System.Text.Encodings.Web.wasm",
        "name": "System.Text.Encodings.Web.zbmfhxfycq.wasm",
        "hash": "sha256-MZxX5NpBRJzlJJCp4ykv19Br7kCgaMXFe7GYZpgqvWE=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 723536,
        "virtualPath": "System.Text.Json.wasm",
        "name": "System.Text.Json.5r1w2wggrp.wasm",
        "hash": "sha256-H23tuJ/JPrCRI8N96a7FwI+X5jDfodZfcMkHVJBdPP8=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 311888,
        "virtualPath": "System.Text.RegularExpressions.wasm",
        "name": "System.Text.RegularExpressions.emy7941dzw.wasm",
        "hash": "sha256-BjTCgXorD7A2evpEPtQTLmABgiB7tLwScu0HxqA0Qvs=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 22608,
        "virtualPath": "System.Threading.AccessControl.wasm",
        "name": "System.Threading.AccessControl.52pjkjlhh5.wasm",
        "hash": "sha256-nVU8BzBepn9lgk81Iexfj+R2H7s0fXlcxcuIwFzcOAA=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 55888,
        "virtualPath": "System.Threading.Channels.wasm",
        "name": "System.Threading.Channels.enqoe1druj.wasm",
        "hash": "sha256-FmHeY7QrBQLWhBFef1umQnuvjWNQsk5ge49iq0TWxuM=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Threading.Overlapped.wasm",
        "name": "System.Threading.Overlapped.gbq8u8s6xi.wasm",
        "hash": "sha256-xIrvslEuYtjmeTfv3nfTEeIWdbPPxAdQFJ09lUvkSWg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 175696,
        "virtualPath": "System.Threading.Tasks.Dataflow.wasm",
        "name": "System.Threading.Tasks.Dataflow.gkyr8bvym4.wasm",
        "hash": "sha256-QJQsBE2x8xPo46pcL1vg8HJ4juQoVdU9eHaiA10EaFI=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Threading.Tasks.Extensions.wasm",
        "name": "System.Threading.Tasks.Extensions.vk2cixvkty.wasm",
        "hash": "sha256-D/4ZxiXOurg5xTdQCC7ii4abLWOrjVxJPOtnC5gXFmg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 45648,
        "virtualPath": "System.Threading.Tasks.Parallel.wasm",
        "name": "System.Threading.Tasks.Parallel.p3ste016jc.wasm",
        "hash": "sha256-hZHjh78UhPElGCFYx7VLyhGNmTjR1s/HfmaSlsqECrc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 6224,
        "virtualPath": "System.Threading.Tasks.wasm",
        "name": "System.Threading.Tasks.jm02h624p3.wasm",
        "hash": "sha256-Vecu5kjMbc+1kefkGZsV0I3XxNQgNLu5qBaPdbzE1LU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Threading.Thread.wasm",
        "name": "System.Threading.Thread.7b7gibriob.wasm",
        "hash": "sha256-AxeZeA9lRgMC/DTYUDAmXvuadwXITJq9ssxkx+7e//Y=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Threading.ThreadPool.wasm",
        "name": "System.Threading.ThreadPool.bpy2obdury.wasm",
        "hash": "sha256-L5DQ8yeEwWEGEwbDTwxAKExeYroheHdiE9ZpfQ5bRmU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4688,
        "virtualPath": "System.Threading.Timer.wasm",
        "name": "System.Threading.Timer.27g4adw3x0.wasm",
        "hash": "sha256-AndUwL0awGuiROoUUekxnj6DdnaKDpz+8JputPzO4wA=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 34384,
        "virtualPath": "System.Threading.wasm",
        "name": "System.Threading.q3e0fviedf.wasm",
        "hash": "sha256-ZjJq5AyovyUOGG6K+3Bk0Ro5DGaKOvNT58lNiVrYdJc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 163920,
        "virtualPath": "System.Transactions.Local.wasm",
        "name": "System.Transactions.Local.y25lx0jvin.wasm",
        "hash": "sha256-+r0SxGbuXdA2GNvBCGC4gUMYkpO3Z3zpsPOXfEJXHZ0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 6224,
        "virtualPath": "System.Transactions.wasm",
        "name": "System.Transactions.cxctnt5smi.wasm",
        "hash": "sha256-UL6wM3rQnz3K/l3yUDn1vMlQcYJWQg4rg0Vgl2NWhVM=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.ValueTuple.wasm",
        "name": "System.ValueTuple.dtqn14edec.wasm",
        "hash": "sha256-f8eQQidEy9CJElHbVsio0bEmJv5pZpi1A1IxwqLU2gg=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 19536,
        "virtualPath": "System.Web.HttpUtility.wasm",
        "name": "System.Web.HttpUtility.x8o6xel4ms.wasm",
        "hash": "sha256-vzbd8GFoYjP3IiWAZcGr55b/+FJOubyI48/eP38UhQs=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 4176,
        "virtualPath": "System.Web.wasm",
        "name": "System.Web.uxs09gldev.wasm",
        "hash": "sha256-ggtxLspsp7N5dJHV1tLH1UW/ughyNXm6vpo90KxM2Lk=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 106576,
        "virtualPath": "System.Windows.Extensions.wasm",
        "name": "System.Windows.Extensions.cwp4n6neop.wasm",
        "hash": "sha256-HJsu0XYew/Ajrz9woYxq58kMjPkkSjWQla+F8KMadUk=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 3743824,
        "virtualPath": "System.Windows.Forms.Primitives.wasm",
        "name": "System.Windows.Forms.Primitives.60mh2iv059.wasm",
        "hash": "sha256-pkMr/w/pTx4Pcd30WFdD8k1TW/DlATwZi67rz1GXuM0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 14110800,
        "virtualPath": "System.Windows.Forms.wasm",
        "name": "System.Windows.Forms.sigy2mbs3e.wasm",
        "hash": "sha256-3G1a+14Z3UzMzG8O2FzdchlSFtQDNbIZ+E9uvx5VLNw=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 385104,
        "virtualPath": "System.Windows.Primitives.wasm",
        "name": "System.Windows.Primitives.ylm0k4l8za.wasm",
        "hash": "sha256-ihkbjmhkmSeava0vZPBwtufylKBeLDeYyWgfzN8Ev/o=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Windows.wasm",
        "name": "System.Windows.5tmgltildx.wasm",
        "hash": "sha256-eQBGif/c0p4ZfpHMx2cMnRJNaCVcp1aCQEJyfNEIpsI=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 1376336,
        "virtualPath": "System.Xaml.wasm",
        "name": "System.Xaml.sm6rsvlysp.wasm",
        "hash": "sha256-rF3UFymPFybyjZPP9t6RX7sRLznf8rU1zl36YDDMgw8=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Xml.Linq.wasm",
        "name": "System.Xml.Linq.t9sf8zbv3k.wasm",
        "hash": "sha256-H9+gggGypqmZePU2K5doLx88oyK63NWabwgzOcmTR7c=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 11344,
        "virtualPath": "System.Xml.ReaderWriter.wasm",
        "name": "System.Xml.ReaderWriter.3v43lujuwz.wasm",
        "hash": "sha256-oafOboiB/Eudsk58KAzNwyq/CU92YK6+ihcIXV/LXlU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5712,
        "virtualPath": "System.Xml.Serialization.wasm",
        "name": "System.Xml.Serialization.ejudfsov1k.wasm",
        "hash": "sha256-JoWHknrcrpi+VpKXw3x0i/CMrGgdMWYztp22Dpl0o9k=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5712,
        "virtualPath": "System.Xml.XDocument.wasm",
        "name": "System.Xml.XDocument.0c61foa477.wasm",
        "hash": "sha256-sLr8RdRVeniQzSK0ISDZc6DX4z50/lupi1vyNwvWLWU=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5712,
        "virtualPath": "System.Xml.XPath.XDocument.wasm",
        "name": "System.Xml.XPath.XDocument.6u7nc56tb3.wasm",
        "hash": "sha256-khhorhN8Cbb+tBtW9cl01SvuWjOJSdEs7FAq/tKDw1E=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Xml.XPath.wasm",
        "name": "System.Xml.XPath.a4rxjg868t.wasm",
        "hash": "sha256-ijqTJVVZiv0KL8tCwyiS94uO8DPPx2tfCC9EYx+wKLc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 5200,
        "virtualPath": "System.Xml.XmlDocument.wasm",
        "name": "System.Xml.XmlDocument.tga6vhpqpj.wasm",
        "hash": "sha256-gxK8LxDCXyO+1+z5wDfPEfH9iQw+mKI3DbAW6OU00Pw=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 7248,
        "virtualPath": "System.Xml.XmlSerializer.wasm",
        "name": "System.Xml.XmlSerializer.mvz0zzthr1.wasm",
        "hash": "sha256-XsuT+6kO6tPqyj8IjlZJ9Xgpw5Bj+LBHmNcSsDaD5Uo=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 12368,
        "virtualPath": "System.Xml.wasm",
        "name": "System.Xml.v4x3cp3aok.wasm",
        "hash": "sha256-fwrUBpMZVgt5OcB3HYo0tyKTDOPt9fzbrrkPO7xugDI=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 38992,
        "virtualPath": "System.wasm",
        "name": "System.gmigobsjx0.wasm",
        "hash": "sha256-SGbdEVEwQCgZJOfSrLllWOadN258uAE0fliQJOplYZc=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 2125904,
        "virtualPath": "WindowsBase.wasm",
        "name": "WindowsBase.k96ii1c5fs.wasm",
        "hash": "sha256-yBkA7i89ep6Hj/EgiJVX28N2cCSqodrBIzzI/AEQGu0=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 48720,
        "virtualPath": "mscorlib.wasm",
        "name": "mscorlib.s2yem8sc6d.wasm",
        "hash": "sha256-/KURSxQ9brvoqc+ngHXIyAgjyaAeDJEu8hWR2GKCMJI=",
        "cache": "force-cache"
      },
      {
        "payloadSize": 90192,
        "virtualPath": "netstandard.wasm",
        "name": "netstandard.a69c3qonld.wasm",
        "hash": "sha256-coSU4kN3zVlEe21sgvsqca+5hkJKcpBsqdUjdlClyos=",
        "cache": "force-cache"
      }
    ]
  },
  "disableIntegrityCheck": true,
  "debugLevel": 0,
  "globalizationMode": "sharded",
  "runtimeConfig": {
    "runtimeOptions": {
      "configProperties": {
        "Win32Web.WindowsPersonality": true,
        "System.Diagnostics.Debugger.IsSupported": false,
        "System.Diagnostics.Tracing.EventSource.IsSupported": false,
        "System.Globalization.Invariant": false,
        "System.Net.Http.EnableActivityPropagation": false,
        "System.Reflection.Metadata.MetadataUpdater.IsSupported": false,
        "System.Resources.UseSystemResourceKeys": true,
        "System.Runtime.Serialization.EnableUnsafeBinaryFormatterSerialization": false,
        "System.Text.Encoding.EnableUnsafeUTF7Encoding": false,
        "System.Diagnostics.StackTrace.IsLineNumberSupported": false,
        "System.Linq.Expressions.Interpreter.IsPrecompiledCallSupported": false,
        "System.Runtime.CompilerServices.RuntimeFeature.IsMultithreadingSupported": false
      }
    }
  }
}/*json-end*/);export{pt as dotnet,U as exit};
//# sourceMappingURL=dotnet.js.map
