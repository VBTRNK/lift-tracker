// A fixed list of random orders for the notification (#31): see notification-model.ts.

import assert from "node:assert/strict";
import { test } from "node:test";
import { play } from "./notification-model.ts";
import { variant } from "./worker-world.ts";

async function seeds(count: number, source?: string, calm = false, faults = false) {
  const wrong: string[] = [];
  const dropped: number[] = [];
  const returned: number[] = [];
  let shown = 0;
  for (let seed = 1; seed <= count; seed++) {
    const outcome = await play(seed, source, { kills: !calm, sleeps: !calm, faults });
    if (outcome.wrong) wrong.push(`${seed}: ${outcome.wrong}`);
    if (outcome.dropped) dropped.push(seed);
    if (outcome.returned && !outcome.noted) returned.push(seed);
    if (outcome.shown) shown++;
  }
  return { wrong, dropped, returned, shown };
}

test("whatever the order, what the phone shows is true once the app is open again, and can be swiped away", async () => {
  const { wrong, dropped, returned, shown } = await seeds(1000);
  assert.deepEqual([wrong, dropped, returned], [[], [], []]);
  assert.ok(shown > 100, `shown in ${shown}`);
});

test("nor does it matter what the browser refused until then: a show, a note or the list", async () => {
  const { wrong, dropped, returned, shown } = await seeds(500, undefined, false, true);
  assert.deepEqual([wrong, dropped, returned], [[], [], []]);
  assert.ok(shown > 50, `shown in ${shown}`);
});

// No stopped worker or sleeping page to blame here.
test("the same orders catch a rule that is left out", async () => {
  const windows = variant("  return allKnown(await openWindows(allKnown));\n", "  return true;\n");
  assert.ok((await seeds(1000, windows, true)).wrong.length > 0, "shown beside an old window");
  const resume = variant("  await ended;\n  await run();\n", "  await ended;\n");
  assert.ok((await seeds(400, resume, true)).dropped.length > 0, "nobody asked at the end of the hold");
});
