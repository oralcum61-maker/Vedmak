// Логика ведьмачьих фолиантов, свитков, каменных табличек и дневников (PLAN 4.367):
// создание из 12 пресетов, антиспойлер-хранилище `loreVault`, сокет `vedmakTomeOp`,
// языковой барьер по `skill.total` / родному языку, вложения (рецепты, заклинания, предметы, Бестиарий, Расследования),
// заметки игроков на полях, привязка к предмету `gear` и показ игрокам по сокету («Положить на стол»).

import { SYSTEM_ID, esc, cleanHtml, normName, refuse, compareRu } from "../util.mjs";
import { SKILLS } from "../config/skills.mjs";
import {
  TOME_FLAG, TOME_PAGE_FLAG, TOME_ITEM_FLAG, TOME_FRAG_FLAG, TOME_SHEET_CLASS, LORE_VAULT_SETTING, TOME_CUSTOM_PRESETS_SETTING,
  TOME_FORMATS, TOME_PRESETS, TOME_GATE_KINDS, TOME_PAGE_IMG_POS, TOME_PAGE_IMG_STYLES,
  defaultTomeConfig, defaultPageConfig, getTomeConfig, getPageConfig, normalizeTomeConfig, normalizePageConfig, safeImgUrl
} from "../config/tomes.mjs";
import {
  asGM, broadcast, registerGMHandler, setWorldSetting, resolveActor, userOwnsAny, findRecentMessage, verifiedCheckTotal
} from "../core/sockets.mjs";
import { postCard } from "../core/cards.mjs";
import { playSound } from "../fx/sounds.mjs";
import { unlockBestiaryEntry } from "./party-bestiary.mjs";
import { mysteries, saveMysteries, newClue, addLog } from "../investigation/investigation.mjs";

const { DialogV2 } = foundry.applications.api;

/** Кэш расшифрованных страниц текущей сессии клиента (не пишется в открытые поля документа). */
const SESSION_DECODED_CACHE = new Map();

export function cacheDecodedPage(journalId, pageId, payload) {
  if (!journalId || !pageId || !payload) return;
  SESSION_DECODED_CACHE.set(`${journalId}:${pageId}`, { ...payload, _cachedAt: Date.now() });
}

export function getCachedDecodedPage(journalId, pageId) {
  return SESSION_DECODED_CACHE.get(`${journalId}:${pageId}`) ?? null;
}

export function clearCachedDecodedPage(journalId, pageId = null) {
  if (!journalId) return;
  if (pageId) {
    SESSION_DECODED_CACHE.delete(`${journalId}:${pageId}`);
    return;
  }
  const prefix = `${journalId}:`;
  for (const k of [...SESSION_DECODED_CACHE.keys()]) {
    if (k.startsWith(prefix)) SESSION_DECODED_CACHE.delete(k);
  }
}

/** Сбросить клиентский кэш расшифрованной страницы (или всего фолианта) у всех игроков и перерисовать открытые листы. */
export function broadcastTomeCacheInvalidate(journalId, pageId = null) {
  if (!game.user?.isGM || !journalId) return;
  clearCachedDecodedPage(journalId, pageId);
  broadcast("vedmakTomeShow", {
    op: "invalidateCache",
    journalId: String(journalId),
    pageId: pageId ? String(pageId) : null
  });
}

export function isTomeJournal(doc) {
  if (!doc || doc.documentName !== "JournalEntry") return false;
  if (doc.getFlag?.("core", "sheetClass") === TOME_SHEET_CLASS) return true;
  return Boolean(doc.getFlag?.(SYSTEM_ID, TOME_FLAG));
}

export function vaultKeyFor(journalId, pageId) {
  return `${journalId}:${pageId}`;
}

export function coverLockVaultKey(journalId) {
  return `${journalId}:__coverLock`;
}

function isCoverLockVaultKey(key) {
  return String(key ?? "").endsWith(":__coverLock");
}

const SHA256_K = new globalThis.Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

/** Чистый JS SHA-256 (работает и по HTTP/LAN/Radmin VPN без crypto.subtle). */
function sha256Hex(str) {
  const bytes = new TextEncoder().encode(String(str ?? ""));
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 9) + 63) >> 6) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(paddedLen - 4, bitLen >>> 0, false);
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new globalThis.Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map(n => n.toString(16).padStart(8, "0")).join("");
}

function constTimeEqual(a, b) {
  const s1 = String(a ?? ""), s2 = String(b ?? "");
  if (s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i++) diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  return diff === 0;
}

function hashCoverPassphrase(passphrase, salt = foundry.utils.randomID(16)) {
  const normalized = normName(String(passphrase ?? "").trim());
  const cleanSalt = String(salt || foundry.utils.randomID(16));
  return {
    coverPasswordHash: sha256Hex(`${cleanSalt}:${normalized}`),
    coverPasswordSalt: cleanSalt
  };
}

export function hasTomeCoverPassword(journalId) {
  if (!game.user?.isGM || !journalId) return false;
  const entry = readVaultEntry(coverLockVaultKey(journalId));
  if (!entry) return false;
  return Boolean(
    (entry.coverPasswordHash && entry.coverPasswordSalt)
    || String(entry.coverPassword ?? entry.html ?? "").trim()
  );
}

export async function saveTomeCoverPassword(journalId, passphrase) {
  if (!game.user?.isGM || !journalId) return null;
  const raw = String(passphrase ?? "").trim();
  if (!raw) return null;
  return writeVaultEntry(coverLockVaultKey(journalId), { coverPassword: raw });
}

export function verifyTomeCoverPassword(journalId, attempt) {
  if (!game.user?.isGM || !journalId) return { configured: false, ok: false };
  const entry = readVaultEntry(coverLockVaultKey(journalId));
  if (!entry) return { configured: false, ok: false };
  const cleanAttempt = String(attempt ?? "").trim();
  if (entry.coverPasswordHash && entry.coverPasswordSalt) {
    const candidate = sha256Hex(`${entry.coverPasswordSalt}:${normName(cleanAttempt)}`);
    return { configured: true, ok: constTimeEqual(candidate, entry.coverPasswordHash) };
  }
  const legacy = String(entry.coverPassword ?? entry.html ?? "").trim();
  if (!legacy) return { configured: false, ok: false };
  return { configured: true, ok: normName(cleanAttempt) === normName(legacy) };
}

export function userHasCoverUnlocked(user, cfg) {
  if (!cfg?.coverLock?.enabled) return true;
  if (!user) return false;
  if (user.isGM || cfg.coverLock.unlockedForAll) return true;
  return Array.isArray(cfg.coverLock.unlockedBy) && cfg.coverLock.unlockedBy.includes(user.id);
}

/* -------------------------------------------------------------------------- */
/*  Пользовательские шаблоны ГМ (`tomeCustomPresets`) и экспорт/импорт JSON   */
/* -------------------------------------------------------------------------- */

export function readCustomTomePresets() {
  try {
    const raw = game.settings.get(SYSTEM_ID, TOME_CUSTOM_PRESETS_SETTING);
    if (raw && typeof raw === "object" && raw.presets && typeof raw.presets === "object") {
      return foundry.utils.deepClone(raw.presets);
    }
  } catch {}
  return {};
}

export function allTomePresets() {
  const custom = readCustomTomePresets();
  const out = {};
  for (const [k, v] of Object.entries(TOME_PRESETS)) out[k] = { ...v, isCustom: false };
  for (const [k, v] of Object.entries(custom)) {
    if (v && typeof v === "object") out[k] = { ...v, isCustom: true };
  }
  return out;
}

export async function saveCustomTomePreset(label, cfg) {
  if (!game.user?.isGM) return refuse("Сохранять шаблоны может только ведущий.");
  const cleanLabel = String(label ?? "").trim().slice(0, 64);
  if (!cleanLabel) return refuse("Укажите название шаблона.");
  const cur = readCustomTomePresets();
  const key = `custom_${foundry.utils.randomID(6)}`;
  const n = normalizeTomeConfig(cfg);
  cur[key] = {
    label: `★ ${cleanLabel}`,
    format: n.format,
    variant: n.variant,
    material: n.material,
    paper: n.paper,
    fontStyle: n.fontStyle,
    inkColor: n.inkColor,
    textSize: n.textSize,
    textAlign: n.textAlign,
    lighting: n.lighting,
    clasp: n.clasp,
    sealCrest: n.sealCrest,
    sealColor: n.sealColor,
    bookmarkColor: n.bookmarkColor,
    startClosed: n.startClosed,
    wear: foundry.utils.deepClone(n.wear),
    subtitle: n.subtitle,
    coverImg: n.coverImg,
    coverImgStyle: n.coverImgStyle,
    allowPlayerNotes: n.allowPlayerNotes,
    allowPlayerWrite: n.allowPlayerWrite
  };
  await setWorldSetting(TOME_CUSTOM_PRESETS_SETTING, { v: 1, presets: cur });
  return { key, preset: cur[key] };
}

export async function deleteCustomTomePreset(key) {
  if (!game.user?.isGM) return refuse("Удалять шаблоны может только ведущий.");
  const cur = readCustomTomePresets();
  if (!key || !(key in cur)) return false;
  delete cur[key];
  await setWorldSetting(TOME_CUSTOM_PRESETS_SETTING, { v: 1, presets: cur });
  return true;
}

