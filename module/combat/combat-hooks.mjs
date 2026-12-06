// Реестр обратных вызовов между модулями боя (без импортов, чтобы не замыкать циклы, как chat-actions.mjs).
// Хранится в globalThis, чтобы работать одинаково в собранном бандле и при прямом импорте из автотестов.

const HANDLERS = globalThis.__vedmakCombatHooks ??= {};

export function registerCombatHook(name, fn) {
  HANDLERS[name] = fn;
}

export function getCombatHook(name) {
  return HANDLERS[name] ?? null;
}
