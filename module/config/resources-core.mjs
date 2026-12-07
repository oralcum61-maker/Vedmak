// Лёгкое ядро библиотеки ресурсов поселений (PLAN 4.201): категории, реестр пользовательских ресурсов
// и точка подключения полного каталога (module/config/resources.mjs грузится лениво вне стартового бандла).

export const RESOURCE_CATEGORIES = {
  food: "Пища", drinks: "Напитки", wood: "Дерево, камень и топливо", metal: "Руды и металлы", cloth: "Ткани, кожа и меха",
  craft: "Ремесло", herbs: "Травы и алхимия", livestock: "Скот", war: "Война", luxury: "Роскошь и торговля", monsters: "Трофеи чудовищ"
};

/** Свои ресурсы ведущего (предметы «Ресурс» мира) по имени: {img, price, cat, hint}. Заполняет settlement/resources.mjs. */
export const CUSTOM_RESOURCES = new Map();

let loadedLibrary = [];
let loadedByName = new Map();

/** Подключить полный каталог библиотеки ресурсов (вызывается из config/resources.mjs при ленивой загрузке). */
export function registerResourceLibrary(library, byName) {
  loadedLibrary = Array.isArray(library) ? library : [];
  loadedByName = byName instanceof Map ? byName : new Map(loadedLibrary.map(x => [x.name, x]));
}

/** Текущий список ресурсов библиотеки (после загрузки config/resources.mjs — 120+ записей). */
export const getResourceLibrary = () => loadedLibrary;

/** Ресурс по имени: свой ведущего, затем загруженная библиотека. */
export const resourceInfo = name => CUSTOM_RESOURCES.get(name) ?? loadedByName.get(name) ?? null;
