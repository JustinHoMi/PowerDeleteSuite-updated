"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { item, makeContext, sweep } = require("./runtime");

function staged(stages) {
  return makeContext({ config: { editTextStages: stages } });
}

test("a body matching no stage advances to stage 1", async () => {
  const context = staged(["one", "two", "three"]);

  await sweep(context, [item("s1", "other")]);

  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].data.text, "one");
  assert.equal(context.pd.task.info.edited, 1);
  assert.equal(context.pd.task.info.unchanged, 0);
});

test("a body matching stage 1 advances to stage 2", async () => {
  const context = staged(["one", "two", "three"]);

  await sweep(context, [item("s2", "one")]);

  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].data.text, "two");
  assert.equal(context.pd.task.info.edited, 1);
});

test("a body matching stage 2 advances to stage 3", async () => {
  const context = staged(["one", "two", "three"]);

  await sweep(context, [item("s3", "two")]);

  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].data.text, "three");
  assert.equal(context.pd.task.info.edited, 1);
});

test("a body matching stage 3 is unchanged", async () => {
  const context = staged(["one", "two", "three"]);

  await sweep(context, [item("s4", "three")]);

  assert.equal(context.edits.length, 0, "the chain ends at the last stage");
  assert.equal(context.pd.task.info.unchanged, 1);
  assert.equal(context.pd.task.info.edited, 0);
});

test("blank later stages are skipped in the chain", async () => {
  const advancing = staged(["one", "", "three"]);
  await sweep(advancing, [item("s5", "one")]);
  assert.equal(advancing.edits.length, 1);
  assert.equal(advancing.edits[0].data.text, "three");

  const terminal = staged(["one", "", "three"]);
  await sweep(terminal, [item("s6", "three")]);
  assert.equal(terminal.edits.length, 0);
  assert.equal(terminal.pd.task.info.unchanged, 1);
});

test("a blank stage 1 falls back to the per-item junk text", async () => {
  const context = staged(["", "two", ""]);
  const target = item("s7", "genuine");
  const junk = context.pd.helpers.junkEditTextFor(target);

  assert.ok(junk !== "", "junk fallback is never blank");
  assert.ok(context.pd.editStrings.indexOf(junk) !== -1);

  await sweep(context, [target]);
  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].data.text, junk);

  const advancing = staged(["", "two", ""]);
  await sweep(advancing, [item("s7", junk)]);
  assert.equal(advancing.edits.length, 1);
  assert.equal(
    advancing.edits[0].data.text,
    "two",
    "the hashed junk text is recognized as stage 1"
  );
});

test("stage matching normalizes line endings", async () => {
  const context = staged(["one\nline", "two", "three"]);

  await sweep(context, [item("s10", "one\r\nline")]);

  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].data.text, "two");
  assert.equal(context.pd.task.info.unchanged, 0);
});
