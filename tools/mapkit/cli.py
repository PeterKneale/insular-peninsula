import argparse

from . import facades, gamedata, osm, phone, preview, site, viewer, world
from .config import Area


def main(argv=None):
    ap = argparse.ArgumentParser(prog="mapkit", description="Build a voxel game world from Map Maker drives and OpenStreetMap")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("pull", help="copy new drive sessions off the phone over USB")
    p.add_argument("--session", action="append", help="only this session (repeatable)")
    p.add_argument("--force", action="store_true", help="re-copy sessions already pulled")
    sub.add_parser("sessions", help="list sessions on the phone")
    sub.add_parser("index", help="build GeoJSON of photo positions and GPS tracks")
    o = sub.add_parser("osm", help="download OpenStreetMap data for the area")
    o.add_argument("--force", action="store_true", help="download again even if cached")
    sub.add_parser("build", help="build the world layers (downloads OSM and elevation if needed)")
    sub.add_parser("preview", help="render data/world/<name>/preview.png")
    sub.add_parser("all", help="index, build, preview and export the viewer (does not pull)")
    sub.add_parser("viewer", help="export the area around the drive for the 3D viewer")
    sub.add_parser("facades", help="sample building wall colours from drive photos, then rebuild")
    gd = sub.add_parser("gamedata", help="export smooth scene data for games to data/gamedata/<name>/")
    gd.add_argument("--public", action="store_true", help="a shareable copy without the drive, home or photo colours, to data/gamedata/<name>_public/")
    sub.add_parser("site", help="build the GitHub Pages site (game + public map) in data/site/")
    g = sub.add_parser("play", help="serve the project and open a game in the browser")
    g.add_argument("game", nargs="?", default="insular_peninsula")
    g.add_argument("--port", type=int, default=8766)
    g.add_argument("--no-open", action="store_true")
    s = sub.add_parser("serve", help="open the 3D viewer in a browser")
    s.add_argument("--port", type=int, default=8765)
    s.add_argument("--no-open", action="store_true", help="do not open a browser")
    args = ap.parse_args(argv)
    area = Area.load()

    if args.cmd == "pull":
        got = phone.pull(args.session, args.force)
        print(f"Pulled {len(got)} new session(s)")
        phone.index()
    elif args.cmd == "sessions":
        print("\n".join(phone.list_sessions()) or "No sessions on the phone")
    elif args.cmd == "index":
        phone.index()
    elif args.cmd == "osm":
        osm.fetch(area, args.force)
    elif args.cmd == "build":
        world.build(area)
    elif args.cmd == "preview":
        preview.render(world.DATA / "world" / area.name)
    elif args.cmd == "all":
        phone.index()
        preview.render(world.build(area))
        viewer.export(area)
    elif args.cmd == "facades":
        facades.analyse(area)
        preview.render(world.build(area))
        viewer.export(area)
    elif args.cmd == "gamedata":
        gamedata.export(area, public=args.public)
    elif args.cmd == "site":
        site.build(area)
    elif args.cmd == "play":
        viewer.serve(args.port, not args.no_open, root=viewer.DATA.parent, path=f"games/{args.game}/")
    elif args.cmd == "viewer":
        viewer.export(area)
    elif args.cmd == "serve":
        viewer.serve(args.port, not args.no_open)


if __name__ == "__main__":
    main()
