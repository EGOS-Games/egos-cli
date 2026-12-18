# Releasing

Publishing `@egos/sdk` and `@egos/cli` to npm is wired in `.github/workflows/release.yml` and **switched off**. Do all of this before turning it on.

## Before publishing is ever enabled

1. **The npm organization.** Create the `@egos` organization on npm, with two-factor authentication required for its members.
2. **A granular token.** Create an npm *granular access token* with:
   - read and write on the `@egos/sdk` and `@egos/cli` packages only (or the `@egos` scope), never all packages;
   - an expiry, and the GitHub Actions IP ranges if npm allows them.

   Don't use a classic automation token.
3. **The `npm` environment.** In the repository settings, create the environment `npm` (the publish job runs in it) with:
   - **required reviewers**: at least one maintainer must approve every publish run;
   - deployment branches limited to `main`;
   - the token as its `NPM_TOKEN` secret. Put it on the environment, not on the repository, so only an approved publish run can read it.
4. **Turn it on.** Set the repository variable `NPM_PUBLISH_ENABLED` to `true`.

## Publishing a version

1. Bump `version` in `packages/sdk/package.json` and `packages/cli/package.json`, and `SDK_VERSION` / `CLI_VERSION` to match (a test checks this).
2. Merge to `main` with CI green.
3. Run the **Release** workflow by hand on `main` and approve it in the `npm` environment. It checks the generated files, typechecks, builds, tests, then runs `pnpm -r publish --access public --provenance`, so each package carries an npm provenance attestation linking it to this repository and run.

The workflow's actions are pinned by commit SHA; when updating one, pin the new release's SHA too.