export function exportTomeToJson(journal) {
  if (!journal || journal.documentName !== "JournalEntry") return null;
  const isGM = Boolean(game.user?.isGM);
  const cfg = getTomeConfig(journal);
  const pages = [...(journal.pages?.contents ?? [])]
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
    .map(p => {
      const pCfg = getPageConfig(p);
      const vKey = pCfg.gate.vaultKey || vaultKeyFor(journal.id, p.id);
      const vEntry = isGM && pCfg.gate.enabled ? readVaultEntry(vKey) : null;
      const safePageCfg = isGM ? pCfg : {
        ...pCfg,
        sharedDecodedHtml: pCfg.gate.unlockedForAll ? pCfg.sharedDecodedHtml : "",
        attachments: (pCfg.gate.enabled && !pCfg.gate.unlockedForAll) ? [] : pCfg.attachments
      };
      return {
        name: p.name,
        type: p.type,
        src: p.src || "",
        image: p.image ? { caption: p.image.caption || "" } : undefined,
        text: p.type === "text" ? (isGM || !pCfg.torn ? String(p.text?.content ?? "") : "") : "",
        tomePage: safePageCfg,
        vaultSecret: vEntry ? { html: vEntry.html || "", attachments: vEntry.attachments || [] } : null
      };
    });
  let coverPassHash = undefined;
  if (isGM && cfg.coverLock.enabled) {
    const cEntry = readVaultEntry(coverLockVaultKey(journal.id));
    if (cEntry?.coverPasswordHash && cEntry?.coverPasswordSalt) {
      coverPassHash = { hash: cEntry.coverPasswordHash, salt: cEntry.coverPasswordSalt };
    } else if (String(cEntry?.coverPassword ?? cEntry?.html ?? "").trim()) {
      const h = hashCoverPassphrase(String(cEntry.coverPassword ?? cEntry.html));
      coverPassHash = { hash: h.coverPasswordHash, salt: h.coverPasswordSalt };
    }
  }
  return JSON.stringify({
    vedmakTomeExport: 2,
    exportedAt: new Date().toISOString(),
    name: journal.name,
    tome: cfg,
    coverPassHash,
    pages
  }, null, 2);
}

export async function importTomeFromJson(jsonText, { folderName = "", open = true } = {}) {
  if (!game.user?.isGM) return refuse("Импортировать фолианты может только ведущий.");
  let data;
  try {
    data = typeof jsonText === "string" ? JSON.parse(jsonText) : jsonText;
  } catch {
    return refuse("Некорректный JSON фолианта.");
  }
  if (!data || typeof data !== "object" || !Array.isArray(data.pages)) {
    return refuse("Файл не похож на экспорт ведьмачьего фолианта.");
  }
  const cfg = normalizeTomeConfig(data.tome);
  cfg.linkedItemUuid = "";
  cfg.bookmarkPageId = "";

  let folder = null;
  if (folderName) {
    folder = game.folders.find(f => f.type === "JournalEntry" && f.name === folderName)
      ?? await Folder.create({ name: folderName, type: "JournalEntry" });
  }

  const pageInputs = data.pages.slice(0, 60).map((p, idx) => {
    const pCfg = normalizePageConfig(p?.tomePage);
    pCfg.gate.vaultKey = "";
    const isImg = p?.type === "image";
    return {
      name: String(p?.name ?? `Страница ${idx + 1}`).slice(0, 120),
      type: isImg ? "image" : "text",
      sort: (idx + 1) * 100000,
      ...(isImg
        ? { src: safeImgUrl(p?.src), image: { caption: String(p?.image?.caption ?? "").slice(0, 160) } }
        : { text: { content: cleanHtml(String(p?.text ?? "")), format: 1 } }),
      flags: { [SYSTEM_ID]: { [TOME_PAGE_FLAG]: pCfg } }
    };
  });

  const journal = await JournalEntry.create({
    name: String(data.name ?? "Импортированный фолиант").trim().slice(0, 120) || "Импортированный фолиант",
    folder: folder?.id ?? null,
    flags: {
      core: { sheetClass: TOME_SHEET_CLASS },
      [SYSTEM_ID]: { [TOME_FLAG]: cfg }
    },
    pages: pageInputs.length ? pageInputs : [{
      name: "Страница I",
      type: "text",
      text: { content: "<p></p>", format: 1 },
      flags: { [SYSTEM_ID]: { [TOME_PAGE_FLAG]: defaultPageConfig() } }
    }]
  });
  if (!journal) return null;

  // Восстановить секреты Vault (если были экспортированы ведущим)
  if (data.coverPassHash?.hash && data.coverPassHash?.salt) {
    await writeVaultEntry(coverLockVaultKey(journal.id), {
      coverPasswordHash: String(data.coverPassHash.hash),
      coverPasswordSalt: String(data.coverPassHash.salt)
    });
  } else if (data.coverPassphrase) {
    await writeVaultEntry(coverLockVaultKey(journal.id), { coverPassword: String(data.coverPassphrase).trim() });
  }
  const createdPages = [...journal.pages.contents].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  for (let i = 0; i < createdPages.length; i++) {
    const sec = data.pages[i]?.vaultSecret;
    if (!sec) continue;
    const p = createdPages[i];
    const pCfg = getPageConfig(p);
    const vKey = vaultKeyFor(journal.id, p.id);
    await writeVaultEntry(vKey, { html: cleanHtml(sec.html || ""), attachments: Array.isArray(sec.attachments) ? sec.attachments : [] });
    await p.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, gate: { ...pCfg.gate, vaultKey: vKey } });
  }

  if (open) await journal.sheet.render({ force: true });
  return journal;
}

/* -------------------------------------------------------------------------- */
/*  Хранилище секретных/иноязычных текстов `loreVault` (пишет только ГМ)      */
/* -------------------------------------------------------------------------- */

export function readLoreVault() {
  if (!game.user?.isGM) return { v: 1, entries: {} };
  try {
    const raw = game.settings.get(SYSTEM_ID, LORE_VAULT_SETTING);
    if (raw && typeof raw === "object" && raw.entries && typeof raw.entries === "object") {
      return foundry.utils.deepClone(raw);
    }
  } catch {}
  return { v: 1, entries: {} };
}

export function readVaultEntry(key) {
  if (!game.user?.isGM || !key) return null;
  const vault = readLoreVault();
  const entry = vault.entries[String(key)];
  return entry && typeof entry === "object" ? entry : null;
}

export async function writeVaultEntry(key, {
  html = "",
  attachments = null,
  coverPassword = "",
  passphrase = "",
  coverPasswordHash = "",
  coverPasswordSalt = ""
} = {}) {
  if (!game.user?.isGM || !key) return null;
  const k = String(key);
  const vault = readLoreVault();
  const prev = vault.entries[k] ?? {};
  if (isCoverLockVaultKey(k)) {
    const rawPlain = String(coverPassword || passphrase || html || "").trim();
    if (coverPasswordHash && coverPasswordSalt) {
      vault.entries[k] = {
        coverPasswordHash: String(coverPasswordHash),
        coverPasswordSalt: String(coverPasswordSalt),
        updatedAt: Date.now()
      };
    } else if (rawPlain) {
      const hashed = hashCoverPassphrase(rawPlain);
      vault.entries[k] = {
        coverPasswordHash: hashed.coverPasswordHash,
        coverPasswordSalt: hashed.coverPasswordSalt,
        updatedAt: Date.now()
      };
    } else if (prev.coverPasswordHash && prev.coverPasswordSalt) {
      vault.entries[k] = {
        coverPasswordHash: prev.coverPasswordHash,
        coverPasswordSalt: prev.coverPasswordSalt,
        updatedAt: Date.now()
      };
    } else {
      return null;
    }
    delete vault.entries[k].coverPassword;
    delete vault.entries[k].html;
    await setWorldSetting(LORE_VAULT_SETTING, vault);
    return vault.entries[k];
  }
  vault.entries[k] = {
    html: String(html ?? ""),
    attachments: Array.isArray(attachments) ? foundry.utils.deepClone(attachments) : (prev.attachments ?? []),
    updatedAt: Date.now()
  };
  await setWorldSetting(LORE_VAULT_SETTING, vault);
  return vault.entries[k];
}

export async function deleteVaultEntry(key) {
  if (!game.user?.isGM || !key) return false;
  const vault = readLoreVault();
  if (!(String(key) in vault.entries)) return false;
  delete vault.entries[String(key)];
  await setWorldSetting(LORE_VAULT_SETTING, vault);
  return true;
}

export async function pruneJournalVault(journalId, pageId = null) {
  if (!game.user?.isGM || !journalId) return;
  const vault = readLoreVault();
  let changed = false;
  if (pageId) {
    const k = vaultKeyFor(journalId, pageId);
    if (k in vault.entries) { delete vault.entries[k]; changed = true; }
  } else {
    const prefix = `${journalId}:`;
    for (const k of Object.keys(vault.entries)) {
      if (k.startsWith(prefix)) { delete vault.entries[k]; changed = true; }
    }
  }
  if (changed) await setWorldSetting(LORE_VAULT_SETTING, vault);
}

/* -------------------------------------------------------------------------- */
/*  Языковой барьер: проверка владения по `skill.total` и родному языку       */
/* -------------------------------------------------------------------------- */

const LANG_NATIVE_PATTERNS = {
  langElder:   /старш|эльф|эльд|elder|hen\s*linge|nilfgaard|нильф/i,
  langDwarven: /краснолюд|махакам|гном|dwarv/i,
  langCommon:  /всеобщ|север|common|человеч/i
};

/**
 * Автоматически ли читает актёр страницу без броска?
 * Работает ТОЛЬКО для `gate.kind === "language"` и проверяет вложенный ранг `skill.total` (НЕ `skill.base` со статом!)
 * либо совпадение родного языка (`details.languageNative`).
 */
export function actorCanAutoReadPage(actor, gate) {
  if (!actor || !gate?.enabled || gate.kind !== "language") return false;
  const skillKey = String(gate.skill || "langElder");
  const nativeRaw = String(actor.system?.details?.languageNative ?? "").trim();
  const pat = LANG_NATIVE_PATTERNS[skillKey];
  if (nativeRaw && pat && pat.test(nativeRaw)) return true;
  const minRank = Number(gate.autoSkillMin);
  if (!Number.isFinite(minRank) || minRank <= 0) return false;
  const sk = actor.system?.skills?.[skillKey];
  const rank = Number(sk?.total ?? sk?.value ?? 0);
  return Number.isFinite(rank) && rank >= minRank;
}

