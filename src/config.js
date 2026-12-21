// Every gameplay number lives here.
export const CFG = {
  countdown: 3,
  physicsHz: 120,

  maxSpeed: 30, // m/s on road (108 km/h)
  accel: 10,
  brake: 20,
  reverseAccel: 7,
  reverseMax: 9,
  rolling: 0.08,
  grip: 9,
  driftGrip: 1.6,
  steerRate: 2.4, // rad/s at low speed
  steerFalloff: 22, // m/s at which steering halves
  slopeEffect: 0.6,

  carLength: 4.2,
  carWidth: 1.9,
  bumpRadius: 1.05,
  bumpRestitution: 0.5,
  wallRestitution: 0.3,

  wallDamage: 2.4, // health per m/s of impact above the threshold
  wallThreshold: 3,
  bumpDamage: 2.6,
  bumpThreshold: 2,
  ramShare: 0.5, // fraction of bump damage taken by the car that hits with its nose
  waterDamage: 10, // per second
  treeHealthBase: 20, // plus treeHealthPerM per metre of height
  treeHealthPerM: 5,
  treeDamage: 6, // tree health per m/s of impact
  treeThreshold: 1.5,
  treeCarDamage: 0.5, // fraction of wall damage the car takes when the tree gives way
  treeCarryOn: 0.6, // speed kept when ploughing through a falling tree
  fenceThreshold: 2, // m/s of impact that knocks a fence panel down
  fenceCarDamage: 0.15,
  fenceCarryOn: 0.85,
  damageSpeedFloor: 0.6, // top speed fraction at zero health

  boostTime: 2, // seconds of boost per charge
  boostRecharge: 10, // seconds to refill after a boost
  boostTop: 1.35, // top speed multiplier while boosting
  boostAccel: 14, // extra m/s² while boosting

  gravity: 9.8,
  launch: 0.8, // share of the climb rate a crest turns into lift (suspension soaks up the rest)
  airDrag: 0.05,
  landThreshold: 5, // m/s of vertical landing speed before damage
  landDamage: 4,
  rollTripRoad: 13, // sideways m/s that trips a car on asphalt
  rollTripSoft: 8.5, // ... and on grass, dirt or gardens
  rollKick: 0.55, // roll rate per m/s over the trip speed
  rollBumpThreshold: 7, // sideways m/s from a bump before it rolls the car
  rollSpring: 14,
  rollDamp: 2.2,
  rollDamage: 3, // health per rad/s when the car lands on its side or roof
  rightAfter: 2, // seconds on side or roof before the car is set back on its wheels
  wantedTime: 30, // seconds police keep chasing after the last offence
  catchDist: 6.5,
  chaseRange: 1200,
  bustedTime: 3.5,
  scareSpeed: 7, // a person has to jump clear of a car faster than this to count as an offence

  walkSpeed: 2.4, // m/s on foot
  runSpeed: 5.5,
  swimSpeed: 1.6,
  swimRun: 2.6,
  walkTurn: 3, // rad/s
  getInReach: 3.6, // metres from the car's middle
  parkedSpeed: 0.85, // m/s (about 3 km/h): slower than this counts as stopped, for getting out
  personSlowRange: 18, // a player's car brakes by itself for someone on foot this far ahead
  personGap: 1.8, // metres it stops short of them

  wreckTime: 5,
  kerbHop: 1.6, // m/s upward kick from driving over a median kerb
  resetFreeze: 1.2,
  startAlong: 25, // metres into the drive path where the start line sits
  checkpointSpacing: 110,
  checkpointRadius: 11,
  gateWidth: 14,
  afterFinish: 20, // seconds the loser gets after the winner crosses
};

export const SURFACES = {
  road: { max: 1, drag: 0, grip: 1 },
  loose: { max: 0.8, drag: 0.25, grip: 0.8 },
  soft: { max: 0.55, drag: 0.6, grip: 0.75 },
  rough: { max: 0.4, drag: 1.0, grip: 0.65 },
  water: { max: 0.25, drag: 2.0, grip: 0.5 },
};

