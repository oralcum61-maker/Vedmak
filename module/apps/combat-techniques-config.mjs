// Меню настроек мира для хоумрула «Боевые приёмы для НРИ „Ведьмак“».
// Позволяет независимо включать/выключать все 17+ модулей хоумрула, режимы реакций, удушения,
// изменения позиции и запускать конвертацию/откат актёров мира в один клик.

import { COMBAT_TECH_DEFAULTS, ctEnabled, ctOptions } from "../config/combat-techniques.mjs";
import { syncWorldForCombatTechniques, whenSynced } from "../combat/combat-techniques.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const FormDataExtended = foundry.applications.ux.FormDataExtended;

const RULE_SECTIONS = [
  {
    title: "Боевые приёмы и реакции (стр. 3–6)",
    toggles: [
      { key: "reactions", label: "Реакции (1 бесплатная в раунд)", hint: "Восстанавливается в начале хода; используется приёмами-реакциями." },
      { key: "reactionPayRef", label: "Доп. реакции за Реа (−1 Реа и иниц.)", hint: "Нельзя снижать Реа до 1 и ниже; восстанавливается после боя." },
      { key: "reactionPayAdrenaline", label: "Доп. реакции за Адреналин (0 Вын)", hint: "Тратит 1 кость адреналина, обнуляя стоимость реакции в Выносливости." },
      { key: "reactionPayLuck", label: "Доп. реакции за Удачу (−1 Удача)", hint: "Тратит 1 пункт Удачи за дополнительную реакцию." },
      { key: "extraActionReactionPenalty", label: "Штраф −3 к реакции от своего доп. действия", hint: "Если реакция спровоцирована вашим же дополнительным действием." }
    ]
  },
  {
    title: "Дополнительные боевые правила (стр. 1–2)",
    toggles: [
      { key: "beatAndStrike", label: "Отбив и удар", hint: "Вместо 1-го удара быстрой атаки: отбив (−3, ошеломляет; с «Захватом центра» мечом без штрафа)." },
      { key: "menace", label: "Угроза (Запугивание vs Храбрость)", hint: "Аналог Финта через Запугивание; не действует на ведьмаков." },
      { key: "dualWieldOverhaul", label: "Переработка боя парным оружием", hint: "Щит+оружие: +2 к блоку/парир.; 2 разных оружия: +1 к быстрым (+2 у Школы Змеи). Заменяет старое «Парное оружие»." },
      { key: "deadlyDaggers", label: "Смертоносные кинжалы (+2d6)", hint: "+2d6 урона лёгкими клинками по врагу в захвате или обездвиженному." },
      { key: "fastStrongPommel", label: "Быстрые и сильные удары эфесом и щитом", hint: "Эфес: быстрый ½ несмерт., сильный полный несмерт. (распространяется и на щит)." },
      { key: "nonLethalCrits", label: "Несмертельные критические ранения", hint: "Выбор: серьёзная травма (смертельный бонус) либо «Вырубить» (без раны, несмерт. бонус + врезка с. 159)." },
      { key: "lethalUnarmed", label: "Смертельные безоружные удары (тип Л)", hint: "Можно бить без оружия и эфесом смертельно без штрафа — тип Л (половинится любым физ. сопротивлением, без эффектов кроме рун)." },
      { key: "lowKicks", label: "Низкие удары ногами", hint: "Без «Техники ударов ногами»: 1 переброс не-ноги и штрафы прицеливания Голова −10, Руки −4, Туловище −3, Ноги −1." },
      { key: "catSchoolAlt", label: "Альтернатива Школы Кота (−2 прицеливания)", hint: "Снижает все штрафы прицельной атаки на 2 (минимум до 0) вместо базовой особенности Кота." },
      { key: "dominantHand", label: "Ведущая рука (−2 неведущей)", hint: "Штраф неведущей руки (−2 при занятой ведущей или травме ведущей руки)." },
      { key: "oneAndQuarterHand", label: "В одну с четвертью руку (−1)", hint: "Придерживать двуручное оружие одной рукой ради Знака/удара/запасного клинка со штрафом −1." },
      { key: "sidearmMilitary", label: "Поясное и армейское оружие", hint: "Метки ношения на карточках оружия и щитов (поясное vs армейское — полный ход на изготовку)." },
      { key: "handfulOfBlades", label: "Пригоршня клинков", hint: "Подсказки числа метательных снарядов в неведущей руке (5 орионов/ножей, 3 лёгких клинка, 1 прочее)." },
      { key: "armorLimbStrip", label: "Руки и доспехи (снятие наручей/поножей)", hint: "Кнопки снятия наручей и поножей на броне: −1 СД за пару." },
      { key: "complexCrits", label: "Усложнённые крит. ранения по типу урона", hint: "Р/К: кровотечение/+2; К: +2 СЛ, конечность −1 ступень; Д: −1 Уст и ошеломление; С: урон и по Вын + ошеломление." }
    ]
  },
  {
    title: "Улучшенная борьба и опасности (стр. 2, 7)",
    toggles: [
      { key: "improvedGrappling", label: "Улучшенная борьба", hint: "Урон рукой/ногой на Толчке/Захвате/Разоружении/Подсечке/Обездвиживании, Сила −2, Грубая сила в захвате, Повал свободным действием." },
      { key: "mishapRoll", label: "Бросок несчастного случая (3d10)", hint: "Не взрывающиеся 3d10 против навыка жертвы при падении, ловушках и критических провалах." }
    ]
  },
  {
    title: "Ребаланс снаряжения и комплекты ведьмаков (стр. 8–14)",
    toggles: [
      { key: "swordWeights", label: "Правка веса 17 базовых мечей", hint: "Динамически корректирует вес базовых мечей (Рыцарский 1,2 кг, Фламберг 3,7 кг и т.д.)." },
      { key: "polearmRebalance", label: "Ребаланс копий и древкового оружия", hint: "Копьё 1Р/К/1,2 кг/+1d6; кав. копья 2Р/+4d6; Секира 700 кр., Алебарда −1 Т, Человеколов +1, Захватное." },
      { key: "complexPolearms", label: "Сложное древковое оружие", hint: "Разные свойства Секиры, Красной алебарды и Краснолюдского молота по выбранному типу урона (Р/К/Д)." },
      { key: "witcherSetGear", label: "Ведьмачьи комплекты брони и мечи хоумрула", hint: "Разбивает DLC-доспехи школ на 2 предмета (бонусы только за полный комплект), обновляет 12 мечей школ, открывает усиления брони и личину Медведя." }
    ]
  }
];

