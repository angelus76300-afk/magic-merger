// Look closer: select anything (5.0). At each of the five sizes (scripts/sizes.mjs): a new island,
// then a real tap (a finger on a touch screen, a mouse on the desktop) on one thing of each kind, its
// card and its ring on the island in a frame. It fails (exit code 1) when a tap selects nothing or
// the wrong kind, when the card leaves the screen, when a button is under 44 by 44 px or when no ring
// shows. It also reads the frame time with nothing selected, with a card open, and while following.
//   npm run build && node scripts/select-frames.mjs <out dir> [seed]
// ONLY=folded runs one size.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startLocalGame } from "./local-game.mjs";
import { SIZES } from "./sizes.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const OUT = process.argv[2] ?? "select-frames";
const SEED = process.argv[3] ?? "21";
mkdirSync(OUT, { recursive: true });

// What is tapped, in order: the kind a tap must select, a name its title or tab must have (or not,
// with "!"), and what to put on the island first for the kinds a new island has none of.
const KINDS = [
  { file: "villager", find: "villager" },
  { file: "creature", find: "creature" },
  { file: "house", find: "building:house" },
  { file: "job-building", find: "building:!house" },
  { file: "wonder", find: "wonder" },
  { file: "tree", find: "plant:tree" },
  { file: "plant", find: "plant:plant" },
  { file: "water", find: "water" },
  { file: "road", find: "road" },
  { file: "object", find: "object" },
  { file: "artifact", find: "artifact", place: "artifact" },
  { file: "landmark", find: "landmark", place: "landmark" },
  { file: "stone", find: "stone", place: "stone" },
];

