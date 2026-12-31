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

## Gameplay

### Screenshots

| | |
| --- | --- |
| ![Smoke Beast title screen at the farm crossroads](docs/screenshots/title-screen.jpg)<br>**Title screen** — the Smoke Beast idles at the farm crossroads behind the HUD-free title card. | ![Meteor Slam Stage 2 double-shockwave impact over the greenhouses](docs/screenshots/meteor-slam-stage-2.jpg)<br>**Meteor Slam — Stage 2 impact** — the full-charge double shockwave starburst tears through the greenhouse row (HUD: 112 destruction, 4/16 structures, ×19 combo). |
| ![Black Flame Breath full-charge smoke torrent with ground embers](docs/screenshots/black-flame-breath.jpg)<br>**Black Flame Breath** — a fully charged (`FIRE!`) torrent of rolling black-purple smoke, leaving smoldering ground embers in its path. | ![Blazing Shadow-Wing Skim smoke wing cloud smashing through a greenhouse](docs/screenshots/wing-skim.jpg)<br>**Blazing Shadow-Wing Skim** — the Stage 2 dash combo engulfs a greenhouse in its wing cloud (HUD: 2/16 structures, ×17 combo). |
| ![Comet Dash elongated smoke streak between two greenhouses](docs/screenshots/comet-dash.jpg)<br>**Comet Dash** — the Beast stretches into a smoke streak as it rockets between the greenhouses. | ![Smoke Slash claw wave ahead of the Beast with an ember trail](docs/screenshots/smoke-slash.jpg)<br>**Smoke Slash** — serrated dark-smoke claw wave fired ahead of the Beast, trailing embers (note the `0.3s` cooldown ticking in the skill bar). |

### Objective & Core Loop

Darkness Rex is an **open-ended sandbox rampage**: there are no enemies, timers, player health, fail states, or a victory screen. Start from the title screen (**PLAY NOW**), roam the isometric farm, and destroy as much of it as possible, then press **Reset Farm** (`R`) to rebuild everything and go again.

Progress is tracked purely as destruction:

- **Destruction score** (top-left HUD, and in the pause menu) — weighted points per object/category (see table below).
- **Structures `X / total`** — buildings demolished out of all buildings on the farm.
- **Poles / Fences / Crops** counts.
- **Combo `xN`** — every hit refreshes a 2.6s combo timer (shown from `x3` up). Larger hits bump it more: wood/props/trees `+1`, damaging a building `+2`, snapping a pole `+3`, collapsing a Tier 2 building `+4`, collapsing a Tier 3 landmark `+8`.

| Object | Points |
| --- | --- |
| Utility pole | 10 |
| Fence / guardrail / low stone wall segment | 3 |
| Farm prop (hay bale, crate, barrel, cart, pumpkins, …) | 4 |
| Crop | 1 |
| Tree (first hit only — trees shake and smoke, they are not destroyed) | 5 |
| Tier 2 building collapsed | 25 |
| Tier 3 landmark collapsed | 60 |

### Movement

- **Walk** at `6.5 u/s`, **Run** at `12.6 u/s` (hold `Shift` on keyboard; see Controls for gamepad/touch). Turning uses a C-curve body bend, so sharp turns swing the tail around.
- The farm is bounded (world clamped to `±54` units). Standing Tier 2/Tier 3 buildings are **solid** while you are grounded — walk into them and you slide around their footprint. Once collapsed, their charred rubble is walkable. Airborne Meteor Slams sail over roofs entirely.
- Simply walking/running **tramples crops** underfoot (radius `~1.75u`) and parts the grass.
- While charging Meteor Slam you move at `~20%` walk speed; while charging Black Flame Breath at `~30%` walk speed.

### Skills & Cooldowns

| Skill | Cooldown | Core behaviour |
| --- | --- | --- |
| **Meteor Slam — Stage 1** | `2.6s` | Quick aimed leap, radius `6.2`, `3` damage |
| **Meteor Slam — Stage 2** | `4.2s` | Full-charge double shockwave, `5` damage per wave |
| **Smoke Slash** | `0.75s` | Fast forward claw wave, `1` damage |
| **Comet Dash — Stage 1** | `2.2s` | Straight-line burst, `2` damage per trench segment |
| **Blazing Shadow-Wing Skim — Stage 2** | `3.8s` | Wing-sweep dash combo, `4` damage (see below) |
| **Ferocious Bite** | `0.48s` | Short-range snap bite, `1` damage, usable while moving |
| **Black Flame Breath** | `0.75s` (quick puff) – `2.2s` (full charge) | Hold-to-charge flame cone, `1` damage per hit tick |

