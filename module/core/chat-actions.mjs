// Слой 1 (ядро инфраструктуры): реестр действий кнопок карточек чата (атрибут data-vedmak).
// Без импортов — регистрируется любым доменом при загрузке без циклов импорта.

const ACTIONS = new Map();

/** Зарегистрировать действие кнопки в карточке чата. */
export function registerChatAction(name, fn) {
  ACTIONS.set(name, fn);
}

/** Зарегистрировать ленивое действие кнопки чата: при первом клике подгружает модуль `loader()` и вызывает его обработчик. */
export function registerLazyChatAction(name, loader) {
  if (ACTIONS.has(name)) return;
  const wrapper = async (message, button, event) => {
    await loader();
    const next = ACTIONS.get(name);
    if (!next || next === wrapper) return null;
    return next(message, button, event);
  };
  ACTIONS.set(name, wrapper);
}

/** Зарегистрированное действие по имени из data-vedmak, если есть. */
export const registeredChatAction = name => ACTIONS.get(name);
