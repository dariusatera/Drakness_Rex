# Darkness Rex — Smoke Beast

A **2.5D isometric pixel-art action game** built with **React 19**, **TypeScript**, **Three.js**, and **Vite**. Rampage across a sunlit, destructible countryside farm as a massive rigged **Smoke Beast T-Rex** shrouded in cel-shaded dark storm smoke.

---

## Features

- **Crisp 384p Isometric Pixel-Art Pipeline:** Offscreen `WebGLRenderTarget` with `THREE.NearestFilter` blitted cleanly to the screen.
- **Procedural Rigged T-Rex Locomotion (`T-Rex_dark.glb`):**
  - World-space foot-planting IK gait (zero foot sliding) with distinct **Heavy Walk** and **Heavy Run** cycles.
  - **ARK-style C-Curve** procedural spine & tail turn bending with cascaded tail follow-through.
- **4 Destructive Smoke & Black Flame Abilities:**
  - **Meteor Slam:** Leap into a swirling dark meteor and slam down with spiderweb ground cracks and shockwaves.
  - **Smoke Slash:** Unleash surging serrated dark-smoke waves.
  - **Comet Dash:** Rocket forward through fences, crops, and utility poles leaving fading scorch marks.
  - **Black Flame Breath (Hold to Charge, Release to Fire):** 4-layer pressurized smoky black-purple flamethrower with mouth charge orb, rolling fire-to-smoke billows, active smoldering ground fire patches, and smoke-trailing charred debris.
- **Destructible Countryside Farm:** Topple utility poles with cascading snapping power lines, shatter wooden fences and farm props, trample/char crop beds, and rattle trees & tractor.
- **Multi-Input Support:** Full **Keyboard + Mouse**, **Xbox Controller** (with dual-rumble haptics), and **Android Multi-Touch** (virtual 360° analog joystick + ergonomic 4-button arc).
- **Curated CC0 Audio Soundbank:** Zero-latency trimmed T-Rex stomps, roaring flamethrower, fire crackle, and destruction SFX packed into a single binary `/sfx/soundbank.sbank` (see [`public/sfx/CREDITS.md`](public/sfx/CREDITS.md)).

---

## Controls

### Keyboard & Mouse
| Action | Input |
| --- | --- |
| Heavy Walk | `W` `A` `S` `D` / Arrow Keys |
| Heavy Run | Hold `Shift` + Move |
| Meteor Slam | `Space` |
| Smoke Slash | `E` |
| Comet Dash | `Right Click` (aimed) / `K` |
| Black Flame Breath | **Hold `Left Click`** to charge, **Release** to fire (aim with cursor) |
| Reset Farm / Mute / Pause | `R` / `M` / `P` or `Esc` |

### Xbox Controller
- **Left Stick / D-Pad:** Walk (`Hold LT / LB` or toggle `L3` to Run)
- **Right Stick:** Aim Slash, Dash, & Black Flame
- **`A`:** Meteor Slam · **`X / RT`:** Smoke Slash · **`B / RB`:** Comet Dash · **Hold `R3`:** Black Flame Breath
- **`View`:** Reset Farm · **`Menu`:** Pause · **`Y`:** Mute

### Android / Touch
- Automatically enabled on touchscreens (or toggle with the phone icon in the top-right HUD).
- **Left Thumbstick:** Walk (push to outer ring to Run) & steer Black Flame.
- **Right Buttons:** Hold `HOLD` for Black Flame Breath; tap `SLAM`, `SLASH`, `DASH`.

---

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000/` in your browser.

### Scripts
- `npm run dev` — Start Vite dev server on port `3000`
- `npm run build` — Production build to `dist/`
- `npm run preview` — Preview production build locally
- `npm run lint` — TypeScript typecheck (`tsc --noEmit`)

---

## Deploy to Vercel

This project is a static Vite SPA and deploys cleanly to Vercel with zero environment variables required:

1. Import `https://github.com/dariusatera/Drakness_Rex` in [Vercel](https://vercel.com/new).
2. Vercel auto-detects `vercel.json` (`Build Command: npm run build`, `Output Directory: dist`).
3. Click **Deploy**.
