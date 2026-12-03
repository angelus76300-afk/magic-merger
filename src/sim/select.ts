import { artifactAt, creatureAt, inspect, inspectArtifact, type Inspection } from "./inspect";
import { isArtifact, type Artifact } from "./artifacts";
import { BUILTIN, C, F, G, isBuilding } from "./materials";
import { JOB_BY_ID, housesOf, settlementNear, tierOf } from "./buildings";
import { HEART, STYLE_BITS, TREE_STYLES } from "./ecology";
import { PLANTS } from "./goals";
import { villageOf } from "./kin";
import { SITE, STAGE_NAMES, kindName, stageOf } from "./sites";
import { stoneAt, stoneLine, type Stone } from "./troubles";
import { wonderInfo, type Wonder } from "./wonders";
import { dayOf } from "./daylight";
import type { Landmark } from "./social";
import type { Prop } from "./props";
import type { Creature, CreatureKind } from "./creatures";
import type { World } from "./world";

// Look closer: select anything (5.0). With no spell in hand, a tap selects whatever is there: a
// creature or a villager (its card of 3.6, unchanged), a building, a wonder, a landmark, an
// artifact or an object, a tree or a plant, water or a road. One card for all of them: what it is,
// what it does now, what it wants or holds, what the island knows of its history, and where it is,
// for the ring that marks it and the camera that goes to it. Plain data, so npm test reads it and
// the World frame only draws it. Every line says only what the simulation does: the words for a
// building come from what buildings.ts says it does, the plants' eaters from goals.ts.

export type ThingKind = "creature" | "villager" | "building" | "wonder" | "landmark" | "artifact" | "object" | "plant" | "water" | "road" | "stone";

export type Thing =
  | { kind: "creature" | "villager"; c: Creature }
  | { kind: "artifact"; a: Artifact }
  | { kind: "wonder"; w: Wonder }
  | { kind: "stone"; s: Stone }
  | { kind: "landmark"; l: Landmark }
  // An item's look (props.ts) with no landmark or artifact under it, or a rock, a log, ore.
  | { kind: "object"; i: number; prop?: Prop }
  | { kind: "building" | "plant" | "water" | "road"; i: number };

export interface Card extends Inspection {
  kind: ThingKind;
  // The word on the card's tab: what sort of thing it is.
  tag: string;
  // Where it is and how big, in cells: the ring under it and the camera's goal.
  x: number;
  y: number;
  r: number;
  // Something that walks: the camera follows it. The rest stand still: the camera goes there.
  moves: boolean;
}

