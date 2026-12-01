# ArcLab redesign, PR 1: theme and shell

Source: the "LaunchPad — ArcLab redesign" design canvas
(https://claude.ai/artifact/BBJM4MfhUEZhsarcnNEWn3), canvas version
1796083323-0d31, Schedule artboard: `.app-header`, `.app-nav`,
`.page-band`. Design system version 1795034104-ab1c (tokens unchanged
since ARC-189).

The redesign lands one PR per screen. This one changes only the frame
around every module: header, nav rail, page band, help button and the
dark-mode choice. Module content keeps its current look until its own PR.

## Files
- `css/launchpad-shell.css`: the shell styles. Loads after index.html's
  `<style>` block and before the phone layout.
- `css/launchpad-theme.css`: new colour aliases. `--lp-ds-action` (Arc
  Green fill), `--lp-ds-on-action` (dark text on it), `--lp-ink` (green
  text and links) and `--lp-ink-hover`. The older `--lp-action` (#2f7a31)
  stays until every module has moved over, so screens that haven't been
  redesigned don't end up with white text on the brighter green.
- `css/launchpad-mobile.css`: phone tweaks for the new shell.
- `index.html`: header and nav markup, the page band, and the dark-mode
  toggle.

## What changed
- **Header.** 64px white bar with a 1px border (was 80px with a green
  edge and a shadow). It shows the project logo, "LaunchPad", the project
  code and name, the CriticalArc logo on every module, the dark-mode
  button and the signed-in person's initials.
- **Look-ahead switch.** A segmented control in the header. The Schedule
  PR moves it onto the Schedule page, as designed.
- **Nav rail.** 64px of outline icons that opens to 248px over the page
  on hover or keyboard focus, without pushing the page across. Active item:
  Arc-Green-tint with a 3px Arc Green marker. Items are now buttons, so
  they're reachable by keyboard. Emoji are gone, and Log out is no longer
  red. On phones it stays a bottom tab bar, with the green marker on top.
- **Page band.** Each module opens with its icon on an Arc Green tile, its
  name and a one-line description, above the module.
- **Help button.** Arc Green with a dark "?" on every screen (was blue).
  Help windows have the charcoal title bar.
- **Dark mode.** Still each person's own choice, but it now darkens only
  the header, nav rail and page band, as drawn. The page stays light. The
  old whole-page setting (`launchpad_dark_mode`) is moved to the new key
  (`launchpad_chrome_dark`) and removed, so modules no longer darken
  themselves.

## Deviations (flag to Arc Lab)
- **Dark-mode button in the header.** The design puts appearance in
  Settings, per project. The product owner chose a per-person setting, so
  it stays a header button.
- **Asset Attributes and Manage access stay in the nav for now.** The
  product owner decided they move into the full-page Settings; that page
  comes in a later redesign PR, so they stay until then.
- **No Trainings item.** Trainings doesn't exist yet. It's added with its
  own feature PR.
- **No "Data as of" time in the header.** LaunchPad has no single
  data-refresh time to show yet.
- **Descriptions.** Some page-band lines describe the module as it is today
  rather than the redesigned module (for example Equipment Tracker and
  Dashboard). They change with each module's PR.

## Not in this PR
- **Module content:** each screen gets its own PR. Until then, Feedback
  shows its own heading under the page band.
- **Sign-in and project picker:** that's PR 2.
- **Component bundle and status badges from PR #73:** these come in with
  the first module that uses them (the Schedule PR).
