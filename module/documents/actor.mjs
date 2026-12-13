// Документ актора: проверки параметров и навыков, атаки, испытания, синхронизация «при смерти».

import { SKILLS } from "../config/skills.mjs";
import { STATS } from "../config/stats.mjs";
import { performCheck } from "../dice/check.mjs";
import { rollDialog } from "../dice/roll-dialog.mjs";
import { statusRollMods } from "../combat/statuses.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { attack } from "../combat/attack.mjs";
import { rollStunSave, deathSaveDialog, resetSaveThresholds } from "../combat/saves.mjs";
import { MONSTER_CLASSES } from "../data/actor/monster.mjs";
import * as BF from "../character/forms-state.mjs";
import { castSpell } from "../magic/cast.mjs";
import { socialModifier } from "../config/character.mjs";
import { postCard } from "../util.mjs";
import { stubbornOffer } from "../character/stubborn.mjs";

/** Внутренний символ-токен для доверенных правок О.У. и `flags.vedmak.ipLog` из `advancement.mjs`. */
export const ALLOW_IP_UPDATE = Symbol("vedmakAllowIp");

export class VedmakActor extends Actor {

  /** Доступная Удача (у чудовищ нет). */
  get luckAvailable() {
    return this.type === "character" ? (this.system.luck?.value ?? 0) : 0;
  }

