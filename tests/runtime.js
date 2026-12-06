"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { run } = require("./harness");

const ROOT = path.join(__dirname, "..");
const SCRIPT = fs.readFileSync(path.join(ROOT, "powerdeletesuite.js"), "utf8");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function item(id, body, kind) {
  const type = kind || "t1";
  const text = body === undefined ? "hello" : body;
  return {
    kind: type,
    data: {
      id: id,
      name: type + "_" + id,
      link_id: type + "_" + id,
      subreddit: "test",
      body: text,
      selftext: type === "t3" ? text : undefined,
      is_self: type === "t3",
    },
  };
}

function makeContext(options) {
  const opts = options || {};
  const edits = [];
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
      clearTimeout,
      Promise,
      document: { title: "" },
    },
    "powerdeletesuite.js"
  );

  context.$ = function () {
    return { length: 0 };
  };
  context.pd.performActions = true;
  context.pd.config = { uh: "" };
  context.pd.exportItems = [];
  context.pd.exportIds = [];
  context.realUpdateDisplay = context.pd.ui.updateDisplay;
  context.pd.ui.updateDisplay = function () {};
  context.pd.ui.status = function () {};
  context.pd.rateLimit.request = function (request) {
    edits.push(request);
    return Promise.resolve({});
  };
  context.pd.filters = {
    subs: { enabled: false, list: [] },
    score: { enabled: false, gt: true, num: 0 },
    date: { enabled: false, gt: true, num: 0 },
    editDate: { enabled: false, num: 0 },
    gilded: false,
    saved: false,
    mod: false,
  };
  context.pd.task = {
    after: "",
    editedIds: Object.create(null),
    config: Object.assign(
      {
        isEditing: true,
        isRemovingPosts: false,
        isRemovingComments: false,
        isExporting: false,
        editTextStages: ["edited", "", ""],
      },
      opts.config
    ),
    paths: { sections: ["comments"], sorts: ["new"], timeframes: ["all"] },
    items: [],
    info: Object.assign(
      {
        doneItems: 0,
        edited: 0,
        unchanged: 0,
        exported: 0,
        deleted: 0,
        ignored: 0,
        errors: 0,
        ignoreReasons: {},
      },
      opts.info
    ),
  };
  context.pd.actions.page.next = function () {};
  context.edits = edits;
  return context;
}

async function sweep(context, listed) {
  context.pd.task.items = listed;
  context.pd.actions.children.handleSingle();
  await sleep(10);
}

module.exports = { item, makeContext, sleep, sweep };
