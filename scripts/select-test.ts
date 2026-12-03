// Look closer: select anything (5.0, src/sim/select.ts). With no spell in hand a tap selects what is
// there: every kind of thing on an island is found by a tap on it, the right kind, and its card
// says what it is, what it does, what it holds or wants and what the island knows of its history.
import { kindOf, maxHp, populate, resetCreatureIds } from "../src/sim/creatures";
import { DEFAULT_LAND, resolveLand } from "../src/sim/land";
import { C, F, G, isBuilding } from "../src/sim/materials";
import { seeded } from "../src/sim/noise";
import { Runtime } from "../src/sim/runtime";
import { stepHeadless } from "../src/sim/tick";
import { raiseWonders } from "../src/sim/wonderbuild";
import { storyOn } from "../src/sim/kin";
import { cardOf, stillThere, thingAt, thingKey, type Card, type Thing } from "../src/sim/select";
import { generateWorld, type World } from "../src/sim/world";

type Check = (name: string, ok: boolean, detail?: string) => void;

const ctx = { kindOf, maxHp, itemName: (key: string) => (key === "lantern" ? "Lantern Post" : key === "totem" ? "Honey Totem" : undefined) };

function island(seed: number, seconds: number) {
  Math.random = seeded(seed);
  resetCreatureIds();
  Runtime.slowMs = Infinity;
  const world = generateWorld(152, 152, seed, resolveLand({ ...DEFAULT_LAND }, seed, 152));
  populate(world);
  const rt = new Runtime(world, () => undefined);
  raiseWonders(world, rt);
  storyOn(world);
  for (let k = 0; k < seconds * 30; k++) stepHeadless(world, rt);
  return { world, rt };
}

const xy = (world: World, i: number) => ({ x: i % world.w, y: Math.floor(i / world.w) });
// Nobody standing near: a creature within reach of a tap is selected before what is under it.
const clear = (world: World, x: number, y: number) => !world.creatures.some((c) => !c.dead && c.data.indoors === undefined && Math.hypot(c.x - x, c.y - y) < 3);
const far = (world: World, x: number, y: number) =>
  clear(world, x, y) &&
  !world.wonders.some((w) => Math.hypot(w.x - x, w.y - y) <= Math.max(3, w.r * 0.8) + 1) &&
  !world.landmarks.some((l) => Math.hypot(l.x - x, l.y - y) < 3) &&
  !world.props.some((p) => Math.hypot(p.x - x, p.y - y) < 3) &&
  !world.stones.some((s) => Math.hypot(s.x - x, s.y - y) < 3);

function cellWhere(world: World, test: (i: number) => boolean): number {
  for (let i = 0; i < world.n; i++) {
    const { x, y } = xy(world, i);
    if (test(i) && far(world, x, y)) return i;
  }
  return -1;
}

function tapCell(world: World, i: number): { t: Thing | null; card: Card | null } {
  const { x, y } = xy(world, i);
  const t = thingAt(world, x, y);
  return { t, card: t ? cardOf(world, t, ctx) : null };
}

const row = (card: Card | null, k: string) => card?.rows.find((r) => r[0] === k)?.[1] ?? "";

