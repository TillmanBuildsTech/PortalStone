# PortalStone Sensor changelog

The in-game addon's own versions. The number here is the `## Version:` in `PortalStone.toc` and the
version CurseForge shows. The PortalStone app has its own changelog in the repository root.

## [1.1.2]

- No more "attempt to perform arithmetic on local 'v' (a secret number value)" spam in battlegrounds
  such as Alterac Valley. Values the game marks as secret are skipped (recorded as absent) instead
  of breaking the snapshot.
- If a snapshot does fail, the error is shown in chat once per session instead of on every update.

## [1.1.1]

- Consumable uses are now recorded on WoW Forever. Item details come from `C_Item`, since the bare
  `GetItemInfo` globals are gone on that client.
- A cast that arrives up to a second after the bag change still counts as a use.
- A vendor, mailbox, bank or auction window whose close event never fired no longer hides uses until
  the next `/reload`.
- Vendor prices fall back to `C_MerchantFrame`.
- New: `/psense ledger` shows what the ledger has recorded and what it can see, and
  `/psense ledger trace` explains each bag change in chat.

## [1.1.0]

- New ledger: vendor and auction house purchases with what you paid (logged only when the gold
  actually leaves), and consumables you use with the instance they were used in.

## [1.0.1]

- Played time no longer spams chat. The addon asks for it once at login, on level-up and at most
  every 15 minutes, and keeps those answers out of chat. Typing `/played` still shows it.

## [1.0.0]

- First release: spec and talents, gear and item level, stats, professions, lockouts, played time,
  XP, gold and group, saved to `PortalStoneDB` on logout and `/reload`.
- Keeps combat logging (and advanced combat logging) on, with `/psense newlog`, `/psense log off`
  and `/psense log on`.
