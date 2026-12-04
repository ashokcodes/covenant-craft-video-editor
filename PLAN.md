# Covenant Craft Video Editor: Project Context

A simple desktop video editor built with Electron, with a Premiere Pro style layout, a timeline and GPU support.

**Status:** all phases (0 to 9) are built as of 2026-12-04. They were tested on generated clips and images: unit tests, a self-test of the media pipeline, automated tests of the running app, and a ten-minute project edited and exported in the packaged build (720p30, 18000 frames, about a minute to export, about 1.2 GB peak memory across all processes). Still not done: testing with real camera or movie files, listening and watching by a person, running the installer itself, and testing on a second PC.

An AI assistant that edits the timeline was added the same day (see "AI assistant" below).

How it fits together: timeline frames are composited on the GPU in `src/workers/compositor.ts`, sound is mixed to 48 kHz stereo in `src/workers/mixer.ts`, and export uses both, so it matches the preview. Playback schedules Web Audio buffer sources against the `AudioContext` clock.

Known limits: grading works in 8 bits; masks are ellipses and rectangles that don't follow movement, and interlaced video is only deinterlaced when a file needs converting anyway; there is no colour qualifier; background blur finds people with a small model, so edges are imperfect, other objects need a keep-sharp mask, and playback uses slightly late cut-outs; and without a GPU only brightness, contrast and saturation show; on Linux, Electron can't encode AAC, so exporting sound needs FFmpeg on the PATH; the installer is unsigned (Windows SmartScreen will warn); titles are centred text moved with the position sliders, in one font; a cross dissolve holds the outgoing clip's last frame if its file has nothing left to play; converted copies of unsupported files are kept in the app's data folder until unused for 30 days, and take up as much room as the original or more.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Run the app with hot reload |
| `npm run build` then `npm start` | Run the production build |
| `npm test` | Unit tests for the timeline model |
| `npm run selftest` | Build, then check codec support, frame-exact seeking, playback sync, compositing, mixing and export on a generated 1080p clip (needs FFmpeg) |
| `npm run package` | Build the Windows installer into `dist/`, bundling an LGPL FFmpeg and its license |
| `npm run icons` | Redraw `build/icon.png` and `build/icon.ico` from `build/logo.svg` |

## Stack

| Layer | Choice |
|---|---|
| Shell | Electron, built with Vite (`electron-vite` or Electron Forge with Vite) |
| UI | React and TypeScript, `dockview` for docked panels |
| State | A small store (for example Zustand) over a plain timeline model |
| Decode and encode | WebCodecs (`VideoDecoder`, `VideoEncoder`, `AudioDecoder`, `AudioEncoder`) |
| Reading and writing files | Mediabunny (MP4, MOV and WebM demux and mux) |
| GPU | WebGPU with WGSL shaders, rendering to an `OffscreenCanvas` in a worker |
| Audio | Web Audio API, mixing in a worker |
| Unsupported formats | `ffmpeg.exe` run as a child process to convert files on import |
| Project files | JSON with a format version number |
| Tests | Vitest for the model, Playwright for the app |
| Packaging | electron-builder |

## Proposed defaults (not yet confirmed with "lock in")

- 2 video and 2 audio tracks, with the option to add more
- Windows only for now
- Hardware encoding through WebCodecs (`prefer-hardware`); if Electron can't encode H.264 or AAC itself, pipe frames to `ffmpeg.exe` instead (NVENC, AMF, Quick Sync or Media Foundation)
- Bundle an LGPL `ffmpeg.exe` only for converting unsupported formats

## Layout

```text
+----------------------------------------------------------+
| Menu: File  Edit  View  Export  Help                     |
+--------------+---------------------------+---------------+
| Media Bin    | Preview Monitor           | Inspector /   |
|              |                           | AI Assistant  |
| (imports,    |                           | (scale, pos,  |
|  thumbnails) | <<  >  >>   00:00:12:05   |  opacity, vol)|
+----+---------+---------------------------+---------------+
|Tool| V2      [title]                                     |
| V  | V1 [clip A][clip B    ]                             |
| C  | A1 [audio ][audio     ]                             |
|    | A2 [music                         ]                 |
+----+-----------------------------------------------------+
```

## Version 1 features

- **Media:** import video, audio and images; thumbnails; drag to timeline
- **Timeline:** move, trim, split, delete, ripple delete, snapping, zoom
- **Playback:** play, pause, seek, frame step, J/K/L
- **Adjustments:** position, scale, opacity, volume, brightness, contrast, saturation
- **Effects:** cross dissolve, fade in and out, simple text titles
- **Project:** save, load, undo and redo
- **Export:** MP4 (H.264 + AAC) at 720p, 1080p or 4K, hardware encoding when available

**Later:** keyframes, LUTs, masks, speed ramping, proxies, plugins, multiple sequences.

## Architecture

