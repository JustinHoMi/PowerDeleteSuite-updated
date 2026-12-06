"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { item, makeContext, sweep } = require("./runtime");

function captureDisplay(context) {
  const seen = {};
  context.$ = function (selector) {
    const entry = { visible: false, num: undefined };
    const api = {
      length: 1,
      addClass(name) {
        entry.visible = name === "visible";
        return api;
      },
      find() {
        return api;
      },
      attr(name, value) {
        if (name === "data-num") {
          entry.num = value;
        }
        return api;
      },
      css() {
        return api;
      },
      first() {
        return api;
      },
      html() {
        return api;
      },
      prepend() {
        return api;
      },
      text() {
        return api;
      },
      toggle() {
        return api;
      },
      prop() {
        return api;
      },
    };
    seen[selector] = entry;
    return api;
  };
  return seen;
}

test("matching comments skip the edit and count as unchanged", async () => {
  const context = makeContext();
  const comment = item("comment1", "edited");

  await sweep(context, [comment]);

  assert.equal(context.edits.length, 0, "matching comment sends no edit");
  assert.equal(comment.pdEditUnchanged, true);
  assert.equal(context.pd.task.info.unchanged, 1);
  assert.equal(context.pd.task.info.edited, 0);
  assert.equal(context.pd.task.items.length, 0, "item finishes normally");
});

test("matching self posts skip the edit", async () => {
  const context = makeContext();
  const post = item("post1", "edited", "t3");

  await sweep(context, [post]);

  assert.equal(context.edits.length, 0, "matching self post sends no edit");
  assert.equal(post.pdEditUnchanged, true);
  assert.equal(context.pd.task.info.unchanged, 1);
});

test("different comments still send the compared edit text", async () => {
  const context = makeContext();

  await sweep(context, [item("comment2", "original text")]);

  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].url, "/api/editusertext");
  assert.equal(context.edits[0].data.text, "edited");
  assert.equal(context.pd.task.info.unchanged, 0);
  assert.equal(context.pd.task.info.edited, 1);
});

test("different self posts still send the compared edit text", async () => {
  const context = makeContext();

  await sweep(context, [item("post2", "original text", "t3")]);

  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].url, "/api/editusertext");
  assert.equal(context.edits[0].data.text, "edited");
  assert.equal(context.pd.task.info.edited, 1);
});

test("a skipped edit still reaches the delete branch", async () => {
  const context = makeContext({ config: { isRemovingComments: true } });

  await sweep(context, [item("comment3", "edited")]);

  assert.deepEqual(
    context.edits.map((request) => request.url),
    ["/api/del"]
  );
  assert.equal(context.pd.task.info.unchanged, 1);
  assert.equal(context.pd.task.info.edited, 0);
  assert.equal(context.pd.task.info.deleted, 1);
});

test("line endings alone do not force an edit", async () => {
  const context = makeContext({
    config: { editText: "first line\nsecond line" },
  });

  await sweep(context, [item("comment4", "first line\r\nsecond line")]);

  assert.equal(context.edits.length, 0);
  assert.equal(context.pd.task.info.unchanged, 1);
});

test("trailing whitespace is not treated as equal", async () => {
  const context = makeContext();

  await sweep(context, [item("comment5", "edited \n")]);

  assert.equal(context.edits.length, 1, "a whitespace difference is a real edit");
  assert.equal(context.edits[0].data.text, "edited");
  assert.equal(context.pd.task.info.unchanged, 0);
});

test("empty configured text falls back per item and reruns match", async () => {
  const context = makeContext({ config: { editText: "" } });
  const first = item("comment6", "genuine text");
  const target = context.pd.helpers.editTextFor(first);

  await sweep(context, [first]);
  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].data.text, target);

  const rerun = makeContext({ config: { editText: "" } });
  await sweep(rerun, [item("comment6", target)]);
  assert.equal(rerun.edits.length, 0, "rerun recognizes the previous text");
  assert.equal(rerun.pd.task.info.unchanged, 1);
});

test("export marks skipped items as unchanged", async () => {
  const context = makeContext({ config: { isExporting: true } });

  await sweep(context, [item("comment7", "edited")]);

  assert.equal(context.pd.task.info.unchanged, 1);
  assert.ok(
    context.pd.exportItems.some((line) => line.includes("unchanged")),
    "export row identifies the skipped edit"
  );
});

test("updateDisplay exposes the unchanged counter", () => {
  const context = makeContext();
  const seen = captureDisplay(context);
  context.pd.ui.updateDisplay = context.realUpdateDisplay;
  context.pd.task.info.unchanged = 3;

  context.pd.ui.updateDisplay();

  const entry = seen[".progress__byline .unchanged"];
  assert.ok(entry, "unchanged counter is updated");
  assert.equal(entry.visible, true);
  assert.equal(entry.num, 3);
});
