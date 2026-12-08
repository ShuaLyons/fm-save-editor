# Test Report: Forbidden Memories Save Editor

| | |
| --- | --- |
| **Product** | FM Save Editor, https://shualyons.github.io/fm-save-editor/ |
| **Version tested** | `main` as of 8 December 2026 |
| **Tester** | Joshua Lyons |
| **Related** | [Test plan](TEST_PLAN.md) |

## Summary

**Result: pass.** All 54 automated tests pass (27 cases at desktop and phone size), and edited saves were accepted by the real game for the US, European and Japanese releases. Four deliberately broken versions of the save code were all caught by the tests.

| Area | Result |
| --- | --- |
| Automated end-to-end tests | 54 / 54 passed |
| In-game acceptance (DuckStation) | 3 / 3 regions passed |
| Test effectiveness (deliberate bugs caught) | 4 / 4 caught |
| Security checks | No issues found |
| Open defects | None |

## 1. Automated tests

Run with Playwright 1.65 in Chromium, at desktop and phone (Pixel 7) sizes.

| Group | Cases | Desktop | Phone |
| --- | --- | --- | --- |
| Opening saves | 5 | Pass | Pass |
| Refusing unsafe files | 6 | Pass | Pass |
| Editing and saving | 5 | Pass | Pass |
| Starchip input | 4 | Pass | Pass |
| Undo and reset | 2 | Pass | Pass |
| Deck import and export | 3 | Pass | Pass |
| Security | 2 | Pass | Pass |
| **Total** | **27** | **27 / 27** | **27 / 27** |

Every test also checked that the page raised no errors, showed no unexpected pop-ups and made no requests to other websites.

## 2. Test oracle validation

The tests check saved files with their own implementation of the game's integrity check, written separately from the editor. Before relying on it, that checker was run against two saves written by the real game:

| Save | Source | Copy A | Copy B |
| --- | --- | --- | --- |
| European, SLES-03948 | Downloaded community save | Valid | Valid |
| Japanese, SLPM-86398 | Made in DuckStation | Valid | Valid |

Both pass, so the checker agrees with the game.

## 3. Test effectiveness (mutation testing)

To confirm the tests would actually catch a broken release, the editor's save code was deliberately broken in four ways and the tests run against each version.

| Deliberate bug | Tests that failed | Caught? |
| --- | --- | --- |
| Second stored copy of each CRC written wrong | 4 of 5 saving tests | Yes |
| Wrong CRC polynomial (0x1023 instead of 0x1021) | 5 of 5 | Yes |
| Backup copy of the save not updated | 3 of 5 | Yes |
| Random-number generator shift off by one (19 instead of 20) | 5 of 5 | Yes |

**Finding:** the first run didn't catch the first bug, because the checker only verified the pseudo-random words, not the two stored CRC values. The checker was tightened to verify those too, re-validated against the real game saves (still valid), and the bug was then caught. This is the main improvement made during this round of testing.

## 4. In-game acceptance (DuckStation)

| Region | Disc | Save | Change made | Result |
| --- | --- | --- | --- | --- |
| US | SLUS-01411 | Own save | Edited in the editor | Pass: game loaded the save with the changes |
| Europe | SLES-03947 | SLES-03948 save, converted to 03947 | Starchips 53 → 1,053 | Pass |
| Japan | SLPM-86398 | Own save, new game | Starchips 0 → 1,053, Blue-eyes added to trunk | Pass: changes shown, deck unchanged |

**Observation:** each European language disc only lists saves with its own serial in the save's name, so a save from one European disc is invisible to another. This is game behaviour, not an editor defect, and is documented in the README.

## 5. Security

| Check | Result |
| --- | --- |
| Script hidden in a save name | Shown as text; never ran |
| Fuzzing: random 128 KB files (15 per run, plus 31 malformed files in earlier testing) | No crashes or page errors |
| Network requests | None outside the site |
| Content Security Policy | Present: `default-src 'none'`, `connect-src 'none'`, scripts only from the site itself |

## 6. Known limitations and risks

- **SLES-03949, 03950 and 03951** (the other European discs) have not been loaded in the game. They share the save format, and the editor still refuses any save that fails the integrity check, so the risk is low.
- **Emulators other than DuckStation** were not tested in-game. They read the same memory card format.
- **Card art:** the `art/` folder contains official Konami card images. This is a licensing risk rather than a functional defect and is outside the scope of this report.

## 7. Recommendation

Ready for release. Keep the automated tests running on every push, and repeat the in-game acceptance check for any future change to how saves are read or written.
