// Combat rework numbers (docs/specs/combat-rework.md): cover, destructible objects, heights, pushes,
// AI archetypes + bindings, boss phases, summoners, pace of enemy turns, arenas by biome.
// The rules engine reads this as data.COMBAT (normalizeData -> data.combat); without it objects are static
// cover (old behaviour) and the new push/height damage is off. Strings — data/text (`obj.*`, `arch.*`, `intent.*`).

export const COMBAT = {
  // §3.1: KB bonus by cover level [none, rubble, half, full]; full cover vs melee «around the corner»
  cover: { kb: [0, 1, 2, 5], fullMelee: 2, flankHit: 1, holdKb: 1, holdArch: ['sniper'] },
  // §3.2: hp = base + perL × battle level; armor = KB of the object vs a deliberate attack
  objects: {
    crate: { cover: 'half', hp: [10, 2], armor: 8, leaves: 'rubble', junk: 0.2 },
    concrete: { cover: 'full', hp: [25, 5], armor: 12, leaves: 'rubble' },
    machine: { cover: 'half', hp: [15, 3.75], armor: 10, leaves: 'rubble', fireLeaves: 'smoke' },
    wall: { cover: 'full', hp: [15, 4.25], armor: 10, leaves: 'floor' },
    generator: { cover: 'half', hp: [10, 2.25], armor: 10, leaves: 'rubble', surface: { kind: 'electric', r: 1, turns: 2 } },
    barrel: { cover: 'half', hp: [5, 0.75], armor: 6 }, // spill — surfaces.js destroyBarrel (oil / toxgas)
    // battlefields.md: props (assets/props.js) — hp = prop.hp + perL × L, debris surface on the footprint for `turns`
    prop: { perL: 1, armor: 8, leaves: 'rubble', turns: 3 },
  },
  junkItem: 'servo-parts', // «хлам» from broken crates (objects.crate.junk chance)
  // area hits damage objects by this share of the rolled damage (hit roll is not needed)
  areaObjectMul: 1,
  // §3.3 heights
  elev: { hitPer: 1, hitMax: 2, rangePer: 1, fallDie: '1d6', acroDc: 10 },
  // §3.4 pushes: blocked step = die × tier blunt (target and object; a unit — half each)
  push: { die: '1d4', heavyKb: 18 },
  // §4 archetype numbers
  arch: {
    assault: { lastStand: 0.25, lastStandDmg: 2 },
    sniper: { elevScore: 3, coverScore: 2, threatRange: 2, prio: 1.3 },
    support: { healBelow: 0.5, healMul: 1.6, keepAway: 3 },
    controller: { ctrlMul: 1.35, controlled: ['stun', 'root', 'frozen'] },
    coward: { fleeBelow: 0.4, woundedBelow: 0.5, woundedMul: 1.6, xpMul: 0.5, share: 0.25 },
    berserk: { rageBelow: 0.5, rageHit: 2, rageKb: -2, allyDeathDmg: 1, surfaceMul: 0.2 },
    // balance (sim v3 elite, 2026-11-07): spec numbers (every 2, half cap at once) cost −40..−60 pp win → softened
    summoner: { every: 3, initial: 1, xpBonus: 0.25, caps: [[5, 2], [15, 3], [20, 4]], hpK: 0.35, turns: 99, fallback: 'skrilet' },
    // spec: p2 +2 hit, p3 ×1.25 dmg, +1 action every 2 rounds — softened (sim: −25 pp on boss fights)
    boss: { phases: [0.66, 0.33], p2Hit: 0, p3DmgMul: 1.1, p3ExtraEvery: 3, p2Summon: 0 },
  },
  // §4 bindings: exact base ids (variant suffix `^…` and level `-lN` stripped) or prefixes ending with '*'.
  // Spec ids absent in enemies*.js (skipped): pir-boarder, cult-skr-*, v3-boss-*.
  bindings: {
    assault: ['gang-thug', 'wp-stormtrooper', 'ai-laser-trooper', 'mutz-tusker', 'crawler', 'crawler-5'],
    sniper: ['pirate-gunner', 'wp-bolterman', 'scv-gunner', 'rebel-gunner', 'cultist-gunner', 'cultist-gunner-5', 'ren-fighter'],
    support: ['nv-watchman', 'cult-plague-bearer', 'pir-quartermaster', 'tin-blade-master', 'npc-party-*'],
    controller: ['tek-ritualist', 'cringe-jester', 'cringe-jester-5', 'mech-assimilator', 'crg-bayanist', 'acolyte-5'],
    coward: ['scavenger-5', 'scavenger-hunter', 'pirate-hacker', 'scv-*'],
    berserk: ['mutz-alpha', 'mutr-strangler', 'wild-*', 'beast-wolf', 'cult-executioner', 'cleaner-5'],
    summoner: ['cyber-demon', 'skrilet-5', 'mech-hive-node', 'crg-collector-agent', 'tek-golem', 'mutr-treant'],
    boss: ['cyber-priest', 'boss-tin-renegade', 'cult-judge-hand', 'boss-*', '*-cmd-l*'],
  },
  // never cowards even if the faction rule says so (junk-mech «не берёт»)
  notCoward: ['junk-mech', 'junk-mech-5'],
  // 25% of grunts of these factions are cowards (deterministic by unit id)
  cowardFactions: ['scavengers', 'pirates'],
  // fallback by the old profile / template role
  aiFallback: { melee: 'assault', ranged: 'sniper', caster: 'controller', support: 'support' },
  // summons grow with the summoner (rules/combat.js scaleSummon): per summoner level above 1 — +hpPerLevel max HP,
  // +dmgPerLevel to all damage (dmgBonus.all). A summon def with noScale stays fixed (content-wave7 lis-1-ally).
  summon: { hpPerLevel: 3, dmgPerLevel: 0.75 }, // BALANCE-wave8 §5 (director 2026-12-01): 1 → 0.75, bonus floored (+14 at L20)
  // minion per summoner id (else its own summon ability unit, else arch.summoner.fallback)
  minions: { 'cyber-demon': 'skrilet', 'tek-golem': 'skrilet', 'mutr-treant': 'skrilet', 'crg-collector-agent': 'skrilet', 'skrilet-5': 'skrilet' },
  // §6 (stage 2) optional objectives (rules/objectives.js). reward: xp — share of the battle XP, loot — extra loot rolls,
  // credits — share of the dropped credits (min creditsMin), rep — with the rescue / binding faction. dc: [base, perL].
  objectives: {
    rescue: { rounds: 4, cost: 'bonus', reward: { xp: 0.25, loot: 1, rep: 1 }, failRep: -1 },
    terminal: { skills: ['tech', 'hacking'], dc: [11, 0.5], need: 2, cost: 'action', reward: { xp: 0.15, loot: 1 } },
    hold: { rounds: 3, radius: 1, reward: { xp: 0.2, loot: 1 } },
    assassinate: { fleeRound: 4, reward: { xp: 0.2, loot: 1, credits: 0.25 } },
    nofire: { cargo: [2, 4], reward: { loot: 1, credits: 0.25 } },
    speed: { rounds: { normal: 4, elite: 6, boss: 8 }, eliteFrom: 5, reward: { credits: 0.25, loot: 1 } },
    flawless: { reward: { xp: 0.15 } },
    creditsMin: 10,
  },
  // §6.2 chests on the arena: open = action next to it, best of skills vs dc; trapped (chance) — a failed check fires
  // the trap (dice × tier, dmgType) at the opener. count: chance of the 1st and the 2nd chest in a world battle.
  chest: { count: [0.45, 0.15], skills: ['lockpicking', 'tech'], dc: [10, 0.5], trap: { chance: 0.2, dice: '1d6', dmgType: 'fire' }, loot: 1 },
  // §6.2 retreat through exit tiles 'D' on the heroes' side (an action standing on it); whole party out: XP × xpMul of the
  // kills so far, no loot, the battle stays undone, +days. Boss arenas: exits open from boss phase `bossPhase`.
  retreat: { xpMul: 0.25, days: 1, bossPhase: 2, exits: 2 },
};

