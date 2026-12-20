# Grand Tourer: Insular Peninsula todo

## Doing

## Next
- [ ] Waiting on a licence answer: roof colours from NSW aerial imagery. The NSW_Imagery service states no licence and mixes in third-party imagery (AAM, Jacobs Ausimage), so it needs written OK from NSW Spatial Services first; the LiDAR files have no colour (RGB is all zero)

## Later (from docs/building-realism-plan.md)

## Done
- [x] Map extended 1 km east to take in the whole coastline (the east edge is now ocean)
- [x] Fix: a car could stall when something thin was under its body while driving away from it
- [x] Fix: no voice speech. Chrome only allows speech after a key or click (controller buttons don't count), so the opening credits now wait for one
- [x] Kids' lines in a kid's voice: "Hey, that's my school!" and "Hey, we should have a barbecue!" at the Manly Dam picnic areas
- [x] Smashable front yards: letterboxes fly off when you hit them, and picket fences and brick walls break like the other fences (tested)
- [x] Sharp shadows: each view gets its own 9 cm shadow box centred just ahead of its car (and a wider one for the overview), snapped so edges don't shimmer; cars now cast real shadows
- [x] Front yards: a concrete driveway from every garage to the road, 9,500 letterboxes, and 11 km of low white picket fences and brick walls (smashable) with gaps for the driveway and front path
- [x] Facades: windows on every storey, a front door and double garage on the wall facing the street, shopfronts on shops, and brick, weatherboard or render walls, all drawn in the wall shader (no extra geometry)
- [x] LiDAR trees: 30,000 real tree tops from the point cloud canopy, each with its measured height (median 10 m) and crown size; trunks kept off roads, tracks and playgrounds
- [x] Four toy cars join the lineup: Brick Buggy and Brick Tow Truck (studs, chunky wheels, bricks fly off in a crash), Flame Rod and Shark Wedge (shiny die-cast paint, flames, big back wheels)
- [x] Car names: Nan's Zippy Hatch, Mum's Taxi, Dad's Tesla, Uncle's Ute and The Plumber's Van
- [x] Explore mode: free driving with no countdown, checkpoints or finish; reset drops you on the nearest road (X or M on the home screen)
- [x] Home screen: a menu pane with mode, track, police and a join line for each of players 1 to 4, and each player's own keys or controller buttons on their car card
- [x] Screen layouts with the overview: 1 player half and half, 2 players P1 | overview | P2, 3 players in quarters with the overview last, 4 players 1, 2, overview, 3, 4
- [x] Single player: player 1 alone by default, Enter to lock in and Enter again to go; player 2 joins with 2 or full stop; B (or Q) in the pause menu goes back home
- [x] Bin trucks: a side-loader drives the residential streets, stops where the kerb is in reach, lifts and empties a wheelie bin, then puts it back on the footpath
- [x] Better horns: hold to honk, a two-tone horn per car, air horns on the buses and fire truck, and traffic toots when you hold it up or come at it head-on
- [x] Destructible fences: panels break when hit above 2 m/s and go flying; 2.6 km of timber fences added from OpenStreetMap
- [x] LiDAR buildings: real roof and eave heights for 7255 mapped buildings, and 4520 buildings no map had, traced from roof points
- [x] LiDAR ground: NSW 1 m DEM (2020 survey, 2013 to fill) with straight bridge decks and humps under overpasses
- [x] Track selection: four tracks (Race to School and Back, Manly Dam Adventure, Mermaid Pool Run, Condamine Cruise), changed with LB/RB or [ ] / T on a suburb map with markers for home, the school, Manly Dam and the Mermaid Pool
- [x] A public build for GitHub Pages (`mapkit gamedata --public`, `mapkit site`): no home, drive, school or photo colours, and trimmed map edges; private settings live in area.local.toml and landmarks.local.toml
- [x] Snapping turtles in Manly Dam (paddle about, snap, dive from cars) and 90 water lilies with pink flowers by the northern end of the dam wall
- [x] Local businesses: 115 shop signs from OpenStreetMap (cafes, takeaways incl. KFC, restaurants, Coles, Woolworths, ALDI, IGA and more), plus signs for Warringah Mall and Stockland Balgowlah with their big shops on the outside walls (plain signs, no logos)
- [x] Mermaid Pool: a sign by the pool on the King St side, and a mermaid on a rock with her tail over the water who flicks her fin, turns to wave at players and gets a call-out
- [x] David Thomas Reserve signs on Campbell Parade and Sloane Crescent
- [x] A UNSW Water Research Laboratory sign at its King Street site (plain board, no logo)
- [x] More Manly Dam signs: the park's name at the gate, a 20 km/h limit, wallaby warning signs and a water skiing notice
- [x] The three-player overview map zooms in and out to keep every player in view
- [x] Shop signs: HammerBarn on the Bunnings building, and SWAP ITT (trading cards) and Four Brothers Espresso on Condamine St by King St (spots approximate until we know the real ones)
- [x] BUG: player 2's boost firing by itself: boost now fires on the press (not while held) and stuck keys are cleared when the window loses focus
- [x] The Condamine St median is a kerb you can drive over with a bump
- [x] A yellow B1 double-decker that runs up and down Condamine St in the kerb lane and stops at the B-Line stops from OpenStreetMap
- [x] The Manly Dam wall: concrete, from OpenStreetMap, its crest just above the water with railings, and solid
- [x] Swamp wallabies in the Manly Dam bush: they graze, hop about and bound away from cars
- [x] Numbered player markers (1, 2, 3 in each player's colour) on the overview map
- [x] The Manly Dam playground from OpenStreetMap: swings, slide, climbing frames, roundabout, seesaw and tunnel, inside a black fence with a gate toward the park road
- [x] After a wreck: wait 5 seconds, then carry on from where you crashed if it is safe (else the nearest clear road or dry ground)
- [x] Home on the minimap: a blue badge that stays on top and sits at the edge pointing home when you are far away
- [x] Section 1 to 4 signs along the Manly Dam park road, and a fire danger rating sign (on High) at the King St gate
- [x] A floating water-ski jump in the middle of Manly Dam, with a ski boat towing a skier over it
- [x] Ducks on Manly Dam (black ducks and wood ducks that fly off from cars), water dragons that bask on the banks and dive away, and a friendly lake monster that surfaces, looks at you and waves
- [x] Fixed the bottomless hole (an elevation data gap read as sea) and the lumpy water at Manly Dam: every lake is now level
- [x] Condamine St as a divided road: three lanes each way from OpenStreetMap, a raised median with gaps at cross streets and 16 extra cars that stay on it (one-way rules and lanes for all traffic)
- [x] Barbecues (with a wisp of smoke), picnic tables and shelters from OpenStreetMap, including the Manly Dam picnic areas
- [x] Map extended to the full 4 km x 4 km area (Manly Dam, its park road and picnic areas included), tiled ground, scrolling minimap
- [x] Police on/off option on the start screen (Y or R)
- [x] "Hey, that's the school!" when a player drives past the school
- [x] Police drive along the roads properly when chasing, and get sent in from nearby when you are far from a patrol
- [x] Talking police (Australian voice where available, with captions) telling you how naughty you are
- [x] Up to four players: controllers 3 and 4 press A to join; four-way split screen (three players get an overhead view in the spare corner)
- [x] People spot cars about 2.5 s away and run clear of their path
- [x] Detailed school bus (Sydney white, navy and sky blue, kerb-side door, destination sign) and fire truck (lockers, chequer band, chevrons, ladder, tandem axle)
- [x] One player mode: lock in, then press Menu (or Enter) to race solo in full screen with any controller or keys
- [x] Fix: players 3 and 4 who joined are always in the race; starting early is Menu, not a second A press
- [x] Home icon over the start / finish and on the minimap
- [x] School fence along the street front with an open gate (solid to cars; drive through the gate)
- [x] Keyboard and controller help only on the car selection screen
- [x] Australian-style siren (wail, yelp when the police are close)
- [x] Police cars that chase you after crashes or near misses with people; caught means pull over, "Naughty!" and respawn
- [x] Keyboard controls work alongside controllers, with every key listed on screen
- [x] School buses that stop at bus stops, and fire trucks with lights and siren
- [x] school cafe beside the school sign, with a barbecue selling bacon and egg rolls
- [x] Hillside buildings no longer sink into the ground at the uphill end
- [x] Split-screen race on the drive route with damage, checkpoints and finish
- [x] Street names, street signs, school sign with owl, No Right Turn, Manly Dam sign
- [x] Live world reloading
- [x] Pitched roofs and baked sun shadows
- [x] Trees that take damage and fall
- [x] Recharging boost
- [x] Bush turkeys in King Reserve South
- [x] Car selection with five car types
- [x] Skid marks and tyre squeal
- [x] Sensible NPC traffic that can be damaged
- [x] Crest jumps, landings and rollovers
- [x] More distinctive cars
- [x] Footpaths, kerbs and crisp roads
- [x] People walking, sometimes crossing the road
