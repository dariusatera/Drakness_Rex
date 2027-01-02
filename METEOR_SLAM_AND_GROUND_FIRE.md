# Dokumentasi Teknis: Logika Berubah Wujud Meteor Slam (2-Tier) & Efek Lantai Terbakar Konsisten

Dokumen ini menyimpan arsitektur lengkap dari dua sistem utama VFX & gameplay pada **Dark Smoke Beast**:
1. **Sistem Berubah Wujud (*Shapeshifting*) Meteor Slam 2-Tier (`SPACE`)** — bagaimana T-Rex meleleh jadi asap, berubah menjadi wujud *Dark Smoke Meteor* dengan mata membara & *dual eye trail*, meledak (Stage 1 vs Stage 2 *Double Shockwave*), lalu kembali menjadi T-Rex.
2. **Sistem Efek Lantai Terbakar Konsisten (*Black-Flame Ground Burn*)** — bagaimana efek tanah gosong & lidah api hitam-ungu-emas ala *Black Flame Breath* diterapkan seragam ke seluruh dampak skill dengan performa terkunci 60 FPS.

---

## 1. Peta File Utama

| File | Peran Utama |
| --- | --- |
| `src/game/types.ts` | Definisi tipe state (`BeastAction`, `BeastState`, `InputState`, `StepEvents`, `HudSnapshot`) dan seluruh konstanta timing, tinggi lompatan, cooldown, serta jarak aim. |
| `src/game/rules.ts` | State machine simulasi (`leap_charge` → `leap_up` → `leap_slam` → `leap_recover`), lintasan parabola + tukikan lurus, timer *Wave 2 Aftershock*, dan *early cancel*. |
| `src/game/shaders.ts` | Shader GLSL/CSM: asap 3-tone bererosi tepi Fresnel-FBM, pita asap dinamis, mata membara, trail mata emas, kawah bara pendingin, reticle target piksel, dan lidah api tanah. |
| `src/game/smokeMeteorForm.ts` | Rig/grup khusus `smokeMeteorGroup` (aktif hanya saat Meteor Slam): moncong + 7 plume asap, mata membara + 2 trail mata, 3 pita asap dinamis, bayangan tanah, reticle target, serta ledakan Stage 1 & Stage 2 (*Wave 1 + Wave 2*). |
| `src/game/smokeBeast.ts` | Transisi visibilitas & deformasi `T-Rex_LowPoly`: pose merunduk/tremor saat charge, mengempis & hilang di Fase 1, lalu bangkit dari posisi jongkok / *Predator Roar Finisher* di Fase 6. |
| `src/game/vfxSystem.ts` | Pool partikel `three.quarks`, pusaran charge di kaki, serpihan asap & bara meteor, kawah gosong/lava (`MAX_METEOR_CRATERS = 3`), serta pool **efek lantai terbakar (`spawnSmolderingPatch`, `MAX_FIRE_PATCHES = 30`)** untuk semua skill. |
| `src/game/audio.ts` | Web Audio SFX Stage 1 & Stage 2 (charge rumble + ignition chime-thump, apex flare, double impact + aftershock thunder, roar finisher) lewat bus mastering `WaveShaperNode + DynamicsCompressorNode`. |
| `src/game/SmokeBeastEngine.ts` | Deteksi *Tap vs. Hold* `SPACE`, raycast kursor ke tanah (`y = 0`), zoom kamera ortografis dinamis (`1.10x` / `1.21x`), dan sinkronisasi event gameplay → VFX → audio → HUD. |
| `src/components/GameHud.tsx` | Bar pengisian charge langsung dan indikator berkedip `STAGE 2` pada slot `METEOR SLAM [SPACE]`. |

---

## 2. Sistem Input 2-Tier (Tap vs. Hold `SPACE`)

Ditangani di `SmokeBeastEngine.ts` dan `rules.ts`:

