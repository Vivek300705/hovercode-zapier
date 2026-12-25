import { createRequire } from "node:module";
import zapier from "zapier-platform-core";

const { version } = createRequire(import.meta.url)("./package.json");
const API = process.env.HOVERCODE_API ?? "https://hovercode.com/api/v2"; // changed only by the tests

const addToken = (request, z, { authData }) => {
  // fetch would print a token it cannot send, so it is refused here without showing it.
  if (!/^[\x21-\x7e]+$/.test(authData.token ?? "")) throw new z.errors.Error("The API token has a space or line break. Copy it again from Hovercode.", "AuthenticationError", 401);
  request.headers.Authorization = `Token ${authData.token}`;
  return request;
};

/** The first message in an answer: {detail}, {error: {message}} or {field: ["..."]}. */
const reason = (data) => {
  if (data?.detail ?? data?.error?.message) return data.detail ?? data.error.message;
  const [field, text] = typeof data === "object" ? (Object.entries(data ?? {})[0] ?? []) : [];
  return field && `${field}: ${[text].flat().join(" ")}`;
};

// Zapier itself handles 429: it reads Hovercode's Retry-After and runs the step again.
const readErrors = (response, z) => {
  if (response.status < 400) return response;
  if (response.status === 401) throw new z.errors.Error("Hovercode did not accept the API token. Reconnect your account.", "AuthenticationError", 401);
  throw new z.errors.Error(reason(response.data) ?? `Hovercode answered ${response.status}`, "HovercodeError", response.status);
};

const get = async (z, path, params) => (await z.request({ url: API + path, params })).data;
const id = encodeURIComponent;

const everyPage = async (z, path, params) => {
  const rows = [];
  for (let page = 1; ; page++) {
    const { results, next } = await get(z, path, { ...params, page });
    rows.push(...results);
    if (!next) return rows;
  }
};

