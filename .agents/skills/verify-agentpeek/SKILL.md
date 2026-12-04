---
name: verify-agentpeek
description: Launch, drive, and prove the behavior of AgentPeek, the Electron + React macOS app in this repository, through its real window and application menu, on an isolated instance with synthetic data, and save evidence. Use after any change that a user of the AgentPeek window could observe (what the window shows, menus and shortcuts, window and app lifecycle, the renderer's lockdown), and whenever asked to run, check, screenshot, or verify AgentPeek.
---

# Verify AgentPeek

You verify AgentPeek by launching the **built** app as an isolated instance with a synthetic home and driving it from a shell with one helper:

```bash
node .agents/skills/verify-agentpeek/scripts/agentpeek.mjs <command> [options]
```

Run it without arguments for the command reference. It drives the window over the Chrome DevTools Protocol and the main process over the Node.js inspector, on loopback ports only this instance owns. It needs `npm install` and native `ps`/`lsof`; in a restricted shell an inspection error means cleanup is unverified, never that no processes remain, so use a native shell and keep the failed run's evidence.

Read [`features/README.md`](features/README.md) before driving anything, then follow the feature file for what you changed.

## Ground rules

- **Ask before `launch` and `relaunch`.** Both put a window on the user's screen; `relaunch` and `focus` also take focus. One approval covers the launches of one verification task, not the next task.
- **Synthetic data only.** Never pass a folder with real Codex, Claude Code or Antigravity data to `--fixture`, or a real AgentPeek profile to `--state`. If the user consents to a run on real sessions, save only counts and states: no screenshots, accessibility trees or page text.
- **Drive only instances this helper started.** Never attach it to the user's AgentPeek, an `npm run dev` session, a Playwright run or the packaged app; those have their own launch and cleanup steps in the feature map.
- **Never kill by process name.** Other Electron apps run on this Mac, and the unpackaged AgentPeek shows up as `Electron`. Use `stop`.

## Run

```bash
node .agents/skills/verify-agentpeek/scripts/agentpeek.mjs launch --label main-window
node .agents/skills/verify-agentpeek/scripts/agentpeek.mjs doctor
node .agents/skills/verify-agentpeek/scripts/agentpeek.mjs aria main-window-initial
node .agents/skills/verify-agentpeek/scripts/agentpeek.mjs screenshot main-window-initial
node .agents/skills/verify-agentpeek/scripts/agentpeek.mjs stop
```

- `launch` builds first. Pass `--no-build` only when `doctor` confirms `out/` matches the checkout. Every later command acts on the most recent launch unless you pass `--run <id>`. If startup fails, it tears the instance down and keeps `app.log`.
- Run `doctor` after `launch` and whenever anything looks off. Exit 1 means at least one FAIL; never trust a run that fails it. A FAIL saying `src/` changed after the build means the instance runs older code: `stop`, then `launch` again.
- The helper runs the unpackaged app: the process and first menu are named `Electron`, the View menu has Toggle Developer Tools, and the page can reload itself. The packaged app has its own native checks in [`features/local-package.md`](features/local-package.md).
- Remote View can open one more loopback port (a `--state` with it on, a Settings change, or `AGENTPEEK_REMOTE_PREVIEW=1`). `doctor`, `wait-exit` and `stop` check only the two debug ports, so prove that port with `lsof` as [`features/remote-listener.md`](features/remote-listener.md) describes.

## What each command proves

Get handles from `aria` (page roles and names) and `menu` (menu labels) and use them literally, never coordinates or DOM position.

- `click` sends a real press and release at the element's center through Chromium's input pipeline, without hover. A covered target is scrolled to the middle, and refused if still covered.
- `key` reaches only the page, never the native menu: use `menu-click` for menu shortcuts such as Command-W. For Command-A/C/X/V/Z the helper adds the editing command macOS's Edit menu would send.
- `menu-click` sends the same Cocoa action as the menu bar or runs the item's click handler, refuses disabled or hidden items, and needs the window focused (`focus`). It proves wiring and enabled state, not drawing.
- `drag` and `resize` need native window focus. They prove in-app Chromium input, not OS or cross-app drag. `motion` captures intermediate states; it is not a frame-rate benchmark or proof that macOS delivered a preference.
- `relaunch` starts a second copy on the same profile and reports its exit code and whether the first instance survived and took focus. `wait-exit` observes natural shutdown without killing anything; require `cleanExit: true`.
- `eval` and `main-eval` observe. Never use them to set state a user sets through the interface. The only allowed overrides are window size (below) and the forced palette.

The harness cannot reach the native menu bar's pixels, the title bar and its buttons, the Dock, native context menus or system dialogs. If a change needs them, ask the user to check, or, with their permission, use a desktop-control tool or `osascript` through System Events; both drive the user's real screen and need Accessibility permission.

Layout: `main-eval` may set the window's content size as main-window.md describes. Focus the window, read the resulting content width and let the layout settle before capturing; a successful resize call alone proves nothing. Use View > Actual Size and reset the Sidebar width divider before asserting default capacity boundaries.

Appearance: never change the Mac's appearance. Theme selection, saving and recovery go through Settings (settings.md). For palette inspection only, record `main-eval "electron.nativeTheme.themeSource"`, force `'light'` or `'dark'`, capture, then restore the recorded value, and report it as a forced app theme.

## Evidence

Each run writes `test-results/verify-agentpeek/<run-id>/` (ignored by Git, never deleted by `stop`): `run.json`, `actions.jsonl` (every command and result), `app.log`, and the `screenshot`, `aria` and `menu` captures you name.

- Exercise the user's path (`click`, `key`, `type`, `menu-click`, `focus`, `blur`, `relaunch`). State set with `eval` or `main-eval` proves nothing about the feature.
- Capture an `aria` or `menu` snapshot plus a screenshot before and after each change, named after the feature file and step, such as `main-window-initial.png`.
- Check side effects, not only the screen: natural exit (`wait-exit`), a second copy's exit code (`relaunch`), and `stop`'s default-profile comparison.
- Report the run id, the `doctor` result, each step's command, observed result and artifacts, the `stop` report, and what you could not verify and why.
- Evidence holds synthetic data only; never commit it or copy it into tracked files. Playwright clears its output folder before a run, so give each invocation a fresh `--output`.

## Cleanup

Run `stop` after every attempt, including failed ones; `stop --all` cleans runs a previous session left. `clean: true` proves cleanup, not that the app exited on its own. `defaultProfileUnchanged: false` can also come from the user's own instance, so report it without attributing the write. Afterwards, check that the evidence folder still holds your artifacts.

When the app gains a surface the helper cannot drive or observe, extend `scripts/agentpeek.mjs`, prove the new command once on a launched instance, and document it here.
