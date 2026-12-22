# Release milestones

1. `release-prepare`: compare against the last public version, prepare the five files in a separate worktree, sign and obtain review of the exact commit. `pr-integrate` handles the version PR. Require the actual merge SHA.
2. `release-qualify`: only the original main `qualified` job on that SHA counts. Inspect its tarball and run nonpublishing validation. Qualification of the preceding feature merge is not sufficient.
3. `release-publish`: check exact tag, channel, original run and package identity. After authorization, reserve the gate and push the signed tag. Wait for owner approval. Observe upload independently from registry verification.
4. `release-notes`: verify the public bytes, prepare a draft from reviewed notes and compare six digests. Publish the page only with explicit approval. Run `audit`, then authorized `cleanup`. Record whether the gate is unset or owned by another version. Check any channel override separately.
5. Report the release URL, npm version/channel and qualification link. If any observation fails, report the last confirmed step and next safe check instead.
