# Aturan Standar: Sinkronisasi Gosong Tanah, Bara Api & VFX untuk Semua Skill Baru

Dokumen ini menjadi **panduan wajib** setiap kali menambah skill baru, varian Stage 2/3, atau node upgrade Skill Tree baru yang menghasilkan efek gosong (`WorldBurnMask`), bara tanah (`spawnSmolderingPatch`), atau kerusakan area di **Dark Smoke Beast**.

> **Tujuan utama:** efek gosong dan bara api di lantai harus selalu terasa **fisik dan sinkron** dengan partikel api/asap yang benar-benar terlihat di layar — tidak pernah muncul duluan sebelum apinya lewat, dan tidak pernah meluber keluar dari cincin ledakan saat Skill Tree di-upgrade.

---

## 1. Prinsip Utama (5 Aturan Emas)

1. **Gosong tanah (`WorldBurnMask`) TIDAK BOLEH mendahului visual api/asap.**
   - Dilarang memakai kurva `travelDur` palsu untuk memajukan area gosong secara independen dari partikel.
   - Dilarang memanggil `stampBurn(x, z, fullRadius, ...)` sekali di frame ke-0 untuk ledakan yang gelombang asapnya masih mekar dari tengah ke pinggir.
2. **Bara tanah (`spawnSmolderingPatch`) TIDAK BOLEH muncul sebelum api/gelombang melewatinya.**
   - Untuk skill semburan, *clamp* jarak spawn bara di belakang ujung depan partikel hidup (`liveFront - 0.55`).
   - Untuk skill ledakan radial, masukkan bara pinggir ke antrean tunda `VfxSystem.delayedFirePatches` agar baru menyala saat gelombang asap sampai di jari-jari tersebut.
3. **Larangan *Double-Multiplication* Skill Tree.**
   - Jika radius visual dan hitbox skill sudah dikali multiplier AoE/lebar (`impactRadiusMult`, `aftershockRadiusMult`, `wingWidthMult`, dll.), bonus `mods.burnRadiusMult` **WAJIB diredam** — **jangan** pernah menulis `baseR * mods.burnRadiusMult * aoeMult` mentah-mentah.
   - Acuan redaman standar:
     - Gosong gelombang radial (`queueMeteorBurnWave`): `Math.min(1.18, 1 + (mods.burnRadiusMult - 1) * 0.14)` (Stage 1) / `Math.min(1.22, 1 + (mods.burnRadiusMult - 1) * 0.16)` (Stage 2 & Aftershock).
     - Bara pinggir (`spawnSmolderingPatch`): `Math.min(1.3, 1 + (mods.burnRadiusMult - 1) * 0.16)`.
     - Kuas partikel stream (`stampBlackFlameFromParticles`): `Math.min(1.45, Math.sqrt(Math.max(0.6, mods.burnRadiusMult)))`.
     - Kuas jalur lebar ber-`wingWidthMult`: `Math.min(1.5, Math.sqrt(Math.max(0.8, mods.burnRadiusMult)))`.
4. **Zero Per-Frame Allocation & 100% GPU Grass Burn.**
   - **Jangan** pernah melakukan iterasi `InstancedMesh` rumput di CPU.
   - Cukup tulis data bakar ke `WorldBurnMask` (`128x128` RGBA8); shader rumput, bunga liar, crop, dan tanah akan merespons otomatis di GPU.
   - Pakai pool pre-allocated (seperti `meteorBurnWaves` 4 slot), callback pre-allocated (seperti `breathParticleBrushCb`), dan batas sampel per frame (`<= 32` brush/frame untuk stream).
5. **Surface & Reset Safety.**
   - Air kolam (`alpha === 0`) **tidak boleh** gosong atau memunculkan bara.
   - Aspal (`alpha === 128`, `fuel === 0`) hanya menerima jelaga halus tanpa kobaran rumput.
   - Semua pool gelombang dan antrean tunda **wajib** dibersihkan di `resetFarm()` (`SmokeBeastEngine.ts`) dan `VfxSystem.reset()` (`vfxSystem.ts`).

---

## 2. Pola Implementasi Berdasarkan 3 Tipe Skill

### Tipe A — Semburan / Stream Partikel Berjalan
*Acuan implementasi: **Black Flame Breath** (`src/game/vfxSystem.ts` + `src/game/SmokeBeastEngine.ts`).*