// §5 pace of enemy turns (battle.js)
export const PACE = { aiStep: 0.30, turnGap: 0.15, moveStep: 0.08, walk: 12, fastMul: 2, skipMul: 30, storageKey: 'dnd.fastEnemies' };

// metric-combat.md: stage of the move to metres (0 — classic cells; 1 — positions / movement / path in metres, ranges,
// LOS and AI still by the nearest cell; 2 — ranges / areas / LOS / cover / opportunity attacks / AI positions in metres,
// rules/metric-geo.js). The settings toggle «Бой: по метрам / по клеткам» picks 0 for one player.
export const RULES = { metric: 4 };
// metric-combat.md stage 4 (b.metric >= 4, rules/ai.js + metric-geo.js exactOn): cones / lines hit and spill by their
// exact form (polygons), and the AI plans by metric geometry. AI weights: candidate points behind the nearest
// `coverItems` cover polygons on the side away from each threat; per ranged foe in reach of the point — full / half
// cover +coverFull / +coverHalf, exposed -exposed; hit modifiers of the point (height, flank) x hitStep per +1 hit;
// below retreatHp of max HP (not bosses / berserks) cover counts x retreatCover and every cell from the nearest foe
// +retreatDist (up to retreatFar cells); cone / line aim: aimDirs directions + toward each foe +-aimSpread rad;
// surfaces crossed by the walk cost pathHarm x harm, the walk goes round harm >= avoidMin; smashing a bridge with foes
// on it: +bridgeFoe per foe, bridgeAlly per own unit; a push that drops the target: +pushFall per level.
export const AI_METRIC = { coverItems: 24, coverFull: 1.3, coverHalf: 0.9, exposed: 0.4, hitStep: 0.08, retreatHp: 0.3, retreatCover: 2,
  retreatDist: 0.6, retreatFar: 6, aimDirs: 16, aimSpread: 0.2, pathHarm: 0.7, avoidMin: 3, bridgeFoe: 6, bridgeAlly: -10, pushFall: 4 };
