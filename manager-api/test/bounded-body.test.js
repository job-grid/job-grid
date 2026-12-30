import test from "node:test";
import assert from "node:assert/strict";
import {
  readBoundedRequestBody,
  MAX_PUBLIC_APPLICATION_MULTIPART_BYTES,
} from "../src/bounded-body.js";

test("reads a small request body without changing its bytes", async () => {
  const expected = Uint8Array.from([1, 2, 3, 4]);
  const request = new Request("https://manager.example.test/api/public/applications", {
    method: "POST",
    body: expected,
  });
  assert.deepEqual(await readBoundedRequestBody(request, 4), expected);
});

test("rejects a declared body larger than the configured ceiling before reading", async () => {
  const request = new Request("https://manager.example.test/api/public/applications", {
    method: "POST",
    headers: { "content-length": "100" },
    body: "small",
  });
  await assert.rejects(
    readBoundedRequestBody(request, 10),
    error => error.message === "request_body_too_large",
  );
});

test("rejects a streamed body that exceeds the ceiling without content-length", async () => {
  const request = new Request("https://manager.example.test/api/public/applications", {
    method: "POST",
    body: new Uint8Array(32),
  });
  await assert.rejects(
    readBoundedRequestBody(request, 16),
    error => error.message === "request_body_too_large",
  );
});

test("rejects invalid limits and requests without a body", async () => {
  const request = new Request("https://manager.example.test/api/public/applications", {
    method: "POST",
    body: "x",
  });
  await assert.rejects(readBoundedRequestBody(request, 0), /invalid_request_body/);
  await assert.rejects(
    readBoundedRequestBody(new Request("https://manager.example.test/api/public/applications")),
    /invalid_request_body/,
  );
});

test("public application multipart ceiling leaves room for multipart fields around a 5 MiB CV", () => {
  assert.equal(MAX_PUBLIC_APPLICATION_MULTIPART_BYTES, 6 * 1024 * 1024);
});
