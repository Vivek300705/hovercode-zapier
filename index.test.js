import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import test, { after, beforeEach } from "node:test";
import zapier from "zapier-platform-core";

const calls = [];
let answers = [];
const server = createServer(async (req, res) => {
  let text = "";
  for await (const part of req) text += part;
  calls.push({ method: req.method, url: req.url, key: req.headers.authorization, body: text && JSON.parse(text) });
  const [status, content, headers] = answers.shift();
  res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(content));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
process.env.HOVERCODE_API = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

const { default: App } = await import("./index.js");
const appTester = zapier.createAppTester(App);
const authData = { token: "tok" };
const run = (part, inputData = {}) => appTester(part.operation.perform, { authData, inputData });
const failsWith = async (promise, wanted) => {
  const error = await promise.then(() => assert.fail("no error"), (caught) => caught);
  const got = JSON.parse(error.message);
  for (const name in wanted) assert.deepEqual(got[name], wanted[name]);
  return { error, got };
};
beforeEach(() => {
  calls.length = 0;
  answers = [];
});

test("the app follows Zapier's schema", () => {
  const { validateAppDefinition } = createRequire(import.meta.url)("zapier-platform-schema/schema");
  const plain = JSON.parse(JSON.stringify(App, (_, value) => (typeof value === "function" ? "$func$2$f$" : value)));
  assert.deepEqual(validateAppDefinition(plain).errors.map(String), []);
});

const page = (results, next = null) => [200, { count: results.length, next, previous: null, results }];
const at = { workspace: "w1" };

test("connecting checks the token", async () => {
  answers = [page([{ id: "w1", name: "Acme" }]), [401, { detail: "Invalid token." }]];
  await appTester(App.authentication.test, { authData });
  assert.deepEqual(calls, [{ method: "GET", url: "/workspaces/", key: "Token tok", body: "" }]);
  await failsWith(appTester(App.authentication.test, { authData }), { code: "AuthenticationError", status: 401 });
});

test("a token that cannot be sent is refused without being shown", async () => {
  const { error } = await failsWith(appTester(App.authentication.test, { authData: { token: "secret\nkey" } }), { code: "AuthenticationError" });
  assert.doesNotMatch(error.message, /secret/);
  assert.equal(calls.length, 0);
});

test("New Form Response waits for complete ones and names the answers", async () => {
  const field_responses = [{ field_id: "f1", field_label: "Email", field_type: "email", value: "ada@example.com" }];
  answers = [page([{ id: "r2", is_complete: false, field_responses: [] }, { id: "r1", is_complete: true, field_responses }])];
  assert.deepEqual(await run(App.triggers.new_form_response, { ...at, form: "f 1" }), [{ id: "r1", is_complete: true, answers: { Email: "ada@example.com" } }]);
  assert.equal(calls[0].url, "/forms/f%201/responses/?page_size=100");
});

test("New QR Code lists the newest codes", async () => {
  answers = [page([{ id: "c1" }])];
  assert.deepEqual(await run(App.triggers.new_qr_code, at), [{ id: "c1" }]);
  assert.equal(calls[0].url, "/workspace/w1/hovercodes/?page_size=200");
});

test("menus read every page", async () => {
  answers = [page([{ id: "1", title: "A" }], "https://hovercode.com/next"), page([{ id: "2", title: "B" }])];
  assert.deepEqual((await run(App.triggers.forms, at)).map((form) => form.id), ["1", "2"]);
  assert.deepEqual(calls.map((call) => call.url), ["/forms/?workspace=w1&page=1", "/forms/?workspace=w1&page=2"]);
  for (const [key, url] of [["workspaces", "/workspaces/"], ["templates", "/workspace/w1/templates/"], ["folders", "/workspace/w1/folders/"]]) {
    answers = [page([])];
    assert.deepEqual(await run(App.triggers[key], at), []);
    assert.equal(calls.at(-1).url, `${url}?page=1`);
  }
});

test("Create QR Code adds the image links", async () => {
  const input = { ...at, qr_data: "https://example.com", dynamic: true };
  answers = [[201, { id: "c1", shortlink_url: "s" }], [200, { png_url: "p", svg_url: "v" }]];
  assert.deepEqual(await run(App.creates.create_qr_code, input), { id: "c1", shortlink_url: "s", png_url: "p", svg_url: "v" });
  assert.deepEqual(calls.map((call) => `${call.method} ${call.url}`), ["POST /hovercode/create/", "GET /hovercode/c1/download/"]);
  assert.deepEqual(calls[0].body, input);
});

test("a code whose images fail is still a success, so nobody makes a second one", async () => {
  answers = [[201, { id: "c1" }], [500, {}]];
  assert.deepEqual(await run(App.creates.create_qr_code, { ...at, qr_data: "x" }), { id: "c1" });
});

test("Update QR Code and Create Short Link send what was filled in", async () => {
  answers = [[200, { id: "c1" }], [201, { id: "l1", short_url: "s" }]];
  await run(App.creates.update_qr_code, { code: "c1", qr_data: "https://example.com/new" });
  assert.deepEqual(calls[0], { method: "PATCH", url: "/hovercode/c1/update/", key: "Token tok", body: { qr_data: "https://example.com/new" } });
  await run(App.creates.create_short_link, { ...at, link: "https://example.com", slug: "menu" });
  assert.deepEqual([calls[1].url, calls[1].body], ["/link/create/", { ...at, link: "https://example.com", slug: "menu" }]);
});

test("Find QR Code gives an empty list when there is none", async () => {
  answers = [page([])];
  assert.deepEqual(await run(App.searches.find_qr_code, { ...at, q: "table 4" }), []);
  assert.equal(calls[0].url, "/workspace/w1/hovercodes/?q=table%204&include=scans");
});

test("Hovercode's own message reaches the user, and a rate limit makes Zapier wait", async () => {
  const create = () => run(App.creates.create_short_link, { ...at, link: "x" });
  answers = [
    [400, { slug: ["This slug is taken."] }],
    [403, { detail: "Your plan's limit is reached." }],
    [502, "bad gateway"],
    [429, { error: { code: "rate_limited", message: "x", retry_after: 18 } }, { "retry-after": "18" }],
  ];
  await failsWith(create(), { message: "slug: This slug is taken.", status: 400 });
  await failsWith(create(), { message: "Your plan's limit is reached.", status: 403 });
  await failsWith(create(), { message: "Hovercode answered 502", status: 502 });
  const { error, got } = await failsWith(create(), {});
  assert.deepEqual([error.name, got.delay], ["ThrottledError", 18]);
});