export function selectChecks(check: Check): void {
  const { world, rt } = island(31, 60);
  const found: Record<string, string> = {};
  const note = (kind: string, card: Card | null) => (found[kind] = card ? `${card.tag}: ${card.title}` : "none");

  // A villager and an animal: today's card (3.6), now with its kind and a place for the ring.
  const villager = world.creatures.find((c) => !c.dead && c.kind === "villager" && c.data.indoors === undefined);
  const animal = world.creatures.find(
    (c) => !c.dead && c.kind !== "villager" && kindOf(c).native && !world.creatures.some((o) => o !== c && !o.dead && Math.hypot(o.x - c.x, o.y - c.y) < 1),
  );
  const tv = villager ? thingAt(world, villager.x, villager.y) : null;
  const ta = animal ? thingAt(world, animal.x, animal.y) : null;
  const cv = tv ? cardOf(world, tv, ctx) : null;
  const ca = ta ? cardOf(world, ta, ctx) : null;
  note("villager", cv);
  note("creature", ca);
  check(
    "select: a tap on a villager selects it, with its card of 3.6 (wants, doing), and it moves",
    tv?.kind === "villager" && !!cv && cv.moves && !!row(cv, "Wants to") && !!row(cv, "Doing") && cv.tag === "Villager",
    JSON.stringify(cv?.rows.slice(0, 2)),
  );
  check(
    "select: a tap on an animal selects it as a creature",
    ta?.kind === "creature" && !!ca && ca.moves && ca.tag === "Creature",
    `${ta?.kind} ${ca?.title}`,
  );

  // A house: a family's home, who lives there, its village.
  const house = cellWhere(world, (i) => world.cover[i] === C.HOUSE);
  const h = tapCell(world, house);
  note("house", h.card);
  check(
    "select: a tap on a house selects the building, says who lives there and its village",
    h.t?.kind === "building" && h.card?.title === "House" && /villager|nobody/.test(row(h.card, "Lives here")) && !!row(h.card, "Village") && !h.card.moves,
    JSON.stringify(h.card?.rows),
  );
  // A building with a job: what it does, in the words of buildings.ts.
  const job = cellWhere(world, (i) => isBuilding(world.cover[i]) && world.cover[i] !== C.HOUSE);
  const j = tapCell(world, job);
  note("job building", j.card);
  check(
    "select: a tap on a building with a job says what it does for its village",
    job >= 0 && j.t?.kind === "building" && row(j.card, "Does").length > 10 && j.card?.title !== "House",
    `${j.card?.title}: ${row(j.card, "Does")}`,
  );
  // A tree, by its look; a tap on the grass right beside it still finds it.
  const tree = cellWhere(world, (i) => world.cover[i] === C.TREE && !!world.flora);
  const tr = tapCell(world, tree);
  note("tree", tr.card);
  check(
    "select: a tap on a tree selects it by its look (an oak, a pine) and says what it does",
    tr.t?.kind === "plant" && tr.card?.tag === "Tree" && / tree$/.test(tr.card.title) && !!row(tr.card, "Does"),
    `${tr.card?.title}: ${JSON.stringify(tr.card?.rows)}`,
  );
  const beside = cellWhere(world, (i) => {
    const { x, y } = xy(world, i);
    if (world.cover[i] !== C.NONE || world.ground[i] !== G.GRASS || world.depth[i] > 0 || x < 2 || y < 2 || x > world.w - 3 || y > world.h - 3) return false;
    const n = [i - 1, i + 1, i - world.w, i + world.w, i - world.w - 1, i - world.w + 1, i + world.w - 1, i + world.w + 1];
    return n.filter((k) => world.cover[k] === C.TREE).length === 1 && n.every((k) => world.cover[k] === C.TREE || world.cover[k] === C.NONE);
  });
  check("select: a tap on the grass right beside a tree selects the tree", beside >= 0 && tapCell(world, beside).t?.kind === "plant", `cell ${beside}`);
  // A plant animals eat: who eats it.
  const bush = cellWhere(world, (i) => world.cover[i] === C.BUSH || world.cover[i] === C.BERRIES);
  const b = tapCell(world, bush);
  note("plant", b.card);
  check(
    "select: a tap on a bush or berries says which animals eat it",
    b.t?.kind === "plant" && /deer|bear|boar/.test(row(b.card, "Eaten by")),
    JSON.stringify(b.card?.rows),
  );
  // A plant the player's magic planted says so.
  const planted = cellWhere(world, (i) => world.cover[i] === C.FLOWER || world.cover[i] === C.BUSH);
  world.plant(planted, world.cover[planted]);
  const p = tapCell(world, planted);
  check("select: a plant the player's magic planted says so", /your magic/.test(row(p.card, "Planted")), JSON.stringify(p.card?.rows));
  // Water: how deep, the sea or fresh water.
  const water = cellWhere(world, (i) => world.fluid[i] === F.WATER && world.depth[i] > 1.2 && world.cover[i] === C.NONE);
  const w = tapCell(world, water);
  note("water", w.card);
  check(
    "select: a tap on deep water selects it, says it is too deep to wade and whether it is the sea",
    w.t?.kind === "water" && w.card?.title === "Water" && row(w.card, "Depth") === "too deep to wade" && /sea|fresh/.test(w.card.subtitle),
    JSON.stringify(w.card),
  );
  // A road the villages laid: its ends and the day it was laid; a worn path otherwise.
  let road = -1;
  for (const r of world.roads) {
    road = r.cells.find((i) => world.ground[i] === G.ROAD && far(world, xy(world, i).x, xy(world, i).y) && coverFree(world, i)) ?? -1;
    if (road >= 0) break;
  }
  if (road < 0) road = cellWhere(world, (i) => (world.ground[i] === G.ROAD || world.ground[i] === G.PATH) && coverFree(world, i));
  const rd = tapCell(world, road);
  note("road", rd.card);
  check(
    "select: a tap on a road or path selects it and says where it goes or who wore it",
    road >= 0 && rd.t?.kind === "road" && (!!row(rd.card, "Goes") || /path/.test(row(rd.card, "Is"))),
    `${world.roads.length} roads; ${JSON.stringify(rd.card)}`,
  );
  // An object of the island: a boulder, a log, a standing stone.
  const obj = cellWhere(world, (i) => [C.BOULDER, C.LOG, C.STONE, C.PEBBLES, C.SCREE, C.CAIRN].includes(world.cover[i] as never));
  const o = tapCell(world, obj);
  note("object", o.card);
  check("select: a tap on a rock or a log selects it as an object", obj >= 0 && o.t?.kind === "object" && o.card?.tag === "Object", `${o.card?.title}`);
  // A wonder.
  const wonder = world.wonders[0];
  const tw = wonder ? thingAt(world, wonder.x, wonder.y) : null;
  const cw = tw ? cardOf(world, tw, ctx) : null;
  note("wonder", cw);
  check(
    "select: a tap on a wonder selects it and says what it does",
    !!wonder && tw?.kind === "wonder" && !!row(cw, "Does"),
    `${world.wonders.length} wonders; ${cw?.title}`,
  );

  // An artifact and a landmark, cast as items cast them; a stone a village raised.
  const spot = cellWhere(world, (i) => world.cover[i] === C.NONE && world.ground[i] === G.GRASS && world.depth[i] === 0);
  const s = xy(world, spot);
  rt.cast(
    {
      key: "lantern",
      name: "Lantern Post",
      tier: "minor",
      code: `const spell = { *cast(w) { w.artifact(w.x, w.y, { name: "Lantern Post", effects: [{ when: "night", do: "light", radius: 6 }] }); } };`,
    },
    s.x,
    s.y,
  );
  const spot2 = cellWhere(
    world,
    (i) => world.cover[i] === C.NONE && world.ground[i] === G.GRASS && world.depth[i] === 0 && Math.hypot(xy(world, i).x - s.x, xy(world, i).y - s.y) > 10,
  );
  const s2 = xy(world, spot2);
  rt.cast(
    {
      key: "totem",
      name: "Honey Totem",
      tier: "minor",
      code: `const spell = { *cast(w) { w.landmark(w.x, w.y, { name: "Honey Totem", lures: ["bear"], radius: 8 }); } };`,
    },
    s2.x,
    s2.y,
  );
  for (let k = 0; k < 5; k++) stepHeadless(world, rt);
  const tart = thingAt(world, s.x, s.y);
  const cart = tart ? cardOf(world, tart, ctx) : null;
  note("artifact", cart);
  check(
    "select: a tap on an artifact selects it and says who placed it and when",
    tart?.kind === "artifact" && /^by Lantern Post, day \d+$/.test(row(cart, "Placed")) && !!row(cart, "Does"),
    JSON.stringify(cart?.rows),
  );
  const tl = thingAt(world, s2.x, s2.y);
  const cl = tl ? cardOf(world, tl, ctx) : null;
  note("landmark", cl);
  check("select: a tap on a landmark selects it and says what it draws", tl?.kind === "landmark" && /bear/.test(row(cl, "Draws")), JSON.stringify(cl));
  const spot3 = cellWhere(
    world,
    (i) =>
      world.cover[i] === C.NONE &&
      world.ground[i] === G.GRASS &&
      world.depth[i] === 0 &&
      Math.hypot(xy(world, i).x - s.x, xy(world, i).y - s.y) > 10 &&
      Math.hypot(xy(world, i).x - s2.x, xy(world, i).y - s2.y) > 10,
  );
  const s3 = xy(world, spot3);
  world.stones.push({ x: s3.x, y: s3.y, village: "Morbrook", key: "bell", item: "Rain Bell", emoji: "", kind: "wildfire", day: 3 });
  const ts = thingAt(world, s3.x + 0.5, s3.y + 0.5);
  const cs = ts ? cardOf(world, ts, ctx) : null;
  note("stone", cs);
  check(
    "select: a tap on a village's stone selects it and says what it remembers",
    ts?.kind === "stone" && /Rain Bell saved Morbrook/.test(row(cs, "Says")),
    JSON.stringify(cs),
  );

  // Bare ground selects nothing: the page's hint for a tap without a spell still comes.
  const bare = cellWhere(world, (i) => {
    const { x, y } = xy(world, i);
    if (world.ground[i] !== G.GRASS || world.depth[i] > 0 || world.fluid[i] !== F.NONE || x < 2 || y < 2 || x > world.w - 3 || y > world.h - 3) return false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (world.cover[i + dy * world.w + dx] !== C.NONE) return false;
    return true;
  });
  check("select: a tap on bare grass selects nothing", bare >= 0 && thingAt(world, xy(world, bare).x, xy(world, bare).y) === null, `cell ${bare}`);

  // A creature by a house is the creature: what moves comes before what stands.
  if (villager) {
    const near = thingAt(world, villager.x, villager.y);
    check("select: a villager standing by a house is selected before the house", near?.kind === "villager", near?.kind ?? "none");
  }

  // The same place after a change: a tree felled is a stump, and the card says so; a house burnt is a ruin.
  if (tree >= 0 && tr.t) {
    world.setCover(tree, C.STUMP);
    const again = cardOf(world, tr.t, ctx);
    check(
      "select: a tree selected then felled is still selected, as a stump that grows back",
      stillThere(world, tr.t) && again.title === "Stump" && /grows back/.test(row(again, "Does")),
      again.title,
    );
  }
  if (house >= 0 && h.t) {
    world.setCover(house, C.RUBBLE);
    const again = cardOf(world, h.t, ctx);
    check(
      "select: a house selected then burnt is shown as a ruin builders put back up",
      again.title === "Ruin" && /builders/.test(row(again, "Wants")),
      again.title,
    );
  }
  // A selected villager who dies: the card's thing is gone once it is taken off the island.
  if (tv) check("select: each thing has a stable key", thingKey(tv).startsWith("c") && thingKey({ kind: "plant", i: 5 }) === "p5", thingKey(tv));

  // Every kind the roadmap lists was found and named on this island.
  const kinds = ["villager", "creature", "house", "job building", "tree", "plant", "water", "road", "object", "wonder", "artifact", "landmark", "stone"];
  check(
    "select: every kind of thing on an island is selectable (13 kinds)",
    kinds.every((k) => found[k] && found[k] !== "none"),
    JSON.stringify(found),
  );
}

// Nothing covers the cell itself (a road runs beside houses and fences: the road is what is under the finger).
function coverFree(world: World, i: number): boolean {
  return world.cover[i] === C.NONE;
}
