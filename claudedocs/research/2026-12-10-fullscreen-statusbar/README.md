# Fullscreen and status bar probe (issue #95)

Question (owner, 2026-12-10): can the app go fullscreen to hide the status bar icons (time, battery) while the video stays inline with our custom controls and layers?

## What the sources say (read 2026-12-10, nothing run on a device)

- iPhone has no Fullscreen API for a non-video element: WebKit bug 310661 (iOS 26, duplicate of 206854), "Only video elements can be taken full screen on iPhones ... already supported on iPad".
- iPad supports element fullscreen. The app already asks for it on the player stage (`web/app.js:558`, `enterFullscreen(stage)`), never on the video.
- A Home Screen web app keeps a system status bar. WebKit bug 301994 (REOPENED, iOS 26.5.2 and 27 beta): a strip is drawn by the system above the web layer and no DOM element reaches it.
- Unknown until an iPad reports: does stage fullscreen hide the status bar in a Safari tab and in a Home Screen install, and does a manifest `display: "fullscreen"` hide it in a Home Screen install?

## The probe

Two pages, one shape (a stage with an overlay button, two fullscreen buttons and a readout), each with its own manifest so each installs as its own Home Screen icon:

| Page | Manifest display | Why |
|---|---|---|
| `fullscreen.html` | `fullscreen` | does iOS honour it and hide the status bar |
| `standalone.html` | `standalone` | what the app uses today (the control) |

Serve this folder (the server was `python3 -m http.server 8210 --bind 0.0.0.0` on the Mac Studio, http://192.168.68.74:8210/) and open each page on the iPad:

1. In a Safari tab: tap **Stage fullscreen**. Does the status bar go? Does the **Overlay layer** button stay on top and tappable? Tap **Page fullscreen** and compare. Screenshot the readout.
2. Share, Add to Home Screen, open the icon: is the time still there at launch? Then tap **Stage fullscreen** again.
3. Repeat for the other page.

`check.mjs` loads both pages in Playwright WebKit (silent) to prove they run without a page error; desktop WebKit cannot show iPad behaviour.