- **Saat `keydown` (`Space`, non-repeat, `e.preventDefault()`)**:
  - Hanya memulai `spacePressing` jika `cooldowns.slam <= 0` dan beast tidak sedang di tengah skill lain (kecuali sudah melewati jendela *cancel* pada `leap_recover`).
- **Quick Tap (dilepas `< 0.25s`, `BEAST_SLAM_HOLD_THRESHOLD`)**:
  - Langsung mengisi `input.slamBuffered` → memicu **Stage 1: Dark Smoke Slam** (`cooldown: 2.6s`, `leapPeakY: 11.5`, `radius: 6.2`).
- **Hold (`>= 0.25s`)**:
  - Dipromosikan ke state `leap_charge` (`slamCharge` mengisi `0.0 → 1.0` selama `0.85s`, `BEAST_SLAM_CHARGE_TIME`).
  - Gerakan WASD/analog melambat jadi `~20%` dari `BEAST_WALK_SPEED`.
  - Posisi kursor mouse di-raycast ke bidang `y = 0` (`input.slamTargetX / Z`), dibatasi jarak maksimum `BEAST_SLAM_MAX_AIM_RANGE = 18.0` dan batas peta `WORLD_HALF_EXTENT`.
  - Jika dilepas saat `slamCharge < 0.95` → meluncurkan **Stage 1** ke titik bidik.
  - Jika dilepas saat `slamCharge >= 0.95` → meluncurkan **Stage 2: Blazing Cataclysm Meteor Slam** (`cooldown: 4.2s`, `leapPeakY: 15.2`, `Wave 1 radius: 7.13`, `Wave 2 radius: 10.54`).
- **Pengaman Anti-Stuck**: `blur`, `visibilitychange`, `paused`, dan `resetFarm()` selalu memanggil `clearHeldInputs()` untuk mereset status tombol serta menghentikan audio charge (`stopSlamCharge()`).

---

## 3. Logika Berubah Wujud (*Shapeshifting*) 6 Fase Meteor Slam

### Prinsip Handoff Mesh (Tanpa Pop & Tanpa Dinosaurus Kaku di Udara)
T-Rex tidak melompat sebagai mesh padat. Sebaliknya, terjadi pergantian kendali mulus antara **`SmokeBeastRig` (`modelPivot` + `contactShadow`)** dan **`SmokeMeteorForm` (`smokeMeteorGroup`)**:

```mermaid
flowchart LR
  A["Idle / Walk / Run\n(T-Rex Visible)"] -->|"Hold >= 0.25s"| B["Phase 0: leap_charge\n(Crouch + Reticle + Vortex)"]
  A -->|"Tap < 0.25s"| C["Phase 1: Melt\n0.00s - 0.14s"]
  B -->|"Release SPACE"| C
  C -->|"meltP >= 0.74\nHide T-Rex"| D["Phase 2: Ascent\n0.14s - 0.42s"]
  D --> E["Phase 3: Apex Coil\nS1: 0.42s-0.56s\nS2: 0.42s-0.71s"]
  E --> F["Phase 4: Diagonal Plunge\n+0.16s"]
  F --> G["Phase 5: Impact + Hit-Stop\n(S1: 60ms / S2: 50ms)"]
  G -->|"Hit-Stop Selesai\nUnhide T-Rex"| H["Phase 6: Reform / Roar\nS1: 0.24s / S2: 0.42s"]
  H --> A
```

### Rincian Tiap Fase

#### Fase 0 — Meteor Charge (`leap_charge`, khusus Hold `>= 0.25s`)
- **T-Rex (`smokeBeast.ts`)**: `pelvis` turun (`-0.11`), tulang belakang/dada/leher merunduk, mata kuning membesar; begitu `slamCharge >= 0.95`, seluruh tulang atas bergetar kencang (*muscular tremor*).
- **Reticle Tanah (`smokeMeteorForm.ts` + `createTargetReticleMaterial`)**: lingkaran piksel berputar di `(leapTargetX, 0.04, leapTargetZ)` membesar dari radius `3.4 → 10.2` dan berkedip oranye-emas terang (`#ff6a00 / #ffd93b / #fff3b0`) saat siap Stage 2.
- **Vortex Kaki (`vfxSystem.ts`)**: `slamChargeSmokeSystem` + 32 partikel `slamVortexInstanced` berputar tersedot ke dalam & naik di sekitar kaki T-Rex.
- **Kamera (`SmokeBeastEngine.ts`)**: mulai menggeser fokus `24%` ke arah target dan *zoom-out* halus hingga `1.09x`.

