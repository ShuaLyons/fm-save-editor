// Automated tests for the Forbidden Memories Save Editor.
// Run them with:  npm test
// See docs/TEST_PLAN.md for what each group of tests covers and why.

const { test, expect } = require("@playwright/test");
const fs = require("fs");
const m = require("./memcard");

// ---------- helpers ----------

function file(name, buffer) {
  return { name, mimeType: "application/octet-stream", buffer };
}

function fmCard(serial = m.SERIALS.US, opts = {}) {
  const data = m.makeFmSave({ deck: m.SAMPLE_DECK, trunk: { 1: 1, 2: 3 }, starchips: 500, ...opts });
  return m.makeCard([{ name: serial, data }]);
}

async function openFile(page, name, buffer) {
  await page.setInputFiles("#file", file(name, buffer));
}

// Click Save, answer Yes, and return the downloaded file's bytes.
async function saveAndDownload(page) {
  await page.click("#save");
  const downloadPromise = page.waitForEvent("download");
  await page.click('#dlg-btns button:has-text("Yes")');
  const download = await downloadPromise;
  return { name: download.suggestedFilename(), bytes: fs.readFileSync(await download.path()) };
}

// Fail the test on any page error or request to another website.
test.beforeEach(async ({ page }, testInfo) => {
  testInfo.pageErrors = [];
  testInfo.externalRequests = [];
  page.on("pageerror", e => testInfo.pageErrors.push(e.message));
  page.on("request", r => {
    const u = r.url();
    if (!u.startsWith("http://localhost") && !u.startsWith("data:") && !u.startsWith("blob:")) testInfo.externalRequests.push(u);
  });
  page.on("dialog", d => { testInfo.pageErrors.push(`unexpected dialog: ${d.message()}`); d.dismiss(); });
  await page.goto("/");
});

test.afterEach(async ({}, testInfo) => {
  expect(testInfo.pageErrors, "page errors").toEqual([]);
  expect(testInfo.externalRequests, "requests to other websites").toEqual([]);
});

// ---------- 1. Opening saves ----------

test.describe("opening saves", () => {
  for (const [region, label] of [["US", "US"], ["EU", "European"], ["JP", "Japanese"]]) {
    test(`opens a ${region} save`, async ({ page }) => {
      await openFile(page, "card.mcd", fmCard(m.SERIALS[region]));
      await expect(page.locator("#status")).toContainText(`Loaded ${label}`);
      await expect(page.locator("#deck-count")).toHaveText("40/40");
      await expect(page.locator("#chips")).toHaveValue("500");
      await expect(page.locator("#save")).toBeEnabled();
    });
  }

  test("opens a DexDrive .gme file", async ({ page }) => {
    await openFile(page, "card.gme", m.toGme(fmCard()));
    await expect(page.locator("#status")).toContainText("Loaded US");
  });

  test("falls back to the backup copy when the main copy is damaged", async ({ page }) => {
    const card = fmCard();
    card[m.BLOCK + m.COPY_A + m.CHIPS] ^= 0xff;          // break copy A only
    await openFile(page, "card.mcd", card);
    await expect(page.locator("#status")).toContainText("Loaded US");
    await expect(page.locator("#chips")).toHaveValue("500");
  });
});

// ---------- 2. Refusing things it shouldn't edit ----------