export interface CardContext {
  kindOf: (c: Creature) => CreatureKind;
  maxHp: (c: Creature) => number;
  // An item's name by its key, from the player's own list (the hot bar), when the frame knows it.
  itemName?: (key: string) => string | undefined;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const PLANT_COVERS = new Set<number>([C.TREE, C.BUSH, C.CROP, C.FLOWER, C.REEDS, C.FERN, C.BERRIES, C.FUNGI, C.CACTUS, C.STUMP]);
const OBJECT_COVERS = new Set<number>([C.BOULDER, C.LOG, C.SCREE, C.PEBBLES, C.STONE, C.CRYSTALS, C.PETRIFIED, C.ORE, C.HOARD, C.CAIRN, C.POWDER]);
// What a village raises as it grows (ecology.ts), beside its houses and buildings with a job.
const VILLAGE_COVERS = new Set<number>([C.WELL, C.WINDMILL, C.SHRINE, C.DOCK, C.FENCE, C.SITE, C.RUBBLE]);

function coverKind(c: number): "building" | "plant" | "object" | null {
  if (isBuilding(c) || VILLAGE_COVERS.has(c)) return "building";
  if (PLANT_COVERS.has(c)) return "plant";
  if (OBJECT_COVERS.has(c)) return "object";
  // A spell's own cover (materials after the built-in ones): an object it left.
  if (c >= BUILTIN.cover.length) return "object";
  return null;
}

function cellOf(world: World, x: number, y: number): number {
  const cx = Math.max(0, Math.min(world.w - 1, Math.round(x)));
  const cy = Math.max(0, Math.min(world.h - 1, Math.round(y)));
  return cy * world.w + cx;
}

// What a tap at (x, y), in cells, selects, or null for bare ground. Things that stand on the land
// come first (a stone, a creature, an artifact, a wonder, a landmark, an item's look), then what
// covers the tapped cell, or the cells right beside it (a tap on a tree's crown lands on the ground
// behind it), then a road under the finger, then water.
export function thingAt(world: World, x: number, y: number): Thing | null {
  const s = stoneAt(world, x, y);
  if (s) return { kind: "stone", s };
  const c = creatureAt(world, x, y);
  if (c) return { kind: c.kind === "villager" ? "villager" : "creature", c };
  const a = artifactAt(world, x, y);
  if (a) return { kind: "artifact", a };
  const w = world.wonders.find((o) => Math.hypot(o.x - x, o.y - y) <= Math.max(3, o.r * 0.8));
  if (w) return { kind: "wonder", w };
  const l = nearest(
    world.landmarks.filter((o) => !isArtifact(o)),
    x,
    y,
    2,
  );
  if (l) return { kind: "landmark", l };
  const i = cellOf(world, x, y);
  const prop = nearest(
    world.props.filter((p) => p.heldBy == null),
    x,
    y,
    1.8,
  );
  if (prop) return { kind: "object", i, prop };
  const here = coverKind(world.cover[i]);
  if (here && world.cover[i] !== C.BRIDGE && world.cover[i] !== C.WONDER) return { kind: here, i };
  if (world.cover[i] === C.BRIDGE || world.ground[i] === G.ROAD || world.ground[i] === G.PATH) return { kind: "road", i };
  // The cells beside it: a building before an object before a plant.
  let best: { kind: "building" | "plant" | "object"; i: number; d: number } | null = null;
  const rank = { building: 0, object: 1, plant: 2 };
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const nx = Math.round(x) + dx;
      const ny = Math.round(y) + dy;
      if ((!dx && !dy) || !world.inside(nx, ny)) continue;
      const j = ny * world.w + nx;
      const k = coverKind(world.cover[j]);
      if (!k || world.cover[j] === C.BRIDGE || world.cover[j] === C.WONDER) continue;
      const d = rank[k] * 10 + Math.hypot(nx - x, ny - y);
      if (!best || d < best.d) best = { kind: k, i: j, d };
    }
  if (best) return { kind: best.kind, i: best.i };
  if (world.fluid[i] !== F.NONE && world.depth[i] > 0.05) return { kind: "water", i };
  return null;
}

function nearest<T extends { x: number; y: number }>(list: T[], x: number, y: number, reach: number): T | null {
  let best: T | null = null;
  let bestD = reach;
  for (const o of list) {
    const d = Math.hypot(o.x - x, o.y - y);
    if (d < bestD) {
      bestD = d;
      best = o;
    }
  }
  return best;
}

// Whether a thing selected a moment ago is still there: the card closes once it is gone.
export function stillThere(world: World, t: Thing): boolean {
  switch (t.kind) {
    case "creature":
    case "villager":
      return world.creatures.includes(t.c);
    case "artifact":
      return world.landmarks.includes(t.a);
    case "landmark":
      return world.landmarks.includes(t.l);
    case "wonder":
      return world.wonders.includes(t.w);
    case "stone":
      return world.stones.includes(t.s);
    case "object":
      return t.prop ? world.props.includes(t.prop) : coverKind(world.cover[t.i]) === "object";
    case "road":
      return world.cover[t.i] === C.BRIDGE || world.ground[t.i] === G.ROAD || world.ground[t.i] === G.PATH;
    case "water":
      return world.fluid[t.i] !== F.NONE && world.depth[t.i] > 0.05;
    default:
      // A building burnt to rubble or a tree felled to a stump is still the same place: the card says what it is now.
      return coverKind(world.cover[t.i]) !== null;
  }
}

// A stable name for what is selected, for the checks and to know a second tap on the same thing.
export function thingKey(t: Thing): string {
  switch (t.kind) {
    case "creature":
    case "villager":
      return `c${t.c.id}`;
    case "artifact":
      return `a${t.a.art.id}`;
    case "landmark":
      return `l${t.l.x},${t.l.y}`;
    case "wonder":
      return `w${t.w.x},${t.w.y}`;
    case "stone":
      return `s${t.s.x},${t.s.y}`;
    case "object":
      return t.prop ? `p${t.prop.key}` : `o${t.i}`;
    default:
      return `${t.kind[0]}${t.i}`;
  }
}

