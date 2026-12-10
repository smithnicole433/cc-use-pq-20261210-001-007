import { session,site } from '../atlas/schedule.js';
import { lookup } from './orders.js';
import { activeLoan, eligibility, physicalClosure } from '../journey/loans.js';

function overlap(left,right) {
  return left.start < right.end && right.start < left.end;
}

function matchedIndex(order, slot) {
  const direct = order.slots.findIndex(item => item.id === slot.id);
  if (direct >= 0) return direct;
  return order.slots.findIndex(item => {
    const placement = order.placements?.[item.id];
    return placement && placement.site === slot.site && overlap(item,slot);
  });
}

function affectedOrder(state, order, slot) {
  if (order.status === 'cancelled') return null;
  const index = matchedIndex(order,slot);
  if (index < 0) return null;
  const item = order.slots[index];
  const prior = order.slots.slice(0,index);
  const after = order.slots.slice(index+1);
  const loan = activeLoan(state,item.id);
  const verdict = loan ? eligibility(state,order,item) : null;
  const closure = physicalClosure(state,order,item);
  return {
    id:order.id, group:order.visit.group, stage:order.stage,
    party:order.visit.party, checked:order.attendance[item.id]?.people ?? 0,
    before:prior.filter(row=>order.attendance[row.id]).length,
    later:after.filter(row=>!order.attendance[row.id]).length,
    placement:order.placements?.[item.id] ?? null,
    closure:closure ? { id:closure.id,note:closure.note } : null,
    verdict:verdict ? {
      ok:verdict.ok, accepted:verdict.accepted,
      previousSite:verdict.previous?.site ?? null,
      walk:verdict.walk ?? null, arrive:verdict.arrive ?? null, slack:verdict.slack ?? null,
      free:verdict.capacity?.free ?? null, reasons:verdict.reasons ?? [],
    } : null,
  };
}

export function impact(state, id) {
  const slot = session(id);
  const closure = state.closures[id] ?? null;
  const candidates = Object.keys(state.orders).map(orderId=>lookup(state,orderId));
  const orders = candidates.map(order=>affectedOrder(state,order,slot)).filter(Boolean);
  const pending = orders.filter(order=>!order.checked);
  const finished = orders.filter(order=>order.checked);
  const count = rows => rows.reduce((n,order)=>n+order.party,0);
  const threatened = pending.filter(order=>order.closure);
  return {
    slot, site:site(slot.site), closure,
    awaiting:pending, attended:finished,
    people:count(orders), atRisk:count(threatened),
    laterStops:pending.reduce((n,order)=>n+order.later,0),
  };
}
