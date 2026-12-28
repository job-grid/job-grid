import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("PWA manifest is valid and installable", async () => {
  const manifest = JSON.parse(await read("../public/manifest.webmanifest"));
  assert.equal(manifest.name, "Job Grid");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.theme_color, "#004ef5");
  assert.ok(manifest.icons.some((icon) => icon.sizes === "192x192"));
  assert.ok(manifest.icons.some((icon) => icon.sizes === "512x512" && icon.purpose === "maskable"));
});

test("PWA icons reuse the existing official logo asset", async () => {
  for (const path of ["../public/icons/job-grid-192.svg", "../public/icons/job-grid-512.svg", "../public/icons/job-grid-maskable-512.svg"]) {
    const icon = await read(path);
    assert.match(icon, /job-grid-logo\.png/);
    assert.match(icon, /#004ef5/i);
  }
});

test("service worker never caches navigations or sensitive write/API routes", async () => {
  const worker = await read("../public/service-worker.js");
  assert.match(worker, /request\.method !== "GET"/);
  assert.match(worker, /request\.mode === "navigate"/);
  assert.match(worker, /caches\.match\("\/offline\.html"\)/);
  assert.match(worker, /api\|auth\|payments\|identity\|uploads\|staff\|account/);
  assert.doesNotMatch(worker, /cache\.put\(request, copy\).*navigate/s);
});

test("PWA client registers service worker and supports user-triggered install", async () => {
  const client = await read("../scripts/pwa.js");
  assert.match(client, /beforeinstallprompt/);
  assert.match(client, /deferredInstallPrompt\.prompt\(\)/);
  assert.match(client, /navigator\.serviceWorker\.register/);
  assert.match(client, /appinstalled/);
});

test("offline fallback contains no applicant, payment, or identity data", async () => {
  const page = await read("../public/offline.html");
  assert.match(page, /You are currently offline/);
  assert.match(page, /job-grid-logo\.png/);
  assert.doesNotMatch(page, /National ID|M-Pesa|payment reference|applicant record/i);
});
