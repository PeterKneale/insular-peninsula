# Plan: more realistic buildings

## Where we are

- Footprints come from OSM (1,916) and Overture (6,165). 230 are in the race map.
- Every building is a flat-topped prism with an eave band.
- Heights are OSM or Overture values, or a 5.5 to 8 m default.
- Wall colours come from the drive photos for 52 buildings (`mapkit facades`). The rest are hashed from a palette.
- Roof colours are random.
- Shading is plain Lambert with no shadows.

Manly Vale is mostly one and two storey houses with hipped terracotta or Colorbond roofs, brick or weatherboard walls, garages and front fences. A flat-topped box looks wrong for that, more than any other problem.

## Steps, biggest win first

| # | Step | Source | Effort | Win |
|---|------|--------|--------|-----|
| 1 | Pitched roofs: hip by default, gable where OSM `roof:shape` says so, flat for commercial and school buildings | Footprint geometry | M | Very high |
| 2 | Shadows, tone mapping and ambient occlusion in the game renderer | three.js | S | High |
| 3 | Real heights and roof forms from LiDAR (surface model minus ground model) | NSW Elevation (ELVIS), CC BY 4.0 | M | High |
| 4 | Roof colours sampled from aerial imagery per footprint | NSW imagery service (check the licence first) | M | High |
| 5 | Procedural facades: windows, front door and garage door on the street-facing wall, plus eaves, gutters and downpipes | Front wall = the wall nearest a named road | M | Medium to high |
| 6 | Wall material from the photos (brick, weatherboard or render), shown as tiling textures rather than flat colour | Extend `facades.py` | M | Medium |
| 7 | Property dressing: front fences, driveways, letterboxes, hedges and kerbs | OSM `barrier=*` and the driveway service roads already in `roads.json`. Frontage taken from the footprint and the road | M | Medium |
| 8 | Optional: project the drive photos onto the facades they show | `facades.py` camera model | L | High where seen |

### Notes on each step

1. **Roofs.**
   - Fit an oriented bounding box. If the footprint fills more than 85% of it, build a hip or gable roof on the box.
   - Otherwise use a straight skeleton, which needs a small JS or Python port, or fall back to a flat roof with a parapet.
   - Roof pitch is 22.5°, typical for Sydney tile roofs.
   - The game export gains `roof_shape` and `roof_pitch`. The wall height becomes the eave height.
2. **Renderer.**
   - One shadow-casting sun, with the shadow camera following the players and a 2048 map per view.
   - ACES tone mapping and a hemisphere sky.
   - Cheap and engine-only. No data change.
3. **LiDAR.**
   - The ELVIS point clouds and 1 m DEMs for Sydney are free.
   - Per footprint: take the 90th-percentile return height minus the ground. That gives the real ridge height.
   - The return pattern across the footprint shows the hip or gable orientation.
   - Replaces Overture's guessed heights, which the facade work found unreliable (median 13.6 m from photos against about 7 m reality).
4. **Aerial roof colours.**
   - Take the median colour inside each footprint, shrunk 1 m to avoid gutters and trees.
   - Fixes the white or sky-coloured roofs the photo method gave.
   - The imagery licence must allow this use. Check it before fetching anything.
5. **Facades.**
   - A shader or texture atlas, with windows spaced 3 to 4 m apart on each storey.
   - No real-world identifiers. House numbers are deliberately not added, so the map doesn't publish where anyone lives.
6. **Materials.**
   - Classify using the colour and stripe frequency of the wall band already sampled.
   - Weatherboard shows strong horizontal lines. Brick shows a fine grid.
7. **Dressing.** Adds a lot at road level, which is where players spend their time.
8. **Photo projection.**
   - The most faithful option, but the photos show number plates, people and house numbers.
   - It would need automatic blurring, and the textures stay local, like `data/viewer/photos`.

## Order of work

1. Steps 2 and 1 first. They need no new data and make the biggest difference.
2. Then step 3, then step 4. These need data downloads.
3. Then steps 5, 6 and 7.
4. Step 8 only if the earlier steps still look too generic.

Each step lands in `mapkit gamedata` (data) or `signs.js` / `scene3d.js` (looks). Live reload shows it in a running game.

## Checking the result

- The viewer's "View from here" can show the game camera beside each drive photo.
- Score each step by flipping through about 20 photo pairs along the route.
