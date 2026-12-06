"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { run } = require("./harness");
const { item, makeContext, sleep, sweep } = require("./runtime");

const ROOT = path.join(__dirname, "..");
const SCRIPT = fs.readFileSync(path.join(ROOT, "powerdeletesuite.js"), "utf8");

function jqXHR(status, headers, body) {
  return {
    status,
    responseText: body || "",
    getResponseHeader(name) {
      return headers && Object.prototype.hasOwnProperty.call(headers, name)
        ? headers[name]
        : null;
    },
  };
}

function makeRateContext() {
  const calls = [];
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
      setTimeout,
      clearTimeout,
      Promise,
    },
    "powerdeletesuite.js"
  );

  context.$ = function () {
    return { length: 0 };
  };
  context.$.ajax = function (options) {
    const call = { options, doneHandler: null, failHandler: null };
    const chain = {
      done(handler) {
        call.doneHandler = handler;
        return chain;
      },
      fail(handler) {
        call.failHandler = handler;
        return chain;
      },
    };
    calls.push(call);
    return chain;
  };
  context.pd.ui.status = function () {};
  context.calls = calls;
  return context;
}

function resetRateLimit(context) {
  const rate = context.pd.rateLimit;
  rate.minIntervalMs = 0;
  rate.intervalMs = 0;
  rate.minBackoffMs = 0;
  rate.baseBackoffMs = 5;
  rate.maxBackoffMs = 1000;
  rate.jitterRatio = 0;
  rate.maxRetries = 2;
  rate.serverRetryDelayMs = 10;
  rate.consecutiveThrottles = 0;
  rate.successStreak = 0;
  rate.nextSlot = 0;
  rate.penaltyUntil = 0;
  return rate;
}

function failAllRequests(context) {
  context.pd.rateLimit.request = function (request) {
    context.edits.push(request);
    return Promise.reject({
      serverError: true,
      jqXHR: jqXHR(500),
      textStatus: "error",
      errorThrown: "Server Error",
    });
  };
}

test("the default HTTP 500 retry delay is 60 seconds", () => {
  const context = makeRateContext();
  assert.equal(context.pd.rateLimit.serverRetryDelayMs, 60000);
});

test("retries an HTTP 500 once after the server-error delay", async () => {
  const context = makeRateContext();
  const rate = resetRateLimit(context);

  const result = rate.request({ url: "/api/del" });
  await sleep(5);
  assert.equal(context.calls.length, 1);
  context.calls[0].failHandler(jqXHR(500), "error", "Server Error");
  await sleep(30);

  assert.equal(context.calls.length, 2, "the request is retried after the delay");
  assert.equal(rate.consecutiveThrottles, 0, "a 500 is not a rate-limit penalty");

  context.calls[1].doneHandler({ ok: true }, "success", jqXHR(200));
  assert.deepEqual(await result, { ok: true });
});

test("rejects with serverError when the 500 retry also fails", async () => {
  const context = makeRateContext();
  const rate = resetRateLimit(context);

  const result = rate.request({ url: "/api/del" }).then(
    () => {
      throw new Error("expected the request to fail");
    },
    (error) => error
  );

  await sleep(5);
  context.calls[0].failHandler(jqXHR(500), "error", "Server Error");
  await sleep(30);
  assert.equal(context.calls.length, 2);

  context.calls[1].failHandler(jqXHR(500), "error", "Server Error");
  const error = await result;

  assert.equal(context.calls.length, 2, "a 500 is retried only once");
  assert.equal(error.serverError, true);
  assert.equal(error.jqXHR.status, 500);
});

test("a successful response resets the server-error streak", () => {
  const context = makeContext();
  context.pd.task.serverErrorStreak = 2;

  context.pd.rateLimit.noteSuccess(jqXHR(200));

  assert.equal(context.pd.task.serverErrorStreak, 0);
});

test("a repeated 500 skips an edit without prompting; the next one prompts", async () => {
  const context = makeContext();
  failAllRequests(context);
  const prompts = [];
  context.confirm = function (message) {
    prompts.push(message);
    return false;
  };

  await sweep(context, [item("first")]);

  assert.equal(context.edits.length, 1);
  assert.equal(prompts.length, 0, "the first repeated 500 is skipped");
  assert.equal(context.pd.task.info.errors, 1);
  assert.equal(context.pd.task.editedIds.first, true);
  assert.equal(
    context.pd.task.info.edited,
    0,
    "a skipped edit is not counted as edited"
  );
  assert.equal(context.pd.task.items.length, 0);

  await sweep(context, [item("second")]);

  assert.equal(prompts.length, 1, "the next consecutive 500 prompts");
  assert.match(prompts[0], /Error editing comment/);
  assert.equal(context.pd.task.editedIds.second, true);
});

test("a repeated 500 skips a delete without prompting; the next one prompts", async () => {
  const context = makeContext({
    config: { isEditing: false, isRemovingComments: true },
  });
  failAllRequests(context);
  const prompts = [];
  context.confirm = function (message) {
    prompts.push(message);
    return false;
  };

  await sweep(context, [item("first")]);

  assert.equal(prompts.length, 0);
  assert.equal(context.pd.task.info.errors, 1);
  assert.equal(context.pd.task.info.deleted, 0);

  await sweep(context, [item("second")]);

  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Error deleting comment/);
});

test("a repeated 500 skips a page without prompting; the next one prompts", async () => {
  const context = makeContext();
  failAllRequests(context);
  const prompts = [];
  context.confirm = function (message) {
    prompts.push(message);
    return false;
  };
  let nextCalls = 0;
  context.pd.actions.page.next = function () {
    nextCalls++;
  };
  context.pd.endpoints = { comments: "/user/tester/comments/.json" };
  context.pd.task.paths = {
    sections: ["comments"],
    sorts: ["new", "hot"],
    timeframes: ["all"],
  };

  context.pd.actions.page.handle();
  await sleep(0);

  assert.equal(prompts.length, 0);
  assert.equal(context.pd.task.info.errors, 1);
  assert.deepEqual(Array.from(context.pd.task.paths.sorts), ["hot"]);
  assert.equal(nextCalls, 1);

  context.pd.actions.page.handle();
  await sleep(0);

  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Error getting comments page/);
  assert.equal(nextCalls, 2);
});
