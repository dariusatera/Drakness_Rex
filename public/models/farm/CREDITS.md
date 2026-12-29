# Farm 3D Asset Credits (`public/models/farm/`)

All low-poly `.glb` models stored locally in `public/models/farm/` are licensed under **CC0 1.0 Universal (Public Domain)** and loaded strictly from local files with zero remote runtime hotlinks.

| File | Original Asset | Author / Pack | License | Source |
| --- | --- | --- | --- | --- |
| `barn.glb` | Big Barn | Quaternius — Farm Buildings Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/farmbuildings.html / Poly Pizza |
| `open_barn.glb` | Open Barn | Quaternius — Farm Buildings Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/farmbuildings.html / Poly Pizza |
| `silo.glb` | Silo | Quaternius — Farm Buildings Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/farmbuildings.html / Poly Pizza |
| `silo_house.glb` | Silo House | Quaternius — Farm Buildings Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/farmbuildings.html / Poly Pizza |
| `windmill.glb` | Windmill (Second Age) | Quaternius — Ultimate Fantasy RTS Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/ultimatefantasyrts.html / Poly Pizza |
| `water_tower.glb` | Water Tower | Poly Pizza Community (Public Domain) | CC0 1.0 (Public Domain) | Poly Pizza (`/m/tMK8bhapAK`) |
| `pickup_truck.glb` | Pickup Truck | Quaternius — Vehicles Pack | CC0 1.0 (Public Domain) | https://quaternius.com / Poly Pizza (`/m/qn4grQgHm8`) |
| `tractor.glb` | Tractor | Kenney — Car Kit | CC0 1.0 (Public Domain) | https://kenney.nl/assets/car-kit |
| `farmhouse.glb` | House C (Suburban) | Kenney — City Kit (Suburban) | CC0 1.0 (Public Domain) | https://kenney.nl/assets/city-kit-suburban |
| `garden_shed.glb` | House H (Suburban) | Kenney — City Kit (Suburban) | CC0 1.0 (Public Domain) | https://kenney.nl/assets/city-kit-suburban |
| `farm_stand.glb` | MarketStand_1 | Quaternius — Medieval Village Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/medievalvillage.html |
| `hay.glb` | Hay | Quaternius — Medieval Village Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/medievalvillage.html |
| `crate.glb` | Crate | Quaternius — Medieval Village Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/medievalvillage.html |
| `barrel.glb` | Barrel | Quaternius — Medieval Village Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/medievalvillage.html |
| `cart.glb` | Cart | Quaternius — Medieval Village Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/medievalvillage.html |
| `tree_1.glb` | Tree1 | Quaternius — Simple Nature Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/simplenature.html |
| `tree_2.glb` | Tree4 | Quaternius — Simple Nature Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/simplenature.html |
| `bush.glb` | Bush1 | Quaternius — Simple Nature Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/simplenature.html |
| `crop_rice.glb` | Rice_4 | Quaternius — Ultimate Crops Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/ultimatecrops.html |
| `crop_wheat.glb` | Wheat | Quaternius — Ultimate Nature Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/ultimatenature.html |
| `crop_corn_nat.glb` | Corn_2 | Quaternius — Ultimate Nature Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/ultimatenature.html |
| `crop_cabbage.glb` | Lettuce_4 | Quaternius — Ultimate Crops Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/ultimatecrops.html |
| `crop_pumpkin.glb` | Pumpkin_4 | Quaternius — Ultimate Crops Pack | CC0 1.0 (Public Domain) | https://quaternius.com/packs/ultimatecrops.html |

## Procedural / Custom GPU-Instanced Assets Preserved
- **Lush Meadow Grass (`10,800` desktop / `5,400` mobile) & Clustered Wildflowers (`1,300` desktop / `850` mobile):** Built as 2 single ultra-lightweight opaque `THREE.InstancedMesh` draw calls with custom GPU wind-wave, sunlit gradient, and interactive T-Rex foot-parting shaders (`src/game/shaders.ts`).
- **Glass Greenhouses (`greenhouse_1..3`)** & **Hay Trailer (`hay_trailer`)**: kept procedural because custom translucent pastel-teal glass panes with visible interior flower benches and stacked hay bales fit the sunlit pastel aesthetic cleanly.
- **Ground, Roads, Pond, Utility Poles, Catenary Wires, Instanced Fences/Walls/Border Treeline**: kept procedural/instanced for locked 60 FPS performance.
