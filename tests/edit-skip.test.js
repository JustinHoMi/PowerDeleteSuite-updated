"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { item, makeContext, sweep } = require("./runtime");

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
    config: { editTextStages: ["first line\nsecond line", "", ""] },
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

test("gone content is skipped without an edit request", async () => {
  const context = makeContext();

  await sweep(context, [item("comment6", "[deleted]")]);
  await sweep(context, [item("comment7", " [Removed] ")]);

  assert.equal(context.edits.length, 0, "gone content must not be edited");
  assert.equal(context.pd.task.info.edited, 0);
  assert.equal(context.pd.task.info.unchanged, 2, "gone counts as unchanged");
});

test("empty configured text falls back per item and reruns match", async () => {
  const context = makeContext({ config: { editTextStages: ["", "", ""] } });
  const first = item("comment8", "genuine text");
  const target = context.pd.helpers.editTargetFor(first);

  await sweep(context, [first]);
  assert.equal(context.edits.length, 1);
  assert.equal(context.edits[0].data.text, target);

  const rerun = makeContext({ config: { editTextStages: ["", "", ""] } });
  await sweep(rerun, [item("comment8", target)]);
  assert.equal(rerun.edits.length, 0, "rerun recognizes the previous text");
  assert.equal(rerun.pd.task.info.unchanged, 1);
});

test("a relisted unchanged item is not counted twice", async () => {
  const context = makeContext();
  const comment = item("comment9", "edited");

  await sweep(context, [comment]);
  await sweep(context, [item("comment9", "edited")]);

  assert.equal(context.pd.task.info.unchanged, 1);
  assert.equal(context.pd.task.info.doneItems, 2);
});

test("export marks skipped items as unchanged", async () => {
  const context = makeContext({ config: { isExporting: true } });

  await sweep(context, [item("comment10", "[deleted]")]);

  assert.equal(context.pd.task.info.unchanged, 1);
  assert.ok(
    context.pd.exportItems.some((line) => line.includes("unchanged")),
    "export row identifies the skipped edit"
  );
});

test("audit mode counts unchanged items and exports them as unchanged", async () => {
  const context = makeContext({
    config: { isAudit: true, isExporting: true, isEditing: true },
  });

  await sweep(context, [item("comment11", "[removed]")]);

  assert.equal(context.edits.length, 0);
  assert.equal(context.pd.task.info.unchanged, 1);
  assert.equal(context.pd.task.info.edited, 0);
  assert.ok(
    context.pd.exportItems.some(
      (line) => line.includes("unchanged") && !line.includes("edited ")
    ),
    "audit export row marks the item unchanged, not edited"
  );
});

test("items whose text matches a stage are not backed up", async () => {
  const context = makeContext({
    config: {
      isExporting: true,
      editTextStages: ["one", "two", "three"],
    },
  });

  await sweep(context, [
    item("stage1", "one"),
    item("stage2", "two"),
    item("stage3", "three"),
  ]);

  assert.deepEqual(
    context.edits.map((request) => request.data.text),
    ["two", "three"],
    "stage text is still edited forward"
  );
  assert.equal(context.pd.exportItems.length, 0, "stage text is not backed up");
});

test("deleting an item whose text matches a stage does not back it up", async () => {
  const context = makeContext({
    config: {
      isExporting: true,
      isEditing: false,
      isRemovingComments: true,
      editTextStages: ["edited", "", ""],
    },
  });

  await sweep(context, [item("stage-delete", "edited")]);

  assert.deepEqual(
    context.edits.map((request) => request.url),
    ["/api/del"]
  );
  assert.equal(context.pd.task.info.deleted, 1);
  assert.equal(context.pd.exportItems.length, 0, "stage text is not backed up");
});

test("updateDisplay exposes the unchanged counter", () => {
  const context = makeContext();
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
  context.pd.ui.updateDisplay = context.realUpdateDisplay;
  context.pd.task.info.unchanged = 3;

  context.pd.ui.updateDisplay();

  const entry = seen[".progress__byline .unchanged"];
  assert.ok(entry, "unchanged counter is updated");
  assert.equal(entry.visible, true);
  assert.equal(entry.num, 3);
});

function captureSummary() {
  const summary = { html: [], appended: [] };
  const context = makeContext();
  context.$ = function () {
    const api = {
      length: 1,
      first() {
        return api;
      },
      find() {
        return api;
      },
      css() {
        return api;
      },
      prop() {
        return api;
      },
      attr() {
        return api;
      },
      hide() {
        return api;
      },
      show() {
        return api;
      },
      toggle() {
        return api;
      },
      click() {
        return api;
      },
      prepend() {
        return api;
      },
      appendTo() {
        summary.appended.push(api.textValue);
        return api;
      },
      html(value) {
        if (value !== undefined) {
          summary.html.push(value);
        }
        return api;
      },
      text(value) {
        if (value !== undefined) {
          api.textValue = value;
        }
        return api.textValue === undefined ? api : api;
      },
    };
    return api;
  };
  context.pd.ui.updateDisplay = function () {};
  context.pd.ui.status = function () {};
  return { context, summary };
}

test("completion summary reports skipped edits with correct plural", () => {
  const single = captureSummary();
  single.context.pd.task.info.unchanged = 1;
  single.context.pd.ui.done();
  assert.ok(
    single.summary.appended.some((text) => /Skipped 1 edit\b/.test(text)),
    "singular wording for one skipped edit"
  );

  const many = captureSummary();
  many.context.pd.task.info.unchanged = 4;
  many.context.pd.ui.done();
  assert.ok(
    many.summary.appended.some((text) => /Skipped 4 edits/.test(text)),
    "plural wording for several skipped edits"
  );
});