/** Найти подходящего персонажа текущего пользователя (выделенный токен → назначенный герой → первый свой). */
export function resolvePlayerActor(user = game.user) {
  if (!user) return null;
  if (user.isSelf) {
    const controlled = canvas?.tokens?.controlled?.find(t => t.actor?.isOwner && t.actor.type === "character")?.actor;
    if (controlled) return controlled;
  }
  if (user.character && user.character.type === "character") return user.character;
  return game.actors?.find(a => a.type === "character" && a.testUserPermission(user, "OWNER")) ?? null;
}

/* -------------------------------------------------------------------------- */
/*  Создание фолианта / свитка / таблички / дневника                          */
/* -------------------------------------------------------------------------- */

export async function createWitcherTome({
  name = "Новый фолиант",
  preset = "kaerMorhen",
  format = "",
  subtitle = "",
  folderName = "",
  initialPageTitle = "Страница I",
  initialContent = "<p>Запишите здесь текст древнего фолианта, свитка или таблички…</p>",
  initialPageImg = "",
  initialPageCaption = "",
  initialPageImgPos = "top",
  initialPageImgStyle = "framed",
  open = true
} = {}) {
  if (!game.user?.isGM) return refuse("Создавать фолианты и таблички может только ведущий.");
  const cfg = defaultTomeConfig(preset, readCustomTomePresets());
  if (format && TOME_FORMATS[format]) cfg.format = format;
  if (subtitle) cfg.subtitle = String(subtitle).slice(0, 120);

  let folder = null;
  if (folderName) {
    folder = game.folders.find(f => f.type === "JournalEntry" && f.name === folderName)
      ?? await Folder.create({ name: folderName, type: "JournalEntry" });
  }

  const firstPageCfg = defaultPageConfig();
  const safeImg = safeImgUrl(initialPageImg);
  if (safeImg) {
    firstPageCfg.img = safeImg;
    firstPageCfg.imgPos = TOME_PAGE_IMG_POS[initialPageImgPos] ? initialPageImgPos : "top";
    firstPageCfg.imgStyle = TOME_PAGE_IMG_STYLES[initialPageImgStyle] ? initialPageImgStyle : "framed";
    firstPageCfg.imgCaption = String(initialPageCaption ?? "").trim().slice(0, 160);
    if (firstPageCfg.imgPos === "full") firstPageCfg.dropCap = false;
  }

  const journal = await JournalEntry.create({
    name: String(name ?? "").trim() || "Новый фолиант",
    folder: folder?.id ?? null,
    flags: {
      core: { sheetClass: TOME_SHEET_CLASS },
      [SYSTEM_ID]: { [TOME_FLAG]: cfg }
    },
    pages: [{
      name: String(initialPageTitle || "Страница I"),
      type: "text",
      text: { content: String(initialContent ?? ""), format: 1 },
      flags: { [SYSTEM_ID]: { [TOME_PAGE_FLAG]: firstPageCfg } }
    }]
  });

  if (open && journal) {
    await journal.sheet.render({
      force: true,
      vedmakEditMode: !safeImg,
      ...(safeImg ? { vedmakStartClosed: false } : {})
    });
  }
  return journal;
}

/** Добавить иллюстрированную страницу (напр. снимок карты) в существующий ведьмачий фолиант. */
export async function appendImagePageToTome(journal, {
  name = "Карта региона",
  img = "",
  caption = "",
  content = "",
  imgPos = "full",
  imgStyle = "framed",
  open = true
} = {}) {
  if (!game.user?.isGM) return refuse("Добавлять страницы в фолиант может только ведущий.");
  let doc = journal;
  if (typeof doc === "string") {
    doc = game.journal?.get(doc) ?? await fromUuid(doc).catch(() => null);
  }
  if (!doc || doc.documentName !== "JournalEntry") {
    return refuse("Целевой фолиант не найден.");
  }
  const safeImg = safeImgUrl(img);
  if (!safeImg) return refuse("Укажите корректный путь к изображению.");

  const pages = [...(doc.pages?.contents ?? [])];
  const maxSort = pages.reduce((m, p) => Math.max(m, Number(p.sort) || 0), 0);
  const pCfg = defaultPageConfig();
  pCfg.dropCap = false;
  pCfg.img = safeImg;
  pCfg.imgPos = TOME_PAGE_IMG_POS[imgPos] ? imgPos : "full";
  pCfg.imgStyle = TOME_PAGE_IMG_STYLES[imgStyle] ? imgStyle : "framed";
  pCfg.imgCaption = String(caption ?? "").trim().slice(0, 160);

  const cleanBody = cleanHtml(String(content ?? "").trim()) || "<p></p>";
  const [created] = await doc.createEmbeddedDocuments("JournalEntryPage", [{
    name: String(name ?? "").trim().slice(0, 120) || "Иллюстрация",
    type: "text",
    sort: maxSort + 100000,
    text: { content: cleanBody, format: 1 },
    flags: { [SYSTEM_ID]: { [TOME_PAGE_FLAG]: pCfg } }
  }]);
  if (open && created) {
    await doc.sheet?.render({ force: true, pageId: created.id, vedmakStartClosed: false });
  }
  return created ?? null;
}