```text
Main process:  files, menus, dialogs, ffmpeg.exe conversions, project save/load
      |  IPC (typed, through a preload script)
Renderer (UI): React panels, timeline model, undo/redo, playback clock
      |-> Preview worker: Mediabunny + WebCodecs decode -> WebGPU compositor, audio mixer
      |-> Export worker: the same compositor and mixer -> encoder -> file (via main)
      |-> Import and waveform workers
      |-> Web Audio: playback clock and speakers
```

Folders: `src/main`, `src/preload`, `src/renderer`, `src/workers`, `src/model`. The timeline model in `src/model` has no UI or Electron dependency, so it can be unit-tested on its own.

## Phases

| Phase | Goal | Tasks | Done when |
|---|---|---|---|
| 0. Setup | Working toolchain | Install Node.js LTS; create the Electron, Vite, React and TypeScript project; remove the old Rust files | A window shows the Electron version, the WebGPU adapter, and whether H.264 and AAC decode and encode are supported |
| 1. Proof of concept | Confirm the stack works | Open one of your MP4s, seek to exact frames, export a 5-second MP4 | Seeking lands on the right frame and the export plays in another player |
| 2. App shell | Premiere-style layout | Dark theme, menu, docked panels | Panels resize and dock |
| 3. Media import | Bring files in | File dialog, drag and drop, metadata, thumbnails, conversion of unsupported files | Files appear in the bin |
| 4. Playback | Watch a clip | Decode worker, frame cache, audio, A/V sync, seek, J/K/L | A 1080p clip plays and seeks in sync |
| 5. Timeline | Core editing | Tracks, move, trim, split, ripple, snapping, zoom, undo/redo | Clips can be cut into a sequence and played |
| 6. Compositing and mix | Layers | WebGPU compositor, transforms, opacity, volume, waveforms | Overlaid video and mixed audio preview correctly |
| 7. Save and export | Usable end to end | Save/load, MP4 export, encoder detection, progress, cancel | Export matches preview |
| 8. Effects and titles | Creative basics | Color, fades, cross dissolve, titles | Effects show in preview and export |
| 9. Polish | Reliability | Profiling, memory checks, autosave, shortcuts, errors, installer | A 10-minute project edits and exports without crashes |

Milestones: stack proven after phase 1, video player after phase 4, basic editor after phase 7, version 1.0 after phase 9.
Finish and test each phase before starting the next.

## AI assistant

The AI Assistant panel edits the timeline from plain-language requests, with a choice of AI, model and effort. It drives AI command-line tools already installed on the PC, using their own sign-ins; the editor stores no keys.

| AI | Models | Effort | State on 2026-12-04 |
|---|---|---|---|
| Claude Code | Its default, four Claude models, or a typed model id | low to max | Tested with real requests (Claude Haiku 5.5, low effort) |
| OpenCode | Whatever `opencode models` lists, or a typed `provider/model` | The model's own variants | Tested with a stand-in model on this PC only. Its free models refused requests ("Free usage limit reached"), also with OpenCode 1.19.6; version 1.17.13 is also too old for the free tier. No provider accounts were set up |

Codex, Gemini and others are not supported; each needs a small adapter in `src/main/ai/` (see `harness.ts`).

- The model gets 15 tools (`src/model/assistantTools.ts`): read the timeline, add, move, trim, split, delete and cut ranges, set properties, titles, tracks, playhead, look at a frame or a media file, and find quiet stretches. It can't save, export, run commands or read files. Claude Code is started with its built-in tools, user settings and other MCP servers off, and the request is stopped if it reports any tool that isn't the editor's.
- The tools are served over MCP on 127.0.0.1 with a new secret each session, and answer only while a request is running.
- One undo reverts a whole request, unless you edited by hand while it ran.
- Sent to the chosen service: your request, file names, timeline details, title text and any frames the model looks at. Media files are not uploaded.
- It can't hear or transcribe speech. "Quiet" means low loudness.
- Replies are shown as Markdown. Raw HTML is ignored, links open in the system browser, and a picture on the web (HTTPS only) loads when you click it.
- Chats are not saved with the project. The AI tools keep their own session history on this PC.

## Technical notes

- Don't build playback on `<video>` elements; they aren't frame-accurate. Use WebCodecs from the start.
- Call `close()` on every `VideoFrame` and `AudioData` as soon as it's used, or memory runs out and decoders stall.
- Keep decoding, compositing and encoding off the UI thread. Pass frames between workers as transferables.
- Store all times as integer microseconds (the WebCodecs unit), never floating-point seconds.
- Use the audio clock (`AudioContext`) as the master for A/V sync.
- Frame-accurate seeking means decoding from the previous keyframe; cache decoded frames near the playhead.
- Build undo/redo into the timeline model from phase 5, with every edit as a command.
- Render export frames through the same compositor as the preview, so they match.
- Codec support depends on the PC: HEVC needs hardware support, and ProRes and DNxHD need conversion. Check with `isConfigSupported()` rather than assuming.
- Enable `contextIsolation`, disable `nodeIntegration`, and expose only a small typed API from the preload script.
- Running `ffmpeg.exe` as a separate process keeps LGPL compliance simple. Ship its license and source offer with the installer, and check codec patent terms before any commercial release.
- Test performance with a production build, not the dev server.