// metric-combat.md stage 3 (b.metric >= 3, rules/geometry.js): cover / walls are rectangles and polygons in metres
// (props by their real footprint `propSize` [along x, along y] m, else the cells minus `inset` per side; barrel tiles —
// propSize.barrel), surfaces are circles: a one-cell pool `pool` m, a spill of size N — the area circle (areaRadiusM),
// a barrel `barrelR` m, a prop's debris — its footprint half-diagonal x `debrisK`. Bridges (`=` over water / a drop):
// destructible objects (hp = bridge.hp base + perL x L), the deck drops `deck` m above what is under it; falling
// damage — fallDie per `fallPer` m of the drop (>= 1 die), never lethal (the unit keeps >= 1 hp).
export const GEO = {
  inset: 0.1, pool: 0.8, barrelR: 2.25, debrisK: 0.9,
  propSize: {
    barrel: [0.8, 0.8], 'barrel-toxic': [0.8, 0.8], crate: [1.1, 1.1], 'crate-stack': [1.2, 1.2], sandbags: [1.4, 0.8],
    'concrete-block': [1.3, 1.0], tower: [1.2, 1.2], transformer: [1.3, 1.2], campfire: [0.9, 0.9], 'monument-stump': [1.0, 1.0],
    kiosk: [1.3, 1.3], buoy: [0.8, 0.8], bollard: [0.5, 0.5], server: [0.9, 0.9], 'glitch-cube': [1.1, 1.1], 'tire-pile': [1.1, 1.1],
    'dead-tree': [0.5, 0.5], lamp: [0.3, 0.3], bench: [1.3, 0.5], slab: [1.4, 0.6], generator: [1.2, 0.9], dumpster: [1.3, 0.9],
    'ice-block': [1.2, 1.2], antenna: [0.5, 0.5], 'hologram-pillar': [0.7, 0.7], 'data-pylon': [0.9, 0.9], 'pallet-stack': [1.2, 1.1],
  },
  bridge: { hp: [12, 2], armor: 8, deck: 1.5, fallPer: 1.5, fallDie: '1d6' },
};
// 1 cell = 1.5 m (speed 6 -> 9 m). Nav grid 0.5 m (3x3 per cell), unit circles r (boss — large), the rest of a budget
// under `burn` m is lost, footstep sound every `stepM` m, segments are traced every `sample` m, a click within `snap`
// nav cells of a wall snaps to the nearest free point.
export const METRIC = { cell: 1.5, nav: 0.5, r: { small: 0.3, normal: 0.4, large: 0.7 }, burn: 0.25, stepM: 0.8, sample: 0.1, snap: 2,
  // stage 2: range N cells = N x cell m edge to edge (melee 1 -> 1.5 m); circle R cells -> R x cell x areaK m; cone
  // coneDeg wide; line lineW m wide; zone of control zoc m edge to edge; half cover counts within coverNear m of the
  // target on the line of fire or hugged (edge within hug m, within hugDeg of the attack direction); LOS rays from the centre and +-rayK x r sideways; AI candidate points: coverGap m from a cover edge,
  // ring directions around targets.
  areaK: 1.1, coneDeg: 90, lineW: 1, zoc: 1.5, coverNear: 1.5, hug: 0.4, hugDeg: 50, rayK: 0.9, coverGap: 0.8, ringDirs: 12 };