/** Диалог создания нового фолианта / свитка / таблички из 20 ведьмачьих пресетов. */
export async function openCreateTomeDialog({
  name = "",
  preset = "",
  format = "",
  subtitle = "",
  folderName = "Фолианты и свитки"
} = {}) {
  if (!game.user?.isGM) return refuse("Создавать фолианты может только ведущий.");
  const allPresets = allTomePresets();
  const customEntries = Object.entries(allPresets).filter(([, p]) => p.isCustom);
  const customGroup = customEntries.length
    ? `<optgroup label="★ Сохранённые шаблоны ГМ">${customEntries.map(([k, p]) => `<option value="${esc(k)}"${k === preset ? " selected" : ""}>${esc(p.label)}</option>`).join("")}</optgroup>`
    : "";
  const presetOpts = customGroup + Object.entries(TOME_FORMATS).map(([fmtKey, fmt]) => {
    const opts = Object.entries(TOME_PRESETS)
      .filter(([, p]) => p.format === fmtKey)
      .map(([k, p]) => `<option value="${esc(k)}"${k === preset ? " selected" : ""}>${esc(p.label)}</option>`)
      .join("");
    return opts ? `<optgroup label="${esc(fmt.label)}">${opts}</optgroup>` : "";
  }).join("");
  const formatOpts = Object.entries(TOME_FORMATS)
    .map(([k, f]) => `<option value="${esc(k)}"${k === format ? " selected" : ""}>${esc(f.label)}</option>`).join("");

  const result = await DialogV2.wait({
    window: { title: "Новый ведьмачий фолиант / табличка", icon: "fa-solid fa-book-open" },
    classes: ["vedmak", "vedmak-dialog", "vd-tome-create-dlg"],
    position: { width: 520 },
    content: `
      <div class="vd-dlg-form">
        <div class="form-group">
          <label>Название</label>
          <input type="text" name="name" value="${esc(name)}" placeholder="Например: Хроника Каэр Морхена" autofocus>
        </div>
        <div class="form-group">
          <label>Готовый ведьмачий пресет</label>
          <select name="preset">${presetOpts}</select>
        </div>
        <div class="form-group">
          <label>Формат (переопределить)</label>
          <select name="format"><option value="">— По пресету —</option>${formatOpts}</select>
        </div>
        <div class="form-group">
          <label>Подзаголовок / автор / год</label>
          <input type="text" name="subtitle" value="${esc(subtitle)}" placeholder="Оксенфурт, 1268">
        </div>
        <div class="form-group">
          <label>Папка Журнала (опционально)</label>
          <input type="text" name="folderName" value="${esc(folderName)}" placeholder="Оставьте пустым — в корень">
        </div>
      </div>`,
    buttons: [
      {
        action: "create",
        label: "Создать и открыть",
        icon: "fa-solid fa-feather-pointed",
        default: true,
        callback: (_e, btn) => {
          const fd = new FormData(btn.form);
          return {
            name: String(fd.get("name") ?? "").trim() || "Новый фолиант",
            preset: String(fd.get("preset") ?? "kaerMorhen"),
            format: String(fd.get("format") ?? ""),
            subtitle: String(fd.get("subtitle") ?? "").trim(),
            folderName: String(fd.get("folderName") ?? "").trim()
          };
        }
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!result || result === "cancel") return null;
  return createWitcherTome(result);
}

/* -------------------------------------------------------------------------- */
/*  Привязка книги к физическому предмету `gear` и показ «Положить на стол»   */
/* -------------------------------------------------------------------------- */

export async function giveTomeAsItem(journal, targetActor = undefined) {
  if (!game.user?.isGM || !journal) return refuse("Выдавать книгу предметом может только ведущий.");
  const cfg = getTomeConfig(journal);
  const fmt = TOME_FORMATS[cfg.format] ?? TOME_FORMATS.tome;

  let actor = targetActor;
  if (actor === undefined) {
    const heroes = game.actors.filter(a => a.type === "character" && a.hasPlayerOwner);
    const opts = [
      `<option value="__world__">— В каталог предметов мира —</option>`,
      ...heroes.map(h => `<option value="${esc(h.id)}">${esc(h.name)}</option>`)
    ].join("");
    const picked = await DialogV2.wait({
      window: { title: `Выдать «${journal.name}» предметом`, icon: "fa-solid fa-suitcase" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content: `
        <p class="hint">Создаёт предмет снаряжения с кнопкой «Читать», которая сразу откроет этот фолиант. Игроку также автоматически выдаётся право Наблюдателя на запись Журнала.</p>
        <div class="form-group">
          <label>Кому выдать</label>
          <select name="target">${opts}</select>
        </div>
        <div class="form-group">
          <label>Вес (кг)</label>
          <input type="number" name="weight" value="${fmt.defaultWeight}" step="0.1" min="0">
        </div>`,
      buttons: [
        {
          action: "give",
          label: "Выдать предмет",
          default: true,
          callback: (_e, btn) => {
            const fd = new FormData(btn.form);
            return { target: String(fd.get("target") ?? "__world__"), weight: Math.max(0, Number(fd.get("weight")) || fmt.defaultWeight) };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return null;
    actor = picked.target !== "__world__" ? game.actors.get(picked.target) : null;
    cfg._pickedWeight = picked.weight;
  }

  const itemData = {
    name: journal.name,
    type: "gear",
    img: fmt.itemImg,
    system: {
      category: "other",
      quantity: 1,
      weight: cfg._pickedWeight ?? fmt.defaultWeight,
      effect: `${fmt.shortLabel}${cfg.subtitle ? ` · ${cfg.subtitle}` : ""}`,
      description: `<p>Физический экземпляр: @UUID[${journal.uuid}]{${esc(journal.name)}}.</p>`
    },
    flags: { [SYSTEM_ID]: { [TOME_ITEM_FLAG]: journal.uuid } }
  };

  let created = null;
  if (actor) {
    const [it] = await actor.createEmbeddedDocuments("Item", [itemData]);
    created = it ?? null;
    // Дать владельцам этого героя право Наблюдателя на фолиант и закрепить лист фолианта
    const owners = game.users.filter(u => !u.isGM && actor.testUserPermission(u, "OWNER"));
    const own = foundry.utils.deepClone(journal.ownership ?? {});
    let changed = false;
    for (const u of owners) {
      if ((own[u.id] ?? 0) < CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER) {
        own[u.id] = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
        changed = true;
      }
    }
    const upd = {};
    if (changed) upd.ownership = own;
    if (journal.getFlag?.("core", "sheetClass") !== TOME_SHEET_CLASS) {
      upd["flags.core.sheetClass"] = TOME_SHEET_CLASS;
    }
    if (Object.keys(upd).length) await journal.update(upd);
    ui.notifications.info(`«${journal.name}» выдан персонажу ${actor.name}.`);
  } else {
    created = await Item.create(itemData);
    if (journal.getFlag?.("core", "sheetClass") !== TOME_SHEET_CLASS) {
      await journal.update({ "flags.core.sheetClass": TOME_SHEET_CLASS }).catch(() => {});
    }
    ui.notifications.info(`Создан предмет мира «${journal.name}».`);
  }
  if (created) {
    await journal.setFlag(SYSTEM_ID, `${TOME_FLAG}.linkedItemUuid`, created.uuid);
  }
  return created;
}

/** Открыть привязанный фолиант прямо с предмета `gear` в инвентаре (или вклеить вырванную страницу). */
export async function openTomeFromItem(item) {
  const frag = item?.getFlag?.(SYSTEM_ID, TOME_FRAG_FLAG);
  if (frag && typeof frag === "object" && frag.journalId && frag.pageId) {
    return restoreTornPageFromItem(item);
  }
  const uuid = String(item?.getFlag?.(SYSTEM_ID, TOME_ITEM_FLAG) ?? "").trim();
  if (!uuid) return refuse("К этому предмету не привязан фолиант.");
  const doc = await fromUuid(uuid).catch(() => null);
  if (!doc || doc.documentName !== "JournalEntry") return refuse("Связанный фолиант не найден.");
  if (!game.user?.isGM && !doc.testUserPermission(game.user, "OBSERVER")) {
    const claim = await tomeOp({ op: "claimFromItem", journalId: doc.id, itemUuid: item.uuid });
    if (!claim?.ok) return refuse(claim?.error || "У вас пока нет доступа к содержимому этой книги.");
    for (let t = 0; t < 10 && !doc.testUserPermission(game.user, "OBSERVER"); t++) {
      await new Promise(r => setTimeout(r, 60));
    }
  }
  if (doc.sheet?.constructor?.name !== "TomeJournalSheet" && isTomeJournal(doc)) {
    const { TomeJournalSheet } = await import("../sheets/tome-sheet.mjs");
    return new TomeJournalSheet({ document: doc }).render({ force: true });
  }
  return doc.sheet.render({ force: true });
}

/** Выдать вырванную страницу отдельным физическим клочком-предметом в инвентарь (квест «Собери страницы»). */
export async function giveTornPageAsItem(journal, page, targetActor = undefined) {
  if (!game.user?.isGM || !journal || !page) return refuse("Выдавать вырванную страницу может только ведущий.");
  let actor = targetActor;
  if (actor === undefined) {
    const heroes = game.actors.filter(a => a.type === "character" && a.hasPlayerOwner);
    const opts = [
      `<option value="__world__">— В каталог предметов мира —</option>`,
      ...heroes.map(h => `<option value="${esc(h.id)}">${esc(h.name)}</option>`)
    ].join("");
    const picked = await DialogV2.wait({
      window: { title: `Выдать клочок: «${page.name}»`, icon: "fa-solid fa-scissors" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content: `
        <p class="hint">Создаёт предмет «Вырванный лист». Когда игрок нажмёт на нём «Читать / Вклеить» или перетащит на открытую книгу, страница физически восстановится в фолианте.</p>
        <div class="form-group">
          <label>Кому выдать</label>
          <select name="target">${opts}</select>
        </div>`,
      buttons: [
        {
          action: "give",
          label: "Выдать клочок",
          default: true,
          callback: (_e, btn) => String(new FormData(btn.form).get("target") ?? "__world__")
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return null;
    actor = picked !== "__world__" ? game.actors.get(picked) : null;
  }

  const itemData = {
    name: `Вырванный лист: ${page.name}`,
    type: "gear",
    img: "icons/sundries/documents/document-brown.webp",
    system: {
      category: "other",
      quantity: 1,
      weight: 0.05,
      effect: `Фрагмент из «${journal.name}» — нажмите «Читать», чтобы вклеить`,
      description: `<p>Вырванный лист из @UUID[${journal.uuid}]{${esc(journal.name)}}.</p>`
    },
    flags: {
      [SYSTEM_ID]: {
        [TOME_ITEM_FLAG]: journal.uuid,
        [TOME_FRAG_FLAG]: {
          journalId: journal.id,
          journalUuid: journal.uuid,
          pageId: page.id,
          pageName: page.name
        }
      }
    }
  };
  let created = null;
  if (actor) {
    const [it] = await actor.createEmbeddedDocuments("Item", [itemData]);
    created = it ?? null;
    ui.notifications.info(`Клочок «${page.name}» выдан персонажу ${actor.name}.`);
  } else {
    created = await Item.create(itemData);
    ui.notifications.info(`Создан предмет мира «Вырванный лист: ${page.name}».`);
  }
  return created;
}

/** Вклеить вырванный лист из инвентаря обратно в фолиант (работает и у игрока через сокет ГМ). */
export async function restoreTornPageFromItem(item) {
  const frag = item?.getFlag?.(SYSTEM_ID, TOME_FRAG_FLAG);
  if (!frag?.journalId || !frag?.pageId) return refuse("Это не вырванный фрагмент фолианта.");
  const res = await tomeOp({
    op: "restoreTornPage",
    journalId: frag.journalId,
    pageId: frag.pageId,
    itemUuid: item.uuid
  });
  if (!res?.ok) return refuse(res?.error || "Не удалось вклеить лист в фолиант.");
  playSound("tome-cover");
  ui.notifications.info(`Страница «${res.pageName || frag.pageName}» вклеена обратно в фолиант!`);
  const doc = game.journal?.get(frag.journalId) ?? await fromUuid(frag.journalUuid || "").catch(() => null);
  if (doc) {
    if (!game.user?.isGM && !doc.testUserPermission(game.user, "OBSERVER")) {
      for (let t = 0; t < 10 && !doc.testUserPermission(game.user, "OBSERVER"); t++) {
        await new Promise(r => setTimeout(r, 60));
      }
    }
    if (game.user?.isGM || doc.testUserPermission(game.user, "OBSERVER")) {
      if (doc.sheet?.constructor?.name !== "TomeJournalSheet" && isTomeJournal(doc)) {
        const { TomeJournalSheet } = await import("../sheets/tome-sheet.mjs");
        await new TomeJournalSheet({ document: doc }).render({ force: true, pageId: frag.pageId, vedmakStartClosed: false });
      } else {
        await doc.sheet.render({ force: true, pageId: frag.pageId, vedmakStartClosed: false });
      }
    }
  }
  return true;
}

/** Перевести любой обычный JournalEntry в ведьмачий фолиант / свиток / табличку в 1 клик. */
export async function convertJournalToTome(journal, preset = "kaerMorhen") {
  if (!game.user?.isGM || !journal || journal.documentName !== "JournalEntry") {
    return refuse("Оформлять журналы как фолианты может только ведущий.");
  }
  const existing = journal.getFlag?.(SYSTEM_ID, TOME_FLAG);
  const cfg = existing ? normalizeTomeConfig(existing) : defaultTomeConfig(preset, readCustomTomePresets());
  await journal.update({
    "flags.core.sheetClass": TOME_SHEET_CLASS,
    [`flags.${SYSTEM_ID}.${TOME_FLAG}`]: cfg
  });
  await journal.sheet.render({ force: true, vedmakEditMode: !existing });
  return journal;
}

/** Собрать структурированную страницу Бестиария из актёра-чудовища. */
export function buildBestiaryPageDataFromActor(monster) {
  if (!monster || monster.type !== "monster") return null;
  const s = monster.system ?? {};
  const cls = String(s.monsterClass || s.category || "Чудовище").trim();
  const threat = String(s.threat || "").trim();
  const habitat = String(s.environment || s.habitat || "").trim();
  const vulns = String(s.vulnerabilities || s.weaknesses || "").trim();
  const oil = String(s.oil || "").trim();
  const signs = String(s.signs || "").trim();
  const lore = String(s.notes || s.description || s.commonLore || "").trim();
  const parts = [];
  const metaLine = [cls, threat ? `Угроза: ${threat}` : "", habitat ? `Обитание: ${habitat}` : ""].filter(Boolean).join(" · ");
  if (metaLine) parts.push(`<p><em>${esc(metaLine)}</em></p>`);
  if (lore) {
    parts.push(lore.includes("<p") ? cleanHtml(lore) : `<p>${esc(lore)}</p>`);
  } else {
    parts.push(`<p>Полевые наблюдения охотников и ведьмачьего цеха о повадках твари «${esc(monster.name)}».</p>`);
  }
  const tact = [];
  if (vulns) tact.push(`<strong>Уязвимости:</strong> ${esc(vulns)}`);
  if (oil) tact.push(`<strong>Масло:</strong> ${esc(oil)}`);
  if (signs) tact.push(`<strong>Знаки:</strong> ${esc(signs)}`);
  if (tact.length) parts.push(`<p>${tact.join("<br>")}</p>`);

  const pCfg = defaultPageConfig();
  pCfg.img = safeImgUrl(monster.img);
  pCfg.imgPos = "floatRight";
  pCfg.imgStyle = "engraving";
  pCfg.imgCaption = monster.name;
  pCfg.attachments = [{
    id: foundry.utils.randomID(8),
    kind: "bestiary",
    uuid: monster.uuid,
    label: `Запись бестиария: ${monster.name}`,
    sub: cls,
    bestiaryTier: "witcher",
    singleClaim: false,
    claimedBy: []
  }];
  return {
    name: monster.name,
    type: "text",
    text: { content: parts.join("\n"), format: 1 },
    flags: { [SYSTEM_ID]: { [TOME_PAGE_FLAG]: pCfg } }
  };
}

/** Создать и открыть рваную листовку-объявление на гвозде из контракта Доски заказов. */
export async function createContractNoticeTome(contract, { open = true, showPlayers = false } = {}) {
  if (!game.user?.isGM || !contract) return refuse("Создавать листовку заказа может только ведущий.");
  const title = String(contract.title || "Ведьмачий заказ").trim();
  const patron = String(contract.patron || "").trim();
  const location = String(contract.location || "").trim();
  const reward = String(contract.reward || "").trim();
  const summary = String(contract.summary || "").trim();
  const steps = Array.isArray(contract.steps) ? contract.steps.filter(st => st?.text) : [];
  const lines = [];
  if (location) lines.push(`<p><em>Место: ${esc(location)}</em></p>`);
  if (summary) {
    lines.push(summary.includes("<p") ? cleanHtml(summary) : `<p>${esc(summary)}</p>`);
  } else {
    lines.push(`<p>Ищу мастера меча или смельчака, готового взяться за опасное дело без лишних вопросов.</p>`);
  }
  if (steps.length) {
    lines.push(`<ul>${steps.map(st => `<li>${st.done ? `<s>${esc(st.text)}</s>` : esc(st.text)}</li>`).join("")}</ul>`);
  }
  const foot = [reward ? `<strong>Награда:</strong> ${esc(reward)}` : "", patron ? `<strong>Заказчик:</strong> ${esc(patron)}` : ""].filter(Boolean);
  if (foot.length) lines.push(`<p>${foot.join(" · ")}</p>`);

  const journal = await createWitcherTome({
    name: `Заказ: ${title}`,
    preset: "noticeBoard",
    subtitle: [location, reward].filter(Boolean).join(" · ") || "С доски объявлений",
    folderName: "Фолианты и свитки",
    initialPageTitle: title,
    initialContent: lines.join("\n"),
    open: false
  });
  if (!journal) return null;
  if (showPlayers) await showTomeToPlayers(journal, { fromCover: false });
  if (open) await journal.sheet.render({ force: true, vedmakStartClosed: false });
  return journal;
}

/** Диалог ГМ «Положить на стол игрокам» + рассылка `vedmakTomeShow`. */
export async function showTomeToPlayers(journal, { pageId = null, skipDialog = false, targetUsers = [], grantObs = true, fromCover = null } = {}) {
  if (!game.user?.isGM || !journal) return refuse("Показать фолиант игрокам может только ведущий.");
  const players = game.users.filter(u => !u.isGM);
  const cfg = getTomeConfig(journal);
  let picked;

  if (skipDialog) {
    picked = {
      targetUsers: Array.isArray(targetUsers) ? targetUsers.map(String).filter(Boolean) : [],
      grantObs: Boolean(grantObs),
      fromCover: fromCover === null ? Boolean(cfg.startClosed) : Boolean(fromCover)
    };
  } else {
    const preSel = new Set(Array.isArray(targetUsers) ? targetUsers : []);
    const playerRows = players.length
      ? players.map(u => {
        const hasObs = journal.testUserPermission(u, "OBSERVER");
        const checked = !preSel.size || preSel.has(u.id);
        return `<label class="vd-tome-chk"><input type="checkbox" name="users" value="${esc(u.id)}"${checked ? " checked" : ""}>
          <span>${esc(u.name)}</span>
          <small class="hint">${hasObs ? "есть доступ" : "нет доступа"}</small>
        </label>`;
      }).join("")
      : `<p class="hint">В мире пока нет игроков — фолиант будет готов к показу при их подключении.</p>`;

    picked = await DialogV2.wait({
      window: { title: `Положить на стол: «${journal.name}»`, icon: "fa-solid fa-eye" },
      classes: ["vedmak", "vedmak-dialog", "vd-tome-show-dlg"],
      position: { width: 460 },
      content: `
        <div class="vd-dlg-form">
          <div class="vd-tome-chk-list">${playerRows}</div>
          <label class="vd-tome-chk"><input type="checkbox" name="grantObs"${grantObs ? " checked" : ""}> <span>Выдать право «Наблюдатель», если ещё нет</span></label>
          <label class="vd-tome-chk"><input type="checkbox" name="fromCover"${(fromCover ?? cfg.startClosed) ? " checked" : ""}> <span>Открыть игрокам с обложки / печати</span></label>
        </div>`,
      buttons: [
        {
          action: "show",
          label: "Положить на стол",
          icon: "fa-solid fa-book-open",
          default: true,
          callback: (_e, btn) => {
            const fd = new FormData(btn.form);
            return {
              targetUsers: fd.getAll("users").map(String).filter(Boolean),
              grantObs: btn.form.querySelector('input[name="grantObs"]')?.checked ?? true,
              fromCover: btn.form.querySelector('input[name="fromCover"]')?.checked ?? false
            };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return null;
  }

  if (picked.grantObs) {
    const own = foundry.utils.deepClone(journal.ownership ?? {});
    const ids = picked.targetUsers.length ? picked.targetUsers : players.map(u => u.id);
    let changed = false;
    for (const id of ids) {
      if ((own[id] ?? 0) < CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER) {
        own[id] = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
        changed = true;
      }
    }
    if (changed) await journal.update({ ownership: own });
  }

  const showRecipients = Array.isArray(picked.targetUsers) && picked.targetUsers.length ? picked.targetUsers : null;
  broadcast("vedmakTomeShow", {
    journalId: journal.id,
    pageId: picked.fromCover ? null : pageId,
    startClosed: picked.fromCover,
    targetUsers: picked.targetUsers
  }, showRecipients ? { recipients: showRecipients } : null);
  ui.notifications.info(`«${journal.name}» выложен на стол.`);
  return true;
}

/** Приёмник широковещания `vedmakTomeShow` (проверяет GM senderId и права OBSERVER; обрабатывает сброс кэша). */
export async function handleTomeShowBroadcast(data, senderId) {
  if (!senderId || !game.users.get(senderId)?.isGM) return;
  if (!data?.journalId) return;
  if (data.op === "invalidateCache") {
    clearCachedDecodedPage(String(data.journalId), data.pageId ? String(data.pageId) : null);
    const j = game.journal?.get(String(data.journalId));
    if (j?.sheet?.rendered) await j.sheet.render();
    return;
  }
  if (Array.isArray(data.targetUsers) && data.targetUsers.length && !game.user?.isGM && !data.targetUsers.includes(game.user?.id)) {
    return;
  }
  const journal = game.journal?.get(String(data.journalId));
  if (!journal) return;
  if (!game.user?.isGM && !journal.testUserPermission(game.user, "OBSERVER")) return;
  playSound("parchment");
  await journal.sheet.render({
    force: true,
    pageId: data.pageId || undefined,
    vedmakStartClosed: data.startClosed === true ? true : (data.startClosed === false ? false : undefined)
  });
}

/* -------------------------------------------------------------------------- */
/*  Серверные сокет-операции `vedmakTomeOp` (на activeGM)                     */
/* -------------------------------------------------------------------------- */

function getJournalAndPage(journalId, pageId) {
  const journal = game.journal?.get(String(journalId ?? ""));
  if (!journal) return { journal: null, page: null };
  const page = pageId ? journal.pages?.get(String(pageId)) : null;
  return { journal, page };
}

function userCanSeeJournal(user, journal) {
  if (!user || !journal) return false;
  return user.isGM || journal.testUserPermission(user, "OBSERVER");
}

function userHasPageDecoded(user, pageCfg, actor = null) {
  if (!user || !pageCfg?.gate?.enabled) return true;
  if (user.isGM || pageCfg.gate.unlockedForAll) return true;
  if (pageCfg.gate.unlockedBy.includes(user.id)) return true;
  const checkActor = actor ?? resolvePlayerActor(user);
  if (checkActor && actorCanAutoReadPage(checkActor, pageCfg.gate)) return true;
  return false;
}

async function grantJournalObserverForUser(journal, userId) {
  if (!journal || !userId) return;
  const own = foundry.utils.deepClone(journal.ownership ?? {});
  const upd = {};
  if ((own[userId] ?? 0) < CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER) {
    own[userId] = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
    upd.ownership = own;
  }
  if (journal.getFlag?.("core", "sheetClass") !== TOME_SHEET_CLASS && isTomeJournal(journal)) {
    upd["flags.core.sheetClass"] = TOME_SHEET_CLASS;
  }
  if (Object.keys(upd).length) await journal.update(upd);
}

function userHoldsTomeItem(user, itemDoc, journal) {
  if (!user || !itemDoc || itemDoc.documentName !== "Item" || !journal) return false;
  const linkedUuid = String(itemDoc.getFlag?.(SYSTEM_ID, TOME_ITEM_FLAG) ?? "").trim();
  const frag = itemDoc.getFlag?.(SYSTEM_ID, TOME_FRAG_FLAG);
  const matchesJournal = linkedUuid === journal.uuid || frag?.journalId === journal.id;
  if (!matchesJournal) return false;
  if (itemDoc.testUserPermission(user, "OWNER") || itemDoc.parent?.testUserPermission(user, "OWNER")) return true;
  if (itemDoc.parent?.type === "loot" && itemDoc.parent.testUserPermission(user, "OBSERVER")) return true;
  return false;
}

async function handleTomeOp(payload = {}, userId) {
  const user = game.users.get(userId);
  if (!user) return { ok: false, error: "Пользователь не найден." };
  const op = String(payload.op ?? "");
  const { journal, page } = getJournalAndPage(payload.journalId, payload.pageId);
  if (!journal) return { ok: false, error: "Фолиант не найден." };

  /* --- 0. Автовыдача доступа Наблюдателя, если у игрока на руках физический предмет-книга --- */
  if (op === "claimFromItem") {
    if (userCanSeeJournal(user, journal)) {
      if (journal.getFlag?.("core", "sheetClass") !== TOME_SHEET_CLASS && isTomeJournal(journal)) {
        await journal.update({ "flags.core.sheetClass": TOME_SHEET_CLASS }).catch(() => {});
      }
      return { ok: true, already: true };
    }
    const itemDoc = payload.itemUuid ? await fromUuid(String(payload.itemUuid)).catch(() => null) : null;
    if (!userHoldsTomeItem(user, itemDoc, journal)) {
      return { ok: false, error: "Предмет не привязан к этой книге или не принадлежит вам." };
    }
    await grantJournalObserverForUser(journal, user.id);
    return { ok: true, granted: true };
  }

  /* --- 0b. Вклеить вырванную страницу с помощью предмета-клочка (и открыть фолиант) --- */
  if (op === "restoreTornPage") {
    if (!page) return { ok: false, error: "Страница не найдена в этом фолианте." };
    const pCfgTorn = getPageConfig(page);
    if (!user.isGM) {
      const itemDoc = payload.itemUuid ? await fromUuid(String(payload.itemUuid)).catch(() => null) : null;
      if (!itemDoc || itemDoc.documentName !== "Item") return { ok: false, error: "Нужен предмет вырванного листа." };
      const ownerActor = itemDoc.parent;
      if (!ownerActor || !userOwnsAny(userId, ownerActor)) return { ok: false, error: "Этот фрагмент вам не принадлежит." };
      const frag = itemDoc.getFlag?.(SYSTEM_ID, TOME_FRAG_FLAG);
      if (!frag || frag.journalId !== journal.id || frag.pageId !== page.id) {
        return { ok: false, error: "Этот клочок не подходит к данному фолианту." };
      }
      await grantJournalObserverForUser(journal, user.id);
      if (!pCfgTorn.torn) return { ok: true, already: true, pageName: page.name };
      const qty = Number(itemDoc.system?.quantity) || 1;
      if (qty > 1) await itemDoc.update({ "system.quantity": qty - 1 });
      else await itemDoc.delete();
      await postCard(ownerActor, `Страница вклеена: ${page.name}`,
        `<p>Вырванный лист возвращён в фолиант «${esc(journal.name)}».</p>`,
        { icon: "fa-solid fa-book-open", cls: "item" });
    } else if (!pCfgTorn.torn) {
      return { ok: true, already: true, pageName: page.name };
    }
    await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfgTorn, torn: false });
    return { ok: true, pageName: page.name };
  }

  if (!userCanSeeJournal(user, journal)) return { ok: false, error: "Нет доступа к этому фолианту." };

  const cfg = getTomeConfig(journal);

  /* --- 1. Сломать сургучную печать (игрок или ГМ) --- */
  if (op === "breakSeal") {
    if (cfg.sealBroken) return { ok: true, already: true, sealBrokenBy: cfg.sealBrokenBy };
    const actor = payload.actorUuid ? resolveActor(payload.actorUuid) : resolvePlayerActor(user);
    const byName = (actor && userOwnsAny(userId, actor)) ? actor.name : user.name;
    await journal.setFlag(SYSTEM_ID, TOME_FLAG, { ...cfg, sealBroken: true, sealBrokenBy: byName });
    return { ok: true, sealBrokenBy: byName };
  }

  /* --- 2. ГМ: Запечатать / сломать печать вручную --- */
  if (op === "setSeal") {
    if (!user.isGM) return { ok: false, error: "Только ведущий может запечатать снова." };
    const broken = Boolean(payload.broken);
    await journal.setFlag(SYSTEM_ID, TOME_FLAG, {
      ...cfg,
      sealBroken: broken,
      sealBrokenBy: broken ? (cfg.sealBrokenBy || user.name) : ""
    });
    return { ok: true, broken };
  }

  /* --- 2b. Вскрыть физический замок на обложке (проверка навыка или кодовое слово из loreVault) --- */
  if (op === "unlockCover") {
    if (!cfg.coverLock?.enabled) return { ok: true };
    if (userHasCoverUnlocked(user, cfg)) return { ok: true, already: true };
    const mode = cfg.coverLock.mode || "skill";
    const passAttempt = String(payload.passphrase ?? "").trim();
    if (passAttempt && (mode === "passphrase" || mode === "both")) {
      const check = verifyTomeCoverPassword(journal.id, passAttempt);
      if (!check.configured) return { ok: false, error: "Ведущий ещё не задал кодовое слово для замка." };
      if (!check.ok) {
        return { ok: false, error: "Кодовое слово не подошло — замок не поддаётся." };
      }
      const nextBy = [...new Set([...cfg.coverLock.unlockedBy, user.id])];
      await journal.setFlag(SYSTEM_ID, TOME_FLAG, {
        ...cfg,
        coverLock: { ...cfg.coverLock, unlockedForAll: true, unlockedBy: nextBy }
      });
      return { ok: true, via: "passphrase" };
    }
    if (mode === "passphrase") return { ok: false, error: "Введите верное кодовое слово." };

    const actor = resolveActor(payload.actorUuid) ?? resolvePlayerActor(user);
    if (!actor || !userOwnsAny(userId, actor)) return { ok: false, error: "Выберите своего персонажа." };
    const skillKey = SKILLS[cfg.coverLock.skill] ? cfg.coverLock.skill : "picklock";
    const dc = Math.max(5, Math.min(35, Number(cfg.coverLock.dc) || 16));
    const skillLabel = SKILLS[skillKey]?.label ?? skillKey;
    const nonce = String(payload.nonce ?? "").trim();
    if (!nonce) return { ok: false, error: "Необходим бросок проверки." };

    const rawBase = actor.system?.skills?.[skillKey]?.base;
    const verifyOpts = { expectedDc: dc };
    if (Number.isFinite(Number(rawBase))) {
      verifyOpts.expectedBase = Number(rawBase);
      verifyOpts.maxExtraMod = 15 + Math.max(0, Number(actor.system?.luck?.max) || 0);
    }
    const msg = await findRecentMessage(m => {
      if ((m.author?.id ?? m.user?.id) !== userId) return false;
      if (!m.rolls?.length || m.speaker?.actor !== actor.id) return false;
      if (m.getFlag(SYSTEM_ID, "tomeCoverUsed")) return false;
      const td = m.flags?.[SYSTEM_ID]?.tomeCoverUnlock;
      const chk = m.flags?.[SYSTEM_ID]?.check;
      if (!td || !chk) return false;
      if (td.journalId !== journal.id || td.nonce !== nonce) return false;
      if (chk.title !== skillLabel) return false;
      return verifiedCheckTotal(m, chk, verifyOpts) !== null;
    });
    if (!msg) return { ok: false, error: "Не найдена подтверждённая проверка взлома." };
    const chk = msg.flags[SYSTEM_ID].check;
    const total = verifiedCheckTotal(msg, chk, verifyOpts);
    if (total === null || total <= dc) return { ok: false, error: "Замок не поддался." };
    await msg.setFlag(SYSTEM_ID, "tomeCoverUsed", true).catch(() => null);
    const nextBy = [...new Set([...cfg.coverLock.unlockedBy, user.id])];
    await journal.setFlag(SYSTEM_ID, TOME_FLAG, {
      ...cfg,
      coverLock: { ...cfg.coverLock, unlockedForAll: true, unlockedBy: nextBy }
    });
    return { ok: true, via: "skill" };
  }

  /* --- 2c. ГМ: Мгновенно открыть / снова запереть замок обложки --- */
  if (op === "gmToggleCoverLock") {
    if (!user.isGM) return { ok: false, error: "Только для ведущего." };
    const openForAll = Boolean(payload.openForAll);
    await journal.setFlag(SYSTEM_ID, TOME_FLAG, {
      ...cfg,
      coverLock: {
        ...cfg.coverLock,
        unlockedForAll: openForAll,
        unlockedBy: openForAll ? cfg.coverLock.unlockedBy : []
      }
    });
    if (!openForAll) broadcastTomeCacheInvalidate(journal.id, null);
    return { ok: true, unlockedForAll: openForAll };
  }

  /* --- 2d. Переставить шёлковую закладку на страницу --- */
  if (!user.isGM && !userHasCoverUnlocked(user, cfg) && op !== "restoreTornPage") {
    return { ok: false, error: "Переплёт книги заперт на замок." };
  }
  if (op === "setBookmark") {
    if (!user.isGM && !cfg.allowPlayerNotes && !cfg.allowPlayerWrite) {
      return { ok: false, error: "Закладку может переставлять только ведущий." };
    }
    const targetPid = String(payload.pageId ?? "");
    const nextPid = targetPid && journal.pages?.has(targetPid) ? (cfg.bookmarkPageId === targetPid ? "" : targetPid) : "";
    await journal.setFlag(SYSTEM_ID, TOME_FLAG, { ...cfg, bookmarkPageId: nextPid });
    return { ok: true, bookmarkPageId: nextPid };
  }

  /* --- 2e. Игрок добавляет страницу в общий / личный дневник (когда allowPlayerWrite включён) --- */
  if (op === "playerAddPage") {
    if (!user.isGM && !cfg.allowPlayerWrite) return { ok: false, error: "Ведущий не разрешил игрокам добавлять страницы." };
    const pagesCount = journal.pages?.size ?? 0;
    if (pagesCount >= 60) return { ok: false, error: "В дневнике больше нет чистых листов (макс. 60)." };
    const title = String(payload.title ?? "").trim().slice(0, 100) || `Запись ${pagesCount + 1}`;
    const body = cleanHtml(String(payload.html ?? "<p></p>").slice(0, 12000));
    const maxSort = Math.max(0, ...journal.pages.contents.map(p => Number(p.sort) || 0));
    const pCfg = defaultPageConfig();
    pCfg.dropCap = false;
    const [created] = await journal.createEmbeddedDocuments("JournalEntryPage", [{
      name: title,
      type: "text",
      sort: maxSort + 100000,
      text: { content: body, format: 1 },
      flags: { [SYSTEM_ID]: { [TOME_PAGE_FLAG]: pCfg } }
    }]);
    return { ok: true, pageId: created?.id ?? "" };
  }

  if (!page) return { ok: false, error: "Страница не найдена." };
  const pCfg = getPageConfig(page);
  const vKey = pCfg.gate.vaultKey || vaultKeyFor(journal.id, page.id);

  // Вырванная страница недоступна игрокам ни для каких операций (кроме restoreTornPage выше)
  if (pCfg.torn && !user.isGM) {
    return { ok: false, error: "Эта страница вырвана из фолианта." };
  }

  /* --- 2g. Игрок редактирует текст страницы в дневнике (allowPlayerWrite) --- */
  if (op === "playerWritePage") {
    if (!user.isGM && !cfg.allowPlayerWrite) return { ok: false, error: "Правка страниц игроками отключена." };
    if (pCfg.torn || pCfg.gate.enabled) return { ok: false, error: "Нельзя перезаписать вырванную или зашифрованную страницу." };
    const title = String(payload.title ?? page.name).trim().slice(0, 100) || page.name;
    const html = cleanHtml(String(payload.html ?? "").slice(0, 16000));
    await page.update({ name: title, "text.content": html });
    return { ok: true };
  }

  /* --- 3. Прочитать открытый перевод из Vault (ГМ, авто-язык или уже открытый игрок) --- */
  if (op === "readVault") {
    const actor = payload.actorUuid ? resolveActor(payload.actorUuid) : null;
    if (actor && !userOwnsAny(userId, actor)) return { ok: false, error: "Нет прав на выбранного персонажа." };
    if (!userHasPageDecoded(user, pCfg, actor)) {
      return { ok: false, locked: true, error: "Страница ещё не расшифрована." };
    }
    const entry = readVaultEntry(vKey);
    const html = cleanHtml(entry?.html || pCfg.sharedDecodedHtml || "");
    const attachments = Array.isArray(entry?.attachments) && entry.attachments.length
      ? entry.attachments
      : pCfg.attachments;
    return { ok: true, html, attachments };
  }

  /* --- 4. Расшифровать / перевести страницу по проверке навыка (без локаута на повтор!) --- */
  if (op === "unlockPage") {
    if (!pCfg.gate.enabled) return { ok: true, html: page.text?.content ?? "", attachments: pCfg.attachments };
    const entry = readVaultEntry(vKey);
    const html = cleanHtml(entry?.html || pCfg.sharedDecodedHtml || "");
    const vaultAtts = Array.isArray(entry?.attachments) && entry.attachments.length ? entry.attachments : pCfg.attachments;

    if (user.isGM || pCfg.gate.unlockedForAll || pCfg.gate.unlockedBy.includes(user.id)) {
      return { ok: true, html, attachments: vaultAtts };
    }

    const actor = resolveActor(payload.actorUuid) ?? resolvePlayerActor(user);
    if (!actor || !userOwnsAny(userId, actor)) return { ok: false, error: "Выберите своего персонажа." };

    if (actorCanAutoReadPage(actor, pCfg.gate)) {
      const nextBy = [...new Set([...pCfg.gate.unlockedBy, user.id])];
      await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, gate: { ...pCfg.gate, unlockedBy: nextBy } });
      return { ok: true, html, attachments: vaultAtts, auto: true };
    }

    const skillKey = SKILLS[pCfg.gate.skill] ? pCfg.gate.skill : "education";
    const dc = Math.max(5, Math.min(35, Number(pCfg.gate.dc) || 16));
    const skillLabel = SKILLS[skillKey]?.label ?? skillKey;
    const nonce = String(payload.nonce ?? "").trim();
    if (!nonce) return { ok: false, error: "Необходим бросок проверки." };

    const rawBase = actor.system?.skills?.[skillKey]?.base;
    const verifyOpts = { expectedDc: dc };
    if (Number.isFinite(Number(rawBase))) {
      verifyOpts.expectedBase = Number(rawBase);
      verifyOpts.maxExtraMod = 15 + Math.max(0, Number(actor.system?.luck?.max) || 0);
    }

    const msg = await findRecentMessage(m => {
      if ((m.author?.id ?? m.user?.id) !== userId) return false;
      if (!m.rolls?.length || m.speaker?.actor !== actor.id) return false;
      if (m.getFlag(SYSTEM_ID, "tomeDecodeUsed")) return false;
      const td = m.flags?.[SYSTEM_ID]?.tomeDecode;
      const chk = m.flags?.[SYSTEM_ID]?.check;
      if (!td || !chk) return false;
      if (td.journalId !== journal.id || td.pageId !== page.id || td.nonce !== nonce) return false;
      if (chk.title !== skillLabel) return false;
      return verifiedCheckTotal(m, chk, verifyOpts) !== null;
    });
    if (!msg) return { ok: false, error: "Не найдена подтверждённая проверка для расшифровки." };
    const chk = msg.flags[SYSTEM_ID].check;
    const total = verifiedCheckTotal(msg, chk, verifyOpts);
    if (total === null || total <= dc) {
      return { ok: false, error: "Разобрать текст пока не удалось." };
    }
    await msg.setFlag(SYSTEM_ID, "tomeDecodeUsed", true).catch(() => null);
    const nextBy = [...new Set([...pCfg.gate.unlockedBy, user.id])];
    await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, gate: { ...pCfg.gate, unlockedBy: nextBy } });
    return { ok: true, html, attachments: vaultAtts };
  }

  /* --- 5. Поделиться переводом со всем отрядом (ГМ или игрок, уже открывший страницу) --- */
  if (op === "shareTranslation") {
    if (!pCfg.gate.enabled) return { ok: true };
    const actor = payload.actorUuid ? resolveActor(payload.actorUuid) : null;
    if (!user.isGM && actor && !userOwnsAny(userId, actor)) {
      return { ok: false, error: "Нет прав на выбранного персонажа." };
    }
    if (!user.isGM && !userHasPageDecoded(user, pCfg, actor)) {
      return { ok: false, error: "Сначала нужно разобрать эту страницу." };
    }
    const entry = readVaultEntry(vKey);
    const html = cleanHtml(entry?.html || pCfg.sharedDecodedHtml || "");
    const nextAtts = Array.isArray(entry?.attachments) && entry.attachments.length ? entry.attachments : pCfg.attachments;
    await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, {
      ...pCfg,
      sharedDecodedHtml: html,
      attachments: nextAtts,
      gate: { ...pCfg.gate, unlockedForAll: true }
    });
    return { ok: true, unlockedForAll: true };
  }

  /* --- 6. ГМ: Ручной обход — открыть всем / снова закрыть / выдать игроку --- */
  if (op === "gmToggleGateUnlock") {
    if (!user.isGM) return { ok: false, error: "Только для ведущего." };
    const openForAll = Boolean(payload.openForAll);
    const entry = readVaultEntry(vKey);
    const html = cleanHtml(entry?.html || pCfg.sharedDecodedHtml || "");
    const nextAtts = Array.isArray(entry?.attachments) && entry.attachments.length ? entry.attachments : pCfg.attachments;
    if (!openForAll && pCfg.gate.enabled) {
      // При повторном закрытии возвращаем вложения в loreVault и очищаем открытые флаги страницы
      const vaultAtts = Array.isArray(pCfg.attachments) && pCfg.attachments.length
        ? foundry.utils.deepClone(pCfg.attachments)
        : (Array.isArray(entry?.attachments) ? foundry.utils.deepClone(entry.attachments) : []);
      await writeVaultEntry(vKey, { html, attachments: vaultAtts });
    }
    await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, {
      ...pCfg,
      sharedDecodedHtml: openForAll ? html : "",
      attachments: openForAll ? nextAtts : (pCfg.gate.enabled ? [] : pCfg.attachments),
      gate: {
        ...pCfg.gate,
        unlockedForAll: openForAll,
        unlockedBy: openForAll ? pCfg.gate.unlockedBy : []
      }
    });
    if (!openForAll) broadcastTomeCacheInvalidate(journal.id, page.id);
    return { ok: true, unlockedForAll: openForAll };
  }

  /* --- 7. ГМ: Вырвать / вклеить страницу обратно --- */
  if (op === "gmToggleTorn") {
    if (!user.isGM) return { ok: false, error: "Только для ведущего." };
    const torn = payload.torn !== undefined ? Boolean(payload.torn) : !pCfg.torn;
    await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, torn });
    if (torn) broadcastTomeCacheInvalidate(journal.id, page.id);
    return { ok: true, torn };
  }

  /* --- 8. Заметки игроков на полях --- */
  if (op === "addMarginNote") {
    if (!user.isGM && !cfg.allowPlayerNotes) return { ok: false, error: "Заметки на полях отключены ведущим." };
    const text = String(payload.text ?? "").trim().slice(0, 240);
    if (!text) return { ok: false, error: "Пустая заметка." };
    if (pCfg.playerNotes.length >= 12) return { ok: false, error: "На полях страницы больше нет места (макс. 12)." };
    const actor = payload.actorUuid ? resolveActor(payload.actorUuid) : resolvePlayerActor(user);
    const actorName = (actor && userOwnsAny(userId, actor)) ? actor.name : "";
    const note = {
      id: foundry.utils.randomID(8),
      userId: user.id,
      userName: user.name,
      actorName,
      text,
      ts: Date.now()
    };
    await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, playerNotes: [...pCfg.playerNotes, note] });
    return { ok: true, note };
  }

  if (op === "deleteMarginNote") {
    const noteId = String(payload.noteId ?? "");
    const target = pCfg.playerNotes.find(n => n.id === noteId);
    if (!target) return { ok: false, error: "Заметка не найдена." };
    if (!user.isGM && target.userId !== user.id) return { ok: false, error: "Чужую заметку удалить нельзя." };
    const nextNotes = pCfg.playerNotes.filter(n => n.id !== noteId);
    await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, playerNotes: nextNotes });
    return { ok: true };
  }

  /* --- 9. Забрать / изучить вложение страницы --- */
  if (op === "claimAttachment") {
    const actor = resolveActor(payload.actorUuid) ?? resolvePlayerActor(user);
    if (actor && !userOwnsAny(userId, actor)) return { ok: false, error: "Нет прав на выбранного персонажа." };
    if (!userHasPageDecoded(user, pCfg, actor)) {
      return { ok: false, error: "Сначала расшифруйте страницу, чтобы открыть вложение." };
    }
    const attId = String(payload.attachmentId ?? "");
    const entry = pCfg.gate.enabled ? readVaultEntry(vKey) : null;
    const fromVault = Boolean(pCfg.gate.enabled && Array.isArray(entry?.attachments) && entry.attachments.some(a => a.id === attId));
    const list = fromVault ? foundry.utils.deepClone(entry.attachments) : foundry.utils.deepClone(pCfg.attachments);
    const idx = list.findIndex(a => a.id === attId);
    if (idx < 0) return { ok: false, error: "Вложение не найдено." };
    const att = list[idx];
    const saveList = async () => {
      if (fromVault) {
        await writeVaultEntry(vKey, { html: entry.html, attachments: list });
        if (pCfg.gate.unlockedForAll) {
          await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, attachments: list });
        }
      } else {
        await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, attachments: list });
      }
    };

    // 9a. Бестиарий отряда
    if (att.kind === "bestiary") {
      const monster = att.uuid ? await fromUuid(att.uuid).catch(() => null) : null;
      if (!monster || monster.type !== "monster") return { ok: false, error: "Запись чудовища не найдена." };
      const res = await unlockBestiaryEntry(monster, att.bestiaryTier === "witcher" ? "both" : "common", { notify: false });
      if (!res) return { ok: false, error: "Не удалось обновить Бестиарий." };
      if (!att.claimedBy.includes("party")) att.claimedBy.push("party");
      await saveList();
      await postCard(actor ?? null, `Бестиарий отряда: ${res.name}`,
        `<p>Из фолианта «${esc(journal.name)}» внесены сведения (${att.bestiaryTier === "witcher" ? "ведьмачьи и народные" : "народные поверья"}).</p>`,
        { icon: "fa-solid fa-book-skull", cls: "item" });
      return { ok: true, kind: "bestiary", name: res.name };
    }

    // 9b. Улика Расследования 2.0
    if (att.kind === "clue") {
      const mList = mysteries();
      if (att.mysteryId && att.clueId) {
        const m = mList.find(x => x.id === att.mysteryId);
        const c = m?.clues?.find(x => x.id === att.clueId);
        if (!m || !c) return { ok: false, error: "Улика в Расследованиях не найдена." };
        if (!user.isGM && !m.visible) return { ok: false, error: "Эта тайна ещё не открыта отряду." };
        c.revealed = true;
        addLog(m, `Улика «${c.name}» открыта из фолианта «${journal.name}»`, { who: actor?.name || user.name, kind: "clue" });
        await saveMysteries(mList);
        if (!att.claimedBy.includes("party")) att.claimedBy.push("party");
        await saveList();
        return { ok: true, kind: "clue", name: c.name };
      }
      const targetMysteryId = String(payload.mysteryId ?? att.mysteryId ?? "");
      const m = mList.find(x => x.id === targetMysteryId && (user.isGM || x.visible))
        ?? mList.find(x => !x.solved && (user.isGM || x.visible));
      if (!m) return { ok: false, error: "Нет активного открытого расследования для добавления улики." };
      const ic = att.inlineClue ?? { name: att.label || "Выдержка из книги", type: "scene", dc: 14, description: att.sub || "", reveal: "" };
      const dup = m.clues.find(x => normName(x.name) === normName(ic.name));
      if (!dup) {
        m.clues.push(newClue({ ...ic, revealed: true }));
        addLog(m, `Добавлена улика «${ic.name}» из «${journal.name}»`, { who: actor?.name || user.name, kind: "clue" });
        await saveMysteries(mList);
      }
      if (!att.claimedBy.includes("party")) att.claimedBy.push("party");
      await saveList();
      return { ok: true, kind: "clue", name: ic.name };
    }

    // 9c. Рецепт, заклинание или физический предмет
    if (!actor) return { ok: false, error: "Выберите персонажа, чтобы забрать вложение." };
    const claimKey = actor.uuid;
    if (att.singleClaim) {
      if (att.claimedBy.length > 0 && !user.isGM) {
        return { ok: false, error: "Эта находка уже забрана." };
      }
    } else if (att.claimedBy.includes(claimKey) && !user.isGM) {
      return { ok: false, error: `${actor.name} уже переписал(а) это вложение.` };
    }
    const srcDoc = att.uuid ? await fromUuid(att.uuid).catch(() => null) : null;
    if (!srcDoc || srcDoc.documentName !== "Item") return { ok: false, error: "Документ вложения не найден." };

    const obj = srcDoc.toObject();
    delete obj._id;
    const same = actor.items.find(i => i.type === obj.type && normName(i.name) === normName(obj.name));
    if (same && (att.kind === "recipe" || att.kind === "spell")) {
      if (!att.claimedBy.includes(claimKey)) att.claimedBy.push(claimKey);
      await saveList();
      return { ok: true, alreadyOwned: true, name: obj.name };
    }
    if (same && ["gear", "component", "alchemical", "enhancement"].includes(obj.type)) {
      await same.update({ "system.quantity": (Number(same.system?.quantity) || 1) + (Number(obj.system?.quantity) || 1) });
    } else {
      await actor.createEmbeddedDocuments("Item", [obj]);
    }
    const marker = att.singleClaim ? `${actor.name}` : claimKey;
    if (!att.claimedBy.includes(marker)) att.claimedBy.push(marker);
    await saveList();
    await postCard(actor, obj.name,
      `<p>${att.kind === "item" ? "Забрано из находки" : "Переписано из фолианта"} «${esc(journal.name)}».</p>`,
      { icon: att.kind === "spell" ? "fa-solid fa-sparkles" : att.kind === "recipe" ? "fa-solid fa-scroll" : "fa-solid fa-hand-holding", cls: "item" });
    return { ok: true, kind: att.kind, name: obj.name };
  }

  /* --- 10. ГМ: Сбросить «Забрано» или переключить singleClaim у вложения --- */
  if (op === "gmResetAttachment" || op === "gmToggleSingleClaim") {
    if (!user.isGM) return { ok: false, error: "Только для ведущего." };
    const attId = String(payload.attachmentId ?? "");
    const entry = pCfg.gate.enabled ? readVaultEntry(vKey) : null;
    const fromVault = Boolean(pCfg.gate.enabled && Array.isArray(entry?.attachments) && entry.attachments.some(a => a.id === attId));
    const list = fromVault ? foundry.utils.deepClone(entry.attachments) : foundry.utils.deepClone(pCfg.attachments);
    const att = list.find(a => a.id === attId);
    if (!att) return { ok: false, error: "Вложение не найдено." };
    if (op === "gmResetAttachment") att.claimedBy = [];
    else att.singleClaim = !att.singleClaim;
    if (fromVault) {
      await writeVaultEntry(vKey, { html: entry.html, attachments: list });
      if (pCfg.gate.unlockedForAll) await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, attachments: list });
    } else {
      await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, attachments: list });
    }
    return { ok: true, singleClaim: att.singleClaim };
  }

  return { ok: false, error: `Неизвестная операция фолианта: ${op}` };
}

