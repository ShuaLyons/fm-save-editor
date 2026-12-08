// Test helpers: build PS1 memory cards and Forbidden Memories saves, and check them.
//
// This is written separately from app.js on purpose. If the editor and the tests
// shared code, a bug in that code would pass the tests too. Here the tests have
// their own version of the game's integrity check to compare against.

const CARD = 128 * 1024;
const BLOCK = 8192;
const FRAME = 128;
const GME_HEADER = 3904;

// FM save block: stored at 0x200 (copy A) and 0x880 (copy B), 0x680 bytes each
const COPY_A = 0x200, COPY_B = 0x880, BLOCK_LEN = 0x680;
const DECK = 0x000, TRUNK = 0x050, CHIPS = 0x5E0;
// [start, length, crc offset, top filler word, filler word count]
const REGIONS = [[0x000, 0x340, 0x37C, 0x378, 15], [0x380, 0x06C, 0x3FC, 0x3F8, 4], [0x400, 0x204, 0x604, 0x624, 8]];

function crc16(buf, start, len) {
  let crc = 0;
  for (let i = start; i < start + len; i++) {
    crc ^= buf[i] << 8;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc;
}

// The game's pseudo-random generator, seeded from a CRC.
// Uses BigInt (64-bit state) so it's a genuinely different implementation from app.js.
function* fillerWords(seed) {
  const s = BigInt(seed | (seed << 16)) & 0xffffffffn;
  let state = (s << 32n) | s;                       // hi:lo
  while (true) {
    const lo = state & 0xffffffffn, hi = state >> 32n;
    let v = (((hi << 31n) | (lo >> 1n)) ^ (lo << 12n)) & 0xffffffffn;
    v ^= v >> 20n;
    const newHi = (hi * 2n + (lo & 1n)) & 0xffffffffn;
    state = (newHi << 32n) | v;
    yield Number(v);
  }
}

function sealCopy(buf, base) {
  for (const [start, len, crcAt, top, count] of REGIONS) {
    const crc = crc16(buf, base + start, len);
    buf.writeUInt16LE(crc, base + crcAt);
    buf.writeUInt16LE(crc, base + crcAt + 2);
    const gen = fillerWords(crc);
    for (let k = 0; k < count; k++) buf.writeUInt32LE(gen.next().value, base + top - k * 4);
  }
}

function copyIsValid(buf, base) {
  for (const [start, len, crcAt, top, count] of REGIONS) {
    const crc = crc16(buf, base + start, len);
    // the game stores the CRC twice next to each region...
    if (buf.readUInt16LE(base + crcAt) !== crc || buf.readUInt16LE(base + crcAt + 2) !== crc) return false;
    // ...followed by pseudo-random words generated from it
    const gen = fillerWords(crc);
    for (let k = 0; k < count; k++) if (buf.readUInt32LE(base + top - k * 4) !== gen.next().value) return false;
  }
  return true;
}

// One FM save file (one 8 KB block), sealed like the game does.
function makeFmSave({ deck = [], trunk = {}, starchips = 0 } = {}) {
  const save = Buffer.alloc(BLOCK);
  save.write("SC", 0, "ascii");
  for (let i = 0; i < 40; i++) save.writeUInt16LE(deck[i] || 0, COPY_A + DECK + i * 2);
  for (const [id, n] of Object.entries(trunk)) save[COPY_A + TRUNK + Number(id) - 1] = n;
  save.writeUInt32LE(starchips, COPY_A + CHIPS);
  sealCopy(save, COPY_A);
  save.copy(save, COPY_B, COPY_A, COPY_A + BLOCK_LEN);
  return save;
}

// A memory card with the given saves, each one block long.
// saves: [{ name: "BASLUS-01411-YUGIOH", data: Buffer(8192) }]
function makeCard(saves) {
  const card = Buffer.alloc(CARD);
  card.write("MC", 0, "ascii");
  for (let i = 1; i < 16; i++) {
    const o = i * FRAME;
    card[o] = 0xa0;                                // free
    card.writeUInt16LE(0xffff, o + 8);
  }
  saves.forEach((s, k) => {
    const blockNo = k + 1, o = blockNo * FRAME;
    card[o] = 0x51;                                // first (and only) block of a save
    card.writeUInt32LE(BLOCK, o + 4);
    card.writeUInt16LE(0xffff, o + 8);
    Buffer.from(s.name, "latin1").copy(card, o + 10, 0, 20);
    s.data.copy(card, blockNo * BLOCK);
  });
  for (let i = 0; i < 16; i++) {                   // directory frame checksums (XOR)
    const o = i * FRAME;
    let x = 0;
    for (let b = 0; b < 127; b++) x ^= card[o + b];
    card[o + 127] = x;
  }
  return card;
}

function toGme(card) {
  const header = Buffer.alloc(GME_HEADER);
  header.write("123-456-STD", 0, "ascii");
  return Buffer.concat([header, card]);
}

// Read an FM save back out of a card (block 1) for checking.
function readFm(card, blockNo = 1) {
  const save = card.subarray(blockNo * BLOCK, (blockNo + 1) * BLOCK);
  return {
    copyAValid: copyIsValid(save, COPY_A),
    copyBValid: copyIsValid(save, COPY_B),
    copiesMatch: save.subarray(COPY_A, COPY_A + BLOCK_LEN).equals(save.subarray(COPY_B, COPY_B + BLOCK_LEN)),
    deck: Array.from({ length: 40 }, (_, i) => save.readUInt16LE(COPY_A + DECK + i * 2)),
    trunk: id => save[COPY_A + TRUNK + id - 1],
    starchips: save.readUInt32LE(COPY_A + CHIPS),
  };
}

// A realistic starting deck: 3x Mystical Elf, 3x Celtic Guardian, then single cards
const SAMPLE_DECK = [2, 2, 2, 41, 41, 41, ...Array.from({ length: 34 }, (_, i) => 100 + i)];

const SERIALS = { US: "BASLUS-01411-YUGIOH", EU: "BESLES-03947-YUGIOH", JP: "BISLPM-86398-YUGIOH" };

module.exports = {
  CARD, BLOCK, GME_HEADER, COPY_A, COPY_B, CHIPS,
  makeFmSave, makeCard, toGme, readFm, sealCopy, copyIsValid, SAMPLE_DECK, SERIALS,
};