#### Fase 1 — Melt / Squash ke Genangan Asap (`0.00s – 0.14s`, `METEOR_MELT_END`)
- Posisi simulasi tetap di `(leapStartX, 0, leapStartZ)`.
- **T-Rex**: `modelPivot` mengempis cepat (`scaleY: 1.0 → 0.24`, `scaleX/Z` melebar `1.46 / 1.34`), lalu disembunyikan total (`modelPivot.visible = false`, `contactShadow.visible = false`) pada `meltP >= 0.74`.
- **Meteor Form**: `launchCloudGroup` (6 gumpalan asap mendidih) mengembang menutupi tanah; `coreGroup` muncul dalam pose gepeng (`poseManePlumes('puddle')`) dengan mata kuning mengintip garang ke depan. Di Stage 2, genangan `1.32x` lebih besar dan menyala panas (`uHeat` naik).

#### Fase 2 — Launch Rocket & 3 Streamer Asap (`0.14s – 0.42s`, `METEOR_ASCENT_END`)
- **Lintasan (`rules.ts`)**: kurva naik eksplosif `y = peakY * (1 - (1 - u)^2.35)` dan horizontal `0 → 52%` jarak target.
- **Orientasi Bebas Singularitas (`orientCoreAlong`)**: membangun basis ortonormal 3D dari vektor arah horizontal & vektor kecepatan analitik sehingga punggung dan mata meteor tidak pernah terbalik (*gimbal flip*) saat meluncur tegak maupun menukik tajam.
- **Siluet Meteor (`smokeMeteorForm.ts`)**:
  - `snoutMesh` (`buildSmoothSmokeSnoutGeometry`) + **7 plume asap melengkung halus** (`buildSmoothSmokePlumeGeometry`) dalam pose `ascent` membentuk siluet roket berbulu asap yang ramping.
  - **3 Pita Asap Dinamis (`DynamicSmokeRibbon`)** diperbarui tiap frame dari buffer riwayat posisi (`HISTORY_CAPACITY = 40`) menggunakan *parallel transport (Bishop) frame*:
    1. `primaryRibbon`: kolom asap utama bergelombang menghubungkan inti meteor kembali ke awan peluncuran di tanah.
    2. `secondaryRibbon`: tendril bawah tipis melengkung ke bawah-belakang.
    3. `dorsalRibbon`: ekor asap atas yang menyapu ke belakang di atas punggung.
- **Mata Membara & Dual Eye Trail**:
  - Mata memakai `createBlazingEyeMaterial` (inti `#fff9d1` → emas `#ffd93b` → tepi bara `#ff7a0f`) + jilatan api di sudut belakang mata (`eyeCornerWispL / R`, simetris kiri-kanan).
  - `DynamicEyeTrail` (`eyeTrailL`, `eyeTrailR`) merekam posisi dunia live kedua mata dan menyusun pita yang selalu tegak lurus terhadap vektor kamera isometrik `ISO_CAM_DIR = (1, 1, 1).normalize()`, sehingga trail emas selalu menghadap kamera dari seluruh 360° arah lompatan.
- **Perbedaan Stage 1 vs Stage 2**:
  - **Stage 1**: `uHeat = 0.0` (100% asap gelap ungu-arang `#120e1c / #28203d / #4e406b`) + serpihan asap hitam ringan di belakang.
  - **Stage 2**: skala `1.22x`, `uHeat = 0.72`, `stage2InnerFireMesh` menyala di celah asap, ditambah aliran tebal awan asap + hujan bara api (`meteorTrailSmokeSystem`, `meteorTrailEmberSystem`, `meteorTrailFlameSystem`).