const TAGS: Record<ThingKind, string> = {
  creature: "Creature",
  villager: "Villager",
  building: "Building",
  wonder: "Wonder",
  landmark: "Landmark",
  artifact: "Artifact",
  object: "Object",
  plant: "Plant",
  water: "Water",
  road: "Road",
  stone: "Stone",
};

// The card for a selected thing.
export function cardOf(world: World, t: Thing, ctx: CardContext): Card {
  const base = { kind: t.kind, tag: TAGS[t.kind], moves: false } as const;
  switch (t.kind) {
    case "creature":
    case "villager": {
      const info = inspect(world, t.c, ctx.kindOf, ctx.maxHp);
      return { ...info, ...base, moves: !t.c.dead, x: t.c.x, y: t.c.y, r: Math.max(0.9, t.c.size * 1.1) };
    }
    case "artifact": {
      const info = inspectArtifact(world, t.a);
      const rows = [...info.rows];
      const by = ctx.itemName?.(t.a.art.key);
      rows.push(["Placed", `${by ? `by ${by}, ` : ""}day ${dayOf(t.a.art.placed) + 1}`]);
      return { ...info, rows, ...base, x: t.a.x, y: t.a.y, r: 1.4 };
    }
    case "wonder": {
      const info = wonderInfo(t.w);
      const rows: [string, string][] = [
        ["Rarity", info.rarity],
        ["Does", info.does],
      ];
      if (info.by) rows.push(["Found by", info.by]);
      return { ...base, id: 0, title: cap(info.name), subtitle: info.label, bars: [], rows, dead: false, x: t.w.x, y: t.w.y, r: Math.max(3, t.w.r * 0.6) };
    }
    case "stone":
      return {
        ...base,
        id: 0,
        title: `The stone of ${t.s.village}`,
        subtitle: "raised by its people",
        bars: [],
        rows: [["Says", stoneLine(t.s)]],
        dead: false,
        x: t.s.x + 0.5,
        y: t.s.y + 0.5,
        r: 1.2,
      };
    case "landmark":
      return landmarkCard(world, t.l, ctx);
    case "object":
      return t.prop ? propCard(t.prop, ctx) : objectCard(world, t.i);
    case "building":
      return buildingCard(world, t.i);
    case "plant":
      return plantCard(world, t.i);
    case "water":
      return waterCard(world, t.i, ctx);
    case "road":
      return roadCard(world, t.i);
  }
}

const at = (world: World, i: number) => ({ x: i % world.w, y: Math.floor(i / world.w) });

function nowWords(world: World, i: number): string | null {
  if (world.fire[i] > 0.05) return "on fire";
  if (world.depth[i] > 0.3 && world.fluid[i] === F.WATER && world.cover[i] !== C.DOCK && world.cover[i] !== C.REEDS) return "under water";
  return null;
}

function landmarkCard(world: World, l: Landmark, ctx: CardContext): Card {
  const rows: [string, string][] = [];
  if (l.aura) rows.push(["Does", `${l.aura} around it, ${Math.round(l.radius)} cells out`]);
  if (l.lures.length) rows.push(["Draws", l.lures.join(", ")]);
  if (l.scares.length) rows.push(["Scares off", l.scares.join(", ")]);
  if (l.taken) rows.push(["Wants", "to be taken: whoever reaches it carries it off"]);
  const prop = nearest(world.props, l.x, l.y, 2);
  const by = prop ? ctx.itemName?.(prop.key) : undefined;
  if (by) rows.push(["Placed", `by ${by}`]);
  return {
    kind: "landmark",
    tag: TAGS.landmark,
    moves: false,
    id: 0,
    title: cap(l.name),
    subtitle: "placed by a spell",
    bars: [],
    rows,
    dead: false,
    x: l.x,
    y: l.y,
    r: 1.4,
  };
}

