// Слой 1 (ядро инфраструктуры): реестр действий кнопок карточек чата (атрибут data-vedmak).
// Без импортов — регистрируется любым доменом при загрузке без циклов импорта.

const ACTIONS = new Map();

/** Зарегистрировать действие кнопки в карточке чата. */
export function registerChatAction(name, fn) {
  ACTIONS.set(name, fn);
}

/** Зарегистрированное действие по имени из data-vedmak, если есть. */
export const registeredChatAction = name => ACTIONS.get(name);
