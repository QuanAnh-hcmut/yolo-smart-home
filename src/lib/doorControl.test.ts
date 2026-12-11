import assert from "node:assert/strict";
import test from "node:test";
import { scheduleDoorAutoLock } from "./doorControl.ts";

test("keeps the door open for one minute before auto-locking", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let locked = false;

  scheduleDoorAutoLock(() => { locked = true; });
  t.mock.timers.tick(59_999);
  assert.equal(locked, false);

  t.mock.timers.tick(1);
  assert.equal(locked, true);
});
