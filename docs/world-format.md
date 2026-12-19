# World format (mapkit-world v1)

Written by `mapkit build` to `data/world/<name>/`. Everything a game needs to build the voxel world is in this folder. Image layers are plain PNGs, so any engine can read them.

## Grid

- One pixel in each layer is one voxel column. The default voxel is 1 m (`voxel_size_m`).
- Pixel `(col, row)` maps to game `x = col` (east) and `z = row` (south). Row 0 is the north edge. Up is `+y`.
- The grid is centred on `origin` (the drive's start street). `bounds` gives its lat/lon edges.
- Real elevation in metres is `elevation_base_m + y * voxel_size_m`.

## Layers

| File | Pixel type | Meaning |
|---|---|---|
| `terrain.png` | uint16 grey | Height of the ground surface, in voxels. The column is solid from 0 up to this value. |
| `surface.png` | uint8 grey | Material id of the top ground voxel (see `materials` in `world.json`). Lower voxels are soil or stone, as the game prefers. |
| `structures.png` | uint8 grey | Number of building voxels stacked on the ground. Roofs are flat, at each building's `roof_voxel`. |
| `building_ids.png` | uint16 grey | Index into `buildings.json` (0 means no building). Use it to look up a building's colours and type. |

Water is `surface == water` (id 6). Each lake or pond is flattened to one level, and the sea is clamped to a shallow floor.

## Objects (JSON, grid coordinates)

- `buildings.json`: `id`, `type`, `height_m`, `levels`, `base_voxel`, `roof_voxel`, `roof_shape`, `roof_colour`, `wall_colour`, `footprint` (rings of `[col, row]`). Fields are `null` when unknown.
- `roads.json`: centre lines with `type`, `name`, `width_m`, `bridge` and `points`. Use these for street signs, navigation or traffic. The roads are already painted into `surface.png`.
- `features.json`: points such as trees, street lamps, bus stops, shops and amenities (`kind`, `name`, `x`, `y`).
- `barriers.json`: fences, walls, hedges and tree rows as polylines.
- `captures.json`: drive photos (`file` relative to `data/`, `x`, `y`, `heading_deg` from true north, `pitch_deg`, `accuracy_m`).

## Rules

- Material ids are stable: new materials are appended, never renumbered.
- `version` increments on any breaking change.
- Attribution in `world.json` must be shown in any game that ships this data (OpenStreetMap is ODbL).
