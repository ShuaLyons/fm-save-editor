# Test Plan: Forbidden Memories Save Editor

| | |
| --- | --- |
| **Product** | FM Save Editor, https://shualyons.github.io/fm-save-editor/ |
| **Author** | Joshua Lyons |
| **Last updated** | 8 December 2026 |
| **Related** | [Test report](TEST_REPORT.md), automated tests in [`tests/`](../tests) |

## 1. Purpose

The editor changes a player's real save file. A bug could corrupt a save the player has spent dozens of hours on, so the main question this plan answers is: **does the editor only ever produce saves the game accepts, and does it refuse anything it can't edit safely?**

## 2. Scope

### In scope

- Opening memory card files: raw images (`.mcr`, `.mcd`, `.mc`, `.srm`) and DexDrive `.gme`
- Recognising the US, European and Japanese releases by the serial in the save's name
- The game's integrity check: two copies of the save, each sealed with a CRC-16 and pseudo-random words
- Editing the deck, trunk and starchips, including bulk actions, undo and reset
- Deck import and export
- Saving: the file the player downloads
- Robustness: damaged, foreign, empty, oversized and random files
- Security: script injection, network access, Content Security Policy
- Desktop and phone screen sizes

### Out of scope

- Editing campaign progress, the library or duelist records (the editor doesn't offer these)
- Emulators other than DuckStation for in-game checks (other emulators read the same file format)
- Real PS1 hardware
- Custom card art loading, beyond checking it doesn't break the page

## 3. Risks and how they're covered

| Risk | Impact | How it's tested |
| --- | --- | --- |
| Edited save fails the game's integrity check | Save lost or refused by the game | Saved files checked by an independent implementation of the check; edited saves loaded in DuckStation for each region |
| Editor changes bytes it shouldn't | Other games' saves on the card damaged | Byte comparison of everything outside the edited save |
| Editor edits a save it doesn't understand | Corrupted save | Damaged, foreign and unknown-version saves must be refused |
| Region differences in the save layout | Wrong data shown or written | Real European and Japanese saves checked, edited and loaded in game |
| `.gme` header lost on save | File no longer opens in DexDrive tools | Header compared byte for byte after saving |
| Malicious save name runs code in the page | Security | Script-injection test; strict Content Security Policy |
| Page sends data elsewhere | Privacy | All network requests recorded; anything outside the site fails the test |
| Bad input in the starchips box | Wrong value written | Boundary values: empty, negative, too large, decimal |

## 4. Approach

### 4.1 Independent test oracle

The automated tests do **not** reuse the editor's own code to check its output. [`tests/memcard.js`](../tests/memcard.js) has a separate implementation of the game's integrity check (its random-number generator uses 64-bit BigInt maths instead of the editor's 32-bit version). A bug in the editor's checksum code therefore can't hide itself by also being in the checker.

The test oracle itself was validated against real saves made by the game (one European, one Japanese): both copies of each pass its check.

### 4.2 Generated test data

Test memory cards are built by the tests at run time, so no personal saves are stored in the repository and the data is identical on every run.

### 4.3 Levels of testing

| Level | What | When |
| --- | --- | --- |
| Automated end-to-end | Playwright drives the real page in Chromium, at desktop and phone sizes | Every push, via GitHub Actions |
| In-game acceptance | Edited saves loaded in DuckStation from the memory card | Before release, and after any change to save handling |
| Exploratory | Manual use of new features, odd files, keyboard use | Each feature |

### 4.4 In-game acceptance procedure

1. Make a save in the game (or use an existing one) and keep a backup.
2. Open it in the editor and change something easy to spot, such as starchips and one trunk card.
3. Save, then point DuckStation's memory card slot at the edited file.
4. Boot the game normally (not from a save state) and load from the memory card.
5. **Pass** if the game loads the save and shows the change, with the deck unchanged.

## 5. Test cases (automated)

| ID | Area | Case | Expected |
| --- | --- | --- | --- |
| OPEN-01..03 | Opening | US, European and Japanese saves | Loads, shows region, 40/40 deck and starchips |
| OPEN-04 | Opening | DexDrive `.gme` file | Loads |
| OPEN-05 | Opening | Main copy damaged, backup intact | Loads from the backup |
| REF-01 | Refusal | Both copies damaged | Refused, Save disabled |
| REF-02 | Refusal | Save from another game | Refused |
| REF-03 | Refusal | Empty memory card | "No saves" message |
| REF-04 | Refusal | Not a memory card | Clear error |
| REF-05 | Refusal | File over 4 MB | Refused before reading |
| REF-06 | Robustness | 15 random 128 KB files, half with a card header | No page errors |
| SAVE-01 | Saving | Edit starchips, deck slot and trunk, then save | Both copies valid and identical; edits present; nothing else on the card changed |
| SAVE-02 | Saving | Save a `.gme` file | Header and size unchanged; save valid |
| SAVE-03..04 | Saving | Save European and Japanese saves | Both copies valid |
| SAVE-05 | Saving | 4 copies of a card in the deck | Warning before saving |
| CHIP-01..04 | Input | Starchips: empty, -5, 99,999,999, 12.9 | 500 (unchanged), 0, 999,999, 12 |
| UNDO-01 | Undo | Two changes, then undo twice | Each change reversed in order; Undo disabled at the start |
| UNDO-02 | Reset | Change, then reset | Original values back; Reset disabled |
| DECK-01 | Import/export | Export, then import the same text | Same deck |
| DECK-02 | Import | Numbers, names, "3x Name", "Name x2", comments | Correct cards in order |
| DECK-03 | Import | Unknown card name | Named in an error; nothing imported |
| SEC-01 | Security | Script tag hidden in a save name | Shown as text; never runs |
| SEC-02 | Security | Content Security Policy | Present and strict |
| ALL | Every test | Page errors, unexpected dialogs, requests to other sites | None |

Every case runs twice: at desktop size and at phone size.

## 6. Entry and exit criteria

- **Entry:** the page loads locally (`npm test` starts a local server automatically).
- **Exit for a release:** all automated tests pass, and any change to save handling has passed the in-game acceptance procedure for each region it affects.

## 7. How to run the tests

```
npm install
npx playwright install chromium
npm test
```

On GitHub the tests run automatically on every push; results are in the **Actions** tab.
