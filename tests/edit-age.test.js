"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { item, makeContext, sweep } = require("./runtime");

const NOW = Math.floor(Date.now() / 1000);

function aged(id, ageMinutes, body) {
  const comment = item(id, body);
  comment.data.created_utc = NOW - ageMinutes * 60;
  return comment;
}

function makeAgedContext(ageMinutes, options) {
  const context = makeContext(options);
  context.pd.filters.editDate = {
    enabled: true,
    num: NOW - ageMinutes * 60,
  };
  return context;
}

test("no age filter edits recent and old items alike", async () => {
  const context = makeContext();

  await sweep(context, [
    aged("recent", 1, "original"),
    aged("old", 100000, "original"),
  ]);

  assert.equal(context.edits.length, 2);
  assert.equal(context.pd.task.info.edited, 2);
});

test("items newer than the age limit are not edited", async () => {
  const context = makeAgedContext(60);
  const recent = aged("recent", 30, "original");

  await sweep(context, [recent]);

  assert.equal(context.edits.length, 0, "recent item must not be edited");
  assert.equal(context.pd.task.info.edited, 0);
  assert.equal(context.pd.task.info.ignored, 1);
  assert.equal(context.pd.task.info.ignoreReasons.editDate, 1);
});

test("items older than the age limit are edited", async () => {
  const context = makeAgedContext(60);

  await sweep(context, [aged("old", 90, "original")]);

  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].url, "/api/editusertext");
  assert.equal(context.edits[0].data.text, "edited");
  assert.equal(context.pd.task.info.edited, 1);
});

test("an item exactly at the age limit is not too recent", async () => {
  const context = makeContext();
  context.pd.filters.editDate = { enabled: true, num: NOW };
  const exact = item("exact", "original");
  exact.data.created_utc = NOW;

  await sweep(context, [exact]);

  assert.equal(context.edits.length, 1);
  assert.equal(context.pd.task.info.edited, 1);
});

test("a too-recent item is still deleted when removal is enabled", async () => {
  const context = makeAgedContext(60, {
    config: { isRemovingComments: true },
  });

  await sweep(context, [aged("recent", 30, "original")]);

  assert.deepEqual(
    context.edits.map((request) => request.url),
    ["/api/del"],
    "the edit is skipped but the deletion still runs"
  );
  assert.equal(context.pd.task.info.edited, 0);
  assert.equal(context.pd.task.info.deleted, 1);
  assert.equal(context.pd.task.info.ignoreReasons.editDate, undefined);
});

test("audit mode reports a too-recent edit as ignored", async () => {
  const context = makeAgedContext(60, { config: { isAudit: true } });

  await sweep(context, [aged("recent", 30, "original")]);

  assert.equal(context.edits.length, 0);
  assert.equal(context.pd.task.info.edited, 0);
  assert.equal(context.pd.task.info.ignored, 1);
  assert.equal(context.pd.task.info.ignoreReasons.editDate, 1);
});

test("an unknown age is not edited while the age filter is on", async () => {
  const context = makeAgedContext(60);

  await sweep(context, [item("unknown", "original")]);

  assert.equal(context.edits.length, 0);
  assert.equal(context.pd.task.info.ignored, 1);
  assert.equal(context.pd.task.info.ignoreReasons.editDate, 1);
});