#### Fase 3 — Apex Coil & Mid-Air Turnaround
- **Durasi**: Stage 1 = `0.42s – 0.56s` (`0.14s`), Stage 2 = `0.42s – 0.71s` (`0.29s`, tambahan `+0.15s` *hang-time*).
- **Morph Siluet**: `poseManePlumes('apex')` melebarkan 7 plume asap menjadi siluet **kepala beast raksasa yang lancip**, memutar pitch dari menghadap atas langsung mengunci menukik ke target tanah.
- Ketiga pita ascent cepat terkikis habis (`uErodeFromTail → 1.3`) agar siluet kepala beast di puncak terlihat sangat bersih.
- **Khusus Stage 2**: ukuran membesar `~1.42x` dari Stage 1, `uHeat` melonjak ke `1.0` (kilatan oranye-emas membara), dan di `u >= 0.72` memicu event `events.slamApexFlare` → SFX `playStage2ApexFlare()`.

#### Fase 4 — Steep Diagonal Column Plunge (`0.16s`, `BEAST_LEAP_SLAM_DURATION`)
- **Lintasan Lurus Dipercepat (`rules.ts`)**: baik `y` maupun progres horizontal (`58% → 100%`) memakai parameter percepatan tunggal `accel = 0.14 * p + 0.86 * p^3`. Hasilnya adalah **garis tukikan diagonal lurus sempurna** dari puncak menuju target.
- `primaryRibbon` direntangkan dari atas langit (`_vSkyTop`, diperpanjang melewati apex) lurus ke moncong inti meteor sehingga membentuk kolom asap diagonal raksasa yang meluncur turun dari atas layar.
- Bayangan tanah `meteorShadow` (`y = 0.02`) mengecil/menebal cepat ke titik jatuh untuk memperjelas persepsi ketinggian di kamera isometrik.

#### Fase 5 — Benturan, Hit-Stop, Erosi Kolom & Ledakan
- Pada saat `y` mencapai `0`:
  - **Hit-Stop**: Stage 1 = `60ms`, Stage 2 = `50ms`. Selama hit-stop, mesh T-Rex masih tersembunyi sementara inti meteor, kolom asap diagonal, dan kilat inti kawah membeku dramatis tepat di frame benturan.
  - **Erosi Kolom Atas-ke-Bawah**: `primaryRibbon` tetap menempel di kawah selama `~0.055s`, lalu melebar dan terkikis cepat dari atas ke bawah (`uErodeFromTail: 0 → 1.32`) sambil melepas serpihan asap gelap.
  - **Stage 1 Impact**:
    - 28 plume & gumpalan asap gelap 360° (`uHeat = 0.0`, 16 `wavePlumeGeo` + 12 `smoothPuffGeo`) melesat keluar, diperlambat *air drag* (`exp(-drag * dt)`), menggulung naik, lalu terkikis FBM `discard`.
    - Kawah gosong gelap (`uStage2 = 0`, maks `3` aktif, pudar `3.8s–4.9s`) + radius kehancuran `6.2`.
  - **Stage 2 Double Shockwave Impact**:
    - **Wave 1 (`t = 0.00s`, radius `7.13` / `1.15x`)**: cincin api + bola inti (`stage2Wave1Group`), 28 gumpalan asap `1.28x` lebih besar bertepi bara oranye (`uHeat: 0.92 → 0.0`), 42 bara piksel + 18 puing gosong berasap, **kawah lava membara** (`scale 1.38x`, `uStage2 = 1`, `4.6s–5.9s`, maks `3` aktif), dan SFX `playStage2ImpactWave1()`.
    - **Wave 2 Rolling Aftershock (`t = 0.14s`, radius `10.54` / `~1.7x`)**: dipicu otomatis oleh `state.slamAftershockTimer` di `rules.ts` (tetap aktif meski recovery di-cancel!), meluncurkan cincin api luar + 18 plume asap tanah (`stage2Wave2Group`) + 28 asap ungu-gelap + 36 percikan oranye + 32 debu tanah + SFX `playStage2AftershockWave2()`, menghancurkan objek luar secara berantai.