- **Sumber kebenaran posisi:** baca posisi world-space langsung dari `ParticleSystem.particles` (`0..sys.particleNum - 1`, pastikan emitter memakai `worldSpace: true`) lewat `VfxSystem.stampBlackFlameFromParticles(...)`.
- **Urutan eksekusi dalam frame:** panggil `stampBlackFlameFromParticles(...)` tepat **setelah** `this.vfx.update(...)` dan **sebelum** `renderer.render(...)` agar sinkron 0-frame dengan posisi partikel yang digambar.
- **Tipe data `three.quarks`:** properti `p.size` di `quarks.core` bertipe `Vector3` — selalu baca `p.size.x`, bukan `p.size`.
- **Filter partikel aktif:**
  - Saat stamping: abaikan `!p.died`, `p.life <= 0.01`, `p.age < 0.035`, `ageRatio > 0.72` (asap dingin yang mulai buyar berhenti membakar rumput baru), dan `p.position.y > maxY` (asap tinggi tidak membakar tanah).
  - Saat menghitung `liveFront`: tambahkan syarat `p.age <= maxCastAge` supaya sisa asap dari cast sebelumnya tidak memajukan `liveFront` pada frame pertama cast baru.
- **Anti-overshoot tepi kuas:**
  - Hitung radius brush di dalam siluet visual puff: `Math.max(0.55, Math.min(1.45, p.size.x * 0.34)) * burnScale * (0.55 + 0.45 * ageRamp)`.
  - Geser titik `addBurnBrush` mundur sedikit sepanjang `-velocity.xz` (`trailBack = Math.min(0.65, brushR * 0.42)`) supaya jitter tepi `+21%` di `addBurnBrush` tidak menyembul di depan kepala api.
- **Pembatasan performa:** gunakan stride berputar (`breathBurnSampleOffset`) sehingga total brush dibatasi `<= 24` sampel dari stream utama + `<= 8` sampel dari outer smoke (maks `32` `addBurnBrush`/frame).
- **Sinkronisasi bara & hitbox:**
  - `spawnSmolderingPatch()` di `syncBlackFlame()` dibatasi `maxPatchDist = Math.max(0, Math.min(beamLen, breathBurnFront - 0.55))`.
  - `applyDestructionCone()` dibatasi `activeConeLen = Math.min(beamLen, Math.max(1.8, this.breathBurnFront + 0.9))` agar bangunan/prop jauh tidak hancur dan meninggalkan gosong sebelum semburan sampai.

### Tipe B — Ledakan Radial / Shockwave Meluas
*Acuan implementasi: **Meteor Slam Stage 1, Stage 2 Wave 1, Stage 2 Wave 2 Aftershock** (`src/game/burnMask.ts` + `src/game/SmokeBeastEngine.ts` + `src/game/vfxSystem.ts`).*

- **Gosong cincin bertahap:** jangan panggil `stampBurn(x, z, fullRadius, ...)` di frame ke-0. Panggil `queueMeteorBurnWave(x, z, startR, endR, drag, duration, heat, char)` yang menyimpan gelombang ke pool pre-allocated `meteorBurnWaves` dan di frame ke-0 **hanya** meng-stamp inti kawah (`0 -> startR`).
- **Kurva perlambatan cocok dengan gelombang asap visual:**
  ```ts
  const denom = 1 - Math.exp(-w.drag * w.duration);
  const frac = denom > 1e-4 ? (1 - Math.exp(-w.drag * Math.min(w.age, w.duration))) / denom : 1;
  const curR = w.startR + (w.endR - w.startR) * frac;
  this.farm.burnMask.stampBurnRing(w.x, w.z, Math.max(0, w.prevR - 0.9), curR, w.endR, w.heat, w.char);
  w.prevR = curR;
  ```
  Nilai acuan saat ini:
  - Stage 1 & Wave 1: `drag = 3.8`, `duration = 0.34s` (`startR = 1.4/1.7 * rMul`, `endR = 5.4/6.8 * rMul * burnBonus`).
  - Wave 2 Aftershock: `drag = 3.1`, `duration = 0.44s` (`startR = 2.8 * rMul`, `endR = 10.0 * rMul * burnBonus`).
- **Aturan anti *double-fade* di `WorldBurnMask.stampBurnRing`:**
  - Gunakan `Math.min(endFalloff, frontNorm)` (bukan `endFalloff * frontNorm`), dan set `frontNorm = 1.0` saat `curRadius >= effFinalBase * 0.999`.
  - Gunakan salt jitter yang sama dengan `stampBurn` (`hashTexel(tx, ty, 11)`) agar bentuk akhir cincin menyatu identik dengan `stampBurn` tanpa pita konsentris atau tepi tipis.