function propCard(p: Prop, ctx: CardContext): Card {
  const by = ctx.itemName?.(p.key);
  const rows: [string, string][] = [["Is", "how an item looks on the island; it does nothing by itself"]];
  if (by && by.toLowerCase() !== p.name.toLowerCase()) rows.push(["Placed", `by ${by}`]);
  return {
    kind: "object",
    tag: TAGS.object,
    moves: false,
    id: 0,
    title: cap(p.name),
    subtitle: "placed by an item",
    bars: [],
    rows,
    dead: false,
    x: p.x,
    y: p.y,
    r: 1.4,
  };
}

// Who eats a plant or a crystal, from the eaters' own lists (goals.ts PLANTS).
function eatersOf(cover: number): string[] {
  return Object.entries(PLANTS)
    .filter(([, list]) => list.includes(cover))
    .map(([k]) => k);
}

const OBJECT_WORDS: Partial<Record<number, string>> = {
  [C.HOARD]: "a dragon's gold: a villager who steals it takes it home, and the dragon wakes",
  [C.ORE]: "a miner standing by it takes it home as gold",
  [C.CAIRN]: "stones an explorer stacked",
  [C.POWDER]: "black powder: it catches fire at once",
};

function objectCard(world: World, i: number): Card {
  const c = world.cover[i];
  const m = world.materials.get("cover", c);
  const spell = c >= BUILTIN.cover.length;
  const rows: [string, string][] = [];
  const does = OBJECT_WORDS[c];
  if (does) rows.push(["Does", does]);
  const traits: string[] = [];
  if (m.solid) traits.push("nothing walks through it");
  if (m.glow) traits.push("it glows in the dark");
  if (m.flammable >= 0.5) traits.push("it burns");
  if (traits.length) rows.push(["Is", traits.join("; ")]);
  const eaters = eatersOf(c);
  if (eaters.length) rows.push(["Eaten by", eaters.join(", ")]);
  const now = nowWords(world, i);
  if (now) rows.push(["Now", now]);
  const p = at(world, i);
  return {
    kind: "object",
    tag: TAGS.object,
    moves: false,
    id: 0,
    title: cap(m.name),
    subtitle: spell ? "left by a spell" : "part of the island",
    bars: [],
    rows,
    dead: false,
    x: p.x,
    y: p.y,
    r: 0.9,
  };
}

// What each building with a job does (buildings.ts, the list at its top).
const JOB_WORDS: Record<number, string> = {
  [C.SMITHY]: "villagers arm themselves here: they hit harder in a fight",
  [C.GRANARY]: "keeps food for hard times, and gives it back when the stores run out",
  [C.BAKERY]: "a harvest brought home feeds half as many again",
  [C.BARN]: "its oxen sow the bare fields",
  [C.TAVERN]: "villagers gather here at dusk before going home",
  [C.MARKET]: "a trade day one day in two: gold, and food shared",
  [C.CHAPEL]: "heals the village and keeps the risen dead away",
  [C.WATCHTOWER]: "spots monsters from far: the village takes cover and the guards go",
  [C.LUMBERYARD]: "woodcutters keep more wood and replant the forest edge",
  [C.FISHERHUT]: "fishers catch more, and bring more of it home",
};

// The two by two block a building cell belongs to: the one whose four cells are all of its cover.
function blockOf(world: World, i: number): number[] {
  const c = world.cover[i];
  const { x, y } = at(world, i);
  for (const [ox, oy] of [
    [0, 0],
    [-1, 0],
    [0, -1],
    [-1, -1],
  ]) {
    const bx = x + ox;
    const by = y + oy;
    if (bx < 0 || by < 0 || bx + 1 >= world.w || by + 1 >= world.h) continue;
    const j = by * world.w + bx;
    const cells = [j, j + 1, j + world.w, j + world.w + 1];
    if (cells.every((k) => world.cover[k] === c)) return cells;
  }
  return [i];
}

