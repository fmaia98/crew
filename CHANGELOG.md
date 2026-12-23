# Changelog

Each version is a [GitHub release](https://github.com/giovaniif/crew/releases) with the signed Mac app and the Linux packages. The section for a version becomes its release notes.

## Unreleased

- Agents have a computer: a Linux desktop with a browser, files and a terminal. Watch it live on **Computer** in the sidebar or beside a conversation, take control (Cmd+V or Ctrl+V pastes from your own device) to sign in to a site, and give it back: your sessions work signed in without ever seeing your password. Tick **Computer** in a mate's or automation's connectors to give it to them. Needs a Linux host; the Docker image has everything.
- **Connect GitHub** from Connectors, the new-session page or Hosts: enter a code on github.com, and cloning, pushing and pull requests work. No terminal needed.

## 0.36.9 (2026-12-21)

- Steer every engine mid-turn, not just Claude and Codex. OpenCode, Antigravity and Grok take a queued message while they work; Gemini and other engines without native steering stop and start your chosen message when you click **Steer**.
- A mate's Slack threads now fold with a small arrow before its face. It has no box and only darkens under the pointer. The whole row lights on hover, with **⋯** at its end.
- The collapsed sidebar is a slim column of plain icons. Only the open page and the icon under the pointer are highlighted, so the Mac's glass sidebar no longer shows a stack of grey boxes. On the Mac, page headers move clear of the window buttons while it's collapsed.
- On iPhone, **+** on the home screen makes what the tab shows: a mate on Mates, a session on Sessions, an automation on Automations.

## 0.36.8 (2026-12-21)

- Live activity while a turn runs now renders on one line—the animated mate face or engine mark, shimmering current action, step count, elapsed time, and disclosure chevron—without the redundant **Working** header above it on desktop, mobile web, and iPhone.
- The docked plan progress bar now matches the composer input box width on desktop.

## 0.36.7 (2026-12-21)

- Live tool calling in both coding sessions and mate chats now shows a calm **Working** header with step count, elapsed time, and an animated shimmer line showing the current step (with your mate’s animated face or the session’s engine mark).
- Expanded tool calls, thoughts, nested subagents, and mate activity drawers now render as structured cards with command chips, lifecycle pills (**Running**, **Done**, **Failed**, **Waiting**), smooth inline expansion, and one-click copy on desktop, mobile web, and iPhone.
- On iPhone, opening a turn’s activity expands inline instead of opening a separate sheet, and coding sessions share the same live shimmer and card layout as mates.

## 0.36.6 (2026-12-21)

- Give a teammate access to one Slack bot. Open **Connectors → Slack → Manage access** or the mate’s **In Slack** dialog, search by name or @handle, and choose **Add read-only**. You can also enter a Slack member ID.
- New teammates start in **Plan only**. You can choose a different level for each person on each bot. The mate’s own permissions always set the upper limit.
- **Always allow** approves the current request and gives that person Plan only access to this bot for future requests. Existing global grants keep working. You can lower or remove someone’s access on one bot without affecting the others.

## 0.36.5 (2026-12-20)

- Fixed a race when disconnecting a personal Slack account just after a remote host reconnected. The host now applies account changes in order, so an earlier update cannot restore the disconnected identity.

## 0.36.4 (2026-12-20)

- iPhone alerts now tell you which mate or session needs attention and whether to answer a question, approve a request, review an error or read a result. They omit reply previews and approval details. With background alerts on, Apple receives the name or session title, which can include the first line of a prompt. Turn off **Show mate or session name** in Settings to hide it for that host.
- Tap an alert to open its chat, even from a mate’s Slack tab. If a remote session is still loading, Crew shows a progress indicator and lets you cancel. Update both the host and the TestFlight app for named background alerts.
- The collapsed sidebar centres the icons under the Mac window controls. In the expanded sidebar, a chevron beside a mate shows or hides Slack threads.

## 0.36.3 (2026-12-20)

- Voice mode and dictation in remote chats now send recordings to the host where Whisper is ready. This fixes silent turns when only the remote host has Whisper installed.
- Your messages in mate chats are grey again. Replies keep each mate’s colour.
- Removed the in-app bug reporter from desktop, web and iOS. Existing chats and attachments stay in place.

## 0.36.2 (2026-12-20)

- On desktop and mobile web, Slack threads now start collapsed under each mate. Select the count beside a mate’s name to see three recent conversations, or **Show more** to browse the rest.
- Thread subjects appear above the channel and time, so you can tell alerts from the same channel apart. **Show fewer** keeps the open thread visible.

## 0.36.1 (2026-12-20)

- Get iPhone alerts for approvals, errors and completed turns while Crew is in the background. On a [push-enabled host](https://github.com/giovaniif/crew/blob/v0.36.1/docs/IOS_BUILDS.md#optional-apple-push-alerts), turn on **Notify me** and **Background alerts** in Crew’s iPhone settings. Tap an alert to open its chat.
- Each host has its own notification preference. Apple receives a generic alert without chat text, commands or host addresses. Other hosts continue to use local alerts and catch up on reconnect.

- Settings, mate and automation forms, and workspace views now share a more consistent layout on iPhone, desktop and the web. Narrow process lists show the command above its metrics.
- Menus stay near their button on desktop and open as sheets on phones. Filter long lists, navigate with the keyboard, and change a task status while the plan stays open.

## 0.36.0 (2026-12-19)

- On iPhone, Automations now stays in the tab bar, with search and a shortcut to create a schedule. Mates move with their mood and respect Reduce Motion.
- Open a mate’s profile or switch between Chat and Slack. Follow the current step, then tap to see thoughts, tool output, changed files and failed steps. Approval choices stay in the conversation.
- iPhone opens the latest eight turns first. Tap Load earlier messages for more. Returning to Crew keeps a healthy connection and checks for missed approvals and finished turns on reconnect. Alerts are local and can catch up when you return to the app.
- Your messages are graphite and each mate replies in its own colour. On desktop, terminal output and inline code stay readable in the new bubbles.
- The collapsed sidebar now has shortcuts, mate faces, sessions and status badges. Expand it to open a Slack thread under the mate that handled it, even without your own Slack inbox connected.
- Slack focuses on bots. The new personal DM action is gone. Stored accounts and history stay intact. On the web, set YARD_PERSONAL_SLACK=1 on the hub to show the legacy personal inbox and disconnect controls.
- In Settings → Voice, choose a spoken language, download a free local Whisper model for a host and choose a reading voice in your browser. The Mac app and Safari now start the audio analyser during the microphone click.
- Long OpenCode mate chats, including DeepSeek, start the next message with a short recap once OpenCode reports 200,000 context tokens. Your chat and the mate’s notes stay in place.

## 0.35.2 (2026-12-18)

- Engines installed or signed into outside Crew after the daemon started (Codex, OpenCode, Grok) now load their model list automatically when Crew checks engine status, so their accounts unlock in the picker without restarting the host daemon.

## 0.35.1 (2026-12-10)

- Antigravity has a chip in the usage bar: its 5-hour and weekly limits for each model group (Gemini models, and Claude and GPT models), with when each resets, read from the Antigravity CLI's own `agy usage` without spending a turn. They show on its card and on Subscriptions, and Refresh reads them again. It needs Antigravity CLI 1.5.22 or newer and covers its default sign-in; added Antigravity accounts can't report limits yet. Gemini still reports none.
- Long limit names in a usage card wrap to a second line instead of being cut off.

## 0.35.0 (2026-12-10)

- Antigravity is a new engine: Crew drives Google's official Antigravity CLI (`agy acp`) like Gemini, on your own Google sign-in. It lists its models with their efforts, follows Ask first, Accept edits, Plan and Full access, shows the questions it asks as a question card, and resumes its sessions after a restart. Sign in from a terminal on the host (`agy login`); added accounts get their own Antigravity profile and their own sign-in command. Install it with `curl -fsSL https://antigravity.google/cli/install.sh | bash`.

## 0.34.0 (2026-12-10)

- The iPhone home is mates first: a glass header with the host and the new-mate and more pills, the mates that need you above the rest, a 56 px animated face per mate showing its state (idle, thinking, working, waiting on you, blocked, done), the line it said last, and a floating glass bar for Mates, Sessions and Automations with search beside it. Sessions that need you keep the top of the home, pinning still puts a session or a mate first, and the palette row is the phone drawer's.
- The sidebar is the mates and sessions alone: its heading keeps the name and the collapse button, the back and forward arrows are gone (⌘[ and ⌘] still walk the history, and a phone's page bar keeps its arrows), and the collapsed rail's button sits at the left.

## 0.33.9 (2026-12-08)

- Pin a mate’s Slack thread or DM from its Slack sessions list and reopen it from Pinned in the sidebar.
- Mate faces and color pickers use brighter Grok Bot swatches. Replies use lighter tints of the same colors with readable text and links, and you can still pick a custom color.
- Open Review next to a session’s pull request to read the changes alongside the session’s history, then ask about a change or leave a comment on a line.
- Edit Canvas Markdown documents on iPhone and iPad.

## 0.33.8 (2026-12-08)

- Hand over work to another Crew host, or link sessions from the sidebar menu and by dragging them into a conversation. Continuations appear under their source, including pinned sessions.
- Claude sessions automatically resume after a five-hour quota reset.
- Mates use lighter, matching face and chat bubble colors. Choose a custom color and Crew picks readable text.
- On iPhone, the home filters align with the feed and pinned sessions show when they are working. Long mate replies have expandable previews, successful tool steps collapse, and failed commands stay visible.
- On iPhone and iPad, open Canvas boards, diagrams, images, and checklists from the conversation. Edit boards and Mermaid diagrams, mark up images, and keep the active plan in view.
- Edit Markdown and Mermaid from the workspace, convert Mermaid diagrams into editable boards, and export architecture boards as editable Excalidraw files.
- Slack mates open directly into their conversations. Agent conversations and approvals remain available through their existing controls.
- The desktop composer keeps the OpenCode model picker visible for long model names.

## Unreleased

- The sidebar is the mates and sessions alone: its heading keeps the name and the collapse button, the back and forward arrows are gone (⌘[ and ⌘] still walk the history, and a phone's page bar keeps its arrows), the search row is the phone drawer's, and the collapsed rail's button sits at the left.
- The iPhone home is mates first: a glass header, the mates that need you above the rest, a 56 px animated face per mate with its state (idle, thinking, working, waiting on you, blocked, done), the line it said last, and a floating glass bar for Mates, Sessions and Automations with search beside it.
- Open and update Canvas checklists on iPhone. The active plan stays above the composer while the agent works.
- Open architecture boards in the iPhone and iPad app. Pan and zoom, switch between Sketch and Clean, review earlier turns, and edit or export the board.
- Fit Canvas images to the screen or view them at actual size. Mark them up on iPhone and send a flattened PNG to the session’s agent.
- Browse Canvas images on iPhone with a filmstrip, pinch-to-zoom, and a slider that reveals a second image.
- Edit Mermaid source with a live preview in native Canvas and open the diagram as an editable architecture board.
- Open Mermaid diagrams on iPhone to pinch, pan, and inspect their source.
- See Canvas artifacts in iPhone conversations and tap a card for its title, kind, and desktop viewing instructions.
- Edit Markdown files from the workspace with a live preview. Ask the agent to rewrite a selection, review its changes paragraph by paragraph, and save the result to the session folder.
- Open Mermaid flowcharts, sequence diagrams, and statecharts as editable boards. Nested states and their transitions carry over.
- Open Mermaid diagrams from the thread, edit their source beside the preview, and see the offending line when a diagram cannot render. Linked Mermaid files open in Canvas, and Pele renders large statecharts.
- Architecture boards open fitted to the full diagram, including group frames. Board tool calls show a short summary with expandable JSON.

## 0.33.7 (2026-12-07)

- Crew no longer queues a second copy when Slack echoes a message you sent to a mate.
- Open **Linked sessions** from the branch icon in a session header to follow handoffs, including archived sessions. Start a linked session with another provider on the same project, or link an existing session.
- Check off, edit, and reorder Claude and Codex plans in Canvas. Edits reach the agent on its next turn.
- Open a session image to browse its gallery, compare images, and send a marked-up copy to the agent.

- A design in progress shows in the thread of the session it is for: which account it runs on, a link to the project in Claude Design, how many frames are drawn, and a small preview of each as it lands. Its sidebar row counts the frames too.
- Picking the Claude account for a design shows each account's plan, login, what is left of its 5-hour and week usage, and whether it can make Claude Design projects. An account running low says when it resets. Remember for the repo can be unticked.
- When a design's Claude account runs out of usage, its card says which limit ran out, when it resets and how far the design got. Continue on another account starts a new design session from the same brief and the frames so far; Wait for reset keeps it where it is.
- Review a Claude design in Crew: each round is a design card in the design session, which opens beside it on a wide screen. Switch rounds, show Desktop, iPhone or both, and click a frame to pin a comment; Ask for a revision sends your words and the round's pins to Claude.
- Pick a direction to hand a design back: Claude writes a short spec (tokens, components, states, what to build), and the session that asked gets the frames, the spec and your comments, as a card and in its agent's context. The design's sidebar row says "done · picked B".
- Agents can draw and update architecture boards that open from the session thread into Canvas.

- A design in progress shows in the thread of the session it is for: which account it runs on, a link to the project in Claude Design, how many frames are drawn, and a small preview of each as it lands. Its sidebar row counts the frames too.
- Picking the Claude account for a design shows each account's plan, login, what is left of its 5-hour and week usage, and whether it can make Claude Design projects. An account running low says when it resets. Remember for the repo can be unticked.
- When a design's Claude account runs out of usage, its card says which limit ran out, when it resets and how far the design got. Continue on another account starts a new design session from the same brief and the frames so far; Wait for reset keeps it where it is.
- Review a Claude design in Crew: each round is a design card in the design session, which opens beside it on a wide screen. Switch rounds, show Desktop, iPhone or both, and click a frame to pin a comment; Ask for a revision sends your words and the round's pins to Claude.
- Pick a direction to hand a design back: Claude writes a short spec (tokens, components, states, what to build), and the session that asked gets the frames, the spec and your comments, as a card and in its agent's context. The design's sidebar row says "done · picked B".
- Download an architecture board as an editable Excalidraw drawing.
- Pan and zoom architecture boards, drag nodes, add sticky notes and sketches, ask the agent about a selected node, and review changes by turn.
- Agents can draw and update architecture boards that open from the session thread into Canvas.

## 0.33.6 (2026-12-07)

- Crew home focuses on mates and sessions. Personal Slack DMs and channels are out of the desktop sidebar and iPhone home. Mate DMs, Slack thread sessions, and approvals are still available.
- Connectors shows the combined list once the selected accounts finish checking and keeps the current cards visible during refresh.
- Channel mutes set in Crew carry across devices and restarts. Mentions still count.
- Start a Claude Design sub-session from a design brief in your conversation or from the composer. Crew saves each round of design frames for review.
- Open Canvas artifacts from conversation cards and review them beside the chat. Architecture boards gain automatic layout and a hand-drawn preview.

## 0.33.5 (2026-12-06)

- The Mac window controls have more padding above them, with the sidebar expanded or collapsed.
- Crew keeps one Mac window open for the same local service, even if macOS launches a second copy after an update.

## 0.33.4 (2026-12-05)

- On macOS, the window controls sit above the sidebar navigation and the conversation reaches the top edge of the window. You can drag the window from the space beside the controls.
- Open a mate’s Slack sessions directly from the conversation header to find the channels and threads it’s working in.
- Mate replies use dark bubbles in all eight mate colors, with white text, links, and inline code.
- The iPhone and iPad beta adds an in-app bug reporter and keeps the All filter fully visible on the home screen.

## 0.33.3 (2026-12-04)

- Open a session image to browse the full filmstrip, compare two images and send a marked-up PNG to the agent.
- Claude and Codex plans appear as editable checklists. The current step and progress stay above the reply box while the agent works.
- Canvas artifacts stay in the conversation as cards. Open one in the workspace, expand it to Canvas with chat on the side, or open its full-screen view on a phone.
- Crew waits for the old Mac app process to quit before reopening after an update, so an update restart only requests one window.
- Mate replies use light tints of their colors with high-contrast text, links and inline code across all eight colors.
- Slack read markers catch up on reconnect. Unread channels have a dot, and the selected conversation has a leading bar.
- Use the bell in a Slack channel’s Crew header to hide it on this device. An unread direct mention or channel-wide tag brings it back. Search can always open it for unmuting.

## 0.33.2 (2026-12-04)

- Use **⌘[** and **⌘]** to go back or forward through Crew on a Mac. Use **Ctrl+[** and **Ctrl+]** on Linux and Windows. The shortcuts work from the composer, and terminals keep their bracket keys.
- Mate replies in Crew's web and desktop app appear in compact bubbles that use the mate's color. Mates are prompted to keep replies short unless their instructions call for more detail.
- Crew detects a silent Slack connection after about 30 seconds so it can reconnect sooner and catch up on missed messages.

## 0.33.1 (2026-12-04)

- **Approvals in one place.** A new Approvals page lists everything waiting on you, across your mates and hosts: commands and edits to allow, questions to answer, and people asking to talk to a mate. Each shows who is waiting, where it came from, for how long, and you answer it right there. The sidebar counts them while any wait, and Cmd-K finds the page.
- **Mates tell you when they wait.** A mate stuck on an approval in a channel or alert sends you a Slack DM from its own app with what it needs and a link back, with Allow and Deny buttons for commands. It reminds you after 15 minutes, then hourly, and the DM says how it ended once answered.
- **Your prompts read as you in Slack, wherever the mate runs.** Your Mac shares your Slack identity with your hosts, so a prompt to a mate on a server, sent from the Mac, the iPhone or a browser, posts in its Slack DM with your name. Connectors says, per host, which way it posts.
- **The Mac app is called Crew in Finder too.** An app updated from Switchyard renames its folder to Crew.app and reopens; if its background service runs from the old folder, it asks once to restart.

## 0.33.0 (2026-12-03)

- **The app is Crew, and its agents are mates.** The window, the sidebar, the pages, the docs and the repository say Crew; the named agents you talk to are mates, in the sidebar's first section, on their page and everywhere a label names them. Searching Cmd-K for "agents" still finds them, as the old name still does.
- **A new top for the sidebar.** Back and forward sit in one short line with the name, and the command palette is a field you can see ("Search or jump to… ⌘K") instead of a word with a key after it.
- **A new icon:** three mates joined to each other, in the Mac and iOS apps.
- **On a phone, the bug reporter no longer sits on Send.** It starts at the top of the page at phone width, where the composer's Send and Save buttons are not underneath it.
- **Mates' Slack threads always start.** A busy disk no longer counts as an overloaded host: the check that holds new sessions now measures real CPU use, not the load average, and still waits when memory is short. A session a mate opens for a Slack thread or alert never waits in that queue at all; it starts at once and notes the pressure it went past.
- **See a mate's Slack sessions.** Manage mates → Slack sessions lists each thread a mate is working: where it came from, whether it is running, idle or waiting (and why, for how long), its CPU and memory, and the PRs it opened, with stop, start, archive and restore. The conversation and the sidebar are unchanged. The host's Sessions tab also marks an ordinary session stuck in the queue for more than five minutes.
- **A watched alert's triage is posted in the alert's thread** again, through the mate's own app, and never in its DM; a watched notice no longer gets a check mark.
- **What you type in Crew reads in Slack as you.** A prompt sent from Crew to a mate's DM is posted with your own Slack account when it is connected, instead of the mate's app with a "from Switchyard" line.
- **Import all Slack channels at once**, from Connectors → Slack → Channels, and the channel list's scrollbar no longer runs into the switches.
- **Import new channels on their own.** A switch next to Import all brings in every channel you join from then on, at its first message or within two minutes, with no change to your Slack app.
- **Slack messages arrive at once.** Each conversation now has its own lane, so a DM no longer waits behind a busy channel or a slow Slack lookup, and a new message shows before the sender's name is fetched.
- **Voice works, in the browser and the desktop app.** Dictation and voice mode record in the page and the host turns your speech into text with a local Whisper model, about a second for a short sentence, with no API key and nothing leaving your server. A host without it hands the audio to a connected host that has it; English by default, `YARD_VOICE_LANGUAGE` picks another. The Linux installer sets it up.
- **A mate's Slack DM is the mate.** The DM with a mate's own Slack app no longer shows as a second item: it is the mate's row, links to it open the mate's conversation, and reading one marks the other read.
- **Named group DMs keep their name.** A group DM you named in Slack shows that name in the sidebar, the header and the composer, and a mate's thread in it says the name instead of an `mpdm-` code.

## 0.32.0 (2026-12-03)

- **The Mac app's sidebar is the system's glass.** The window is see-through with macOS's own sidebar material behind the page, so the sidebar reads as glass over whatever is behind the window. Only the sidebar and its rail go clear: the conversation, workspace, bars and dock keep their colour, and browsers and Linux/Windows builds look exactly as before.
- **Messages say the hour they were sent.** Under a bubble, and above each answer — beside the agent's name in an agent's conversation — with the hour on your own clock. Logs from older versions have no clock and show none.
- **Agents are the sidebar's first section**, above Pinned and Sessions, and the green status dot on the Agents heading is gone. The agent rows keep their own marks and unread state.

## 0.31.0 (2026-12-02)

- **Back and forward moved into the sidebar.** The arrows open the sidebar's heading, at the left before the name, and no strip stands over the page: every page keeps the top row of the window. On a narrow window they sit in the page's bar beside the sessions button, and a collapsed sidebar keeps them in its rail.
- **Slack reads as Slack in an agent's conversation.** A watched channel's notice shows each message the way Slack showed it — who wrote it, when, the words, a link — instead of the tags yardd wraps around it for the agent. A person it mentions reads by name, in the notice and in the agent's answer.
- **Voice says why the app's window cannot listen.** Pressing the microphone or voice mode in the desktop app now explains that its window has no speech recognition, points at Safari or Chrome and at the Mac's own dictation, and offers a link that opens this page in a browser, where voice works.
- **A lost Codex thread no longer ends a session.** When the app's Codex server no longer knows a conversation's thread (a replaced server, an account change, a lost rollout), the next message opens a new thread, says so once, and carries the conversation over instead of failing every message with "thread not found".
- **No more overload banner.** A line over the sidebar named the load and the biggest session on every screen; the host's System tab says it now, with the episode, its peaks and a link to each session. A turn that stalls while the host is overloaded still says why in its thread.

## 0.30.1 (2026-12-01)

- **Bug reports still reach the fixer after a rename.** The floating reporter looks for the agent called Fixer first, then for the one whose instructions say it handles bug reports, so renaming that agent no longer sends reports nowhere.

## 0.30.0 (2026-12-01)

- **Report a bug without leaving the app.** A floating button on every page captures the screen as you see it, takes more pictures by drag and drop or the file picker, and sends a short note to the Fixer agent, which reproduces the problem, fixes it, proves it and lands the change. Drag the button anywhere; right-click it to hide it, or turn it off in Settings → Bug reporter and turn it back on there.
- **The Fixer agent** is created on the server with the same model as the coding session and no Slack: your report opens its conversation with the screenshots and its PR link appears there when the fix ships.

## 0.29.0 (2026-12-01)

- **Updates no longer stop your sessions.** Engines and terminals run in a small keeper process that outlives the background service. Updating Crew, or the server it runs on, no longer kills a turn in flight or a terminal: they carry on where they were, and a turn cut by a crash finishes too. Approvals waiting before the update are still there, and terminals keep their scrollback. A reboot still ends running work, as before.
- **The first update from an older Crew still stops turns once.** The restart that installs this version stops the old service, which has no keeper; after that, updates are seamless. The app and the installer say which one happened.
- **Connectors list the apps you have, not the marketplace.** A Codex account's app-server returns thousands of marketplace apps; Connectors drew all of them. It now shows the account's installed apps, so the page opens and scrolls normally. Search still reads everything.
- **Slack threads read like the conversation.** Threads keep live messages from channels you have not imported, previews show Slack formatting and authors, a thread opens beside the agent's work, and attachments open from the conversation. Pictures get a full-size preview.
- **The iPhone and iPad app** shows agents' real faces, suggests skills with `/` in the composer, opens attachments in a preview, and keeps a Slack conversation beside the agent working in it.

## 0.28.3 (2026-12-01)

- **Mark agent conversations unread.** Use the agent's sidebar menu to mark a conversation read or unread. Opening it clears the unread badge. The action menu takes up less space.
- **Slack previews and profile photos are back.** The sidebar shows message previews and people’s photos again, and the New session menu is more compact.
- **Slack replies reach agents across hosts.** Replies from Crew follow the thread to the agent on the host where it runs.
- **One home feed in the iPhone and iPad app.** Sessions, Slack, and agents share a searchable feed. Compose opens a menu, Automations has a row under the title, and iPad keeps the feed beside the open conversation. New sessions show the project name, and the workspace offers Terminal and Processes.

## 0.28.2 (2026-11-30)

- **Your @mentions from Crew reach agents.** Tagging an agent in a Slack thread from Crew's reply box now wakes it, the same as a tag sent from the Slack app. Posts from other bots and integrations are still ignored.
- **Filter what a channel watch wakes an agent for.** Each agent's Slack channel watch takes an optional phrase (case-insensitive), so only matching channel messages start a turn. Direct mentions and replies in its threads still always reach it.

## 0.28.1 (2026-11-30)

- Align the sidebar controls and open a Slack DM or create an agent from the New session dropdown.
- Pin Slack conversations and agents alongside sessions, or put them together in a named group. Slack and agent placements are saved per browser.
- Open Slack's Threads view to find synced threads and mentions, and jump straight to the relevant message.
- The OpenCode usage chip reads Go limits from signed-in OpenCode 2 accounts.
- Keep using Connectors during Slack imports. Connector checks run independently across engines, so a slow check on one engine leaves the others available.

## 0.28.0 (2026-11-30)

- **Turn off an agent's channel watching.** An agent's Slack dialog has a "Watch the channels it is in" switch, and an agent turns it off when you tell it "stop watching". Off, new messages in its channels no longer reach it, while @mentions, direct messages and replies in its threads still do.
- **The Unread button works like Slack's.** It appears only when an unread conversation is scrolled out of view, on that edge of the sidebar (↑ or ↓ Unread), and a click scrolls to it.
- **Slack channels count only mentions.** A channel with new messages is just bold; its number counts only the messages that mention you (or @channel, @here, @everyone). Direct messages keep their count.

## 0.27.1 (2026-11-30)

- **Find conversations that need you.** Cmd+K puts action requests and new replies first. An Unread button at the bottom of the sidebar opens that list, including replies from agents.
- **Server status is at the right of the bottom bar.** Click the chip to open Hosts. Archived sessions are available from the sidebar’s ellipsis menu.
- **Slack file previews recover missing details.** Crew looks up shared files with incomplete metadata and tries the original image when a thumbnail is unavailable.
- **Open Notion previews in Codex.** Click Open Notion preview to load the embedded page. Crew routes the preview’s callbacks to Notion.

## 0.27.0 (2026-11-30)

- **Preview diagrams in the workspace.** Open HTML diagrams with zoom and a source view, and preview standalone Mermaid and SVG files alongside the conversation.
- **Downloads are easier to find.** The Mac app reveals completed workspace downloads in Finder.
- **Find OpenCode models faster.** The picker groups them by provider, shows readable names, and keeps search visible. OpenCode 2 offers effort selection on models with variants.
- **See OpenCode Go limits in the bottom bar.** Connected Go accounts show their 5-hour, weekly and monthly usage and reset times.

## 0.26.0 (2026-11-30)

- **Pictures, videos and files in Slack.** A shared picture shows in the conversation and opens larger on a click. A video or a sound plays when you press Play, and any file has Save and a link to it in Slack.
- **Share files from Slack's reply box.** Attach up to ten files with the paperclip, a paste or a drop, and they go to Slack as you, with what you wrote as the comment.
- **One approval in Slack first.** If you connected Slack before this version, the Slack card on Connectors has an Allow files row: it updates your Slack app and gives you the link to approve it again. Until then, files stay a line with a link to Slack.
- The first start after this update loads your Slack conversations once more, so pictures in messages you already have can show.

## 0.25.0 (2026-11-29)

- **Usage is a bar along the bottom of the window.** Every account has a small chip with its fullest limit and the resets it holds, all visible at once. Click a chip for that account's card: every limit with when it resets, and its resets. The sidebar's Usage row is gone.
- **See and use your limit resets.** Claude's free full reset and Fable resets now show up, next to Codex's full-reset credits. Use spends one after asking first, says what it refills, and the limits drop to 0%. The reset that expires first is marked.
- **Connectors, rethought.** One card per service, whatever accounts and engines list it, under Needs you, Connected or Available. Sign in from the card, and choose which agents and automations may use it. OpenCode, Grok and Gemini sessions get connectors too: Crew signs them in and holds the tokens for those engines.
- **Agents can ask for a connector.** A chat or agent that needs one shows a connect card in the conversation; Connect or Not now tells it, and it carries on. Only you can allow it.
- **Slack reads like Slack.** Pictures, one line per day, alerts and app messages as cards with their fields, a thread pane you can resize, and a reply box with formatting, links and real @mentions of people. Filter, sort and star your Slack conversations, and the first import says what it brings in.
- **Every sidebar list folds:** Pinned, Sessions, Slack and Agents, each still showing what waits for you.
- **Slack agents are simpler to set up.** They can @mention anyone in the conversation (never @channel or @here), and they watch every channel their app is added to, with no list to keep.

## 0.24.1 (2026-11-27)

- **OpenCode 2 models appear in New session.** Crew now lists your host's OpenCode models, including OpenCode Go, and applies the selected permission mode to OpenCode 2 sessions.

## 0.24.0 (2026-11-27)

- **Your Slack in Crew.** Connect your own Slack account from Connectors. Your direct messages show up in a Slack section of the sidebar, along with the channels you choose to import. Read them, react and reply as yourself, and type `@` in the reply box to call one of your agents. This replaces the old shared Crew bot.
- **Agents in Slack do more.**
  - Each DM or thread with an agent gets its own conversation, and anyone there can talk to it. When someone you haven't approved asks it to use a tool, it waits for you.
  - Agents can watch channels you pick, such as an alerts channel, and act on new messages and alerts there.
  - They can post later in a thread they were asked in, for example "tell us here when it's deployed".
  - You choose which people an agent may mention.
  - They no longer answer thread replies meant for someone else.
- **Agents live on the host they run on.** Every Mac that adds the host lists its agents, and a server's agents keep answering in Slack while your Macs sleep. To move an agent, pick another host in Edit.
- **The model picker shows the models your Claude plan has**, Fable included. The list comes from Claude Code for each account and refreshes daily.
- **Overloads are recorded and named.** When a host runs out of memory or its load goes above its cores, a banner says which session or process is the main cause. A turn stalled by the overload says so, and Hosts keeps a 7-day history.
- **Usage shows every limit and when it resets** for every engine and account, including Codex's full-reset credits and Grok's credit allowance.
- **Questions from Claude and Codex show as a question card.** Your answers now reach the agent. Before, it was told you didn't answer.
- **Copy buttons** on commands, code blocks and tool output.
- **Finished sessions release their engine.** After 5 quiet minutes a session's engine stops and drops its connections, such as those to MCP servers. If Codex's app-server dies, Crew restarts it.
- **Fixed:**
  - Subagents still working after their turn stay in view, and the conversation says so.
  - If the connection to a host drops before it answers, the window says so at once. Before, it waited forever or until a timeout.
  - A double click on Delete, Remove, Disconnect, Stop or Force kill only asks for confirmation. Nothing is removed or stopped by accident.
  - A Claude Code login left open in a closed tab ends after 15 minutes.
  - On a phone: no keyboard hints in the drawer or the Go to palette, the "Delete session?" title stays readable, and a step's state stays on one line.
  - Automations: a second click on Run now runs it again.

## 0.23.0 (2026-11-26)

- **Install the iPhone app from a public TestFlight link.** The iPhone card on Hosts now has Install with TestFlight, so you no longer need an invitation. You can join once Apple approves the beta.
- **The iPhone setup QR code works before the app is installed.** It used to hold a `switchyard://` link, which the iPhone Camera ignores until the app is installed, so scanning it showed nothing. It now opens a small page in Safari. **Open in Crew** opens the app with your host filled in. If the app isn't installed yet, the page explains how to get it from TestFlight.
- **Old worktrees are cleaned up after archived runs that never opened a PR.** A worktree goes away once all of its sessions are archived, nothing is running in it, it has no uncommitted changes, and its commits are already on another branch. Each session there gets a note saying why.
- **Fixed:**
  - An archived session waiting for approval says so. The collapsed Archived section in the sidebar shows the approval dot, and the Sessions page reads "Archived · <status>" instead of just "Archived".
  - New session: a typed path under a folder that doesn't exist names that folder, and no longer offers to use it.

## 0.22.0 (2026-11-25)

- **A native iPhone app, with Liquid Glass.** Crew for iPhone and iPad is rebuilt in SwiftUI for iOS 26 and talks to your host directly. Sessions are grouped into Needs you, Working, Pinned and Recent, with search, swipe to pin or archive, and your host's CPU and memory. Replies stream in with formatting, thinking and tool steps (a subagent's steps nested under it). Approvals are cards with Allow once, Always and Deny, and the reply box is a floating glass bar with attachments, dictation, Stop and voice mode. Start sessions from the phone: pick the engine, model, folder, worktree and permission. Terminals, changes and pull requests open the host's page from a session's menu. It needs iOS 26 or later; install it from TestFlight.
- **Voice mode works on the iPhone, in Safari and in the Mac app.** It used to ignore everything you said after it read its own greeting or an answer, so it never sent anything there. On the iPhone, dictation and voice mode now run natively (speech is recognized on the phone when it can be), and you can talk over an answer to interrupt it.
- **Set up the iPhone app with a QR code.** On Hosts, the iPhone card shows a QR code for your host's address. Point the iPhone's Camera at it and Crew opens with the address filled in. The card says which phone is connected now, or when one was last seen. The phone icon in the header goes away once a phone has connected to any of your hosts. Before, the Mac app showed an empty address box and a link that did nothing on a Mac.
- **Fixed:** a subagent working in the background keeps its session marked as working.

## 0.21.0 (2026-11-25)

- **Agents in the sidebar, like direct messages.** A new Agents section at the bottom of the sidebar lists every agent with its face and name. Its badge shows when it is working, needs you or has an answer you have not read. Click one to open its conversation.
- **Updates no longer interrupt you.** The app installs a new version in the background without a dialog. Then the menu item reads "Restart to Update to X.Y.Z…" and Crew shows a small "ready" notice with What's new. Open it to see the release notes and Install and Restart, or Later. "Check for Updates…" now gives one clear answer.
- **Releases are one step** for whoever makes them: write the changelog, run `scripts/release.sh X.Y.Z`, and the release publishes itself once its checks pass.

## 0.20.0 (2026-11-25)

- **Comment on parts of an answer.** Select text in an agent's answer and choose Comment. Each part gets its own card with its own comment, numbered when there are several, and is highlighted in the answer until you send. The agent receives each part with your comment under it, so comments no longer get mixed up.
- **You see what the agent wrote while it worked.** Messages an agent writes between its steps stay in the conversation after the turn ends; only the tool steps fold into a line.
- **Sending scrolls to your message.**
- **Agents look alive.** Faces are friendly 3D characters that breathe, blink, look around, follow your pointer and hop, and look busy while the agent works.
- **Agent names can have spaces**, like "Custom Domains Triage". You mention it as `@Custom-Domains-Triage`; mentions you already wrote keep working.
- **Set up an agent from its own page.** The chat box has the server, model, account, effort and permission pickers. Click the face to change face and colour, or click the name or description to edit them in place.
- **Simpler Slack setup for an agent's own app.** Paste the configuration token, approve in Slack (it comes back to Crew on its own, also from the Mac app), then paste the connection token. Renaming an agent renames its Slack bot, and its face becomes the Slack app's icon.
- **Fixed:**
  - Agents' folders no longer show up as recent folders or the default folder in New session.
  - A turn that ran a subagent says "Ran 1 subagent", not "1 other step".
  - Removing an account in use names the sessions that use it, archived ones too.
  - Subscriptions offers Sign in for an account that needs it, and Sign in opens that account's host.
  - Sidebar: a collapsed group shows when one of its sessions waits for approval, and its session count stays readable.
  - Automation cards keep the next run in view when the schedule has a window.
  - On a phone, error banners and the Add host button no longer push their buttons off screen.

## 0.19.0 (2026-11-24)

- **New agents set themselves up.** New agent opens a conversation instead of a form: tell the agent what it's for, and it picks its own name, writes its description and instructions, and chooses a face, colour and model. It can't give itself your project folder, more access or a place in Slack: it asks, and you answer with a button above the reply box. Edit is still there for changes by hand, or just tell the agent what to change.
- **Each agent can have its own Slack app**, so people @mention it by name. Choose Add to Slack in the agent's header:
  1. Paste a Slack configuration token (once per workspace).
  2. Crew creates the agent's app.
  3. Approve the install in Slack.
  4. Paste the app's connection token.

  Whoever installed it can ask right away. The shared Crew bot on the Connectors page still works as before.
- **Faces come alive.** Agents' faces blink and glance around, look busy while the agent works, and hop when you point at them. They stay still if your system asks for reduced motion.
- **Scout is gone.** The built-in host agent and its conversation are removed.
- **File links open in a workspace viewer** (Markdown, CSV, images, text) with Download.
- **Sidebar rows are one line**, with the harness's logo and a status badge; archive on hover.
- **Fixed:**
  - The agent form's colours line up under the faces and are round again.
  - A conversation whose history was dropped while it kept streaming reloads instead of staying blank.

## 0.18.0 (2026-11-24)

- **Agents.** The Agents page replaces Switchy. An agent is a name you mention (`@Reviewer`) with a colour, what it's for, how it runs (engine, model, effort, folder, permission) and two notes: instructions and memory. Each agent keeps one ongoing conversation. Type `@Name` in any message box to send it there, or start a new chat from its card. **Scout** is built in and answers quick questions about your hosts, read-only, like Switchy did. Switchy's old history isn't carried over.
- **Agents have their own tools**, on every engine:
  - **Needs you:** an agent can notify you. The notification opens its conversation, and its card shows "Needs you" until you look.
  - **Ask another agent:** an agent can message another agent and gets the reply back in its own conversation. Each message is labelled "From @Name" or "Reply from @Name".
  - **Memory:** an agent can update its own memory, which you see in its form.
  - Limits stop runaway loops: 3 notifications an hour, 3 hops per chain, and no messaging itself.
- **Per-agent accounts and agents on a remote host.** The agent form picks which account an agent uses when its engine has more than one. It can also run an agent on a connected remote host, in its own folder there. The agent's tools, @mentions and Slack all work as they do here. When that host is offline, the card says so and sending is refused. Moving an agent to another host starts its conversation fresh there, carrying over the latest messages. Remote hosts need this version too.
- **Slack for agents.** Connect a Slack app on the Connectors page (new Messaging section; the guide includes a manifest to copy). DM the bot or @mention it with an agent's name, and the message goes into that agent's conversation with a "From <you> on Slack" label. The answer is posted back to your Slack thread. Only people you allow can reach your agents; anyone else is ignored and listed for you to Allow or Dismiss.
- **Sessions are named as they start**, from the task, and again once the work is clearer. Sessions that were never named get a name after their next turn.
- **Subagents pane.** Each subagent is its own aligned card: the task, then its type and state, then its latest step.
- **Automations** shows an amber dot when a run is waiting for your approval.
- **Sessions page** search also matches the account name shown on each row.
- **Fixed:**
  - Messaging a session whose folder was removed (for example, a worktree cleaned up after its PR merged) now says the folder no longer exists, instead of a misleading Claude "failed to launch… musl" error.
  - The first terminal opens at its pane's size, so the prompt no longer shows twice.
  - A denied edit reads "Did not edit", and stopping an OpenCode/Grok/Gemini call that was asking for approval reads "1 command not run".
  - When the agent form refuses a name, it says why under the name field.

## 0.17.0 (2026-11-23)

- **Sessions name themselves.** A new session no longer stays titled with the first line of its task. After its first reply, and again after its third, a small model reads the conversation and gives it a short, clear name such as "Fix login redirect loop". It uses Codex `gpt-5.6-luna` at low effort, else Claude Haiku: a few hundred tokens of your plan per name, in a private thread with no tools. A name you set with Rename is never changed, and automation runs keep their names. `YARD_SESSION_NAMES=off` turns it off.
- **Remote and offline hosts.** Sessions on an offline remote host stay listed after a reload, and New session says when the remembered host is offline.
- **Usage.** The usage popover opens on the account whose percent the trigger shows, and an account that needs sign-in shows no stale percent.
- **Phone improvements.** A long account name no longer pushes Log in or the Session setup rows off screen, and tapping a command in Processes shows all of it.
- **Fixed:**
  - Numbered steps split by code blocks keep their numbers.
  - Opening a session with a diagram lands on the latest reply.
  - Tab on a Recent folder in the folder menu opens it.
  - Switchy's All hosts scope shows the cloud icon, not this machine's.

## 0.16.1 (2026-11-20)

- **Clickable links in bold replies.** Markdown links keep their labels and open the right destination when they appear inside bold text. GitHub PR links keep their hover cards.
- **More reliable sessions.** Voice mode continues from the new-session screen into the conversation. Deleting a session and opening a session in a plain folder no longer raise spurious errors. Handovers from pinned sessions stay in their groups.
- **Phone improvements.** Host selection scrolls to the host's details, login actions and delete choices fit their bars, and models without an effort setting no longer display an old effort in Session setup.
- **Clearer status and layout.** Gemini login checks report when sign-in is still needed. Connectors place account rows directly under their headers, session row dividers align, and disabled outlined buttons show their state.

## 0.16.0 (2026-11-19)

- **Collapse Sessions and Workspace.** Hide either desktop sidebar and reopen it from its panel button. Crew remembers each panel’s width and collapsed state. Reopening Workspace keeps its tab and terminal output. The Sessions drawer also has a close button on phones.
- **Scroll the Model picker.** Long catalogs scroll in their own list with a visible scrollbar. The Model heading and Speed control stay in place, and reopening brings the selected model into view.

## 0.15.0 (2026-11-19)

- **Hand over a session.** Choose Handover in the session’s sidebar menu to continue with another agent, account, or model. The new subsession uses the same folder, receives a summary of the conversation, and appears beneath the original in the sidebar.
- **Dropdowns fit the window.** Effort and Codex speed descriptions fit inside their rows, and speed opens within the Model picker. Connectors and Automations use Crew’s own menus. Workspace tabs have more space, and the Connectors refresh icon lines up with its label.
- **Open old conversations without a missing-folder banner.** If a session’s folder was removed, the error appears in Terminal with a retry button, and the conversation remains accessible.

## 0.14.0 (2026-11-19)

- **Codex speed.** Choose Standard, Fast, or Ultrafast in the model menu when the selected host reports those options. Speed changes apply to the next turn.
- **Steer queued messages.** Send one queued message into the current Claude or Codex turn while the other messages stay queued.
- **See subagents in Workspace.** Open Subagents beside Terminal to see status, steps, and reports from Claude and Codex when available.
- **Rename sessions.** Use Rename in the session menu to change the title across clients. Conversation history and the worktree stay with the session.
- **Clearer Usage and navigation.** Usage opens above its sidebar row on desktop and as a bottom sheet on phones. It shows reset times and warns on individual limits. Open Hosts from a host status row or page search.
- **Cleaner terminal scrollback.** Reloading a terminal no longer feeds replies to historical terminal queries back into the live shell.
- **Readable composer controls.** Narrow composers group settings before model, account, effort, or access labels get squeezed.

## 0.13.0 (2026-11-18)

- **Simpler Workspace.** Terminal opens first, and Processes sits beside it. The conversation header links to the branch’s pull request on GitHub.
- **One composer toolbar.** Attach, dictate, use voice, and send from one row. In narrow windows, Setup holds the model, account, effort, and permissions. Full access is marked in amber.
- **Clearer account controls.** Usage shows the current account’s limits and reset times first. Connectors are grouped by account, with status, filters, and an Add connector action.
- **Quieter session setup.** A remembered offline host stays selected without an error banner. Web links in agent replies open in the browser.

## 0.12.0 (2026-11-18)

- **Active hours for automations.** Limit an interval to a local time window, including overnight hours and selected start days. Hourly 21:00–09:00 runs from 21:00 through 08:00; daytime hours create no sessions, even after a restart. The form and cards show the hours and real next slot; Run now remains available anytime. Loop patrol now uses this overnight window once the server is updated and loop automations are applied.

## 0.11.0 (2026-11-18)

- **Gemini CLI joins the engines.** Start Gemini sessions alongside Claude Code, Codex, OpenCode and Grok, with streaming replies, tools and diffs, approvals, permission modes, Stop, resume and hand-offs. Install `@google/gemini-cli` on the host; Crew reuses its login and discovers its models. Added accounts keep separate logins. For a fresh Google login, Hosts shows the terminal command and checks it when you return. Gemini does not report plan limits or offer an effort control here.
- **Dedicated Hosts, Sessions and Subscriptions pages.** Browse hosts and open one host's details, manage engine accounts separately, find sessions with tabs and search, and inspect subscription limits across hosts. The sidebar's compact Usage row opens a summary with a link to the full Subscriptions page. Empty session searches offer Clear search.
- **Save defaults deliberately.** Settings keeps independent default hosts, models and efforts for new sessions and for Switchy. A one-off selection does not overwrite them. Removing a default host falls back to an available host while keeping your saved model when possible.
- **More control over Switchy.** Host and source scope, model and effort, voice and access controls work together; questions wait when their inference host is busy. Answers show readable model names. A stopped answer is a quiet note, while a refused question keeps its reason visible in red under the message box.
- **iPhone and iPad companion foundation.** A SwiftUI app loads your privately reachable Crew host, with native voice and local notifications, simulator tests and a TestFlight build workflow. Hosts always offers phone setup, and the session's Workspace sheet gives phones access to Changes, Terminal, Pull request and Processes. A TestFlight invitation appears when one is configured.
- **Attachments stay with your message.** Editing a queued message or stopping its turn restores its files to the reply box. Selecting more than 20 files explains the limit and disables Send rather than losing the message. On phones, a long attachment list scrolls within its own row so Send stays reachable.
- **Clearer process controls.** Stop with children fits inside the process table, including on phones. Opening Processes for an offline host says it is offline instead of leaving a stale process list on screen.
- **More reliable turn history.** Work durations exclude time spent waiting for your approval. OpenCode and Grok output arriving after a stopped turn is dropped instead of leaking into the next answer. Long first prompts get useful titles, including prompts that begin with a long URL.
- **Layout fixes across desktop and phone.** Connectors' filter tabs stay on one row; folder and effort menus stay on screen; long host, folder and account names preserve their icons and chevrons. Desktop account chips show the whole name, and Import always shows the last-used age on phones. Host and session rows align with their pages, Workspace lines up with Delete, and disabled primary buttons look disabled.
- **Release and verification maintenance.** Releases now prepare their version change in a PR and publish only the tag after it is merged, preserving required CI on `main`. Verification recipes and session routing were repaired, and failed post-merge jobs get one retry before a revert is proposed.

## 0.10.0 (2026-11-18)

- **Connectors, focused on what you use.** The page opens on connected services for one host and engine account. Unused entries stay under Available; search, status filters and eight-row pages keep long catalogs manageable. Sign-in progress stays visible through completion.
- **New sessions remember your setup:** the last server, source project, model and effort, including remote sessions and after a reload. Changing model or effort in an existing chat updates the defaults too. A temporarily offline server stays selected with Send disabled.
- **Mark chats unread.** A chat's menu offers Mark as unread and Mark as read. The blue dot, bold title and Unread label survive reloads, even for the open chat; opening it deliberately clears the mark.
- **Aligned host cards.** Engine login notes no longer push one card's footer below its neighbours. Closed cards share a row height; Details still opens independently.
- **Merged worktrees clean themselves up.** Clean worktrees whose pull request was merged are removed automatically across repositories, together with their branch. Running sessions, changed files and folders still used by a terminal or dev server are kept; conversation history stays.
- **Switchy:** the same message box as chats, a working Cmd-K entry, and a fix for startup failures with some Codex connector configurations.
- **Fixed:**
  - A remembered project folder that was deleted says it no longer exists and disables Send before a session is started.
  - Stopped turns that only wrote text now say "Stopped after …", including steered turns.
  - On mobile, the delete-session confirmation stays on one line beside a long title.

## 0.9.0 (2026-11-17)

- **Every account's limits, clearly.** The sidebar names each account once an engine has more than one ("Claude · Default", "Claude · Work"), each over its own 5-hour and week meters; an account with nothing reported yet says so. Claude limits no longer wait for a session: Crew reads each Claude account's limits from Claude Code's own usage report, with no prompt and no usage, when it starts, every 10 minutes, and as soon as an account is added or logs in.
- **The model picker names its account.** It shows models only (the limits moved to the sidebar) and says which account they run on, with the account choice beside "Account"; the closed picker says it too ("Opus 5.5 · Work").
- **Effort is its own dropdown,** next to the model, in the new-session box, in a session and in the automation form.
- **Hosts as a grid.** The Hosts page is a grid of small cards like Automations: each host's state, CPU, memory, disk, engine logins and sessions at a glance; Details opens the sessions table, accounts and host actions inside the card.
- **Switchy:** quick questions about your hosts and sessions, in a conversation of their own that stays between visits (`#/assistant`), answered by your default Claude or Codex account with evidence from This Mac, one remote or all hosts.
- **Go to (Cmd-K):** jump to any session or page from anywhere. On the Mac, Settings and Import move to the app menu.
- **Mermaid diagrams** in an answer render as diagrams, with the source a click away.
- **Fixed:**
  - Cmd-K's recent list shows your sessions, not archived automation runs.
  - Switchy: a removed host's saved scope falls back to All hosts instead of refusing every question.

## 0.8.0 (2026-11-17)

- **Connectors.** A new Connectors page (plug icon in the sidebar) lists every MCP server each engine account has on each host: claude.ai connectors, plugins, your config files and, for Codex, ChatGPT apps. Each one says whether it works: Connected, Needs sign-in, or Not working with the reason. Checking spends no usage.
  - **Connect** signs a server in from the app. A claude.ai connector opens claude.ai and turns Connected by itself. A server that ends its sign-in on a page of the server you can't reach asks you to paste that page's address. Running sessions pick the server up without a restart.
  - **Add connector** adds Linear, Sentry, Datadog, PostHog, Notion, Atlassian or Vercel, or any https address, to Claude Code or Codex for any account, then opens its sign-in. This is how an added work account gets the connectors your Default one has from plugins. Remove takes one out.
- **Charts from connector tools.** When an MCP tool comes with an interactive view (MCP Apps), such as a chart, it shows in the thread under the call and stays in view when the turn folds. It runs sandboxed: it can't reach the page, only the sites its server declares, and only its own server's tools (anything that isn't read-only asks you first on Claude).
- **Hover cards on PR links.** A GitHub pull request link in an answer is a real link, and resting on it shows the PR's state, checks, review status, size, author and age, through the host's own `gh`.
- **Hosts:** each host's Sessions list starts collapsed to one line (how many sessions, their CPU and memory, how many are queued). Click it to see the table.
- **Fixed:**
  - Archiving the session you're looking at no longer opens the Archived list.
  - The PR pane's title opens the pull request on GitHub, like the number beside it.
  - Review with an engine waits while a session works in its folder, instead of being refused.
  - A refused new session names the session in the way, not a "New worktree" box that is gone.

## 0.7.0 (2026-11-17)

- **Stop a session's processes.** The Processes tab has a × on each row: a second click stops the process, Force kill follows if it is still running, and Stop with children takes its whole branch. Only the session's own processes can be stopped, never the agent itself, a process another session shares, or anything else on the machine.
- **Automations as a compact grid.** Small cards show the schedule, the next run, and either the run that is working or how the last one went. A strip of marks lists the recent runs; each opens its run. Runs is the full list, with pinning.
- **Verifier and babysit runs leave the sidebar.** They now run under "Loop verify" and "Loop babysit" on the Automations page, as automations with a new **Manual** schedule that only run when started.
- **Your drafts stay.** A half-written reply stays in its session when you switch away and back, and a half-typed new-session task stays in its box.
- **Fixed:**
  - After Send, the "Working" line is no longer cut off at the bottom of the thread.
  - A command waiting for approval reads "Waiting to run", and a denied one reads "Did not run", not "failed".
  - Changes pane: a renamed file reads old → new. A session in a subfolder lists every new file.
  - OpenCode and Grok: after Stop, a stuck turn's text no longer runs into the next answer. A queued message says it is sent when the turn ends.
  - Adding a host by IP address names it by the whole address, so a second tailnet host is no longer refused.
  - Review with an engine works in a repository without a remote, and stays when the pull request cannot be read.
  - Hand-off notes keep their link when an earlier hand-off's session is deleted.
  - Mobile: the Send button, Add account and the worktree delete confirmation stay in place.

## 0.6.0 (2026-11-16)

- **OpenCode and Grok as engines.** Start sessions on OpenCode (`opencode-ai`) or xAI's Grok CLI (`@xai-official/grok`) next to Claude Code and Codex: streaming, thinking, tool calls, diffs, approvals, permission modes, Stop, resume and added accounts. Install them on a host with `npm i -g opencode-ai @xai-official/grok`; Crew lists an engine only where it is installed. Neither reports plan usage, so they have no limit meters. A message sent mid-turn waits for the next turn.
- **Log in to them from Hosts.** Grok: **Log in** shows a link and a code. OpenCode works with its free models as it is; **Add provider** lets you paste a provider's API key or use its sign-in. Keys stay in OpenCode's own files, not in Crew.
- **Voice in the chat.**
  - **Dictation:** the mic next to the paperclip writes what you say into the box.
  - **Voice mode:** the waveform button next to it is hands-free. It sends after a short pause, reads the answer aloud (code and tables are skipped), then listens again. Approvals are announced, never answered by voice. Talking over an answer stops it.
  - **Where it works:** the Mac app asks for Microphone and Speech Recognition the first time. Also Chrome, Edge and Safari; in Firefox the mic is greyed out with the reason.
- **Fixed:** a changed binary file in the Changes pane says binary, not +0 −0.

## 0.5.0 (2026-11-16)

- **Fixed: "Open the sign-in page" did nothing in the Mac app**, and neither did pull request or notification links. The window dropped links that open a new tab; they now open in your browser.
- **Check for Updates…** in the Crew menu, under About. It always answers: you're on the latest version, a download has started, or the check failed.
- **A host on an older Crew says so.** Adding an account there said `unknown op 'account.add'`; it now names the host and says to use Update Crew on its card in Hosts.
- **Notifications say what happened, and only the important ones show.** "Needs your approval · Run a command: npm test", "Done in 2m 4s · " followed by the start of the answer, "Failed after 12s · " followed by the error. A turn under a minute, or an automation run's finish, no longer notifies; approvals and failures always do.
- **Session rows show what needs you.** A turning ring while working, an amber "!" while waiting for approval, a blue dot and bold title for an answer you haven't opened yet ("Answered"), red for a failure.
- **Reply to part of an answer with quote cards.** Reply puts the quote in a card above the box instead of `>` lines; several stack and × removes one. Quotes in your sent messages show as quotes.
- **Attach terminal output to a reply.** The Terminal tab's Attach menu adds the selection, the rows on screen, or the last 100 or 500 lines as a card above the reply box. It is sent as a code block, and shows as one in your message.
- **Drag sessions between groups.** Drop a row on a group, on Sessions to take it out, or on Pinned. On a phone the row's … menu still does it.
- **Settings page.** Notifications moved there from the sidebar. Choose which hosts show in the sidebar, so you can hide This Mac.
- **Claude limits from your other hosts.** The sidebar's limits strip reads every host shown there, so Claude limits from a server show on the Mac too. Added accounts like "Work" get their own line.
- **Fixed:**
  - A hand-off keeps the session in its sidebar group, and hand-off notes open the other session.
  - Editing an automation keeps its engine and model; Run now shows a failure reason once.
  - Agent headings and lists render even with no blank line before them.
  - "Show more (1 line)", not "(1 lines)".

## 0.4.3 (2026-11-16)

- **Fixed: Install or Update Crew on a server failed at once** with "Cannot execute command-line and remote command" when your ssh config sets a `RemoteCommand` for that host (a tmux attach, say). Crew's own ssh connections now leave it and any forced terminal out; your own logins keep them.
- **Tables in answers.** A Markdown table from the agent shows as a table, not as lines of pipes.
- **Fixed:**
  - An approval nobody answered says "Not answered" once its turn ends, not "Denied".
  - The local host shows its own name right after Crew starts, not "This Mac".
  - With no memory limit, the Hosts page's queue rule names only the load, not "less than 0 GB free".

## 0.4.2 (2026-11-16)

- **Fixed: an update could leave the app showing the previous version's screens.** The app's window kept an old copy of the page in its cache and didn't check for a new one. It now checks on every load, so an update shows right away.

## 0.4.1 (2026-11-16)

- **Works on a phone.** Below 700 px the sessions sidebar is a drawer: a menu button at the top of each page opens it, and picking something, tapping beside it or Escape closes it. The session, Hosts and Automations pages get the full width instead of a 140 px column. Desktop is unchanged.
- **The Changes pane shows new files.** A file the agent created shows its lines like any other change, a binary one says "No text diff", and with many files the pane scrolls instead of squashing the cards. File names with accents or other non-ASCII letters show as written, not as `\303\247` escapes.
- **A session whose folder was removed says so.** The Changes and Pull request panes and the terminal say the folder no longer exists, instead of "Not a git repository", and no terminal quietly opens in your home folder.
- **Terminal.** Reloading with a shell that already exited no longer shows a "terminal is closed" error. Closing the last terminal leaves an "Open a terminal" button instead of a blank pane.
- **Automations.** A run shows how long it ran, not how long since it last changed (pinning or replying no longer inflates it). Claude automations skip a run when usage is above their limit.
- **Fixed:**
  - Claude usage meters survive a restart.
  - The Notifications switch shows Off, and why, when the browser's permission was revoked.
  - Picking a Codex account in a new session switches it to Codex.
  - A refused "Add host" or "Add account" keeps what you typed.
  - Double clicks on Start anyway, Send to session or Review no longer act twice.
  - A reload or Back keeps you on the Automations page.
  - A window that connects while something changes no longer loses that change.
  - The folder picker says when a typed path matches no folder.

## 0.4.0 (2026-11-16)

- **Automations.** Schedule a prompt on a repository: every N minutes or hours, daily or weekly at a time, with its engine, model and permission mode. Each run gets its own worktree, is archived when it ends, and is listed under its automation on the new Automations page, so runs don't fill the sidebar. Run now, pause, edit; optionally skip a run while the last one is going or when usage is high.
- **Several accounts per engine.** Add a second Claude Code or Codex login (say, your company's) on any host from the Hosts page, log in to it from the app, and pick the account per session. Each account keeps its own login and usage; your existing login stays the Default.
- **Import Claude Code sessions.** "Import" in the sidebar lists the Claude Code sessions on a host; importing one opens it with its history, and your next message continues the same conversation.
- **The message queue works like Claude Code's.** A message you send while the agent works reaches it at its next step, in the same turn, and shows in the thread where it went in. Several queued messages go as one. Stop puts what's queued back in the reply box; Edit (or ↑ in an empty box) takes one back.
- **OS notifications.** Turn on Notifications in the sidebar to get a system notification when a session needs an approval, finishes or fails while you're looking elsewhere; clicking it opens the session.
- **Usage you can see.** Meters for the 5-hour window and the week, with when each resets, in the sidebar and the model picker. The model picker is tidier: the other engine folds into one row.
- **Subagents and processes.** A Claude subagent shows as one entry under the call that started it, with its own steps and report. A Processes tab lists what the session is running right now.
- **Group sessions.** "Move to group…" in a session's menu; groups fold, can be renamed or ungrouped. Archived stays at the bottom of the sidebar.
- **Fixed:** a reload or Back keeps you in the session you had open; a quick approval no longer leaves a session stuck as running; a double click on Allow once no longer shows an error; usage meters read 0% once a window has reset.

## 0.3.0 (2026-11-15)

- **Reply to part of an answer.** Select text in one of the agent's answers and a Reply button appears over it. It puts the selection in the reply box as a quote, ready for your reply underneath.
- **Queue messages while the agent works.** The reply box stays open during a turn: "Add to queue" lines up your next message, shown above the box with a button to remove it, and it goes once the turn finishes. Several queued messages go in order. Stop keeps them waiting instead of sending them.
- **Fixed: the terminal after a reload.** Reloading the page (or reopening the web version) could bring a session's terminal back garbled: a long prompt overwritten by the next command, or a command's output missing. The terminal now waits for its real size before it replays anything.
- **Fixed: terminal keys out of order.** Fast typing could reach the shell with two keys swapped (`TSET` for `TEST`). Keys are now sent in the order they were typed.

## 0.2.3 (2026-11-15)

- **Fixed: the session menu stays on screen.** With a narrow sidebar, or on a row near the bottom of the list, the … menu (Pin, Archive, Delete) was cut off. It now opens over the rest of the window, above the row when there's no room below.
- **The app updates itself.** It checks for a new release at launch and every 6 hours, installs it in the background, and asks before restarting. The restart also restarts the background service, so "an older daemon is running" goes away; sessions are kept, a running turn stops. This is the last version you need to download by hand.
- **A server's Crew in the browser, as your own user.** `YARD_BIND` now takes a comma-separated list, so a yardd installed on a server (as an SSH host) can keep loopback for the app and also listen on one address a reverse proxy reaches. Its sessions and terminals then run as you, with your `gh`, SSH keys and tools, instead of as the container's `yard` user. See "Also in a browser" in docs/remote-hosts.md.

## 0.2.2 (2026-11-15)

- **No more memory cap.** Crew no longer stops a session for the memory its processes use. The Hosts page still shows each session's CPU and memory, and new sessions still wait while a machine is under pressure. `YARD_SESSION_MEM_CAP_GB` is gone.

## 0.2.1 (2026-11-15)

- **Fixed: Stop always stops.** If Claude Code or Codex doesn't end the turn within 5 seconds, Crew ends it. A stuck Claude process is ended and the next message resumes the conversation.
- **Fixed: a session whose Claude Code process died** no longer swallows the next message and stays "Working" forever. The next message starts Claude Code again on the same conversation.
- **Fixed: the memory cap on Linux** counted every thread as a separate process. A Claude session looked many times its real size (an "8.7 GB, over the 8 GB cap" stop at well under 1 GB), and the stop killed Claude Code itself instead of only the commands it ran.
- **Web version and desktop app on the same server.** The compose file now publishes the port on the server's loopback, so adding that server as an SSH host in the desktop app shows the web version's sessions instead of offering to install a second Crew. The installer now refuses to install over a Crew it didn't set up.

## 0.2.0 (2026-11-15)

- **Log in from the app.** When Claude Code or Codex isn't logged in on a machine, the new-session page and its sessions say so, with **Log in**. Codex shows a link and a code; Claude Code shows a sign-in link and takes the code it gives back. `/login` in a session opens the same dialog, and the Hosts page shows each engine's state.
- **Thinking.** Claude's and Codex's thinking stream into the thread as a one-line preview that opens to the full text.
- **A calmer thread.** Tool calls between messages fold into one line ("Read 3 files, ran 2 commands"). A running turn shows its latest step under "Working for 12s"; a finished turn folds its work into "Worked for 1m 12s" above the answer.
- **Fixed:** a reply could appear above the question it answered after the Claude sidecar restarted (for example after logging in). Threads recorded that way now show in order too.
- **Pin, archive and delete** sessions from the sidebar: the … button on a row, or right-click.
- **Resizable sidebars:** drag the edge of the session list or the workspace pane.
- **Web version:** set `PROJECTS` to a folder on the server and it is mounted at the same path; the folder picker lists it first. Codex retries no longer show as errors.
- A favicon.

## 0.1.0 (2026-11-15)

The first release.

- **Claude Code and Codex in one window.** Streamed answers, commands, edits as diffs and approvals inline, the same for both engines. Switch models mid-session; picking the other engine's model hands the conversation off with a summary.
- **A worktree per session.** Every session in a git repository gets its own branch and worktree, with a folder picker like Claude Code's. Changes, Terminal and Pull request panes sit next to the thread.
- **Permission modes.** Ask first, accept edits, plan only or full access, per session, switchable at any time.
- **Files and images.** Paste, drop or attach them to a prompt; they reach remote agents too.
- **Remote hosts.** Add any machine you can `ssh` into and install Crew there from the app. Its sessions show up in the same sidebar and keep running when your Mac sleeps.
- **Guard rails.** CPU, memory and disk for every host on screen; new sessions wait while a machine is under pressure, and a runaway session is stopped.
- **Sessions survive restarts.** yardd keeps every session's events in SQLite and resumes the engines when it starts again.
- **Web version.** One Docker image for Coolify or Docker Compose.