- **Bara pinggir tiba bersama gelombang:** di `VfxSystem`, hitung delay invers dari kurva drag lalu masukkan ke `this.delayedFirePatches` (kapasitas maks 32):
  ```ts
  const waveExp = 1 - Math.exp(-drag * duration);
  const normR = Math.max(0, Math.min(0.95, (rad - startR) / Math.max(0.5, endR - startR)));
  const delay = normR <= 0.02 ? 0 : Math.min(duration, -Math.log(Math.max(0.05, 1 - normR * waveExp)) / drag);
  ```

### Tipe C — Dash / Slash / Hantaman Dekat
*Acuan implementasi: **Comet Dash Stage 1/2 (Wing Skim), Smoke Slash, Ferocious Bite**.*

- Stamp `addBurnBrush` / `stampBurn` **hanya** di posisi aktual tubuh, cakar, atau proyektil gelombang pada frame berjalan (bukan di titik akhir lintasan pada frame ke-0).
- Jika skill punya multiplier lebar/radius sendiri (mis. `wingWidthMult`, `slashRadiusMult`, `dashRadiusMult`), redam `mods.burnRadiusMult` (contoh: `Math.min(1.5, Math.sqrt(Math.max(0.8, mods.burnRadiusMult)))`) agar gosong tetap menempel rapi di lebar visual serangan.
- Pastikan patch bara lewat `spawnSmolderingPatch()` sehingga spasi organik `>= 1.35u` dan batas pool `MAX_FIRE_PATCHES = 30` selalu terjaga.

---

## 3. Referensi Cepat API `WorldBurnMask` & `VfxSystem`

| Fungsi | File | Kapan Dipakai |
| --- | --- | --- |
| `addBurnBrush(x, z, r, heatDelta, charDelta, maxHeat, maxChar)` | `src/game/burnMask.ts` | Gosong bertahap di bawah partikel stream atau sapuan gerak (Black Flame, Wing Skim). |
| `stampBurnRing(x, z, innerR, curR, finalR, heat, char)` | `src/game/burnMask.ts` | Gosong cincin ledakan radial yang mekar mengikuti gelombang asap (Meteor Slam Stage 1/2). |
| `stampBurn(x, z, r, heat, char)` | `src/game/burnMask.ts` | Hantaman titik instan kecil / proyektil lokal (Bite, Slash wave, segmen Dash, bara mendarat). |
| `stampBlackFlameFromParticles(...)` | `src/game/vfxSystem.ts` | Membaca posisi partikel hidup `three.quarks`, meng-stamp gosong & mengembalikan `liveFront`. |
| `queueMeteorBurnWave(...)` | `src/game/SmokeBeastEngine.ts` | Mendaftarkan gelombang `stampBurnRing` ke pool 4 slot agar berkembang tiap frame. |
| `delayedFirePatches` + `spawnSmolderingPatch(...)` | `src/game/vfxSystem.ts` | Menunda nyala bara pinggir sampai gelombang visual tiba, dengan batas pool `MAX_FIRE_PATCHES = 30`. |

---

## 4. Checklist Wajib Saat Membuat Skill Baru (Siap Copy-Paste ke Prompt)

Salin checklist ini atau rujuk `SKILL_GROUND_BURN_RULES.md` saat meminta pembuatan skill baru:

- [ ] **Tipe skill sudah ditentukan:** Tipe A (stream partikel), Tipe B (ledakan radial), atau Tipe C (dash/slash/melee).
- [ ] **Gosong tanah tidak mendahului visual:** stream pakai posisi partikel hidup *setelah* `vfx.update(...)`; ledakan radial pakai `stampBurnRing` + `queueMeteorBurnWave`; dash/slash stamp hanya di posisi aktual frame ini.
- [ ] **Bara tanah (`spawnSmolderingPatch`) sinkron:** di-clamp ke `liveFront` (Tipe A) atau ditunda via `delayedFirePatches` (Tipe B), menghormati spasi `1.35u` & pool `MAX_FIRE_PATCHES = 30`.
- [ ] **Bebas double-multiplication Skill Tree:** jika sudah ada multiplier AoE/lebar, redam `mods.burnRadiusMult` sesuai acuan Bagian 1.
- [ ] **Bebas alokasi per frame & aman di air/aspal:** tidak memodifikasi instance rumput di CPU, gunakan pool pre-allocated, dan pastikan `resetFarm()` / `VfxSystem.reset()` membersihkan state/antrean.
- [ ] **Verifikasi wajib lulus:**
  ```powershell
  npx tsx --test src/game/rules.test.ts src/game/gamepad.test.ts src/game/skillTree.test.ts
  npx tsc --noEmit
  npm run build
  ```