#### Fase 6 — Reform Kembali Menjadi T-Rex (`leap_recover`)
- Begitu hit-stop selesai, `coreGroup` dan `meteorShadow` disembunyikan di balik kabut asap kawah, dan `T-Rex_LowPoly` (`modelPivot.visible = true`) langsung muncul dari pose jongkok rendah (`scaleY: 0.42 → 1.0`, `scaleX/Z: 1.32 → 1.0`).
- **Stage 1 (`0.24s`)**: bangkit halus dari jongkok mendarat sambil mengatupkan rahang (`0.28 → -0.34 rad`).
- **Stage 2 (`0.42s`, *Predator Roar Finisher*, cancellable setelah `0.25s`)**:
  - Bangkit cepat dalam `0.10s`, mengangkat `chest` / `neck.01` / `neck.02` / `head` ke atas, membuka `jaw` lebar (`~0.8 rad`), dan mencambukkan `tail.01`–`05`.
  - Pada `t >= 0.07s` memicu `events.slamRoarFinisher` → SFX raungan guttural (`playStage2RoarFinisher()`) + hembusan asap gelap & 14 percikan emas dari mulut (`spawnRoarExhaleVfx`).
  - Setelah `0.25s` (`BEAST_SLAM_STAGE2_CANCEL_TIME`), input gerak atau skill lain dapat langsung membatalkan sisa animasi roar agar kontrol tetap responsif.

### Kamera Ortografis Dinamis (`SmokeBeastEngine.ts`)
Mengatur `this.camera.zoom = 1 / this.camZoomFactor` secara teredam halus (tanpa mengganggu `handleResize()`):
- Normal: `1.00x`
- Charge `leap_charge`: `1.00x → 1.09x`
- Stage 1 airborne (`leap_up` / `leap_slam`): `1.10x` (`~10%` lebih lebar agar apex tidak terpotong)
- Stage 2 airborne & awal benturan: `1.21x` (`~20%` lebih lebar agar puncak & *double shockwave* masuk frame sinematik)

---

## 4. Sistem Efek Lantai Terbakar Konsisten (*Black-Flame Ground Burn*)

Agar identitas visual elemen api-asap hitam konsisten di seluruh serangan T-Rex, setiap dampak skill menggunakan mekanisme **`spawnSmolderingPatch(x, z, power)`** yang sama di `src/game/vfxSystem.ts`.

### Cara Kerja `spawnSmolderingPatch`
1. **Spasi Organik**: mengecek seluruh patch aktif; jika ada patch lain dalam jarak `< 1.35` unit, patch baru dilewati agar lantai tidak menumpuk dan tetap terlihat rapi.
2. **Pool Terbatas (`MAX_FIRE_PATCHES = 30`)**: jika jumlah patch mencapai 30, patch paling tua langsung didaur ulang/dihapus dengan bersih (`disposeSmolderingPatch`).
3. **Geometri Berbagi Pakai (*Zero Geometry Churn*)**:
   - Lapisan tanah gosong menggunakan satu geometri bersama `this.scorchPatchGeo` (`PlaneGeometry(1, 1)` yang di-scale `1.4 + power * 0.85 + rand(0.5)`) + tekstur piksel `this.scorchTex`.
   - 2–3 lidah api bersilang (*cross-plane*) memakai satu geometri bersama `this.groundFlameGeo` + satu shader bersama `this.groundFlameMat` (`createGroundFlameTongueMaterial`: api hitam `#0a0710`, tepi ungu listrik `#a855f7 / #7c3aed`, inti pangkal emas `#ffd93b` yang bergoyang oleh Simplex noise).
