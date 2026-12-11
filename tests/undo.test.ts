import { test } from "node:test";
import assert from "node:assert/strict";
import { UndoStack, changeLabel, stepLabel, undoAction } from "../src/undo.ts";

test("writes close together are one step; a rename keeps where it came from", () => {
  const u = new UndoStack();
  u.record({ path: "Inv/Kettle.md", before: "a", after: "b", label: "edit Kettle" }, 0);
  u.record({ path: "Inv/Jug.md", fromPath: "Inv/Kettle.md", before: "b", after: "c", label: "rename Kettle" }, 500);
  u.record({ path: "Inv/Cup.md", before: "x", after: "y", label: "move Cup" }, 900);
  assert.equal(u.size, 1);
  const step = u.peek()!;
  assert.deepEqual(step.entries[0], { path: "Inv/Jug.md", fromPath: "Inv/Kettle.md", before: "a", after: "c", label: "edit Kettle" });
  assert.equal(stepLabel(step), "edit Kettle, and 1 more");
  u.record({ path: "Inv/Cup.md", before: "y", after: "z", label: "move Cup" }, 5000);
  assert.equal(u.size, 2);
  assert.equal(u.pop()!.entries[0].before, "y");
});

test("undo restores, renames back, trashes what it made, and leaves hand edits alone", () => {
  const e = { path: "Inv/Jug.md", fromPath: "Inv/Kettle.md", before: "a", after: "c", label: "x" };
  assert.deepEqual(undoAction(e, "c"), { kind: "restore", text: "a", renameTo: "Inv/Kettle.md" });
  assert.deepEqual(undoAction(e, "c, then typed in"), { kind: "skip", why: "it was edited since" });
  assert.deepEqual(undoAction(e, null), { kind: "skip", why: "it's gone" });
  assert.deepEqual(undoAction({ ...e, before: null, fromPath: undefined }, "c"), { kind: "trash" });
});

test("labels", () => {
  assert.equal(changeLabel("Kettle", ["place"]), "move Kettle");
  assert.equal(changeLabel("Kettle", ["active", "soldDate", "soldPrice"]), "Kettle's status");
  assert.equal(changeLabel("Kettle", ["lentTo", "lentDate"]), "lending Kettle");
  assert.equal(changeLabel("Jug", ["name", "price"], "Kettle"), "rename Kettle");
  assert.equal(changeLabel("Kettle", ["price", "place"]), "edit Kettle");
});
