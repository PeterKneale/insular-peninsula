# Map Maker

Android app that takes geotagged photos at intervals while you walk, to capture a neighbourhood for a voxel game.

## Build and install

```sh
./gradlew assembleDebug          # APK at app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Or copy `MapMaker.apk` to the phone and open it (allow "install unknown apps" for your file manager). Android 11 or later.

## Output

Each session is named by its start time:

- `Pictures/MapMaker/<session>/MM_*.jpg`: photos with EXIF GPS position, altitude, accuracy (`GPSHPositioningError`), true-north camera heading (`GPSImgDirection`) and a JSON `UserComment` with pitch.
- `Documents/MapMaker/<session>/photos.csv`: one row per photo (position, accuracy, heading, pitch, speed).
- `Documents/MapMaker/<session>/track.csv`: every GPS fix (about 1 per second), useful for tracing paths and roads.

Copy them off over USB. Gallery apps may hide GPS data from other apps, but the files keep it.

## Notes

- Hold or mount the phone with the back camera facing where you want to capture; heading and pitch come from the rotation sensor.
- Some phone makers kill background apps aggressively. If mapping stops when the screen is off, set Map Maker's battery usage to "Unrestricted".

## Map tool (`tools/`)

Python tool that turns drive sessions and OpenStreetMap into a voxel world. Needs `uv`.

```sh
cd tools
uv run mapkit pull      # copy new sessions off the phone (USB, plugged straight into the Mac)
uv run mapkit all       # index photos, download OSM and elevation, build the world, render a preview
```

The area is set in `area.toml`. Output goes to `data/world/<name>/` (format: `docs/world-format.md`, plan: `docs/game-map-plan.md`).

## Grand Tourer: Insular Peninsula (`games/insular_peninsula/`)

A split-screen three.js car game on the real streets of Manly Vale, for up to four players with Xbox controllers or the keyboard: race the tracks or just explore. Play it at https://peterkneale.github.io/insular-peninsula/.

- `mapkit play` runs it locally from your own map; `mapkit gamedata --public` then `mapkit site` build the shareable copy in `data/site/` (no home, drive or photo-derived data).
- Private settings stay out of git: `area.local.toml` (the map centre and `public_trim`) and `landmarks.local.toml` (personal landmarks).