function buildingCard(world: World, i: number): Card {
  const c = world.cover[i];
  const cells = c === C.FENCE || c === C.DOCK ? [i] : blockOf(world, i);
  const cx = cells.reduce((s, k) => s + (k % world.w), 0) / cells.length;
  const cy = cells.reduce((s, k) => s + Math.floor(k / world.w), 0) / cells.length;
  const name = c === C.SITE ? "building site" : c === C.RUBBLE ? "ruin" : (JOB_BY_ID.get(c)?.name ?? world.materials.get("cover", c).name);
  const rows: [string, string][] = [];
  const bars: Inspection["bars"] = [];
  const s = settlementNear(world, cx, cy);
  const v = villageOf(world, cx, cy);
  const town = s?.name ? `${s.name}, a ${tierOf(housesOf(world, s))}` : null;
  let subtitle = s?.name ? `in ${s.name}` : "";
  const does = JOB_WORDS[c];
  if (does) rows.push(["Does", does]);
  if (c === C.HOUSE) {
    rows.push(["Is", "a family's home"]);
    // Who lives here: villagers whose house is one of its cells (homes.ts houseOf keeps it).
    const people = world.creatures.filter((o) => !o.dead && o.kind === "villager" && cells.includes(o.data.house as number));
    const inside = people.filter((o) => o.data.indoors !== undefined).length;
    if (people.length) rows.push(["Lives here", `${people.length} ${people.length === 1 ? "villager" : "villagers"}${inside ? `, ${inside} inside now` : ""}`]);
    else rows.push(["Lives here", "nobody yet"]);
  }
  if (c === C.GRANARY && s) rows.push(["Holds", `food ${Math.floor(s.store ?? 0)}`]);
  if (c === C.WELL) rows.push(["Is", "the village's well: a villager with no dry home sleeps by it"]);
  if (c === C.RUBBLE) {
    subtitle = s?.name ? `a ruin in ${s.name}` : "a ruin";
    rows.push(["Is", "what fire or a blast left of a building"]);
    rows.push(["Wants", "builders: they put it back up as it was"]);
  }
  if (c === C.SITE) {
    const site = world.sites.find((o) => [o.i, o.i + 1, o.i + world.w, o.i + world.w + 1].includes(i));
    if (site) {
      const st = stageOf(site);
      rows.push(["Going up", `a ${kindName(site.kind)}, ${STAGE_NAMES[st]} (${st + 1} of ${SITE.stages.length})`]);
      rows.push(["Wants", `builders' work; ${site.logs} ${site.logs === 1 ? "log" : "logs"} of wood paid`]);
      rows.push(["Staked", `day ${dayOf(site.since) + 1}`]);
      bars.push({ label: "Built", value: Math.min(1, (st + 1) / SITE.stages.length) });
    }
  }
  if (v && (c === C.HOUSE || isBuilding(c)))
    rows.push(["Village stores", `food ${Math.floor(v.food)}, wood ${Math.floor(v.wood)}, gold ${Math.floor(v.gold)}`]);
  if (town) rows.push(["Village", town]);
  const now = nowWords(world, i);
  if (now) rows.push(["Now", now]);
  const hp = world.materials.get("cover", c).fuel;
  if (isBuilding(c) && hp > 0) bars.unshift({ label: "Standing", value: Math.max(0, Math.min(1, world.coverHp[i] / hp)) });
  return {
    kind: "building",
    tag: TAGS.building,
    moves: false,
    id: 0,
    title: cap(name),
    subtitle,
    bars,
    rows,
    dead: false,
    x: cx,
    y: cy,
    r: cells.length > 1 ? 1.6 : 0.9,
  };
}

const PLANT_WORDS: Partial<Record<number, string>> = {
  [C.TREE]: "seeds the ground round it where the forest is thin; woodcutters fell it for the builders",
  [C.STUMP]: "a felled tree: it grows back, slowly",
  [C.CROP]: "a village's harvest, growing on its fields",
  [C.BERRIES]: "food: villagers pick them",
  [C.REEDS]: "grows along wet banks",
  [C.FERN]: "grows in damp woods",
  [C.FUNGI]: "grows in damp shade",
  [C.BUSH]: "inside a forest it grows into a young tree",
};

