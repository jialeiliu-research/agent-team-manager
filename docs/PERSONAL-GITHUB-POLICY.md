# Personal GitHub publication rules

Personal repositories use an isolated credential store, personal author identity and an HTTPS destination owned by the approved GitHub account. Corporate repositories retain their own configuration. No shared account fallback is permitted.

Before committing, inspect the staged index for private files, runtime outputs, planning notes, credentials, suspicious secret assignments and unreviewed binary files. Before pushing, independently verify the authenticated account ID and login, destination, author and committer identity, commit messages and every reachable source tree. Removed secrets in old history still block publication. Authentication or scanning failure is a denial, not a reason to skip the check. Deletion, force pushes, tags, symlinks, submodules and LFS/binary data require separate review.

Keep implementation source, maintained usage documentation, reproducible synthetic examples and meaningful automated regression tests. Keep brainstorming, design exploration, raw or intermediate test records, local handoffs and runtime snapshots private.

Hooks are installed in the local personal configuration, with core.hooksPath selected only for the personal repository directory. They are not installed automatically by cloning this project. The reusable guard and synthetic tests are included here. The policy and authentication paths remain outside Git.

Owner-controlled local hooks can be overridden, and pattern scanning cannot prove that every possible secret or proprietary fact is absent. Inspect publication content and keep remote repositories private until public release is explicitly approved. Do not use --no-verify to suppress these checks.

Every destination repository must have an explicitly reviewed file list in the local policy. New files remain blocked until reviewed and added; they are not approved automatically. History replacement refs, grafts and shallow repositories are rejected before scanning. Inherited signing is disabled for personal repositories until an independent personal signing identity is configured and reviewed.

README illustrations are regenerated as static SVGs from source and synthetic inputs. Publication checks reject SVG scripts, remote resource references and embedded image tags. Real runtime captures remain private.