const game = await startLocalGame();
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist"] });
let bad = 0;
const results = [];
try {
  for (const { name, width: W, height: H, touch } of SIZES.filter((s) => !process.env.ONLY || s.name === process.env.ONLY)) {
    const TOUCH = touch || W < 1000;
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, hasTouch: TOUCH });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript((t) => {
      try {
        localStorage.setItem("magic-merger.token", t);
      } catch {
        // the sandboxed frames have no storage
      }
    }, game.ADMIN);
    await page.goto(game.BASE + "/");
    await page.waitForSelector(".chip-inventory", { timeout: 30000 });
    await page.waitForTimeout(1500);
    const esc = async () => {
      for (let i = 0; i < 4 && (await page.locator("dialog[open]:not(.reset-island)").count()); i++) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
      }
    };
    await esc();
    await page.click('.tab[data-view="world-view"]');
    await page.waitForTimeout(3000);
    await esc();
    const world = () => page.frames().find((f) => /\/world(\.html)?$/.test(new URL(f.url(), "http://x").pathname));
    await page.click("#world-reset");
    await page.waitForSelector("dialog.reset-island[open]");
    await page.fill("dialog.reset-island input[type=text]", SEED);
    await page.click("dialog.reset-island .primary");
    await page.waitForTimeout(4000);
    await page
      .locator("text=Got it")
      .click({ timeout: 1000 })
      .catch(() => undefined);
    const box = await (await world().frameElement()).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.6);
    await page.waitForTimeout(2500);
    const sel = (o) => world().evaluate((a) => window.__mmSelect?.(a), o);
    const tapAt = async (p) => {
      if (TOUCH) await page.touchscreen.tap(box.x + p.x, box.y + p.y);
      else await page.mouse.click(box.x + p.x, box.y + p.y);
    };

    // Frame time with nothing selected: four seconds, the island left alone.
    await sel({ close: true, reset: true });
    await page.waitForTimeout(4000);
    const idle = (await sel()).perf;

    const size = { size: `${W}x${H}`, name, kinds: {}, perf: { idle } };
    for (const k of KINDS) {
      await sel({ close: true });
      if (k.place) {
        await sel({ place: k.place });
        await page.waitForTimeout(600);
      }
      let r = await sel({ find: k.find });
      if (!r?.tap) {
        await sel({ seek: k.find });
        await page.waitForTimeout(1500);
        r = await sel({ find: k.find });
      }
      let state = null;
      if (r?.tap) {
        await tapAt(r.tap);
        await page.waitForTimeout(900);
        state = await sel();
      }
      const kind = k.find.split(":")[0];
      const buttons = await world().evaluate(() =>
        [...document.querySelectorAll("#inspect:not([hidden]) button")].map((b) => {
          const q = b.getBoundingClientRect();
          return { text: b.textContent, w: Math.round(q.width), h: Math.round(q.height) };
        }),
      );
      const c = state?.cardBox;
      const fits = !!c && c.left >= 0 && c.top >= 0 && c.right <= W && c.bottom <= box.height;
      const ok = !!state?.card && state.card.kind === kind && fits && !!state.ring && buttons.every((b) => b.w >= 44 && b.h >= 44);
      if (!ok) bad++;
      size.kinds[k.file] = {
        ok,
        tapped: !!r?.tap,
        card: state?.card ? { tag: state.card.tag, title: state.card.title, subtitle: state.card.subtitle, rows: state.card.rows } : null,
        box: c ? [Math.round(c.left), Math.round(c.top), Math.round(c.right), Math.round(c.bottom)] : null,
        ring: state?.ring ? [Math.round(state.ring.width), Math.round(state.ring.height)] : null,
        buttons,
      };
      console.log(JSON.stringify({ size: `${W}x${H}`, kind: k.file, ok, title: state?.card?.title ?? null, box: size.kinds[k.file].box, ring: size.kinds[k.file].ring }));
      await page.screenshot({ path: join(OUT, `${W}x${H}-${k.file}.jpg`), type: "jpeg", quality: 82 });
    }

    // Frame time with a still thing's card open and its ring placed each frame, then Look closer.
    await sel({ close: true });
    let r = await sel({ find: "building:house" });
    if (r?.tap) {
      await tapAt(r.tap);
      await page.waitForTimeout(500);
      await sel({ reset: true });
      await page.waitForTimeout(4000);
      size.perf.cardOpen = (await sel()).perf;
      const before = (await sel()).camera;
      await world()
        .locator("#inspect .follow")
        .click()
        .catch(() => undefined);
      await page.waitForTimeout(1600);
      const after = await sel();
      size.look = { before, after: after.camera, looks: after.looks, open: after.open };
      await page.screenshot({ path: join(OUT, `${W}x${H}-look-closer.jpg`), type: "jpeg", quality: 82 });
    }
    // Frame time while following a villager (its card's Follow).
    await sel({ close: true });
    r = await sel({ find: "villager" });
    if (!r?.tap) {
      await sel({ seek: "villager" });
      await page.waitForTimeout(1500);
      r = await sel({ find: "villager" });
    }
    if (r?.tap) {
      await tapAt(r.tap);
      await page.waitForTimeout(600);
      await world()
        .locator("#inspect .follow:not(.become)")
        .click()
        .catch(() => undefined);
      await page.waitForTimeout(1500);
      await sel({ reset: true });
      await page.waitForTimeout(4000);
      size.perf.following = (await sel()).perf;
      size.following = await world().evaluate(() => window.__mmWatch?.());
      await page.screenshot({ path: join(OUT, `${W}x${H}-following.jpg`), type: "jpeg", quality: 82 });
    }
    size.errors = errors;
    if (errors.length) bad++;
    const p = (s) => (s ? `${s.frameP50}/${s.frameP95} ms` : "none");
    console.log(JSON.stringify({ size: `${W}x${H}`, idle: p(size.perf.idle), cardOpen: p(size.perf.cardOpen), following: p(size.perf.following), look: size.look, errors }));
    results.push(size);
    await ctx.close();
  }
} finally {
  writeFileSync(join(OUT, "select-frames.json"), JSON.stringify(results, null, 1) + "\n");
  await browser.close();
  await game.stop?.();
}
process.exit(bad ? 1 : 0);
