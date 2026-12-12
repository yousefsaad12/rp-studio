// Prefer injecting a per-app clock created via createClock() onto app.locals.clock
// (or request context) and passing it to services, rather than mutating the legacy fallback below.
let activeClock = { now: () => Date.now() };

export function createClock(initialTime = Date.now()) {
  let current = initialTime;
  return {
    now: () => current,
    advance: (ms) => {
      current += ms;
    },
  };
}

export function setClock(clock) {
  activeClock = clock || { now: () => Date.now() };
}

export function getClock() {
  return activeClock;
}
