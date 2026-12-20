---
type: guide
tags: [han, en, backup]
---

# Local Git, GitHub and Bitbucket backups

**History and backup** settings apply to the active workspace. Local version history works without Git. In a supported local folder, the local Git option attaches to an existing repository or creates one with confirmation. HAN writes local commits to the `han-snapshots` branch. Check author name and email, save settings and preview the commit.

## Back up to a private GitHub or Bitbucket Data Center repository

1. Prepare a private repository with an **existing branch**. The destination `HAN/` directory must be empty for the first backup. Give each workspace a separate destination.
2. Under **One-way remote backup**, choose GitHub.com or Bitbucket Data Center. HTTPS clone URL examples are `https://github.com/team/repo.git` and `https://host/scm/PROJECT/repo.git`.
3. Enter the branch and a personal access token (PAT) with the required repository read and write permissions. Keep the token out of the URL. Test access to the private repository and branch. Bitbucket may require browser CORS configuration.
4. Review **Include attachments**. Save settings, preview the backup and check the files and deletions. Approve the first backup manually. Then enable automatic backup if desired.

## What does a remote backup contain?

Markdown files and optionally supported attachments in `.attachments` and `_assets` are written **unencrypted under HAN/**. Chats, credentials and vector indexes are outside this backup. Remote changes are not pulled into your workspace. If the branch changed, inspect the destination and preview again. Deletions require manual approval.

---

[[00 Start Here]]  ·  [[19 Version History and Recovery]]  ·  [[21 Device Sync with P2P]]  ·  [[22 Privacy and Network Access]]