/** A hidden trigger that fills a menu. */
const menu = (key, noun, name, perform) => ({
  key,
  noun,
  display: { label: `${noun}s`, description: `Fills the ${noun.toLowerCase()} menu.`, hidden: true },
  operation: { perform, sample: { id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", [name]: "Example" } },
});

const workspace = { key: "workspace", label: "Workspace", required: true, dynamic: "workspaces.id.name", altersDynamicFields: true };
const displayName = { key: "display_name", label: "Name in Hovercode", helpText: "Only you see it." };

const codeSample = {
  id: "0acb2379-c9e3-4245-a1e3-6e542cc02637",
  display_name: "Menu, table 4",
  qr_data: "https://example.com/menu",
  qr_type: "Link",
  shortlink_url: "https://hov.to/a1b2c3",
  dynamic: true,
  created: "2026-06-01T15:02:26.343134Z",
};
const linkSample = {
  id: "b1d3f5a7-0d77-4828-95e7-1c27c603c5c9",
  link: "https://example.com/menu",
  display_name: null,
  short_url: "https://hov.to/menu",
  slug: "menu",
  domain: "hov.to",
  total_clicks: 0,
  unique_clicks: 0,
  created: "2026-06-01T15:02:26.343134Z",
};

const newResponse = {
  key: "new_form_response",
  noun: "Form Response",
  display: { label: "New Form Response", description: "Triggers when somebody completes a form." },
  operation: {
    inputFields: [workspace, { key: "form", label: "Form", required: true, dynamic: "forms.id.title" }],
    perform: async (z, { inputData }) =>
      (await get(z, `/forms/${id(inputData.form)}/responses/`, { page_size: 100 })).results
        .filter((response) => response.is_complete) // an unfinished one triggers later, when it is complete
        .map(({ field_responses, ...response }) => ({
          ...response,
          answers: Object.fromEntries(field_responses.map((field) => [field.field_label, field.value])),
        })),
    sample: {
      id: "f0a1c2d3-4e5f-6a7b-8c9d-0e1f2a3b4c5d",
      submitted_at: "2026-06-02T18:30:00.000000Z",
      is_complete: true,
      completion_time_seconds: 42,
      answers: { Name: "Ada Lovelace", Email: "ada@example.com" },
    },
  },
};

const newCode = {
  key: "new_qr_code",
  noun: "QR Code",
  display: { label: "New QR Code", description: "Triggers when a QR code is created in a workspace." },
  operation: {
    inputFields: [workspace],
    perform: async (z, { inputData }) => (await get(z, `/workspace/${id(inputData.workspace)}/hovercodes/`, { page_size: 200 })).results,
    sample: codeSample,
  },
};

const createCode = {
  key: "create_qr_code",
  noun: "QR Code",
  display: { label: "Create QR Code", description: "Creates a QR code, with links to its PNG and SVG files." },
  operation: {
    inputFields: [
      workspace,
      { key: "qr_data", label: "Link or Text", required: true },
      { key: "qr_type", label: "Type", choices: ["Link", "Text"], default: "Link", helpText: "A text code cannot be dynamic." },
      { key: "dynamic", label: "Dynamic", type: "boolean", helpText: "The link can be changed later and scans are counted. It counts toward your plan's limit." },
      displayName,
      { key: "template", label: "Design Template", dynamic: "templates.id.title" },
      { key: "folder", label: "Folder", dynamic: "folders.id.path" },
      { key: "primary_color", label: "Color", placeholder: "#111111" },
      { key: "logo_url", label: "Logo URL", helpText: "A PNG or JPEG." },
    ],
    perform: async (z, { inputData }) => {
      const code = (await z.request({ method: "POST", url: `${API}/hovercode/create/`, body: inputData })).data;
      try {
        return { ...code, ...(await get(z, `/hovercode/${id(code.id)}/download/`)) };
      } catch (error) {
        // The code exists now. Failing here would make people run the step again and get a second one.
        z.console.log(`No image links for ${code.id}: ${error.message}`);
        return code;
      }
    },
    sample: { ...codeSample, png_url: "https://example.com/code.png", svg_url: "https://example.com/code.svg" },
  },
};

const updateCode = {
  key: "update_qr_code",
  noun: "QR Code",
  display: { label: "Update QR Code", description: "Changes where a dynamic QR code leads. Printed codes keep working." },
  operation: {
    inputFields: [
      { key: "code", label: "QR Code ID", required: true, helpText: "From another step, for example Find QR Code." },
      { key: "qr_data", label: "New Link", helpText: "Only for dynamic codes." },
      displayName,
    ],
    perform: async (z, { inputData: { code, ...body } }) => (await z.request({ method: "PATCH", url: `${API}/hovercode/${id(code)}/update/`, body })).data,
    sample: codeSample,
  },
};

const createLink = {
  key: "create_short_link",
  noun: "Short Link",
  display: { label: "Create Short Link", description: "Creates a short link." },
  operation: {
    inputFields: [
      workspace,
      { key: "link", label: "Destination URL", required: true },
      { key: "slug", label: "Slug", helpText: "Letters, numbers and hyphens. Leave it empty for a random one." },
      displayName,
    ],
    perform: async (z, { inputData }) => (await z.request({ method: "POST", url: `${API}/link/create/`, body: inputData })).data,
    sample: linkSample,
  },
};

const findCode = {
  key: "find_qr_code",
  noun: "QR Code",
  display: { label: "Find QR Code", description: "Finds a QR code by its link, name, short link or tag, with its scans." },
  operation: {
    inputFields: [workspace, { key: "q", label: "Search", required: true }],
    perform: async (z, { inputData }) => (await get(z, `/workspace/${id(inputData.workspace)}/hovercodes/`, { q: inputData.q, include: "scans" })).results,
    sample: { ...codeSample, total_scans: 128, unique_scans: 97 },
  },
};

const byKey = (...parts) => Object.fromEntries(parts.map((part) => [part.key, part]));

export default {
  version,
  platformVersion: zapier.version,
  authentication: {
    type: "custom",
    fields: [{ key: "token", label: "API Token", type: "password", required: true, helpText: "It is in your Hovercode settings." }],
    test: { url: `${API}/workspaces/` },
  },
  beforeRequest: [addToken],
  afterResponse: [readErrors],
  triggers: byKey(
    newResponse,
    newCode,
    menu("workspaces", "Workspace", "name", (z) => everyPage(z, "/workspaces/")),
    menu("forms", "Form", "title", (z, { inputData }) => everyPage(z, "/forms/", { workspace: inputData.workspace })),
    menu("templates", "Template", "title", (z, { inputData }) => everyPage(z, `/workspace/${id(inputData.workspace)}/templates/`)),
    menu("folders", "Folder", "path", (z, { inputData }) => everyPage(z, `/workspace/${id(inputData.workspace)}/folders/`)),
  ),
  creates: byKey(createCode, updateCode, createLink),
  searches: byKey(findCode),
};