export const SURFACE_OF = {
  asphalt: 'road', paving: 'road', parking: 'road', concrete: 'road', building_floor: 'road', rail: 'road',
  gravel: 'loose', dirt_path: 'loose',
  grass: 'soft', garden: 'soft', cemetery: 'soft', pitch: 'soft', playground: 'soft',
  forest_floor: 'rough', scrub: 'rough', wetland: 'rough', sand: 'rough', rock: 'rough', void: 'rough',
  water: 'water',
};

// Car types: top speed m/s, acceleration m/s², grip and steering relative to the sedan, toughness divides damage taken.
export const CARS = [
  { id: 'hatch', name: "Nan's Zippy Hatch", blurb: 'Nippy and nimble, but crumples easily. Nan drives it like a rally car.', top: 28, accel: 11.5, grip: 1.15, steer: 1.15, tough: 0.85, mass: 0.85, offroad: 0 },
  { id: 'sedan', name: "Mum's Taxi", blurb: 'The all-rounder. Has done a million school runs.', top: 30, accel: 10, grip: 1, steer: 1, tough: 1, mass: 1, offroad: 0 },
  { id: 'sports', name: "Dad's Tesla", blurb: 'Fastest on the street. Fragile and twitchy, and very quiet.', top: 34, accel: 12.5, grip: 0.9, steer: 1.05, tough: 0.7, mass: 0.9, offroad: 0 },
  { id: 'ute', name: "Uncle's Ute", blurb: 'Tough, heavy and happy on the grass. Smells of fishing bait.', top: 27, accel: 9, grip: 1, steer: 0.9, tough: 1.35, mass: 1.4, offroad: 0.35 },
  { id: 'van', name: "The Plumber's Van", blurb: 'Slow, but wins every shoving match.', top: 25, accel: 8, grip: 0.85, steer: 0.82, tough: 1.7, mass: 1.8, offroad: 0.1 },
  { id: 'brickbuggy', toy: 'brick', name: 'Brick Buggy', blurb: 'Snapped together from toy bricks. Loves the dirt, and sheds bricks when it crashes.', top: 26, accel: 11, grip: 1.05, steer: 1.1, tough: 0.9, mass: 0.9, offroad: 0.45 },
  { id: 'bricktow', toy: 'brick', name: 'Brick Tow Truck', blurb: 'A chunky toy-brick tow truck. Heavy, tough and in no hurry.', top: 24, accel: 8.5, grip: 0.95, steer: 0.85, tough: 1.55, mass: 1.6, offroad: 0.2 },
  { id: 'flamerod', toy: 'diecast', name: 'Flame Rod', blurb: 'A shiny toy hot rod with a chrome engine and huge back wheels. Rockets off the line.', top: 35, accel: 13.5, grip: 0.85, steer: 1, tough: 0.75, mass: 0.95, offroad: 0 },
  { id: 'wedge', toy: 'diecast', name: 'Shark Wedge', blurb: 'A low toy racer that sticks to the road like glue.', top: 33, accel: 12, grip: 1.25, steer: 1.2, tough: 0.7, mass: 0.85, offroad: 0 },
];
// Traffic-only vehicles; length and width in metres.
export const NPC_VEHICLES = [
  { id: 'bus', name: 'School Bus', top: 20, accel: 5, grip: 0.8, steer: 0.7, tough: 4, mass: 5, offroad: 0, length: 11, width: 2.5, cruise: 11 },
  { id: 'police', name: 'Police', top: 34, accel: 13, grip: 1.2, steer: 1.15, tough: 2.5, mass: 1.4, offroad: 0.3, length: 4.6, width: 1.95, cruise: 12.5, police: true },
  { id: 'bline', name: 'B-Line', top: 22, accel: 4.5, grip: 0.8, steer: 0.7, tough: 4, mass: 5.5, offroad: 0, length: 12.5, width: 2.5, cruise: 13 },
  { id: 'bintruck', name: 'Bin Truck', top: 18, accel: 4.5, grip: 0.8, steer: 0.7, tough: 4, mass: 5, offroad: 0, length: 9.5, width: 2.5, cruise: 8 },
  { id: 'firetruck', name: 'Fire Truck', top: 24, accel: 6, grip: 0.85, steer: 0.75, tough: 4, mass: 4.5, offroad: 0, length: 9, width: 2.5, cruise: 14, siren: true },
];
export const carSpec = id => CARS.find(c => c.id === id) || NPC_VEHICLES.find(c => c.id === id) || CARS[1];