// §7 arenas by biome: ranges [min, max] of objects; elev — hills (3×3 h1) / platforms (2×2 h2 + h1 ring)
export const BIOMES = {
  wasteland: { crate: [5, 7], concrete: [1, 2], barrel: [0, 1], hills: [0, 1], puddles: [0, 1] },
  village: { crate: [4, 6], wall: [2, 3], machine: [1, 2], barrel: [1, 2], hills: [0, 1], puddles: [0, 2] },
  agro: { crate: [3, 5], barrel: [2, 3], generator: [0, 1], hills: [1, 2], fire: [4, 8], gas: [0, 1] },
  cyber: { concrete: [3, 4], machine: [3, 4], generator: [1, 2], platforms: [1, 2] },
  port: { crate: [4, 6], barrel: [2, 3], hills: [1, 1], puddles: [2, 3] },
  mutant: { concrete: [2, 3], crate: [2, 3], hills: [0, 1], acid: [1, 2] },
  // region id -> biome; hazard fallback when a region is unknown
  regionBiome: {
    neutralVillages: 'village', tinBrotherhood: 'wasteland', mutantsBeast: 'mutant', scavengers: 'wasteland', tekhonki: 'cyber',
    mechanids: 'cyber', pirates: 'port', agrozone: 'agro', mutantsPlant: 'mutant', cult: 'cyber', renegades: 'wasteland',
    aiParty: 'cyber', warprom: 'wasteland', cringegons: 'village', wilds: 'mutant', harmony: 'cyber',
  },
  hazardBiome: { fire: 'agro', proxyStorm: 'cyber', cringe: 'village' },
};

/** Biome of a battle place: explicit > region > faction > hazard > wasteland. */
export function biomeOf({ biome, region, faction, hazard } = {}) {
  if (biome && BIOMES[biome]) return biome;
  return BIOMES.regionBiome[region] || BIOMES.regionBiome[faction] || BIOMES.hazardBiome[hazard] || 'wasteland';
}

