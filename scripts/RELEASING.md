# Releasing paseo-flow

## One approval after merge

1. Prepare a version branch named `dev/X.Y.Z`. Align package.json, both root version fields in package-lock.json, shared/flow-replica.ts and the version in `paseo plugin install npm:paseo-flow@X.Y.Z` in both READMEs. If the `@getpaseo` packages changed, update the supported Paseo version in both READMEs and both overviews. Push the branch and review its Windows, macOS and package jobs. Dev and PR runs produce review artifacts only.
2. Obtain the maintainer’s acceptance before opening the PR. Give the PR an English title that names the changes people notice, because GitHub writes the release notes from it. Merge the same-repository version PR into main using the maintainer account. CI retests the resulting main commit and produces a tarball and manifest with channel `release-source`. Merge nothing else into main until the GitHub Release is public.
3. After successful main CI, **Publish** verifies the exact run and the merged PR, creates a lightweight tag on that commit, then dispatches the same workflow on that tag. The tag is visible at this point. No public GitHub Release or npm upload has happened.
4. Open [Publish runs](https://github.com/YunXEE/paseo-flow/actions/workflows/publish.yml), choose the **Publish · vX.Y.Z** run and check its summary. Use **Review deployments** to approve **npm-production** once. Rejecting or withholding approval leaves the package unpublished. Approve within 30 days, before the verified package expires.
5. The approved job rechecks main and the tag, verifies the pinned tarball and publishes it using npm OIDC. Only after registry verification does the next job create the GitHub Release. It compares the uploaded archives byte-for-byte before publishing the draft. GitHub and npm consume the original main package. Neither job runs package scripts or rebuilds it.

## Configuration to keep

- `npm-production` requires maintainer review, allows version tags matching `v*.*.*` and is attached only to the npm job. The exact x.y.z check is stricter. Keep GitHub Actions enabled and allow the preparation job to create a tag and dispatch a workflow. All verification jobs are read-only. The release job has no OIDC permission.
- Use `test (windows)`, `test (macos)` and `package` as the required checks for main. The release looks for CI jobs with exactly these names.
- The trusted publisher for `paseo-flow` must allow direct npm publish from GitHub Actions, owner `YunXEE`, repository `paseo-flow`, file `publish.yml`, environment `npm-production`. No npm secret is needed. See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).
- GitHub does not recursively start ordinary workflows for token-created tags or releases. The explicit [workflow dispatch](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow) runs on the tag so the existing environment policy remains effective. The dispatch rechecks the source and requires the same approval.

## Recovery

| Symptom | Action |
| --- | --- |
| No tag or approval request | Inspect the main push run and the first Publish summary. Confirm the merged PR source, version, merge actor, CI jobs and current main SHA. Direct pushes, unrelated PRs and superseded commits are ineligible. |
| Tag already exists | The workflow reuses a matching tag and refuses to move a mismatched one. Investigate collisions before doing anything else. |
| Tag created but dispatch interrupted | Retry the preparation job, or run Publish manually on the matching version tag with the numeric main push CI run ID. A branch dispatch cannot publish. |
| An old run is waiting | Reject it. A newer main commit invalidates the pending publication even after approval. The tag stays on the older commit, so that version can’t be published from the newer one. Release the next version. |
| Missing CI artifact | Recover through CI on the exact eligible commit. Never substitute a dev archive. If npm already has a package, confirm its integrity before attempting any recovery. |
| npm timed out | Check the registry first. An identical integrity value is safe to retry. A different value fails. A newer latest tag must not be rolled back. |
| npm succeeded and Release upload failed | Re-run the failed Release job while verified files remain available. It resumes the bot-owned draft, fills missing assets and checks existing bytes. Foreign releases, unexpected assets and mismatches fail without deletion or clobbering. |

Validate the workflow before merge with `node --test scripts/release-source.test.mjs` and `actionlint .github/workflows/ci.yml .github/workflows/publish.yml`. The main-only trigger, deployment approval, OIDC exchange and public upload can be proven end to end only on an authorized real release.
