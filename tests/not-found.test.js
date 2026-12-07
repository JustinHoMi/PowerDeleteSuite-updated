"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { item, makeContext, sleep, sweep } = require("./runtime");

function jqXHR(status) {
  return { status, responseText: "", getResponseHeader() { return null; } };
}

function failAllRequests(context, status) {
  context.pd.rateLimit.request = function (request) {
    context.edits.push(request);
    return Promise.reject({
      notFound: true,
      jqXHR: jqXHR(status || 404),
      textStatus: "error",
      errorThrown: "Not Found",
    });
  };
}

test("a 404 edit is skipped without prompting and still deletes", async () => {
  const context = makeContext({ config: { isRemovingComments: true } });
  context.pd.rateLimit.request = function (request) {
    context.edits.push(request);
    if (request.url === "/api/editusertext") {
      return Promise.reject({
        notFound: true,
        jqXHR: jqXHR(404),
        textStatus: "error",
        errorThrown: "Not Found",
      });
    }
    return Promise.resolve({});
  };
  const prompts = [];
  context.confirm = function (message) {
    prompts.push(message);
    return false;
  };

  await sweep(context, [item("first")]);

  assert.equal(prompts.length, 0, "a missing item is not retried");
  assert.deepEqual(
    context.edits.map((request) => request.url),
    ["/api/editusertext", "/api/del"],
    "the skipped edit falls through to delete"
  );
  assert.equal(context.pd.task.info.errors, 1);
  assert.equal(context.pd.task.info.edited, 0);
  assert.equal(context.pd.task.info.deleted, 1);
});

test("a 404 delete skips the item and moves to the next one", async () => {
  const context = makeContext({
    config: { isEditing: false, isRemovingComments: true },
  });
  failAllRequests(context);
  const prompts = [];
  context.confirm = function (message) {
    prompts.push(message);
    return false;
  };

  await sweep(context, [item("first"), item("second")]);

  assert.equal(prompts.length, 0, "missing items never prompt");
  assert.equal(context.pd.task.info.errors, 2);
  assert.equal(context.pd.task.info.deleted, 0);
  assert.equal(context.pd.task.items.length, 0, "both items were processed");
});

test("a 404 page skips the section without prompting", async () => {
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
    sections: ["comments", "submitted"],
    sorts: ["new", "hot"],
    timeframes: ["all"],
  };

  context.pd.actions.page.handle();
  await sleep(0);

  assert.equal(prompts.length, 0);
  assert.equal(context.pd.task.info.errors, 1);
  assert.deepEqual(Array.from(context.pd.task.paths.sections), ["submitted"]);
  assert.equal(nextCalls, 1);
});
