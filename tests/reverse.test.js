"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { run } = require("./harness");

const SCRIPT = fs.readFileSync(
  path.join(__dirname, "..", "powerdeletesuite.js"),
  "utf8"
);

function control(checked, value) {
  return {
    checked: !!checked,
    value: value === undefined ? "" : value,
    is(selector) {
      return selector === ":checked" && this.checked;
    },
    val() {
      return this.value;
    },
  };
}

function makeForm(options) {
  const opts = options || {};
  const controls = {
    "#pd__audit": control(opts.audit),
    "#pd__audit-notice": { length: 0, text() {} },
    "#pd__export": control(opts.export !== false),
    "#pd__submissions": control(opts.submissions !== false),
    "#pd__comments": control(opts.comments !== false),
    "#pd__comments-edit": control(opts.edit),
    "#pd__comments-edit-text": control(opts.edit, "edited"),
    "#pd__comments-edit-text-2": control(opts.edit, ""),
    "#pd__comments-edit-text-3": control(opts.edit, ""),
    "#pd__reverse": control(opts.reverse),
    "#pd__limit": control(false, opts.limit || "25"),
    "#pd__subreddits": control(false),
    "#pd__score": control(false),
    "#pd__score-dirtoggle": control(true),
    "#pd__score-num": control(true, "200"),
    "#pd__date": control(false),
    "#pd__date-dirtoggle": control(true),
    "#pd__date-num": control(true, "60"),
    "#pd__min-age": control(false),
    "#pd__min-age-num": control(true, "60"),
    "#pd__gilded": control(false),
    "#pd__saved": control(false),
    "#pd__mod": control(false),
  };

  function $(selector) {
    if (typeof selector === "object" && selector !== null) {
      return selector;
    }
    if (selector === "#pd__sub-list input:checked") {
      return { map() { return { get() { return []; } }; } };
    }
    if (!controls[selector]) {
      throw new Error("unexpected selector: " + selector);
    }
    return controls[selector];
  }
  $.inArray = (value, list) => list.indexOf(value);
  return $;
}

function makeContext(options) {
  const context = run(
    SCRIPT,
    {
      bookmarkver: "1.4",
      pd_processing: true,
      localStorage: {
        getItem() {
          return null;
        },
        setItem() {},
        removeItem() {},
      },
      confirm() {
        return false;
      },
      console,
      setTimeout(callback) {
        callback();
        return 0;
      },
      clearTimeout() {},
      Promise,
    },
    "powerdeletesuite.js"
  );
  context.$ = makeForm(options);
  context.pd.config = { uh: "uh", user: "tester" };
  context.pd.endpoints = {
    comments: "/user/tester/comments/.json",
    submissions: "/user/tester/submitted/.json",
    search: "/search.json",
  };
  context.pd.ui.updateDisplay = function () {};
  context.pd.ui.status = function () {};
  context.pd.actions.page.next = function () {};
  return context;
}

function item(id) {
  return {
    kind: "t1",
    data: {
      id: id,
      name: "t1_" + id,
      subreddit: "test",
      body: "hello " + id,
      is_self: false,
      created_utc: 1000,
      score: 1,
    },
  };
}

test("reverse mode reverses primary sections, sorts, and timeframes", () => {
  const context = makeContext({ reverse: true });
  context.pd.setup.createProcessStream();

  assert.equal(context.pd.task.config.isReverse, true);
  assert.deepEqual(Array.from(context.pd.task.paths.sections), [
    "submissions",
    "comments",
    "search",
  ]);
  assert.deepEqual(Array.from(context.pd.task.paths.sorts), [
    "controversial",
    "top",
    "hot",
    "new",
  ]);
  assert.deepEqual(Array.from(context.pd.task.paths.timeframes), [
    "year",
    "month",
    "week",
    "day",
    "hour",
    "all",
  ]);
});

