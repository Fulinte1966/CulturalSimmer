import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { parse as parseYaml } from "yaml";

const root = path.resolve(new URL("../..", import.meta.url).pathname);

function workflow(name: string) {
  const source = fs.readFileSync(
    path.join(root, ".github/workflows", name),
    "utf8",
  );
  return { source, value: parseYaml(source) };
}

test("production mutations reject stale sources and never rebase", () => {
  for (const name of ["ebook-candidate", "remove-publication", "reset-test-catalog", "sync-release-changelog"]) {
    const { source, value } = workflow(name + ".yml");
    assert.equal(value.concurrency.group, "publication-catalog-mutation");
    assert.doesNotMatch(source, /git pull|git rebase|secrets.NOTIFIER_DISPATCH_TOKEN/);
    assert.match(source, /git rev-parse HEAD\^.*GITHUB_SHA.*\n +git push origin main/);
    for (const job of Object.values<any>(value.jobs)) {
      for (const step of job.steps) {
        if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/);
        if (step.run) assert.doesNotMatch(step.run, /\$\{\{ inputs\./);
      }
    }
  }
});

test("removal requires a matching completed ledger receipt", () => {
  const { source } = workflow("remove-publication.yml");
  assert.match(source, /Confirm private ledger result[\s\S]*?inventorySha256 == \$hash.*bookId == \$id.*operation == \$op.*status == "completed"/);
  assert.match(source, /failure\(\) && steps.ledger.outcome == 'skipped'/);
});

test("candidate publication keeps preview and production approval boundaries", () => {
  const { source, value } = workflow("ebook-candidate.yml");
  assert.equal(value.jobs.preview.environment, "cloudflare-pages");
  assert.equal(value.jobs.approval.environment, "ebook-production");
  assert.deepEqual(value.jobs.promote.needs, "approval");
  assert.equal(value.jobs.promote.environment, "cloudflare-pages");
  assert.equal(value.permissions.actions, "write");
  assert.match(source, /candidate_lock\.py verify/);
  assert.equal(
    (source.match(/npm run updates:archive/g) ?? []).length,
    2,
    "preview and promotion must rebuild the update archive after candidate generation",
  );
  assert.match(
    source,
    /ingest_pdf\.py generate[\s\S]*?npm run updates:archive[\s\S]*?candidate_lock\.py create/,
  );
  assert.match(
    source,
    /candidate_lock\.py verify[\s\S]*?ingest_pdf\.py generate[\s\S]*?npm run updates:archive[\s\S]*?npm run verify/,
  );
  assert.match(source, /Roll back an uncommitted canonical Release/);
  assert.match(source, /cloudflare-clean-dist/);
  assert.match(source, /gh workflow run deploy\.yml/);
  assert.doesNotMatch(source, /notify_updates/);
  assert.equal(
    value.jobs.promote.env.CLOUDFLARE_API_TOKEN,
    "${{ secrets.CLOUDFLARE_API_TOKEN }}",
  );
  assert.equal(
    value.jobs.promote.env.CLOUDFLARE_ACCOUNT_ID,
    "${{ vars.CLOUDFLARE_ACCOUNT_ID }}",
  );
});

test("publication removal requires a registered ledger and records failures", () => {
  const { source, value } = workflow("remove-publication.yml");
  assert.equal(value.jobs.candidate.environment, "cloudflare-pages");
  assert.equal(value.jobs.approval.environment, "ebook-production");
  assert.deepEqual(value.jobs.promote.needs, "approval");
  assert.equal(value.jobs.promote.environment, "cloudflare-pages");
  assert.equal(value.permissions.actions, "write");
  assert.match(source, /Verify private ledger registration/g);
  assert.match(source, /phase:"failed"/);
  assert.match(source, /cleanup-cloudflare-deployments\.mjs/);
  assert.match(source, /gh workflow run deploy\.yml/);
  assert.doesNotMatch(source, /notify_updates/);
});

test("production deployment never dispatches reader notifications", () => {
  const { source, value } = workflow("deploy.yml");
  assert.equal(value.on.workflow_dispatch, null);
  assert.equal(value.jobs.notify, undefined);
  assert.doesNotMatch(source, /notify_updates/);
  assert.doesNotMatch(source, /notify\.yml/);
  assert.doesNotMatch(source, /notify-ntfy\.yml/);
});

test("non-scheduled deployments report real-time operations state without blocking publication", () => {
  const { source, value } = workflow("deploy.yml");
  assert.match(value.jobs["ops-start"].if, /event_name != 'schedule'/);
  assert.equal(value.jobs["ops-start"]["continue-on-error"], true);
  assert.deepEqual(value.jobs["ops-finish"].needs, [
    "build",
    "deploy-cloudflare",
    "deploy",
  ]);
  assert.match(value.jobs["ops-finish"].if, /always\(\)/);
  assert.match(value.jobs["ops-finish"].if, /event_name != 'schedule'/);
  assert.equal(value.jobs["ops-finish"]["continue-on-error"], true);
  assert.match(source, /notify-ops\.yml/);
  assert.match(source, /site\.deploy/);
  assert.match(source, /"variant":"started"/);
  assert.match(source, /"variant":"failed"/);
});

test("pre-launch reset requires backup evidence, preview, and production approval", () => {
  const { source, value } = workflow("reset-test-catalog.yml");
  assert.equal(value.concurrency.group, "publication-catalog-mutation");
  assert.equal(value.jobs.preview.environment, "cloudflare-pages");
  assert.equal(value.jobs.approval.environment, "ebook-production");
  assert.deepEqual(value.jobs.promote.needs, "approval");
  assert.equal(value.jobs.promote.environment, "cloudflare-pages");
  assert.equal(value.permissions.actions, "write");
  assert.match(source, /backup_sha256/);
  assert.match(
    source,
    /catalog_reset\.py verify[\s\\\n]+--plan _catalog-reset-plan\.json[\s\\\n]+--remote/,
  );
  assert.match(source, /Wait for clean production deployment/);
  assert.match(source, /Verify anonymous access is denied/);
  assert.match(source, /catalog-reset-preview\.fulinte\.pages\.dev/);
  assert.match(source, /cloudflareaccess\\\.com\/cdn-cgi\/access\/login/);
  assert.match(source, /www-authenticate: Cloudflare-Access/);
  assert.match(source, /catalog_reset\.py finalize-remote/);
  assert.match(source, /cleanup-cloudflare-deployments\.mjs/);
  assert.match(source, /gh workflow run deploy\.yml/);
  assert.doesNotMatch(source, /notify_updates/);
});

test("Cloudflare cleanup follows API pagination without an unsupported page size", () => {
  const source = fs.readFileSync(
    path.join(root, "scripts/cleanup-cloudflare-deployments.mjs"),
    "utf8",
  );
  assert.match(source, /\/deployments\?page=\$\{page\}/);
  assert.doesNotMatch(source, /per_page=/);
  assert.match(source, /result_info\?\.total_pages/);
});

test("manual Cloudflare cleanup is scoped and requires exact confirmation", () => {
  const { source, value } = workflow("cleanup-cloudflare-deployments.yml");
  assert.equal(value.concurrency.group, "publication-catalog-mutation");
  assert.equal(value.jobs.cleanup.environment, "cloudflare-pages");
  assert.match(source, /DELETE STALE CLOUDFLARE DEPLOYMENTS/);
  assert.match(
    value.jobs.cleanup.env.CLOUDFLARE_KEEP_BRANCHES,
    /main,ebook-preview,removal-preview,catalog-reset-preview/,
  );
  assert.match(source, /cleanup-cloudflare-deployments\.mjs/);
});

test("all publication mutations share one repository-wide concurrency lock", () => {
  for (const name of [
    "ebook-candidate.yml",
    "remove-publication.yml",
    "reset-test-catalog.yml",
  ]) {
    assert.equal(
      workflow(name).value.concurrency.group,
      "publication-catalog-mutation",
    );
  }
});