function plantCard(world: World, i: number): Card {
  const c = world.cover[i];
  const m = world.materials.get("cover", c);
  let title = cap(m.name);
  let subtitle = "";
  const rows: [string, string][] = [];
  if (c === C.TREE && world.flora) {
    const style = TREE_STYLES[world.flora[i] & STYLE_BITS];
    if (style) title = style === "dead" ? "Dead tree" : `${cap(style)} tree`;
    if (world.flora[i] & HEART) subtitle = "an old tree, from the heart of the forest";
  }
  const does = PLANT_WORDS[c];
  if (does) rows.push(["Does", does]);
  const eaters = eatersOf(c);
  if (eaters.length) rows.push(["Eaten by", eaters.join(", ")]);
  if (world.planted && world.planted[i]) {
    rows.push(["Planted", "by your magic: it never wilts for standing in the wrong place"]);
    if (!subtitle) subtitle = "planted by your magic";
  }
  const now = nowWords(world, i);
  if (now) rows.push(["Now", now]);
  if (!subtitle) subtitle = "part of the island";
  const p = at(world, i);
  return {
    kind: "plant",
    tag: c === C.TREE || c === C.STUMP ? "Tree" : TAGS.plant,
    moves: false,
    id: 0,
    title,
    subtitle,
    bars: [],
    rows,
    dead: false,
    x: p.x,
    y: p.y,
    r: c === C.TREE ? 1.1 : 0.8,
  };
}

function waterCard(world: World, i: number, ctx: CardContext): Card {
  const f = world.fluid[i];
  const m = world.materials.get("fluid", f);
  const rows: [string, string][] = [];
  const p = at(world, i);
  const sea = f === F.WATER && world.height[i] + world.depth[i] <= world.seaLevel + 0.4;
  const subtitle = f >= BUILTIN.fluid.length ? "brought by a spell" : sea ? "the sea" : f === F.WATER ? "fresh water" : "part of the island";
  if (f === F.ICE) rows.push(["Is", "frozen water: it can be walked on"]);
  else rows.push(["Depth", world.depth[i] <= 0.3 ? "shallow" : world.depth[i] <= 1 ? "people wade through it, slowly" : "too deep to wade"]);
  if (m.hurts > 0) rows.push(["Does", "hurts any creature in it"]);
  else if (m.flammable >= 0.5) rows.push(["Does", "catches fire"]);
  if (m.heat !== null && m.heat > 100) rows.push(["Is", "burning hot"]);
  if (m.flow === 0) rows.push(["Flows", "no: it stays where it is"]);
  const fish = world.creatures.filter((c) => !c.dead && ctx.kindOf(c).aquatic && Math.hypot(c.x - p.x, c.y - p.y) < 10).length;
  if (fish) rows.push(["Holds", `${fish} ${fish === 1 ? "swimmer" : "swimmers"} nearby`]);
  return {
    kind: "water",
    tag: f === F.WATER || f === F.ICE ? TAGS.water : "Fluid",
    moves: false,
    id: 0,
    title: cap(m.name),
    subtitle,
    bars: [],
    rows,
    dead: false,
    x: p.x,
    y: p.y,
    r: 2,
  };
}

function roadCard(world: World, i: number): Card {
  const p = at(world, i);
  const rows: [string, string][] = [];
  const road = world.roads.find((r) => r.cells.includes(i));
  const bridge = world.cover[i] === C.BRIDGE;
  let title = bridge ? "Bridge" : world.ground[i] === G.PATH ? "Path" : "Road";
  let subtitle = "";
  if (road) {
    title = bridge ? "Bridge" : "Road";
    subtitle = `${road.a} to ${road.b}`;
    rows.push(["Goes", `from ${road.a} to ${road.b}`]);
    rows.push(["Laid", `by the villages, day ${dayOf(road.made) + 1}`]);
    if (bridge) rows.push(["Is", "planks over the water, walked whatever the depth"]);
    const laid = road.cells.filter((k) => world.ground[k] === G.ROAD || world.cover[k] === C.BRIDGE).length;
    if (laid < road.cells.length) rows.push(["Now", `being laid: ${laid} of ${road.cells.length} cells done`]);
  } else if (world.ground[i] === G.PATH) {
    subtitle = "worn by feet";
    rows.push(["Is", "a path villagers wore into the grass"]);
    rows.push(["Now", world.wear && world.wear[i] > 0 ? "walked lately" : "nobody walks it: grass grows back over it"]);
  } else rows.push(["Is", "a dirt road, trodden hard"]);
  return { kind: "road", tag: TAGS.road, moves: false, id: 0, title, subtitle, bars: [], rows, dead: false, x: p.x, y: p.y, r: 1.2 };
}
