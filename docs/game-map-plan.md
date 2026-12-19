# From drive photos to a game map

## Pipeline

```
phone (Map Maker app)  --mapkit pull-->  data/raw/<session>/     photos + photos.csv + track.csv
                       --mapkit index--> data/processed/         captures.geojson, tracks.geojson
OpenStreetMap          --mapkit osm-->   data/osm/<area>.json
AWS terrain tiles      (during build)    data/terrain/
                       --mapkit build--> data/world/<area>/      layers + JSON (docs/world-format.md)
                       --mapkit preview> data/world/<area>/preview.png
```

## Done

- Area config in `area.toml`: centred on the drive's start street, 2 km radius (a 4 × 4 km square), 1 m voxels.
- The OpenStreetMap download is cached: 4,001 roads and paths, and 2,319 point features.
- Terrain from 30 m-class elevation tiles: -6 m (harbour floor) to 136 m.
- Ground materials come from land use, parks, bushland, water and sand. Roads and paths are painted at their real widths.
- 8,081 buildings: 1,916 from OSM, plus 6,165 from Overture Maps (Microsoft machine-learned footprints) where OSM has none. Heights come from OSM tags, then Overture estimates, then a default for each building type. Roofs are flat.
- The first drive (308 photos) is imported. Photos sit a median 2.3 m from the mapped road.
- A three.js viewer (`mapkit serve`) shows the drive area in 3D, with clickable photo pins.
- `mapkit facades` projects each photo onto the buildings it shows. The camera direction comes from GPS travel direction plus the mount offset in `data/raw/<session>/mount.json`, because the compass is unusable inside a car. 68 buildings were seen and 52 got a wall colour that at least 2 photos agreed on.
- Trees, lamps, bus stops, shops, fences and road centre lines are exported for the game to place.

## Next steps, in priority order

1. **Snap photos to roads (map matching).** Lower priority now: the first drive's GPS was a median 2.3 m from the road. It will matter on drives with worse GPS, such as under trees or between tall buildings.
2. **Better photos for building detail.** The first drive showed what limits photo-derived detail:
   - The camera was tilted 18° up, so sky filled much of each frame. The phone exposed for the sky and the houses came out dark. Mount the camera level, and have the app meter exposure on the lower part of the frame.
   - Roofline heights mostly picked up trees behind houses (median 13.6 m, when houses are about 5 to 8 m), so they're not applied. Roof colours were mostly sky, so they're not applied either.
   - The camera faces the left window, so each pass sees one side of the street. Drive streets in both directions.
   - Parked cars and street trees block many views. The per-photo vote filters most of these out, but it needs at least 2 clear views of each house.
3. **Better terrain.** Replace the 30 m tiles with NSW Spatial Services 1 m LiDAR elevation data (ELVIS portal, CC BY 4.0). Then embankments, driveways and steep blocks will look right.
4. **Load it in a game.** Split the grid into 32 × 32 column chunks: 125 × 125 = 15,625 chunks, each at most about 150 voxels tall. Build meshes only for chunks near the player (greedy meshing). Pitched roofs, windows and doors come from the building metadata rather than from the voxels.
5. **Polish.** Terrain under roads should be smoothed so streets don't step. Bridges need decks raised above the terrain. Water levels should come from the water bodies rather than the terrain tiles.

## Engine options

| Option | Good for | Effort |
|---|---|---|
| Web (three.js) | Instant viewing in a browser, easy to share | Low: a loader and chunk mesher in about 500 lines |
| Godot 4 | A full game: physics, characters, vehicles. Free, and a voxel plugin exists | Medium |
| Unity | Same as Godot, more tutorials, licence terms apply | Medium |

## Data care

- **Photos:** drive photos capture people, number plates and private homes. Keep raw photos out of anything shared. Use only derived data (colours, heights, object positions) in the game, or blur faces and plates first.
- **Attribution:** OSM data is ODbL. Ship the attribution in `world.json`, and share-alike applies to the derived map database if it's distributed.