export class CombatTechniquesConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-ct-config",
    tag: "form",
    classes: ["vedmak", "vedmak-dialog", "ct-config"],
    window: { title: "Боевые приёмы: настройка модулей", icon: "fa-solid fa-swords", resizable: true },
    position: { width: 680, height: 740 },
    form: { handler: CombatTechniquesConfig.#onSubmit, closeOnSubmit: true },
    actions: {
      convertNow: CombatTechniquesConfig.#onConvertNow,
      revertNow: CombatTechniquesConfig.#onRevertNow,
      resetDefaults: CombatTechniquesConfig.#onResetDefaults
    }
  };

  static PARTS = {
    form: { template: "systems/vedmak/templates/apps/combat-techniques-config.hbs", scrollable: [".ct-cfg-scroll"] },
    footer: { template: "systems/vedmak/templates/apps/combat-techniques-config-footer.hbs" }
  };

  async _prepareContext() {
    const enabled = ctEnabled();
    const opts = ctOptions();
    return {
      enabled,
      opts,
      sections: RULE_SECTIONS.map(sec => ({
        ...sec,
        toggles: sec.toggles.map(t => ({ ...t, checked: !!opts[t.key] }))
      })),
      repositionChoices: [
        { key: "raw", label: "Без изменений (как в корнике)" },
        { key: "once", label: "1 раз в раунд (по умолчанию)" },
        { key: "reaction", label: "Ответное — тратит реакцию" },
        { key: "speedLimit", label: "Предел скорости (суммарно ≤ Скор)" }
      ].map(c => ({ ...c, selected: opts.repositionMode === c.key })),
      chokeChoices: [
        { key: "meleeBonus", label: "1d6 + бонус ближнего боя (мин. 1)" },
        { key: "punch", label: "Смертельное удушение (урон удара рукой)" },
        { key: "kick", label: "Ещё более смертельное (урон удара ногой)" }
      ].map(c => ({ ...c, selected: opts.chokeVariant === c.key }))
    };
  }

  static async #onConvertNow() {
    if (!ctEnabled()) {
      await game.settings.set("vedmak", "combatTechniques", true);
      await whenSynced();
    } else {
      await syncWorldForCombatTechniques(true);
    }
    this.render();
  }

  static async #onRevertNow() {
    const ok = await foundry.applications.api.DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Откатить конвертацию актёров" },
      content: "<p>Склеить разбитые ведьмачьи доспехи обратно в цельные DLC-доспехи и убрать авто-выданные школьные приёмы у всех актёров мира?</p>"
    });
    if (!ok) return;
    // Сначала выключаем настройку, чтобы onChange выполнил единственный синк при ctEnabled() === false
    if (ctEnabled()) {
      await game.settings.set("vedmak", "combatTechniques", false);
      await whenSynced();
    } else {
      await syncWorldForCombatTechniques(false);
    }
    this.render();
  }

  static async #onResetDefaults() {
    await game.settings.set("vedmak", "combatTechniquesOpts", { ...COMBAT_TECH_DEFAULTS });
    ui.notifications?.info?.("Под-настройки «Боевых приёмов» сброшены на значения по умолчанию.");
    this.render();
  }

  static async #onSubmit(_event, _form, formData) {
    const raw = formData?.object ?? new FormDataExtended(this.element).object;
    const masterOn = !!raw.masterEnabled;
    const next = { ...COMBAT_TECH_DEFAULTS };
    for (const key of Object.keys(COMBAT_TECH_DEFAULTS)) {
      if (typeof COMBAT_TECH_DEFAULTS[key] === "boolean") next[key] = !!raw[`opt.${key}`];
      else if (raw[`opt.${key}`]) next[key] = String(raw[`opt.${key}`]);
    }
    const prevMaster = ctEnabled();
    const prevSetGear = !!ctOptions().witcherSetGear;
    await game.settings.set("vedmak", "combatTechniquesOpts", next);
    if (masterOn !== prevMaster) {
      await game.settings.set("vedmak", "combatTechniques", masterOn);
    } else if (masterOn && prevSetGear && !next.witcherSetGear) {
      await syncWorldForCombatTechniques(true, { silent: true, convertActors: true, revertArmorsOnly: true });
      ui.notifications?.info?.("Настройки хоумрула «Боевые приёмы» сохранены: разбитые комплекты брони возвращены в цельные DLC-доспехи.");
    } else {
      await syncWorldForCombatTechniques(masterOn, { silent: true, convertActors: masterOn });
      ui.notifications?.info?.("Настройки хоумрула «Боевые приёмы» сохранены.");
    }
  }
}