let tomesRegistered = false;
export function registerTomes() {
  if (tomesRegistered) return;
  tomesRegistered = true;
  registerGMHandler("vedmakTomeOp", handleTomeOp, {
    auth: "active",
    serialKey: data => (data?.journalId ? `${data.journalId}:${data.pageId || "book"}` : null)
  });
}

/** Вызвать серверную операцию фолианта (автоматически регистрирует обработчик, если ещё не подгружен). */
export async function tomeOp(payload) {
  registerTomes();
  return asGM("vedmakTomeOp", payload);
}

/** Список всех фолиантов мира, видимых текущему пользователю. */
export function listVisibleTomes() {
  return (game.journal?.contents ?? [])
    .filter(j => isTomeJournal(j) && (game.user?.isGM || j.testUserPermission(game.user, "OBSERVER")))
    .sort((a, b) => compareRu(a.name, b.name))
    .map(j => {
      const cfg = getTomeConfig(j);
      const fmt = TOME_FORMATS[cfg.format] ?? TOME_FORMATS.tome;
      return {
        id: j.id,
        uuid: j.uuid,
        name: j.name,
        format: cfg.format,
        formatLabel: fmt.shortLabel,
        icon: fmt.icon,
        subtitle: cfg.subtitle,
        pagesCount: j.pages?.size ?? 0
      };
    });
}