Skill inputs are buffered (`0.14s`), so pressing a skill slightly before the previous animation ends still registers. Short recoveries can also be cancelled early: after a Stage 2 Slam (~`0.25s`), after a Wing Skid (`0.20s`), or by moving/using another ready skill.

#### Meteor Slam (`SPACE` — tap vs. hold)

- **Quick tap (`< 0.25s`): Stage 1 — Dark Smoke Slam.** Leaps immediately in your move/facing direction (further if moving) and lands with a single shockwave: radius `6.2`, **3 damage** — enough to instantly demolish any Tier 2 building (3 HP), but a Tier 3 landmark survives it with `2 HP` left, cracked and progressively charred.
- **Hold (`≥ 0.25s`): Meteor Charge.** You crouch and slow down while a ground reticle follows the cursor (max aim range `18u`). Charge fills over `0.85s`.
  - Release before full charge → aimed **Stage 1** at the reticle.
  - Release at `≥ 95%` charge → **Stage 2 — Blazing Cataclysm**: higher leap, **Wave 1** impact (radius `~7.13`, **5 damage** — instant Tier 3 demolition), then a **Wave 2 rolling aftershock** `0.14s` later (radius `~10.54`, another **5 damage**) that fires even if the recovery roar is cancelled. Ends with a predator-roar finisher.

#### Smoke Slash (`E`)

A quick serrated dark-smoke claw wave fired toward your aim/facing/move direction. Short cooldown makes it the reliable spam tool: `1` damage per hit cycle, ideal for shredding Tier 1 objects and finishing off buildings already softened by a Slam.

#### Comet Dash (`Right Click` / `K`)

A high-speed burst (`36 u/s`) toward your aim/move direction that plows through fences, crops, and poles, leaving a fading scorch trench. Each trench segment deals `2` damage, so a head-on dash through a building hits it repeatedly as you pass through.

#### Combo — Blazing Shadow-Wing Skim (Comet Dash Stage 2)

Cancel a Meteor Slam charge into a low-altitude wing dash:

- **Hold `SPACE`** (charge `≥ 0.12s`, HUD prompts `WING SKIM!`) **then press `Right Click` / `K`**, or
- **press Dash within `0.36s` after releasing a Slam** — the leap is cancelled, you return to the launch point, and the Slam cooldown is refunded.

Either way the Slam itself never fires and its cooldown is **not** consumed. The Wing Skim flies `~23u` with a `7.0u`-wide wingspan swath at `46 u/s`:

- Tier 1 objects in the sweep are instantly obliterated and flung sideways; crops are shredded across the full width.
- Tier 2 buildings take `4` damage and collapse without stopping your flight.
- Tier 3 landmarks also take `4` of their `5 HP` — if one is still standing right in your path, you end the flight in a **Wing Skid**: a dramatic braking scrape that can be cancelled into movement after `0.20s`.

On touch screens the same combo is **hold `SLAM`, then tap/drag `DASH`**; on Xbox it is pressing Dash immediately after a Slam launch.

#### Ferocious Bite (tap `Left Click`)

A fast upper-body snap bite (`0.36s`) with a small forward lunge. Unlike the other skills it runs as an overlay **without stopping your walk/run**, making it perfect for finishing a building left at `1 HP` or nipping poles/props while repositioning. Snaps at `~1.4u` in front of the snout for `1` damage.

#### Black Flame Breath (hold `Left Click`)

Hold to inhale and charge (`1.1s` to full, aimed at the cursor and slowly sweepable), release to fire a black-purple flame torrent:

- **Quick puff** (released almost immediately, charge `< 12%`): short `0.28s` burst, minimal cooldown — a cheap way to char a small patch.
- **Full charge** (`≥ 95%`, HUD shows `MAX!`): longest, widest torrent (`13u` cone), longest fire duration and cooldown.

While firing you are planted and only slowly turn toward the cursor, so sweep it across fence lines, crop rows, or a building to burn a wide swath. The cone deals `1` damage per hit tick (short per-building hit cooldown), so sustained fire melts even Tier 3 landmarks over time. Every skill also leaves fading black-flame scorch/smoldering patches on the ground along its path.

### Destructibles by Tier

