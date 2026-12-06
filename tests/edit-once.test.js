"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { item, makeContext, sweep } = require("./runtime");

test("edits each item once even when later sweeps list it again", async () => {
  const context = makeContext();

  await sweep(context, [item("abc")]);
  assert.equal(context.edits.length, 1, "first sweep edits the item");
  assert.equal(context.pd.task.info.edited, 1);

  await sweep(context, [item("abc")]);
  assert.equal(context.edits.length, 1, "relisted item must not be edited again");
  assert.equal(context.pd.task.info.edited, 1, "re-edit must not be counted");

  await sweep(context, [item("def")]);
  assert.equal(context.edits.length, 2, "distinct items still get edited");
  assert.equal(context.pd.task.info.edited, 2);
});

test("a declined edit retry is not attempted again for a relisted item", async () => {
  const context = makeContext();
  const failure = { jqXHR: null, textStatus: "error", errorThrown: "boom" };
  context.pd.rateLimit.request = function (request) {
    context.edits.push(request);
    return Promise.reject(failure);
  };

  await sweep(context, [item("retry")]);
  assert.equal(context.edits.length, 1, "first sweep attempts the edit");
  assert.equal(context.pd.task.info.errors, 1);
  assert.equal(context.pd.task.editedIds.retry, true, "declined retry is marked handled");

  await sweep(context, [item("retry")]);
  assert.equal(
    context.edits.length,
    1,
    "relisted item must not retry an edit the user declined"
  );
});

test("tracks edits across sections that list the same self post", async () => {
  const context = makeContext();
  const post = {
    kind: "t3",
    data: { id: "post1", name: "t3_post1", subreddit: "test", is_self: true },
  };

  await sweep(context, [post]);
  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].url, "/api/editusertext");

  await sweep(context, [
    {
      kind: "t3",
      data: { id: "post1", name: "t3_post1", subreddit: "test", is_self: true },
    },
  ]);
  assert.equal(context.edits.length, 1, "search results must not re-edit submissions");
});

test("skips items whose body already matches the target text", async () => {
  const context = makeContext();

  await sweep(context, [item("same", "edited")]);
  assert.equal(context.edits.length, 0, "identical body must not be edited");
  assert.equal(context.pd.task.info.edited, 0);

  await sweep(context, [item("padded", "  edited \n")]);
  assert.equal(
    context.edits.length,
    1,
    "trailing whitespace is a real difference and must not be skipped"
  );

  await sweep(context, [item("diff", "original text")]);
  assert.equal(context.edits.length, 2, "different body still gets edited");
  assert.equal(context.edits[1].data.text, "edited");
  assert.equal(context.pd.task.info.edited, 2);
  assert.equal(context.pd.task.info.unchanged, 1);
});

test("skips deleted and removed content", async () => {
  const context = makeContext();

  await sweep(context, [item("gone", "[deleted]")]);
  await sweep(context, [item("removed", " [Removed] ")]);
  assert.equal(context.edits.length, 0, "gone content must not be edited");
  assert.equal(context.pd.task.info.edited, 0);

  await sweep(context, [item("missing", null)]);
  assert.equal(context.edits.length, 1, "unknown body still gets edited");
});

test("uses a stable pseudo-random text per item", async () => {
  const context = makeContext();
  context.pd.task.config.editTextStages = ["", "", ""];

  const target = context.pd.helpers.editTargetFor(item("abc"));
  assert.ok(
    context.pd.editStrings.indexOf(target) !== -1,
    "default text comes from the junk strings"
  );
  assert.equal(
    context.pd.helpers.editTargetFor(item("abc")),
    target,
    "same id must always pick the same text"
  );

  await sweep(context, [item("abc", target)]);
  assert.equal(context.edits.length, 0, "a previous run's junk text is recognized");

  await sweep(context, [item("def", "genuine comment")]);
  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].data.text, context.pd.helpers.editTargetFor(item("def")));
});

test("still deletes items skipped by the edit step", async () => {
  const same = makeContext();
  same.pd.task.config.isRemovingComments = true;
  await sweep(same, [item("same", "edited")]);
  assert.deepEqual(
    same.edits.map((request) => request.url),
    ["/api/del"],
    "matching body must skip the edit but still delete"
  );
  assert.equal(same.pd.task.info.edited, 0);
  assert.equal(same.pd.task.info.deleted, 1);

  const gone = makeContext();
  gone.pd.task.config.isRemovingComments = true;
  await sweep(gone, [item("removed", " [Removed] ")]);
  assert.deepEqual(
    gone.edits.map((request) => request.url),
    ["/api/del"],
    "removed content must still be deleted"
  );
  assert.equal(gone.pd.task.info.edited, 0);
  assert.equal(gone.pd.task.info.deleted, 1);
});
