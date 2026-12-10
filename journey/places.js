import { number, need, words } from '../atlas/values.js';
import { session, onDay } from '../atlas/schedule.js';
import { activeLoan, spaceAt, placementFor, actualSite, loanForSlot, eligibility, physicalClosure } from './loans.js';

export function occupied(state) {
  const counted = new Map();
  for (const order of Object.values(state.orders)) {
    if (order.status === 'cancelled') continue;
    for (const slot of order.slots) {
      counted.set(slot.id, (counted.get(slot.id) ?? 0) + order.visit.party);
    }
  }
  return counted;
}

export function availability(state, day) {
  const used = occupied(state);
  return onDay(day).map(item => {
    const booked = used.get(item.id) ?? 0;
    const loan = activeLoan(state,item.id);
    const previous = loanForSlot(state,item.id);
    const space = spaceAt(state,item);
    return {
      ...item, booked, free: space.free, closure: state.closures[item.id] ?? null,
      held: space.held, hold: space.hold ?? 0,
      moved: loan ? { id:loan.id,to:loan.to,seats:loan.seats,version:loan.version } : null,
      loanState: previous ? previous.status : null,
    };
  });
}

export function recordAccess(state, input, now) {
  const slot = session(input.slot);
  need(typeof input.closed === 'boolean','closure','请选择停场或恢复');
  const previous = state.closures[slot.id];
  const current = previous?.closed ?? false;
  need(input.closed !== current,'no-change','该场次已处于所选状态',409);
  need(number(input.expected,0,10000,'停场版本') === (previous?.version ?? 0),
    'stale-access','场务状态已变化，须重新读取',409);
  const updated = {
    closed: input.closed,
    version: (previous?.version ?? 0) + 1,
    note: words(input.note,160,'场务说明'),
    at: now,
  };
  state.closures[slot.id] = updated;
  return { slot:slot.id, ...updated };
}

export function blockedStops(state, order) {
  return order.slots.filter(slot => !order.attendance[slot.id] && physicalClosure(state,order,slot))
    .map(slot => {
      const closure = physicalClosure(state,order,slot);
      return { id:slot.id, reason:closure.note, kind:'closure', closure:closure.id };
    });
}

export function awaitingPlacement(state, order, slot) {
  const loan = activeLoan(state,slot.id);
  if (!loan || order.attendance[slot.id] || placementFor(order,slot.id)) return null;
  const verdict = eligibility(state,order,slot);
  return {
    id:slot.id, reason:loan.note, kind:'loan', loan:loan.id,
    site:actualSite(order,slot.id), to:loan.to,
    reasons:verdict.reasons ?? [],
  };
}