test("reverse mode keeps search last in the alternate section layout", () => {
  const context = makeContext({
    reverse: true,
    export: false,
    submissions: false,
  });
  context.pd.setup.createProcessStream();

  assert.deepEqual(Array.from(context.pd.task.paths.sections), [
    "submissions",
    "comments",
    "search",
  ]);
});

test("forward mode keeps the original section, sort, and timeframe order", () => {
  const context = makeContext({});
  context.pd.setup.createProcessStream();

  assert.equal(context.pd.task.config.isReverse, false);
  assert.deepEqual(Array.from(context.pd.task.paths.sections), [
    "comments",
    "submissions",
    "search",
  ]);
  assert.deepEqual(Array.from(context.pd.task.paths.sorts), [
    "new",
    "hot",
    "top",
    "controversial",
  ]);
  assert.deepEqual(Array.from(context.pd.task.paths.timeframes), [
    "all",
    "hour",
    "day",
    "week",
    "month",
    "year",
  ]);
});

test("reset helpers restore the reverse order after a shift cycle", () => {
  const context = makeContext({ reverse: true });
  context.pd.setup.createProcessStream();

  context.pd.task.paths.sorts = ["top"];
  context.pd.task.paths.timeframes = ["all"];
  context.pd.setup.resetSorts();
  context.pd.setup.resetTimes();

  assert.equal(context.pd.task.paths.sorts[0], "controversial");
  assert.equal(context.pd.task.paths.timeframes[0], "year");
  assert.equal(context.pd.task.paths.timeframes.slice(-1)[0], "all");
});

test("the chosen per-request limit is sent and defaults to 25", () => {
  const context = makeContext({ limit: "100" });
  context.pd.setup.createProcessStream();
  assert.equal(context.pd.task.config.perRequest, 100);

  const empty = makeContext({ limit: "" });
  empty.pd.setup.createProcessStream();
  assert.equal(empty.pd.task.config.perRequest, 25);
});

test("a reverse page processes items last to first but keeps the API cursor", async () => {
  const context = makeContext({ reverse: true, limit: "100" });
  context.pd.setup.createProcessStream();

  let request = null;
  let processed = null;
  const children = [item("a"), item("b"), item("c")];
  context.pd.rateLimit.request = function (options) {
    request = options;
    return Promise.resolve({ data: { children } });
  };
  context.pd.actions.children.handleGroup = function () {
    processed = context.pd.task.items.map((entry) => entry.data.id);
  };
  context.pd.task.paths.sections = ["comments"];

  context.pd.actions.page.handle();
  await Promise.resolve();

  assert.equal(request.data.limit, 100);
  assert.deepEqual(Array.from(processed), ["c", "b", "a"]);
  assert.deepEqual(
    Array.from(context.pd.task.pageItems, (entry) => entry.data.id),
    ["a", "b", "c"],
    "API order is retained for cursor selection"
  );
});

test("the reverse cursor skips items deleted during the page", () => {
  const context = makeContext({ reverse: true });
  context.pd.setup.createProcessStream();
  const items = [item("a"), item("b"), item("c")];

  context.pd.task.after = "t1_prev";
  context.pd.task.pageItems = items;
  items[2].pdDeleted = true;
  items[1].pdDeleted = true;
  context.pd.actions.page.finishPage();
  assert.equal(context.pd.task.after, "t1_a");

  context.pd.task.after = "t1_prev";
  context.pd.task.pageItems = items;
  items[0].pdDeleted = true;
  context.pd.actions.page.finishPage();
  assert.equal(
    context.pd.task.after,
    "t1_prev",
    "an all-deleted page leaves the previous cursor alone"
  );
});

test("forward pagination still advances the cursor per item", () => {
  const context = makeContext({});
  context.pd.setup.createProcessStream();
  context.pd.task.items = [item("a"), item("b")];

  context.pd.actions.children.finishItem();
  assert.equal(context.pd.task.after, "t1_a");
  context.pd.actions.children.finishItem();
  assert.equal(context.pd.task.after, "t1_b");
});
