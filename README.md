<div align="center">
  <img src="icon.svg" width="72" height="72" alt="" />
  <h1>dsh-btw</h1>
  <p><strong>Ask a quick side question in DeepSeek Harness without interrupting the main agent.</strong></p>
  <p>
    <a href="https://www.npmjs.com/package/@david18284/dsh-btw"><img alt="npm" src="https://img.shields.io/npm/v/@david18284/dsh-btw?color=blue" /></a>
    <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-blue.svg" /></a>
  </p>
</div>

`/btw` forks the current conversation into a read-only side thread in
[DSH-better-sidebar](https://github.com/omdsh-dev/DSH-better-sidebar)'s **Side
Chat**. The main agent keeps working, the question and answer stay out of the
main conversation, and the side agent knows it is answering a side question.

```text
/btw Where is the session fork API implemented?
```

This is an **addition** to DSH-better-sidebar's Side Chat, not a replacement:
the thread is a real Side Chat thread and keeps Side Chat's follow-ups, model
picker, archive, persistence, and “Save as new session” promotion.

## Features

- **A `/btw` row in the slash menu**, with its own Side Chat icon. Type the
  question after the command, or pick the row and type it in the composer.
- **A read-only side question.** The forked agent gets a
  `btw:side-session` system-prompt section: inherited history is reference
  context, investigation is read-only, and nothing is written back to the main
  conversation.
- **Runs alongside the main agent.** The question never reaches the main model,
  so it works while the main agent is thinking, running tools, or writing.
- **Zero main-history noise.** `/btw` is handled in the browser; the main
  conversation gets no command row and no question/answer rows.
- **Real Side Chat threads.** Continue asking inside the side thread, switch
  its model, archive it, or promote it to a top-level session with Side Chat's
  own controls.

## Requirements

| Requirement | Notes |
| --- | --- |
| DeepSeek Harness | `0.2.2-rc.3` through `0.2.x` (`engines.dsh`) |
| [DSH-better-sidebar](https://github.com/omdsh-dev/DSH-better-sidebar) | `0.33.0` or newer, enabled in the same profile |
| Web GUI | The slash row and its argument handling are client-side; CLI/headless profiles do not get `/btw` |
| Node.js | 20 or newer for the Host half |

## Install

From npm:

```sh
dsh plugin --profile web add @david18284/dsh-btw
```

Or in the Web GUI: **Plugins → Add plugin →** enter the package name. Reload
the page once (hard refresh if needed) so the client module loads.

From a local checkout:

```sh
git clone https://github.com/dli7319/dsh-btw.git
dsh plugin --profile web add ./dsh-btw
```

Uninstall:

```sh
dsh plugin --profile web remove @david18284/dsh-btw
```

## Usage

- **Inline:** type `/btw <question>` and press Enter.
- **From the menu:** type `/btw`, pick the row, type the question, and press
  Enter.
- **Follow up:** keep chatting in the side thread; every later turn stays in
  that thread.
- **Promote:** use Side Chat's **Save as new session** to turn a useful side
  thread into a normal top-level conversation.

The sidebar opens on the new Side Chat thread automatically, including when the
right sidebar was collapsed.

## How it works

1. A client command row draws `/btw` (and its icon) in the slash menu.
2. An invisible client slash source owns the grammar: Space on `/btw` enters
   command mode with the question hint; Enter on `/btw <question>` runs the
   flow directly. Nothing is sent to the Host and no command lifecycle is
   logged.
3. The browser calls DSH-better-sidebar's `sidechat.start` with an empty
   question. That creates the forked child session — seeded with the current
   conversation's log (or its compaction rebase), using the parent's model and
   agent preset — but starts no turn.
4. Before the first prompt, the browser calls this plugin's `/btw` RPC `mark`.
   The Host then applies the `btw:side-session` system-prompt section to that
   child only.
5. The browser calls `sidechat.prompt` with the question. Side Chat's own
   boundary prompt is delivered ahead of it, and the thread is renamed
   `Side: <question>`.
6. The browser opens the `sidechat` tab bound to that thread
   (`meta.threadId`), so the page follows the new question even when a shared
   Side Chat page was already open.

### What it adds to Side Chat

| Side Chat behavior | With `/btw` |
| --- | --- |
| Thread creation and seeding | Reused via `sidechat.start` |
| Boundary prompt and transcript UI | Reused unchanged |
| Follow-ups, model picker, archive, promotion | Reused unchanged |
| `/btw` menu row and argument grammar | Added by this plugin (client-side) |
| `btw:side-session` system prompt | Added by this plugin, only for `/btw` threads |
| Main-conversation history | Untouched |

Manually created Side Chat threads do **not** receive the btw system prompt.

## Privacy and data

- The question and answer are written only to the Side Chat child session; they
  never enter the main conversation or the main model request.
- The Host keeps a small in-memory set of btw thread ids for the system prompt.
  Nothing is sent anywhere else.
- The side thread uses the parent's model/provider, so the question goes to the
  same model endpoint the main conversation uses.

## Limitations

- **Read-only is instruction-level.** The model is told not to edit files,
  change external state, start subagents/workflows, or schedule tasks — the same
  approach Antigravity documents for `/btw`. The tools remain mounted; this
  plugin does not sandbox the child agent.
- **The btw marker lives in Host memory.** A DSH restart keeps the side thread
  (DSH-better-sidebar persists it), but a cold-resumed thread no longer gets the
  `btw:side-session` system prompt.
- **Web-only.** The slash row and grammar are client-side, so `/btw` is absent
  from CLI/headless command catalogs.
- If the `sidechat` tab type is disabled in DSH-better-sidebar's side-card
  settings, the thread is created but its page is not opened.

## Development

```sh
npm run check          # syntax + manifest checks
npm pack --dry-run     # inspect the published file list
```

Bundle layout:

| File | Role |
| --- | --- |
| `index.js` | Host half: the `btw:side-session` system prompt and the authenticated `/btw` `mark` RPC |
| `client.js` | Browser half: the `/btw` menu row and icon, the Space/Enter grammar, and the Side Chat create/mark/prompt/open flow |
| `cordis.patch.yml` | Bundle patch inserting the plugin row |
| `locale/` | Plugin display metadata |

To test a checkout locally, install it as a linked bundle:

```sh
dsh plugin --profile web add /absolute/path/to/dsh-btw
```

A Host-half change needs a plugin reload or DSH restart; a client-half change
needs a browser hard-refresh.

## Publishing

The package is published under the `@david18284` npm scope with public access
(`publishConfig.access`).

### Release workflow

The workflow in
[`.github/workflows/publish.yml`](.github/workflows/publish.yml) runs whenever
a GitHub **release** is published and attaches npm provenance. It uses
**npm trusted publishing (OIDC)**: no long-lived npm token is stored in the
repository. Trusted publishing is configured for repository
`dli7319/dsh-btw`, workflow `publish.yml`, with direct publishing allowed.

This repository sets `NPM_PUBLISH_MODE=publish`, so a release runs
`npm publish` and goes live after npm's short processing step. A stable release
publishes under `latest`; a **prerelease** publishes under `next`. The workflow
fails before publishing if the release tag (with an optional leading `v`) does
not match the `version` in `package.json`.

```sh
npm version patch          # or minor / major
git push --follow-tags
gh release create "v$(node -p "require('./package.json').version")" --generate-notes
```

npm refuses a version that already exists, so bump `package.json` before every
release (for example, `1.0.1` → `1.0.2`).

To validate the workflow without publishing, run **Actions → Publish to npm →
Run workflow** with **dry_run** enabled.

### From your machine

```sh
npm login
npm publish --access public       # direct publish
# or
npm stage publish                 # stage for later approval
```

### Optional token fallback

If trusted publishing is unavailable, add a repository secret named
`NPM_TOKEN`:

- a granular token with **read and write** access to `@david18284/dsh-btw` for
  direct publishing, or
- a **stage-only** token to keep the staged-review flow.

The workflow detects the secret and uses it instead of OIDC. Provenance still
applies.

### Staged publishing instead

If you prefer to review each version before it goes live, allow
**stage publish** on the trusted publisher and switch the repository variable:

```sh
gh variable set NPM_PUBLISH_MODE --body stage -R dli7319/dsh-btw
```

A release then runs `npm stage publish`. Approve it with 2FA:

```sh
npm stage list
npm stage approve <stage-id>
```

or from the package's **Staged Packages** tab on npmjs.com.

## License

[MIT](LICENSE) © 2026 David Li