4. **Siklus Hidup (`2.5s – 3.5s`)**:
   - `0% – 55%`: lidah api berkedip penuh, rutin mengepulkan asap gelap tipis (`emitSmokeDroplet`) dan sesekali percikan emas/ungu kecil ke udara.
   - `55% – 95%`: lidah api mengecil dan padam bertahap (`burnEnv → 0`).
   - `65% – 100%`: bekas tanah gosong memudar bersih (`scorchFade → 0`) hingga hilang tanpa meninggalkan sampah visual di peta.

### Peta Penerapan di Seluruh Skill

| Skill | Pemicu di `vfxSystem.ts` | Jumlah & Sebaran Patch | Intensitas (`power`) |
| --- | --- | --- | --- |
| **Black Flame Breath (`Hold LMB`)** | `syncBlackFlame()` + `stampBlackFlameFromParticles()` | 1 patch tiap `0.075s` (dibatasi `<= liveFront - 0.55`) | `state.breathPower` (`0.12 – 1.0`) |
| **Meteor Slam Stage 1 (`Tap SPACE`)** | `spawnMeteorCrater(x, z, 1)` + `delayedFirePatches` | 5 patch melingkar tiba bersama gelombang asap (`radius 1.7 – 3.5`) | `0.72` |
| **Meteor Slam Stage 2 — Wave 1 (`Hold SPACE`)** | `spawnMeteorCrater(x, z, 2)` + `delayedFirePatches` | 7 patch melingkar tiba bersama gelombang asap (`radius 2.1 – 4.5`) | `1.00` |
| **Meteor Slam Stage 2 — Wave 2 Aftershock** | `spawnMeteorAftershock(x, z)` + `delayedFirePatches` | 6 patch melingkar tiba bersama gelombang kejut (`radius 5.4 – 8.6`) | `0.88` |
| **Smoke Slash (`E`)** | `update()` pada tiap `SlashWave` | 1 patch per gelombang tiap `0.11s` sepanjang lintasan cakar (`p < 0.82`) | `0.58` |
| **Comet Dash (`RMB / K`)** | `spawnDashTrenchSegment()` | 1 patch di tiap segmen parit dash (otomatis terjarak `>= 1.35u`) | `0.72` |
| **Comet Dash Stage 2 — Wing Skim (`Hold SPACE + RMB / K`)** | `spawnWingUnfurlBurst()`, `spawnWingSkimWake()`, `spawnWingBrakingSkidFan()` | 1 patch di launch + staggered kiri/tengah/kanan sepanjang jalur 7.0u + 2 patch di titik rem | `0.85` |
| **Ferocious Bite (`Tap LMB`)** | `spawnBiteSnapVfx()` | 1 patch tepat di bawah titik hantaman rahang (`mouth + dir * 1.05`) | `0.48` |

> [!IMPORTANT]
> **Sinkronisasi Gosong Progresif & Anti Double-Multiplication:** aturan lengkap agar gosong tanah (`WorldBurnMask`) dan bara pinggir (`delayedFirePatches`) selalu merambat serempak dengan partikel api/gelombang asap — termasuk redaman `burnRadiusMult` saat Skill Tree di-upgrade — didokumentasikan di [SKILL_GROUND_BURN_RULES.md](SKILL_GROUND_BURN_RULES.md). Wajib ikuti aturan tersebut untuk setiap skill baru.

---

## 5. Comet Dash Stage 2 — "Blazing Shadow-Wing Skim" (Meteor Charge Cancel Combo)

Cabang kombo berkecepatan tinggi yang memanfaatkan arsitektur handoff mesh dan shader yang sama lewat modul terpisah **`src/game/smokeWingForm.ts`** (`smokeWingGroup`):

