import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../src/index.js";

const env = {
  SUPABASE_URL: "https://tnrdovdhlwitjzecduxa.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_synthetic_test_key",
  MANAGER_ALLOWED_ORIGINS: "https://jobs-grid.co.ke",
};

function formRequest() {
  const form = new FormData();
  form.set("full_name", "Synthetic Candidate");
  form.set("email", "candidate@example.test");
  form.set("phone", "+254700000000");
  form.set("country_code", "KE");
  form.set("city", "Kakamega");
  form.set("preferred_destinations", "[]");
  form.set("experience_summary", "Synthetic experience summary for automated tests.");
  form.set("skills", "Communication and teamwork");
  form.set("consent", "on");
  form.set("cv", new File(
    [Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])],
    "candidate.pdf",
    { type: "application/pdf" },
  ));
  return new Request("https://manager.example.test/api/public/applications", {
    method: "POST",
    headers: {
      origin: "https://jobs-grid.co.ke",
      "cf-connecting-ip": "192.0.2.10",
    },
    body: form,
  });
}

function fakeSupabaseFetch() {
  return async (url, options = {}) => {
    const parsed = new URL(url);
    if (parsed.pathname === "/rest/v1/country_options") {
      return Response.json([{ code: "KE" }]);
    }
    if (parsed.pathname === "/rest/v1/candidate_applications" && options.method === "GET") {
      return Response.json([]);
    }
    if (parsed.pathname.startsWith("/storage/v1/object/candidate-cvs/")) {
      return new Response(null, { status: 200 });
    }
    if (parsed.pathname === "/rest/v1/candidate_applications") {
      return new Response(null, { status: 201 });
    }
    throw new Error("unexpected upstream request");
  };
}

test("public application route is connected and returns a minimal success response", async () => {
  const handler = createWorker({ fetchImpl: fakeSupabaseFetch() });
  const response = await handler.fetch(formRequest(), env);
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    ok: true,
    message: "Your application has been received by Job Grid.",
  });
});

test("public application route rejects disallowed browser origins", async () => {
  const handler = createWorker({ fetchImpl: fakeSupabaseFetch() });
  const request = new Request("https://manager.example.test/api/public/applications", {
    method: "POST",
    headers: { origin: "https://attacker.example" },
    body: new FormData(),
  });
  const response = await handler.fetch(request, env);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "origin_not_allowed" });
});

test("public application preflight is explicitly POST-only", async () => {
  const handler = createWorker();
  const response = await handler.fetch(new Request(
    "https://manager.example.test/api/public/applications",
    {
      method: "OPTIONS",
      headers: {
        origin: "https://jobs-grid.co.ke",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    },
  ), env);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-methods"), "POST");
});