  /**
   * Проверка навыка. Нетренированный навык — только параметр (стр. 57).
   * @param {string} key
   * @param {object} [opts] — {dc, mod, skipDialog, extraParts, subtitle}
   */
  async rollSkill(key, opts = {}) {
    const def = SKILLS[key];
    const skill = this.system.skills?.[key];
    if (!def || !skill) return null;
    const parts = buildSkillParts(this, key, { extra: opts.extraParts ?? [] });
    const optional = [...this.socialParts(key)];
    const wc = this.system.derived?.wheelchair;
    if (wc && key === "athletics") {
      optional.push({ label: `${wc.name}: плавание / лазанье`, value: wc.swimClimbMod, checked: false,
        hint: "По книге «Ведьмачьи протезы и коляски» проверки плавания и лазанья в коляске идут со штрафом." });
    }
    if (this.type === "character" && this.system.raceKey === "halfling" && key === "wilderness") {
      optional.push({ label: "Сельский труженик: успокоить / приручить животное", value: 2, checked: false });
    }
    // Способности древа: ситуационные прибавки галочками и запас «Возбуждения» (PLAN 4.356)
    const tree = await import("../combat/tree-abilities.mjs");
    optional.push(...tree.treeSkillOptions(this, key));
    const res = await this.#check({ title: def.label, subtitle: this.#stateNote(), parts, optional,
      stubborn: stubbornOffer(this, key), ...opts });
    await tree.afterSkillRoll(this, res);
    return res;
  }

  /**
   * Необязательные слагаемые социальных навыков: социальный статус на территории (стр. 21)
   * и «Доверие» людей при общении с людьми (стр. 24). В окне броска — галочками.
   */
  socialParts(skill) {
    if (this.type !== "character") return [];
    const out = [];
    const status = this.system.derived?.social;
    if (status) {
      const value = socialModifier(status, skill);
      const source = status.overridden ? "задано ведущим" : status.regionLabel;
      if (value) out.push({ label: `Статус: ${status.label} (${source})`, value, checked: true,
        hint: "Не действует при общении со своими — для них всегда равенство." });
    }
    if (this.system.raceKey === "human" && ["charisma", "seduction", "persuasion"].includes(skill)) {
      out.push({ label: "Доверие (против людей)", value: 1, checked: false });
    }
    return out;
  }

  /** Проверка определяющего навыка профессии. */
  async rollDefining(opts = {}) {
    const prof = this.system.profession;
    if (!prof) return null;
    const ds = prof.system.definingSkill;
    // Определяющий навык со своей автоматикой («Крепче стали» Воина, PLAN 4.353)
    const { treeAbilityHandler } = await import("../combat/tree-abilities.mjs");
    const tree = treeAbilityHandler(this, ds);
    if (tree) return tree(opts);
    const stat = this.system.stats[ds.stat];
    const parts = [
      { label: STATS[ds.stat]?.label ?? ds.stat, value: stat?.effective ?? 0, always: true },
      { label: ds.name, value: ds.value, always: true }
    ];
    if (this.system.derived?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: this.system.derived.actionMod });
    parts.push(...statusRollMods(this, "skill"), ...(opts.extraParts ?? []));
    return this.#check({ title: ds.name, subtitle: `Определяющий навык · ${prof.name}`, parts, optional: await this.#huntParts(ds.name), ...opts });
  }

  /**
   * «Охота» жизненного пути ведьмака: +2 к Подготовке ведьмака против выпавшего класса чудовищ. Цель такого класса —
   * слагаемое отмечено само; без цели каждый класс — галочкой в окне.
   */
  async #huntParts(skillName) {
    if (skillName !== "Подготовка ведьмака" || this.type !== "character") return [];
    const { huntClasses } = await import("../character/lifepath.mjs");
    const classes = huntClasses(this);
    if (!classes.length) return [];
    const targeted = new Set([...game.user.targets].map(t => MONSTER_CLASSES[t.actor?.system?.monsterClass]).filter(Boolean));
    return classes.map(cls => ({ label: `Охота: против класса «${cls}»`, value: 2, checked: targeted.has(cls) }));
  }

  /** Проверка способности древа профессии (параметр + значение способности). */
  async rollAbility(branch, index, opts = {}) {
    const prof = this.system.profession;
    const ab = prof?.system.ability(branch, index);
    if (!ab) return null;
    if (!ab.stat) { ui.notifications.info(`«${ab.name}» — пассивная способность, проверка не нужна.`); return null; }
    const stat = this.system.stats[ab.stat];
    const parts = [
      { label: STATS[ab.stat]?.label ?? ab.stat, value: stat?.effective ?? 0, always: true },
      { label: ab.name, value: ab.value, always: true }
    ];
    if (this.system.derived?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: this.system.derived.actionMod });
    parts.push(...statusRollMods(this, "skill"));
    const subtitle = `${prof.system.branches[branch].name} · ${prof.name}`;
    // Боевые способности основной книги со своей автоматикой (PLAN 4.353): вид атаки или проверка со следствием
    const { treeAbilityHandler } = await import("../combat/tree-abilities.mjs");
    const tree = treeAbilityHandler(this, ab);
    if (tree) return tree(opts);
    // Берсерк в облике человека: «Медвежьи чувства», «Спячка», «Медвежья шкура» — против СЛ самоконтроля, успех — эффект
    if (BF.BEAR_HUMAN_ABILITIES.includes(ab.name) && BF.isBerserk(this)) {
      if (BF.inBearForm(this)) { ui.notifications.warn(`«${ab.name}» — только в облике человека.`); return null; }
      let bigBear = false;
      const bearMod = await import("../character/bear-form.mjs");
      if (ab.name === "Медвежья шкура") {
        bigBear = await bearMod.askBigBear(this);
        if (bigBear === null) return null;
      }
      const res = await this.#check({ title: ab.name, subtitle, parts, ...opts, dc: BF.controlDc(this) + (bigBear ? 5 : 0) });
      if (res?.success) await bearMod.bearAbilitySuccess(this, ab.name, ab.value, { bigBear });
      return res;
    }
    return this.#check({ title: ab.name, subtitle, parts, ...opts });
  }

  /**
   * Проверка расового навыка (высший вампир): уровень + d10, у навыка за опыт — ещё параметр
   * («Сопротивление Жажде крови»: Воля + уровень — это и Сопротивление Зверю).
   */
  async rollRacePower(key, opts = {}) {
    const race = this.system.race;
    const power = race?.system.power(key);
    if (!power) return null;
    // null, а не объект уведомления: Истинная форма принимала его за проваленную проверку и снимала ОК и ПЗ
    if (!power.roll) { ui.notifications.info(`«${power.name}» — без проверки.`); return null; }
    const parts = [];
    if (power.stat) parts.push({ label: STATS[power.stat]?.label ?? power.stat, value: this.system.stats[power.stat]?.effective ?? 0, always: true });
    parts.push({ label: power.name, value: power.value, always: true });
    if (this.system.derived?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: this.system.derived.actionMod });
    parts.push(...statusRollMods(this, "skill"));
    const group = race.system.roles.find(r => r.key === power.group)?.name ?? race.name;
    return this.#check({ title: power.name, subtitle: `${group} · расовый навык`, parts, dc: power.dc || null, ...opts });
  }

  /** Узнают ли персонажа: d10 не больше репутации (стр. 60). */
  async rollReputation() {
    const rep = this.system.reputation?.value ?? 0;
    const roll = await new Roll("1d10").evaluate();
    const known = roll.total <= rep;
    const fame = this.system.reputation.fame;
    return postCard(this, "Репутация", `<p>Бросок d10: <b>${roll.total}</b> против репутации <b>${rep}</b>.</p>
      <div class="outcome ${known ? "success" : "failure"}">${known ? "О персонаже наслышаны" : "Персонажа не узнали"}</div>
      ${fame ? `<p class="hint">Слава: ${foundry.utils.escapeHTML(fame)}</p>` : ""}`,
      { icon: "fa-solid fa-bullhorn", rolls: [roll] });
  }

  /**
   * Зависимость (стр. 32): без дозы — бросок d10 ниже Воли, уменьшенной на число дней без дозы.
   * При провале — «Ломка»: −5 ко всему, что не связано с получением дозы.
   */
  async rollAddiction(index) {
    const addiction = this.system.addictions?.[index];
    if (!addiction) return null;
    const will = this.system.stats.will.effective;
    const target = will - addiction.days;
    const roll = await new Roll("1d10").evaluate();
    const ok = roll.total < target;
    await postCard(this, `Зависимость: ${addiction.name || "без названия"}`,
      `<p>Бросок d10: <b>${roll.total}</b>, нужно меньше ${target} (Воля ${will} − ${addiction.days} дн. без дозы).</p>
       <div class="outcome ${ok ? "success" : "failure"}">${ok ? "Держится" : "Ломка: −5 ко всему, не связанному с получением дозы"}</div>`,
      { icon: "fa-solid fa-wine-bottle", rolls: [roll] });
    if (!ok && !this.statuses.has("withdrawal")) await this.toggleStatusEffect("withdrawal", { active: true });
    return ok;
  }

  /** Проверка чистого параметра (Параметр ×1 + d10). */
  async rollStat(key, opts = {}) {
    const stat = this.system.stats?.[key];
    if (!stat) return null;
    const parts = [{ label: STATS[key].label, value: stat.effective, always: true }];
    const action = this.system.derived?.actionMod;
    if (action) parts.push({ label: "Ранения: ко всем действиям", value: action });
    parts.push(...(opts.extraParts ?? []));
    return this.#check({ title: STATS[key].label, subtitle: this.#stateNote(), parts, ...opts });
  }

  /** Атака оружием, щитом или без оружия. */
  attack(source, opts) {
    return attack(this, source, opts);
  }

  /** Сотворить заклинание, инвокацию, знак, провести ритуал или навести порчу. */
  cast(item, opts) {
    return castSpell(this, item, opts);
  }

  rollStunSave(opts) {
    return rollStunSave(this, opts);
  }

  rollDeathSave() {
    return deathSaveDialog(this);
  }

  resetSaveThresholds() {
    return resetSaveThresholds(this);
  }

  async #check({ title, subtitle, parts, dc = null, mod = 0, skipDialog = false, flags, optional = [], stubborn = null, toChat = true, intro = "", editDc = false, buttons = [] }) {
    let luck = 0, messageMode;
    if (!skipDialog) {
      const choice = await rollDialog({ title, parts, luckMax: this.luckAvailable, dc, optional, intro, editDc });
      if (!choice) return null;
      ({ dc, luck, messageMode } = choice);
      mod += choice.mod;
      parts.push(...choice.optional);
    } else {
      parts.push(...optional.filter(o => o.checked));
    }
    if (mod) parts.push({ label: "Модификатор", value: mod });
    return performCheck({ actor: this, title, subtitle, parts, dc, luck, messageMode, flags, stubborn, toChat, buttons });
  }

  /** Пометка о состоянии, влияющем на параметры. */
  #stateNote() {
    const d = this.system.derived;
    if (d?.dying) return "При смерти: параметры ×⅓";
    if (d?.wounded) return "Ниже порога ранения: Реа, Лвк, Инт, Воля ×½";
    return "";
  }

  /* -------------------------------------------------------------------------- */

  /**
   * Правка полосы токена. Ядро держит полосу в пределах 0…максимум, а ПЗ уходят в минус — это «при смерти»
   * (стр. 162; на сколько ниже нуля — СЛ стабилизации). Нижнего предела книга не ставит. Вын и прочие полосы — как в ядре.
   * Сигнатура и хук — как у Actor#modifyTokenAttribute в v14.
   */
  async modifyTokenAttribute(attribute, value, isDelta = false, isBar = true) {
    if (attribute !== "hp" || !isBar) return super.modifyTokenAttribute(attribute, value, isDelta, isBar);
    const hp = this.system.hp;
    let update = isDelta ? hp.value + value : value;
    // Сверху — максимум, но уже накопленное сверх него (временные ПЗ) правка вниз не срезает
    update = Math.min(update, Math.max(hp.max, hp.value));
    if (update === hp.value) return this;
    const updates = { "system.hp.value": update };
    const allowed = Hooks.call("modifyTokenAttribute", { attribute, value, isDelta, isBar }, updates, this);
    return allowed !== false ? this.update(updates) : this;
  }

  async _preUpdate(changed, options, user) {
    const isGM = Boolean(user ? user.isGM : game.user?.isGM);
    const allowIp = Boolean(options?.[ALLOW_IP_UPDATE]);
    if (this.type === "character" && !isGM && changed && typeof changed === "object") {
      const stripOp = k => String(k).replace(/^[^a-zA-Z0-9_]+/, "");
      const unwrapObj = v => {
        if (!v || typeof v !== "object") return null;
        if (v.constructor?.name === "ForcedReplacement" && v.value && typeof v.value === "object") return v.value;
        return v;
      };
      for (const topKey of Object.keys(changed)) {
        const cleanTop = stripOp(topKey);
        const topHasOp = cleanTop !== topKey || changed[topKey]?.constructor?.name === "ForcedReplacement";
        if (cleanTop === "system") {
          // Полная подмена `system` (==system / ForcedReplacement) не-ГМ запрещена: иначе стираются защищённые поля
          if (topHasOp) {
            delete changed[topKey];
            continue;
          }
          const sys = unwrapObj(changed[topKey]);
          if (!sys) continue;
          for (const key of Object.keys(sys)) {
            const clean = stripOp(key);
            const hasOp = clean !== key || sys[key]?.constructor?.name === "ForcedReplacement";
            // Ручную правку социального статуса задаёт только ведущий
            if (clean === "social") {
              if (hasOp) {
                delete sys[key];
              } else {
                const soc = unwrapObj(sys[key]);
                if (soc) {
                  for (const sk of Object.keys(soc)) {
                    if (stripOp(sk) === "override") delete soc[sk];
                  }
                }
              }
              continue;
            }
            // Личный розыск и репутацию фракций меняет только ведущий (напрямую или через сокет-обработчики)
            if (clean === "wanted" || clean === "factionStandings") {
              delete sys[key];
              continue;
            }
            // Запрет самовольного увеличения О.У. не-ГМ (разрешено только через advancement.mjs с ALLOW_IP_UPDATE)
            if (clean === "improvementPoints" && !allowIp) {
              if (hasOp) {
                delete sys[key];
                continue;
              }
              const ipPatch = unwrapObj(sys[key]);
              if (ipPatch) {
                const curVal = Number(this.system?.improvementPoints?.value ?? 0);
                const curTot = Number(this.system?.improvementPoints?.total ?? 0);
                for (const k of Object.keys(ipPatch)) {
                  const ck = stripOp(k);
                  const kHasOp = ck !== k || ipPatch[k]?.constructor?.name === "ForcedReplacement";
                  if (ck === "value") {
                    const nextVal = Number(ipPatch[k]);
                    if (kHasOp || !Number.isFinite(nextVal) || nextVal > curVal) delete ipPatch[k];
                  } else if (ck === "total") {
                    const nextTot = Number(ipPatch[k]);
                    if (kHasOp || !Number.isFinite(nextTot) || nextTot > curTot) delete ipPatch[k];
                  }
                }
                if (!Object.keys(ipPatch).length) delete sys[key];
              } else {
                delete sys[key];
              }
            }
          }
        } else if (cleanTop === "flags" && !allowIp) {
          // Запрет подделки журнала отката О.У. (flags.vedmak.ipLog) не-ГМ в обход advancement.mjs (PLAN 4.366)
          if (topHasOp) {
            delete changed[topKey];
            continue;
          }
          const f = unwrapObj(changed[topKey]);
          if (!f) continue;
          for (const k of Object.keys(f)) {
            const clean = stripOp(k);
            if (clean !== "vedmak") continue;
            const vedHasOp = clean !== k || f[k]?.constructor?.name === "ForcedReplacement";
            if (vedHasOp) {
              delete f[k];
              continue;
            }
            const ved = unwrapObj(f[k]);
            if (ved) {
              for (const fk of Object.keys(ved)) {
                if (stripOp(fk) === "ipLog") delete ved[fk];
              }
            }
          }
        }
      }
    }
    const hp = foundry.utils.getProperty(changed, "system.hp.value");
    // Вышел из «при смерти» — накопленный штраф испытаний сбрасывается
    if (hp !== undefined && hp >= 0 && this.system.hp.value < 0) {
      foundry.utils.setProperty(changed, "system.deathSaves.penalty", 0);
    }
    return super._preUpdate(changed, options, user);
  }

  /**
   * Чужая правка (PLAN 4.258): метка времени — лист, где этот пользователь сейчас набирает текст, отложит перерисовку
   * до выхода из поля (иначе набранное пропадало). Ставится до super: перерисовку листа запускает он.
   */
  #markRemote(userId) { if (userId !== game.user.id) this._vdRemoteAt = Date.now(); }

  _onUpdateDescendantDocuments(parent, collection, documents, changes, options, userId) {
    this.#markRemote(userId);
    super._onUpdateDescendantDocuments(parent, collection, documents, changes, options, userId);
  }

  _onCreateDescendantDocuments(parent, collection, documents, data, options, userId) {
    this.#markRemote(userId);
    super._onCreateDescendantDocuments(parent, collection, documents, data, options, userId);
  }

  _onDeleteDescendantDocuments(parent, collection, documents, ids, options, userId) {
    this.#markRemote(userId);
    super._onDeleteDescendantDocuments(parent, collection, documents, ids, options, userId);
  }

  _onUpdate(changed, options, userId) {
    this.#markRemote(userId);
    super._onUpdate(changed, options, userId);
    if (userId !== game.user.id) return;
    if (foundry.utils.getProperty(changed, "system.hp.value") === undefined) return;
    // «Крепче стали» Воина держит его на ногах и при ПЗ ниже 0 (PLAN 4.353)
    const dying = this.system.hp.value < 0 && !this.statuses.has("dead") && !(this.system.fx?.steelWill > 0);
    if (dying !== this.statuses.has("dying")) {
      // Статус мог уже снять кто-то другой в том же тике — это не ошибка
      this.toggleStatusEffect("dying", { active: dying }).catch(err => console.debug("vedmak | dying sync:", err.message));
    }
  }
}
