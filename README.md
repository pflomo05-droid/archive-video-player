# Archive Video Player

Retro SWF / RTMP helper web app for playing archived Flash players found on web.archive.org.

Features
- Scan a web.archive.org page and extract candidate media URLs (.swf, .flv, .mp4, rtmp:// etc.)
- Inspect the first bytes of SWF files to detect AS3 (DoABC) and SWF signature/version
- Proxy SWFs for Ruffle (in-browser Flash emulator)
- Spawn ffmpeg to convert RTMP/FLV/MP4 sources into HLS for playback in modern browsers

Quick start

Prereqs:
- Node 18+
- ffmpeg on PATH (if you plan to use RTMP->HLS proxy)

Install & run

```bash
npm install
npm start
```

Open http://localhost:3000 in your browser.

Notes
- For safety, the archive fetch and swf inspect endpoints only allow web.archive.org by default. You can relax this in server.js but be careful about SSRF exposure.
- If deploying publicly, add authentication and rate limits before exposing the endpoints.

Docker
- A Dockerfile is included to build an image that contains ffmpeg.
