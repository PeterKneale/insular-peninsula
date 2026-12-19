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
  damageSpeedFloor: 0.6, // top speed fraction at zero health

  boostTime: 2, // seconds of boost per charge
  boostRecharge: 10, // seconds to refill after a boost
  boostTop: 1.35, // top speed multiplier while boosting
  boostAccel: 14, // extra m/s² while boosting

  wreckTime: 3,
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