// battlefields.md §1–§4: tile biomes (assets/tilesets.js), templates (data/maps/fields/layouts.js), weather / time of day.
export const BATTLEFIELD = {
  templateChance: 0.65, // world battles without a fixed map: a template, else the procedural arena (both painted by the biome)
  mirrorChance: 0.5,
  plainCover: 0.35, // a c / C slot stays a plain half / full tile (no prop)
  dropCover: 0.08, // a c slot is cleared (variety)
  decal: 0.06, // share of floor cells with a decal (variants 2–3)
  mainWeight: 0.7, // §3: the main biome of a region, the rest share the variants
  // region -> [main, ...variants]
  regions: {
    neutralVillages: ['ruins-city', 'swamp', 'snow'], tinBrotherhood: ['wasteland', 'factory'], scavengers: ['wasteland', 'ruins-city'],
    renegades: ['wasteland', 'ruins-city'], warprom: ['factory', 'wasteland', 'bunker-interior'], pirates: ['port', 'swamp'],
    mutantsBeast: ['mutant-forest', 'swamp'], mutantsPlant: ['mutant-forest', 'swamp'], agrozone: ['mutant-forest', 'factory', 'wasteland'],
    wilds: ['snow', 'mutant-forest', 'bunker-interior'], tekhonki: ['cyberspace', 'bunker-interior'], mechanids: ['bunker-interior', 'cyberspace', 'factory'],
    aiParty: ['bunker-interior', 'ruins-city'], cult: ['cyberspace', 'bunker-interior'], cringegons: ['ruins-city', 'cyberspace'], harmony: ['bunker-interior', 'cyberspace'],
  },
  // old arena biomes (BIOMES) -> tile biome
  legacy: { wasteland: 'wasteland', village: 'ruins-city', agro: 'mutant-forest', cyber: 'cyberspace', port: 'port', mutant: 'mutant-forest' },
  hazard: { fire: 'mutant-forest', proxyStorm: 'cyberspace', cringe: 'ruins-city' },
  // template by place: location kind / tile biome -> candidates (else any)
  byKind: { town: ['crossroads', 'street', 'yard'], hub: ['crossroads', 'street', 'yard'], camp: ['camp', 'barricade'], dungeon: ['workshop', 'yard'], sea: ['bridge'] },
  byBiome: { factory: ['workshop'], port: ['bridge', 'street'], 'ruins-city': ['street', 'crossroads', 'yard'], swamp: ['bridge', 'camp'] },
  ambush: ['camp', 'yard'],
  // pools '~' not connected to the edge: surface by biome (water — a puddle tile 'w')
  liquid: { factory: 'oil', 'mutant-forest': 'acid' },
  vehicles: ['lada', 'moskvich', 'bus', 'kamaz', 'container', 'container-red', 'wagon'],
  // props never used for c / C slots (special slots or not cover-like)
  slotSkip: ['barrel', 'barrel-toxic', 'campfire', 'bridge', 'trench', 'tent', 'fence', 'tower', 'antenna', 'lamp', 'dead-tree',
    'lada', 'moskvich', 'bus', 'kamaz', 'container', 'container-red', 'wagon', 'garages', 'heatpipe', 'rowboat'],
};

// §4 weather and time of day: vis — sight range in cells (0 = unlimited; the smaller of weather / time wins);
// light — radius of light around own units / fires / lamps at night; overlay — palette key + alpha (art: STYLE.md).
export const WEATHER = {
  clearChance: 0.55,
  tod: {
    day: { vis: 0 },
    dusk: { vis: 0, overlay: ['1', 0.22] },
    night: { vis: 6, light: 3, overlay: ['0', 0.42] }, // QA v48: 0.55 read too dark in runs (visual only)
  },
  weather: {
    clear: { vis: 0 },
    fog: { vis: 5, overlay: ['4', 0.3], drift: ['5', 0.12] },
    rain: { vis: 8, overlay: ['1', 0.18], puddles: [2, 4] },
    blizzard: { vis: 5, overlay: ['5', 0.25] },
    storm: { vis: 7, overlay: ['0', 0.3], flash: [4, 7], dark: true },
  },
  // time of day by game day: index (day + seed) % length
  cycle: ['day', 'day', 'dusk', 'night'],
  // allowed per tile biome: [times], [weathers besides clear]
  allowed: {
    wasteland: [['day', 'dusk', 'night'], ['fog', 'rain']],
    swamp: [['dusk', 'night'], ['fog', 'rain']],
    snow: [['day', 'dusk', 'night'], ['blizzard', 'fog']],
    'ruins-city': [['day', 'dusk', 'night'], ['fog', 'rain']],
    'bunker-interior': [['day'], ['storm']],
    factory: [['day', 'night'], ['rain']],
    port: [['day', 'dusk', 'night'], ['fog', 'rain']],
    'mutant-forest': [['day', 'dusk', 'night'], ['fog', 'rain']],
    cyberspace: [['day', 'night'], ['storm']],
  },
};
