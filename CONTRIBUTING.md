# Contributing to PortalStone

Thanks for helping. PortalStone is a small, solo-maintained project, so a short note before a large
change saves everyone time.

## Reporting a bug

Open an [issue](https://github.com/TillmanBuildsTech/PortalStone/issues/new/choose) with the bug
form. The most useful things to include:

- the version (bottom of any page) and your game flavor (for example WoW Forever),
- what **Diagnostics** shows for the log in question,
- a screenshot, with other players' names blurred if you would rather.

Please don't attach whole combat logs or your `portalstone.db` publicly: they contain character
names and everything you did. If a log is needed to reproduce a bug, we'll ask for a cut-down one.

Security problems go through [SECURITY.md](SECURITY.md), not a public issue.

## Suggesting a feature

Open an issue with the feature form and describe what you want to see or do in the game terms you
would use, not just the screen you imagine. Things the game does not write to the combat log or
SavedVariables can't be shown, but the addon can sometimes record them.

## Changing the code

Setup, layout and the test recipes are in [docs/DEVELOPING.md](docs/DEVELOPING.md). In short:

    npm ci
    npm run typecheck
    npm test

- Open a pull request against `main`. CI runs the tests and builds both downloads for every PR.
- Keep PRs to one change, with a test for a fix where it is practical.
- UI changes: include a before/after screenshot at phone and desktop widths.
- Database changes must stay additive: an update can be rolled back onto a migrated database.
- Never commit real combat logs, SavedVariables or screenshots that show other players' names.

By contributing you agree that your contribution is licensed under the project's
[MIT License](LICENSE).