test.describe("refusing unsafe files", () => {
  test("refuses a save where both copies are damaged", async ({ page }) => {
    const card = fmCard();
    card[m.BLOCK + m.COPY_A + 5] ^= 1;
    card[m.BLOCK + m.COPY_B + 5] ^= 1;
    await openFile(page, "card.mcd", card);
    await expect(page.locator("#status")).toContainText("didn't pass the game's integrity check");
    await expect(page.locator("#save")).toBeDisabled();
  });

  test("refuses a save from another game", async ({ page }) => {
    const card = m.makeCard([{ name: "BASLUS-01066TH2", data: Buffer.alloc(m.BLOCK) }]);
    await openFile(page, "card.mcd", card);
    await expect(page.locator("#status")).toContainText("isn't a Forbidden Memories save");
    await expect(page.locator("#save")).toBeDisabled();
  });

  test("explains an empty memory card", async ({ page }) => {
    await openFile(page, "empty.mcd", m.makeCard([]));
    await expect(page.locator("#insert-msg")).toContainText("no saves");
  });

  test("rejects a file that isn't a memory card", async ({ page }) => {
    await openFile(page, "photo.jpg", Buffer.from("definitely not a memory card"));
    await expect(page.locator("#insert-msg")).toContainText("doesn't look like a PS1 memory card");
  });

  test("rejects a file that is far too big", async ({ page }) => {
    await openFile(page, "huge.bin", Buffer.alloc(5 * 1024 * 1024));
    await expect(page.locator("#insert-msg")).toContainText("too big");
  });

  test("survives random junk without crashing", async ({ page }) => {
    let seed = 1;
    const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let n = 0; n < 15; n++) {
      const junk = Buffer.from(Array.from({ length: 131072 }, () => Math.floor(rand() * 256)));
      if (n % 2) junk.write("MC", 0, "ascii");       // half of them look like a card at first glance
      await page.goto("/");
      await openFile(page, `junk${n}.mcr`, junk);
      await page.waitForTimeout(50);
    }
    // afterEach checks there were no page errors
  });
});

// ---------- 3. Editing and saving ----------

test.describe("editing and saving", () => {
  test("saved file passes the game's check and contains the edits", async ({ page }) => {
    const original = fmCard();
    await openFile(page, "card.mcd", original);

    await page.fill("#chips", "123456");
    await page.locator("#chips").dispatchEvent("change");
    await page.click('#deck .row[data-slot="0"]');
    await page.fill("#search", "1");
    await page.click('#trunk .row[data-id="1"]');      // Blue-eyes White Dragon
    await page.click("#put");
    await page.click("#plus");                         // one more Blue-eyes in the trunk

    const { name, bytes } = await saveAndDownload(page);
    expect(name).toBe("card.mcd");
    const fm = m.readFm(bytes);
    expect(fm.copyAValid, "copy A passes the integrity check").toBe(true);
    expect(fm.copyBValid, "copy B passes the integrity check").toBe(true);
    expect(fm.copiesMatch, "both copies are identical").toBe(true);
    expect(fm.starchips).toBe(123456);
    expect(fm.deck[0]).toBe(1);
    expect(fm.trunk(1)).toBe(2);

    // nothing outside the FM save may change
    const outside = (b) => Buffer.concat([b.subarray(0, m.BLOCK), b.subarray(2 * m.BLOCK)]);
    expect(outside(bytes).equals(outside(original))).toBe(true);
  });

  test("keeps the .gme header when saving", async ({ page }) => {
    const gme = m.toGme(fmCard());
    await openFile(page, "card.gme", gme);
    await page.click("#chips-max");
    const { bytes } = await saveAndDownload(page);
    expect(bytes.length).toBe(gme.length);
    expect(bytes.subarray(0, m.GME_HEADER).equals(gme.subarray(0, m.GME_HEADER))).toBe(true);
    const fm = m.readFm(bytes.subarray(m.GME_HEADER));
    expect(fm.copyAValid && fm.copyBValid).toBe(true);
    expect(fm.starchips).toBe(999999);
  });

  for (const region of ["EU", "JP"]) {
    test(`saves a valid ${region} save`, async ({ page }) => {
      await openFile(page, "card.mcd", fmCard(m.SERIALS[region]));
      await page.click("#chips-max");
      const fm = m.readFm((await saveAndDownload(page)).bytes);
      expect(fm.copyAValid && fm.copyBValid && fm.copiesMatch).toBe(true);
      expect(fm.starchips).toBe(999999);
    });
  }

  test("warns before saving a deck the game would refuse", async ({ page }) => {
    await openFile(page, "card.mcd", fmCard());
    await page.fill("#search", "2");
    await page.click('#deck .row[data-slot="3"]');
    await page.click('#trunk .row[data-id="2"]');      // a 4th Mystical Elf
    await page.click("#put");
    await page.click("#save");
    await expect(page.locator("#dlg-body")).toContainText("Mystical Elf is in the deck 4 times");
  });
});