- **Pemicu Kombo**: saat menahan `SPACE` (`leap_charge` atau `spacePressing && spaceHoldTime >= 0.12s`, juga mendukung tombol SLAM+DASH di Android / Gamepad) dan `cooldowns.dash <= 0`, menekan **`RMB` / `K`** langsung membatalkan charge Meteor Slam tanpa memakan `cooldowns.slam` dan mengunci flag `spaceConsumedByCombo = true` sehingga melepas `SPACE` sesudahnya tidak memicu Meteor Slam secara tidak sengaja.
- **Fase 1 — Snap Melt & Wing Unfurl (`0.00s – 0.10s`)**: `T-Rex_LowPoly` mengempis cepat (`scaleY -> 0.24`, disembunyikan pada `meltP >= 0.74`) di balik ledakan asap & bara sementara `smokeWingGroup` membentangkan sayap asap-bara selebar `~7.2` unit dengan mata kuning HDR + dual eye trail + 3 pita kontrail Bishop (`leftWingtipRibbon`, `rightWingtipRibbon`, `tailRibbon`) dan bayangan sayap di tanah (`y = 0.025`).
- **Fase 2 — Low-Altitude Blazing Wing Skim (`0.50s`, `46 u/s`, ~`23` unit)**: meluncur rendah (`y ~ 1.05–1.35`) dengan zoom kamera `1.16x` dan radius belah rumput `4.25u`, membakar jalur lebar di `WorldBurnMask`, menghancurkan Tier 1 & Tier 2 (`4 dmg`) sambil melempar serpihan ke kiri/kanan, serta menghantam Tier 3 (`4 dmg`) — jika Tier 3 masih berdiri, langsung memicu rem gesek sayap (`triggerWingSkidStop`).
- **Fase 3 — Blazing Braking Skid & Reform (`0.34s`, early cancel setelah `0.20s`)**: `smokeWingGroup` pecah jadi kipas asap, debu, & 30 bara HDR ke depan sementara `T-Rex_LowPoly` muncul kembali dalam pose rem mengerem mundur (`wing_skid`) sebelum tegak kembali.

---

## 6. Catatan Pengembangan Selanjutnya

- **Semua resource berat sudah pre-allocated/pooled** (`smokeMeteorGroup`, `DynamicSmokeRibbon`, `DynamicEyeTrail`, `billowPool`, `aftershockPool`, `slamVortexInstanced`, `craterPlaneGeo`, `scorchPatchGeo`, `groundFlameGeo`) sehingga tidak ada alokasi geometri saat cast skill dan FPS tetap terkunci di 60 FPS.
- **Shader Palette Guardrail**:
  - `uHeat = 0.0` pada `createBlazingSmokeCloudMaterial` & `createMeteorSmokeRibbonMaterial` menjaga tampilan **murni asap gelap ungu-arang** (untuk Stage 1).
  - `uHeat = 0.55 – 1.0` menyalakan **gradasi api dalam oranye-emas** (`#ff5a00 → #ffb82e → #fff3b0`) tanpa perlu membuat mesh baru (untuk Stage 2 atau tier kekuatan lebih tinggi di masa depan).
- **Aturan Wajib Gosong & Bara untuk Skill Baru**: ikuti [SKILL_GROUND_BURN_RULES.md](SKILL_GROUND_BURN_RULES.md) (gosong partikel-synced untuk stream, `stampBurnRing` + `queueMeteorBurnWave` + `delayedFirePatches` untuk ledakan radial, serta redaman `burnRadiusMult` agar tidak *double-multiply* dengan multiplier AoE Skill Tree).
- **Verifikasi otomatis**: seluruh aturan state machine 2-tier Meteor Slam, `WorldBurnMask`, skill tree, dan seluruh skill lain diuji di `src/game/rules.test.ts`, `src/game/gamepad.test.ts`, & `src/game/skillTree.test.ts` (`npx tsx --test src/game/rules.test.ts src/game/gamepad.test.ts src/game/skillTree.test.ts` + `npx tsc --noEmit` + `npm run build`).
