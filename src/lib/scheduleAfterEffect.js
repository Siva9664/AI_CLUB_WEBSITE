// Start stateful fetch work after the current effect has returned, avoiding
// synchronous React state updates during the effect flush.
export function scheduleAfterEffect(task) {
  const timer = window.setTimeout(task, 0);
  return () => window.clearTimeout(timer);
}
