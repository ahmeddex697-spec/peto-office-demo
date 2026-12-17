// Completion alerts, idempotent.
//
// A request that reaches done/delivery fires one alert per (employee, task, state) key. A repeated
// read, a retry after a failed fetch, or the same state coming back never fires twice. A request that
// leaves the done family and completes again is a new event and does fire again, on purpose.
// No DOM here, so a test can drive it directly.

export const DONE_STATES = /^(done|delivery|delivered|deliver)$/i;

export function isDoneState(state) {
  return DONE_STATES.test(String(state || ''));
}

export function employeeKey(emp) {
  return String((emp && (emp.employee_id || emp.id || emp.name)) || 'unknown');
}

export function completionKey(emp) {
  return employeeKey(emp) + '|' + String((emp && (emp.current_task || emp.role)) || '') + '|' + String((emp && emp.state) || '');
}

export function createCompletionWatcher({ fire, done = isDoneState } = {}) {
  const lastState = new Map();   // employee -> last state we saw
  const fired = new Set();       // completion keys already alerted
  let inFlight = false;

  return {
    // prime: the first read only records state, so nothing already finished alerts on load
    update(employees, { prime = false } = {}) {
      const firedNow = [];
      if (inFlight) return firedNow;   // an overlapping read must not double-fire
      inFlight = true;
      try {
        for (const emp of employees || []) {
          const id = employeeKey(emp);
          const now = String((emp && emp.state) || '');
          const prev = lastState.get(id);
          lastState.set(id, now);
          if (prime || prev === undefined) continue;
          const was = done(prev);
          const is = done(now);
          if (!was && is) {
            const key = completionKey(emp);
            if (fired.has(key)) continue;
            fired.add(key);
            firedNow.push(emp);
          } else if (was && !is) {
            // left the done family: a later completion is a new event
            for (const k of [...fired]) if (k.startsWith(id + '|')) fired.delete(k);
          }
        }
      } finally {
        inFlight = false;
      }
      if (fire) for (const emp of firedNow) fire(emp);
      return firedNow;
    },
    firedKeys() { return [...fired]; },
    reset() { lastState.clear(); fired.clear(); inFlight = false; },
  };
}
