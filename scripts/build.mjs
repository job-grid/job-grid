import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";

const output = new URL("../dist/", import.meta.url);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

for (const name of ["index.html", "job-types.html", "vacancies.html", "countries.html", "country.html", "for-employers.html", "submit-job.html", "apply.html", "staff.html", "staff-jobs.html", "staff-job-submissions.html", "overseas-jobs-documents-and-fees.html", "country-costs-and-processing-times.html", "documents.html"]) {
  await cp(new URL(`../${name}`, import.meta.url), new URL(name, output));
}
await cp(new URL("../styles", import.meta.url), new URL("styles/", output), { recursive: true });

// Only browser-facing modules belong in the public static output.
await mkdir(new URL("scripts/", import.meta.url), { recursive: true });
for (const name of ["components.js", "main.js", "location-picker.js", "job-types.js", "vacancies.js", "countries.js", "country.js", "apply.js", "staff.js", "staff-jobs.js", "submit-job.js", "staff-job-submissions.js", "staff-documents.js", "supabase-config.js"]) {
  await cp(new URL(`../scripts/${name}`, import.meta.url), new URL(`scripts/${name}`, output));
}

// Ship PWA assets while preserving the owner-supplied logo.\nawait cp(new URL("../public/manifest.webmanifest", import.meta.url), new URL("manifest.webmanifest", output));\nawait cp(new URL("../public/service-worker.js", import.meta.url), new URL("service-worker.js", output));\nawait cp(new URL("../public/offline.html", import.meta.url), new URL("offline.html", output));\nawait cp(new URL("../public/icons/", import.meta.url), new URL("icons/", output), { recursive: true });\nawait cp(new URL("../scripts/pwa.js", import.meta.url), new URL("scripts/pwa.js", output));\n\n// Ship the bundled country list and its required license notice with the static app.
await cp(new URL("../public/data/", import.meta.url), new URL("data/", output), { recursive: true });

// Serve the official owner-supplied PNG at the site root.
await cp(new URL("../public/job-grid-logo.png", import.meta.url), new URL("job-grid-logo.png", output));
await import("./generate-occupation-pages.mjs");
await import("./generate-country-pages.mjs");
// Add install metadata and service-worker bootstrap to every generated public HTML page.
async function addPwaMetadata(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) await addPwaMetadata(file);
    else if (entry.isFile() && entry.name.endsWith(".html")) {
      let html = await readFile(file, "utf8");
      if (!html.includes('rel="manifest"')) {
        const metadata = '  <meta name="theme-color" content="#004ef5" />\n' + '  <meta name="mobile-web-app-capable" content="yes" />\n' + '  <meta name="apple-mobile-web-app-capable" content="yes" />\n' + '  <meta name="apple-mobile-web-app-status-bar-style" content="default" />\n' + '  <link rel="manifest" href="/manifest.webmanifest" />\n' + '  <link rel="icon" href="/icons/job-grid-192.svg" type="image/svg+xml" />\n' + '  <link rel="apple-touch-icon" href="/icons/job-grid-512.svg" />\n' + '  <script type="module" src="/scripts/pwa.js"></script>\n';
        html = html.replace("</head>", metadata + "</head>");
        await writeFile(file, html);
      }
    }
  }
}
await addPwaMetadata(output);
console.log("Static site built in dist/. This build does not deploy or connect to any backend.");
