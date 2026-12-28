

## Manager Worker CI and configuration (2026-12-28)

- [x] Added `manager-api/wrangler.toml` with the dedicated Worker name, entry point and compatibility date. It has no routes, custom domains, bindings, variables or secrets; `workers_dev = false` keeps it from being exposed through a public workers.dev hostname.
- [x] Added `.github/workflows/manager-worker-tests.yml`, a non-deploying workflow scoped to pushes and pull requests targeting `migration/business-manager-to-cloudflare`, plus manual dispatch.
- [x] GitHub Actions run [52288704129](https://github.com/job-grid/job-grid/actions/runs/52288704129) completed successfully for commit `fbdeca4250d70af15d1037590ee84c43045ab771`.
- [x] Confirmed all workflow steps succeeded: checkout, Node 22 setup, `npm ci`, repository tests (`npm test`), lint (`npm run lint`), and syntax checks (`npm run typecheck`).
- This is bootstrap/configuration CI only. It does not validate live Supabase authentication, Manager roles, CV access, data migration, or production behavior. The Worker has not been deployed and no Cloudflare resource, secret, route, DNS, Pages setting, database or AppDeploy setting was changed.
- [ ] Next gate: select an isolated staging destination and review any cost before provisioning. Keep all preview credentials and data synthetic and separate from production.