| Tier | HP | Examples | Notes |
| --- | --- | --- | --- |
| **Tier 1** | — (instant) | Utility poles + power lines, fences/guardrails/stone walls, farm props, crops, trees | Poles topple and snap their power-line spans, which dangle and swing from the neighbouring pole. Trees only shake and cling smoke. |
| **Tier 2** | `3 HP` | Grain silos (×2), water tower, tractors (×2), hay trailer, glass greenhouses (×3), garden shed, tool shack, farm stand, pickup truck | One Stage 1 Slam (3 dmg), one Wing Skim fly-through (4 dmg), or a few Slash/Bite/Breath hits. Collapse as cave-in or topple, leaving walkable rubble. |
| **Tier 3** | `5 HP` | **Main Farm Barn**, **Farm Windmill**, **Farmhouse Cottage** | Solid while standing. Need a Stage 2 Slam (5 dmg), or soften first (e.g. Stage 1 Slam + Slash/Bite/Breath ticks). A Wing Skim alone leaves them at `1 HP` and ends in a Wing Skid if you hit them head-on. |

Non-lethal damage is never wasted visually: buildings shake, dent, and progressively char/darken as HP drops, and the impact that brings them to `0 HP` immediately removes their collision so you can walk straight through the smoking ruins.

### HUD, Pause & Settings

- **Top-left:** Destruction score, Structures/Poles/Fences/Crops breakdown, combo multiplier, and an optional FPS badge.
- **Bottom-center skill bar:** one slot per skill showing its key, cooldown sweep/countdown, live charge %, `STAGE 2`, `WING SKIM!`, `MAX!` and `FIRE!` states. Slots are clickable/tappable on mouse and touch.
- **Top-right:** fullscreen, touch-controls toggle, Reset Farm, mute, graphics settings (gear), and pause.
- **Pause** (`P` / `Esc`): shows your destruction breakdown, with Resume, Graphics Settings, Reset Farm, and Title Screen actions.
- **Graphics Settings** (gear button, or from pause): Low/Medium/High/Ultra/Custom presets and individual render-scale, shadow quality, bloom, dynamic lights, grass density, VFX particle, and FPS-counter options — saved locally. Desktop defaults to High, touch devices to Medium; drop to Low if the frame rate dips.
- **Fullscreen:** `F` from any screen (title, gameplay, or pause), or the fullscreen buttons.
- **Skipping the title screen:** append `?autostart=1` to the local URL (e.g. `http://localhost:3000/?autostart=1`) to jump straight into gameplay.

### Tips

- Line up Wing Skims along fence runs, crop rows, and the utility-pole corridor to clear a whole lane in one pass — and keep hits landing within `2.6s` of each other to keep the combo alive.
- Charge a Stage 2 Slam on top of a Tier 3 landmark's cluster instead of one building at a time: Wave 1 + Wave 2 cover radius `~10.5u` at `5` damage each.
- Use Slash (`0.75s`) and Bite (`0.48s`, even mid-stride) to clean up the `1–2 HP` a Slam or Wing Skim leaves behind, and a full-charge Black Flame sweep to write off whole greenhouse rows.
- Reset (`R`) rebuilds everything instantly — including poles, fences, and crops — so every run can chase a cleaner, faster 100% destruction route.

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
| Ferocious Bite | **Tap `Left Click`** (quick tap; also fires while walking/running) |
| Blazing Shadow-Wing Skim (Comet Dash Stage 2) | Hold `Space`, then `Right Click` / `K` — or Dash within `0.36s` after releasing a Slam |
| Fullscreen | `F` |
| Reset Farm / Mute / Pause | `R` / `M` / `P` or `Esc` |

### Xbox Controller
- **Left Stick / D-Pad:** Walk (`Hold LT / LB` or toggle `L3` to Run)
- **Right Stick:** Aim Slash, Dash, & Black Flame
- **`A`:** Meteor Slam · **`X / RT`:** Smoke Slash · **`B / RB`:** Comet Dash · **Hold `R3`:** Black Flame Breath
- **Tap `R3`:** Ferocious Bite (quick tap; hold `R3` instead for Black Flame Breath)
- **Dash (`B` / `RB`) immediately after a Meteor Slam launch:** cancel the Slam into Blazing Shadow-Wing Skim
- **`View`:** Reset Farm · **`Menu`:** Pause · **`Y`:** Mute

### Android / Touch
- Automatically enabled on touchscreens (or toggle with the phone icon in the top-right HUD).
- **Left Thumbstick:** Walk (push to outer ring to Run) & steer Black Flame.
- **Right Buttons:** Hold `HOLD` for Black Flame Breath; tap `SLAM`, `SLASH`, `DASH`.
- **`SLAM`:** tap for a Stage 1 Slam, or hold + drag to aim a charged Stage 2; hold `SLAM` then press `DASH` to cancel into the Blazing Shadow-Wing Skim.
- **`SLASH` / `DASH`:** tap to fire, or hold + drag `360°` to aim before releasing.
- **Big `BITE/HOLD` button:** tap/flick for Ferocious Bite, or hold + drag `360°` to aim Black Flame Breath (steer while firing).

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
