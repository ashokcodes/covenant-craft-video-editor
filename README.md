<p align="center">
  <img src="build/logo.svg" width="140" alt="Covenant Craft Video Editor logo">
</p>

<h1 align="center">Covenant Craft Video Editor</h1>

<p align="center">A simple desktop video editor with a Premiere Pro style layout, a timeline, GPU compositing and an AI assistant.</p>

## What it does

- Import video, audio and images; other formats are converted with FFmpeg
- Timeline with move, trim, split, ripple delete, snapping, zoom, undo and redo
- Playback with frame stepping and J/K/L
- Position, scale, opacity and volume; fades, cross dissolves and text titles
- Colour grading with exposure, white balance, tone controls, colour wheels, curves, masks and `.cube` lookup tables, plus film grain
- Waveform, RGB parade, vectorscope and histogram
- Background blur that keeps people sharp, worked out on this computer
- Save projects, recover unsaved work, and export MP4 (H.264 + AAC) at up to 4K
- An AI assistant that edits the timeline from plain-language requests, with a choice of AI, model and effort

## Running it

You need Windows, [Node.js](https://nodejs.org) 24, and for converting unsupported formats and building the installer, an LGPL build of FFmpeg:

```powershell
winget install BtbN.FFmpeg.LGPL.Shared
npm install
npm run dev
```

| Command | What it does |
|---|---|
| `npm run dev` | Run the app with hot reload |
| `npm run build` then `npm start` | Run the production build |
| `npm test` | Unit tests |
| `npm run selftest` | Check seeking, playback sync, compositing, mixing and export on a generated clip |
| `npm run package` | Build the Windows installer into `dist/` |
| `npm run icons` | Redraw the icons from `build/logo.svg` |

## AI assistant

The assistant drives AI tools you have installed and signed in to: [Claude Code](https://claude.com/claude-code) or [OpenCode](https://opencode.ai). It can only use the editor's own editing tools. Your request, file names, timeline details and any frames it looks at are sent to the service you pick; media files are not uploaded.

On Linux, put FFmpeg on your `PATH`: it converts unsupported files and encodes the sound of exports.

## Status

An early version, tested on generated clips. It has not yet been tried on a wide range of real footage or on a second PC, and the installer is unsigned. See [PLAN.md](PLAN.md) for the design and known limits.
