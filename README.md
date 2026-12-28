# Meetup

One group chat for ChatGPT, Gemini and Claude on your Mac. Ask one participant to design something, invite a second to review it, then come back to the first without copying replies between apps.

```text
You       @chatgpt Design a small offline-first task tracker.
ChatGPT   I'd start with SQLite and a local change log...
You       @gemini Where could this lose data?
Gemini    Two devices can edit the same task while offline...
You       How would you resolve that?
Gemini    I'd preserve both versions until...
You       @claude Which trade-off would you choose?
```

Meetup runs a local web UI and calls the providers' command-line clients. Your existing desktop conversations stay in their original apps. Each new Meetup chat has its own shared transcript.

## Run on macOS

Use Node.js 24 or newer, npm, Git and at least one signed-in client. Install the clients from their publishers. Check that your plan covers the CLI and models you intend to use. Access, quotas and additional charges depend on your account.

| Participant | Client | Sign in | Check |
| --- | --- | --- | --- |
| ChatGPT | [Codex](https://developers.openai.com/codex/cli/) | `codex login` | `codex login status` |
| Claude | [Claude Code](https://code.claude.com/docs/en/overview) | `claude auth login` | `claude auth status` |
| Gemini | [Antigravity](https://antigravity.google/) | `agy login` | `agy usage` |

```sh
git clone https://github.com/pa-ra-kram/meetup.git
cd meetup
npm ci
npm run build
npm start
```

Open [127.0.0.1:4317](http://127.0.0.1:4317/). Choose the existing profile. Select **Models** and check sign-ins. Send a short tagged question to a signed-in participant. A labelled reply confirms that the client works.

If a CLI is outside your PATH, set `MEETUP_CODEX`, `MEETUP_CLAUDE` or `MEETUP_AGY` to its absolute executable path. Meetup also looks for `agy` in `~/Library/Application Support/Meetup/bin`. Select a different Gemini model if the default is unavailable. PDF text extraction requires `pdftotext`.

The clients used during development were Codex CLI 0.180.0-alpha.5.1, Claude Code 2.1.258 and Antigravity CLI 1.6.4. Flags and model IDs can change between releases.

## Share a Mac

Choose a profile on startup. **Add profile** creates an empty workspace. **Switch profile** returns to the picker. Each profile has separate chat history, projects, tasks, instructions, memory, model settings, provider sessions and configured MCP connections. Existing data stays with the original profile.

The default loopback installation lets anyone on the Mac choose any profile. On an HTTPS installation with the separate PIN gateway, select your profile and enter your PIN. **Switch profile** signs out the current browser. In **Profile & memory**, use **Change PIN** to set a new PIN of at least four digits. This signs out your other devices. Only the original profile can add a profile on the server.

The picker displays profile names before sign-in. All profiles share the Mac account, local filesystem, signed-in CLI accounts and subscription quotas. Use separate OS accounts for filesystem isolation.

## Control who answers

- Type `@cl` and press Tab to complete `@claude`. Use the arrow keys to choose a suggestion. Escape closes the list. Enter sends and Shift+Enter inserts a line break.
- A new chat stays silent until you mention someone. Use `@chatgpt`, `@gemini`, `@claude` or `@all`. A name on its own asks for a view on the discussion so far.
- Untagged follow-ups go to the last individual you addressed. After addressing several people, mention someone again. Check the recipient below the composer before sending.
- Use **Silent note** to add context without inviting a reply. Notes are visible in later prompts. Click the token estimate to disable automatic follow-ups for a chat.
- With several recipients, **Independent** gives them the same starting conversation. **Sequential** lets each see previous replies in that round. Mentions inside a reply never start another turn.
- Use **Message options > Ask independently** to ask a second participant the original question with the preceding history. **No history** leaves out the transcript. Shared instructions, memory and approved decisions still apply.

## Manage context

**Models** sets defaults or a one-message override. **Profile & memory** includes a prompt for collecting background from your existing chats. Review each export before adding it to the shared profile. Raw imports stay separate until you share them. Set common rules in **Instructions** and narrower rules in project or chat settings.

**Inspect context** previews the text for the first recipient. Images travel separately. Use the token estimate for conversation settings.

- **Compact now** offers editable local excerpts or a summary from a chosen participant. A provider summary sends older text to that client and uses quota.
- Automatic compaction uses local excerpts at roughly 80% of the chat budget. Excerpts can omit details. Pin important messages verbatim or record decisions explicitly. Recent messages and pins remain in context. Restore full history at any time.
- The budget estimates text usage. Provider limits vary. Meetup rejects prompts above 360 KB. Large attachments, pinned messages and tool descriptions can still exceed this limit.
- Optional provider session reuse sends missed turns to a compatible discussion session. Reset sessions in conversation settings if a client loses its place. CLI history may persist outside Meetup.
- **Branch from here** copies the conversation through the chosen message. Return a selected finding to the parent as a note. Branches share project settings and project decisions.

## Work with files

Create a project and select a trusted, specific folder. Type `#` to find a file or directory, then press Tab. Check the context before sharing source. References such as `#src/app.tsx` and `#src/` attach up to 25 text files and 200 KB per message.

**Auto** is the default for each message. Check the composer for the recipient, selected mode and whether edits will apply locally. Select Discuss, Plan or Build to keep that mode until you change it. The browser remembers the selection for each profile, chat and project permission. Review and retry drafts can override the mode for one turn. Choosing a mode never invites a reply.

| Mode | Example | What happens |
| --- | --- | --- |
| Discuss | `@all What do you think of this idea?` | Chat using the shared context. File and MCP requests require individual approval. |
| Plan | `@gemini Review the existing implementation` | Inspect an eligible text copy of the project without changing the original. |
| Build | `@claude Implement the fix` | Edit a temporary copy. The project permission controls what reaches the original. |

Auto uses local rules for clear requests and common follow-ups. A combined request such as `Check the calculation and fix any errors` or `Fix rounding. Don't change the layout.` opens a Build draft for review. Explicit review-only instructions stay read-only. With a configured folder, **Auto / Decide** asks the first addressed participant to classify an ambiguous request using the current message, recent conversation and task titles. This extra call uses quota. Inspect context previews the routing prompt. A model-selected Build produces a reviewable draft. A model decision alone cannot apply edits. With no folder, Auto stays in Discuss.

Choose **Project permission** in the project settings. Saving a permission lets addressed participants inspect eligible project text through Plan and Build across the project's chats. This can share sensitive content with providers. Older projects keep per-turn confirmation until you choose a permission.

- **Read only** limits implementation requests to inspection and disables MCP requests.
- **Review changes** keeps proposed edits pending until you inspect and apply the diff.
- **Trusted project** saves a checkpoint and automatically applies eligible text edits from an explicit Build request. Check for **Applied automatically** on the reply. Conflicts, partial results with warnings, possible deletions and large truncations stay under review. Meetup allows one active Build turn per folder, including overlapping folders in other projects or profiles on the same service. Wait for review to finish before starting another Build or applying or undoing a patch. Discuss and Plan remain available in other chats. Choose Sequential if later participants should see earlier edits.

MCP actions require approval. Trusted projects can opt into automatic checks. Automatic edits do not commit, publish or deploy. Use the shield beside the mode selector to allow native subagents for a single Plan or Build turn where supported. Codex can run sandboxed commands. Claude has a restricted set of file tools. Gemini uses Antigravity's sandbox and edit settings. Capabilities differ between clients. A working copy does not isolate an untrusted project or CLI from the host.

Review the activity and diff on the reply. Attach the diff to a message for another opinion or run a supported check against the proposed copy. **Apply changes** and **Review undo** check affected files against saved contents. If a file has changed, review a fresh proposal. Undo covers Meetup file edits only. It cannot reverse remote actions or arbitrary command effects.

The workspace copy is limited to 2,500 UTF-8 text files, 120 KB per file and 20 MB total. It skips hidden files, common secret names, symlinks and typical dependency and build folders. In Git projects it uses tracked and non-ignored untracked files. Filters cannot identify every secret. Build proposals cover creations and modifications, up to 100 files and 2 MB per proposal. Deletions and binary edits are excluded.

## Coordinate work

For example, send `@claude @chatgpt @gemini Implement a keyboard shortcut to open search and review the change.`

**Build + review** is the default for group Build requests in the composer. The first tagged participant implements the request. Each remaining recipient inspects the result in Plan mode independently. Reviewers and verification start from separate copies of the same proposed text. Compare the source identifier on each review and its check report. This identifier covers eligible source files only. It excludes dependencies and ignored files. With `@all` the order starts with ChatGPT. Tag the builder first to choose someone else. Use Independent for separate proposals that require manual selection and approval or Sequential when you want each person to see all previous replies.

**Changes** lists edits in the current chat. Applied changes reach the shared checkout. A clean pending proposal becomes the shared draft in that chat. Subsequent Plan and Build turns use a copy containing that draft. A revision combines the edits against the original checkout and keeps the previous diff in history. Apply the cumulative diff once. Use **Use checkout** to set it aside, **Use as draft** to select a pending proposal or **Archive proposal** to keep only its history. If the checkout has changed underneath a draft, select the checkout and prepare a fresh change. Independent parallel proposals require an explicit selection. No history and independent second opinions skip the active draft.


Open **Tasks** in a project chat to assign a task, set its status and record blockers or review requests. The board is shared across that project's chats, including turns with **No history**. An assignment never starts a turn. Participants can suggest updates to existing tasks. Review the proposed status and notes before saving. If someone changed the task, reopen it first.

Use **Files** below the composer to search eligible text files and insert a reference. Plan and Build prompts identify the current mode, the participant's native permissions, and up to 200 paths from the temporary copy. **Activity** shows client-reported operations, which can omit details. If Gemini hits a command denial with no detected edits, Meetup can retry once using file tools with unchanged permissions. This may use additional quota. Eligible partial edits are retained for review when a denied command interrupts a Build.

## Verify a proposal on macOS

For a Trusted project, enable **Require passing npm tests and build** in project settings. Single, sequential and team edits run both commands in an isolated copy before automatic application. Failed checks keep the change pending. Independent proposals require manual checks. Only a successful combined run on the same proposed source enables application. A changed checkout requires a fresh check. Direct file writes in Discuss are disabled for these projects. Undo still uses the saved checkpoint.

Optionally enable **Let the builder try one repair**. If verification exits with a failure, the same builder receives the output and one fresh copy of its draft. This uses additional quota. Meetup limits repair edits to the original patch paths and rejects changes to recognised test and build files. A revised draft must pass both checks. A failure leaves the draft for review without changing the checkout. Check reports include both runs when a repair was tested. The writer lock coordinates this local service only. External editors can still change files.

1. Choose **Run checks** on a pending proposal or applied edit. Applied files must still match their checkpoint. Use **Run project checks** in conversation settings to check the checkout alone.
2. Select the combined npm test and build check, or choose a single command.
3. Review the result and exit code for each command in the chat. Expand the output for diagnostics.
4. Use **Feedback to** on the latest proposal check to prepare a message to its author. Inspect the draft before sending. The draft includes the diff and latest output. Other reviewers can receive both via **Attach diff for review**.
5. Inspect the proposed changes before applying them. A successful check describes that run only. Rerun checks if other files change.

The runner uses `sandbox-exec` on a disposable text copy, with a separate copy of locally installed `node_modules` for Node checks. Install dependencies in the checkout first. It does not install packages or verify lockfile consistency. Use trusted projects only. Test scripts are executable code and their output becomes shared chat history.

Available commands are `node --test`, `npm test --offline`, `npm run build --offline` and `python3 -m unittest discover`. Each has a 90 second timeout. Node tests may bind and connect to a single temporary localhost port via `MEETUP_TEST_PORT`. Other network access is denied. macOS blocks nested sandboxes, so tests that start another sandbox run only in the host suite.

**Preview tracked Git changes** compares tracked files to HEAD and lets you inspect the diff before attaching it.

## Connect tools

1. Open **Connections**.
2. Add a trusted Notion, GitHub, HTTP or local MCP server.
3. Complete sign-in if prompted.
4. Choose **Review changes** or **Trusted project** in the project settings.
5. Select the server and participants allowed to request tools.
6. Review the exact tool and arguments before approving each request.

A successful tool result appears in the chat and can be shared on the next turn. A project URL alone grants no tool access. Use least-privilege credentials. Local MCP servers run programs as your user.

## Privacy and operation

Meetup binds to `127.0.0.1` and has no separate user login. Use it on a trusted single-user Mac. Keep it off public tunnels and shared networks. Model requests go to external providers. Check the transcript, attached data, connected tools and each client's own settings before using confidential material.

Chats, profile, memory, file checkpoints and optional connection credentials live in `~/Library/Application Support/Meetup/meetup.sqlite` without application-level encryption. Keep the data directory outside the repository. Stop the service before backing up the directory. For an isolated foreground instance, set `MEETUP_HOME` and `MEETUP_PORT` before starting.

To run at login, stop the foreground server and run `npm run deploy`. This builds an installed snapshot and registers a per-user LaunchAgent. The snapshot uses the checkout's installed dependencies. Verify the local page opens. After moving the checkout or changing client paths, finish active turns and run the command again.

```sh
# Check the service
launchctl print gui/$(id -u)/local.meetup.chat

# Stop the service
launchctl bootout gui/$(id -u)/local.meetup.chat
```

### Update Meetup from a project chat

1. Set the project folder to the checkout used for installation in the original profile.
2. Choose **Trusted project**.
3. Finish active turns across all profiles.
4. Open **Changes** and choose **Update local Meetup**.
5. Review the file list and source diff against the installed snapshot.
6. Choose **Verify and restart** to run tests and build, back up SQLite and restart the local service.
7. Reload after Meetup confirms the new version. Verify the updated behaviour and chat history.

The update includes eligible saved project files. Only approve code you trust to run on your Mac. Failing checks leave the existing app running. A startup error can restore the previous release pointer for the next launch. The backup is separate and is never automatically restored. Installer and dependency changes need manual installation. The updater does not commit to Git or publish externally.

## Development

Run `npm test` for offline regression tests, then `npm run build` for type checking and the production bundle. The tests use disposable data and simulated replies. They do not require provider accounts. The local MCP fixture exercises the SDK transport.

The React client lives in `src/`. The Node server uses built-in SQLite. `core.mjs` handles recipients and context, `intent.mjs` selects the workspace mode, `team.mjs` prepares handoffs, `providers.mjs` launches clients, and `workspace.mjs` handles project copies, checks and file review. `releases.mjs` and `launcher.mjs` manage installed snapshots. Keep credentials, private transcripts and personal defaults out of issues and commits.