// ---------- 4. Starchip input ----------

test.describe("starchip input", () => {
  for (const [typed, expected] of [["", "500"], ["-5", "0"], ["99999999", "999999"], ["12.9", "12"]]) {
    test(`typing "${typed}" leaves ${expected}`, async ({ page }) => {
      await openFile(page, "card.mcd", fmCard());
      await page.fill("#chips", typed);
      await page.locator("#chips").dispatchEvent("change");
      await expect(page.locator("#chips")).toHaveValue(expected);
    });
  }
});

// ---------- 5. Undo and reset ----------

test.describe("undo and reset", () => {
  test("undo reverses changes one at a time", async ({ page }) => {
    await openFile(page, "card.mcd", fmCard());
    await expect(page.locator("#undo")).toBeDisabled();
    await page.click("#chips-max");
    await page.click("#bulk");
    await page.click('#dlg-btns button:has-text("1 of every card")');
    await expect(page.locator("#owned-count")).toContainText("722/722");
    await page.click("#undo");
    await expect(page.locator("#owned-count")).not.toContainText("722/722");
    await expect(page.locator("#chips")).toHaveValue("999999");
    await page.click("#undo");
    await expect(page.locator("#chips")).toHaveValue("500");
    await expect(page.locator("#undo")).toBeDisabled();
  });

  test("reset puts everything back", async ({ page }) => {
    await openFile(page, "card.mcd", fmCard());
    await page.click("#chips-max");
    await page.click("#reset");
    await page.click('#dlg-btns button:has-text("Yes")');
    await expect(page.locator("#chips")).toHaveValue("500");
    await expect(page.locator("#reset")).toBeDisabled();
  });
});

// ---------- 6. Deck import and export ----------

test.describe("deck import and export", () => {
  test("export then import gives back the same deck", async ({ page }) => {
    await openFile(page, "card.mcd", fmCard());
    await page.click("#export");
    const text = await page.inputValue("#io");
    expect(text.split("\n").length).toBe(41);          // header line + 40 cards
    await page.click('#dlg-btns button:has-text("Close")');

    await page.click("#import");
    await page.fill("#io", text);
    await page.click('#dlg-btns button:has-text("Import")');
    await expect(page.locator("#status")).toContainText(/nothing changed/i);
  });

  test("understands numbers, names and counts", async ({ page }) => {
    await openFile(page, "card.mcd", fmCard());
    await page.click("#import");
    await page.fill("#io", "# notes are ignored\n3x Mystical Elf\nKuriboh x2\n035\n001");
    await page.click('#dlg-btns button:has-text("Import")');
    await expect(page.locator("#status")).toContainText("Imported 7 cards");
    const names = await page.locator("#deck .row .name").allTextContents();
    expect(names.slice(0, 7)).toEqual(["Mystical Elf", "Mystical Elf", "Mystical Elf", "Kuriboh", "Kuriboh", "Dark Magician", "Blue-eyes White Dragon"]);
  });

  test("points out lines it doesn't recognise instead of guessing", async ({ page }) => {
    await openFile(page, "card.mcd", fmCard());
    await page.click("#import");
    await page.fill("#io", "Blue-eyes White Dragon\nnot a real card");
    await page.click('#dlg-btns button:has-text("Import")');
    await expect(page.locator("#io-msg")).toContainText("Couldn't find: not a real card");
  });
});

// ---------- 7. Security ----------

test.describe("security", () => {
  test("code hidden in a save name is shown as text, not run", async ({ page }) => {
    const card = m.makeCard([{ name: "01411<img src=x onerror=window.pwned=1>", data: m.makeFmSave() }]);
    await openFile(page, "card.mcd", card);
    await expect(page.locator("#saves option").first()).toContainText("<img");
    expect(await page.evaluate(() => window.pwned)).toBeUndefined();
    expect(await page.locator("#saves img, #status img").count()).toBe(0);
  });

  test("the page has a strict Content Security Policy", async ({ page }) => {
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
  });
});
