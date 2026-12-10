import { workshops, days, onDay, session, site } from '../atlas/schedule.js';
import { travel } from '../atlas/walk.js';
import { code, distinct, list, need, number, object, words } from '../atlas/values.js';
import { requireRole } from '../atlas/schedule.js';

const LOAN_STATES = new Set(['active','ended']);

function overlap(left,right) {
  return left.start < right.end && right.start < left.end;
}

export function activeLoan(state, slotId) {
  const loans = state.loans ?? {};
  return Object.values(loans).find(loan =>
    loan.status === 'active' && loan.slots.includes(slotId)) ?? null;
}

export function loanForSlot(state, slotId) {
  return Object.values(state.loans ?? {}).find(loan => loan.slots.includes(slotId)) ?? null;
}

export function placementFor(order, slotId) {
  return order.placements?.[slotId] ?? null;
}

export function physicalClosure(state, order, slot) {
  const own = state.closures?.[slot.id];
  if (own?.closed) return { id:slot.id, ...own };
  const target = actualSite(order, slot.id);
  if (target === slot.site) return null;
  for (const candidate of onDay(slot.day)) {
    if (candidate.site !== target || !overlap(candidate,slot)) continue;
    const closure = state.closures?.[candidate.id];
    if (closure?.closed) return { id:candidate.id, ...closure };
  }
  return null;
}

export function actualSite(order, slotId) {
  const placement = placementFor(order,slotId);
  if (placement) return placement.site;
  const slot = order.slots.find(item => item.id === slotId);
  need(slot,'order-shape','预约场次缺失',500);
  return slot.site;
}

export function acceptedOnSlot(state, slotId) {
  let groups = 0;
  let people = 0;
  for (const order of Object.values(state.orders)) {
    if (order.status === 'cancelled') continue;
    const placement = placementFor(order,slotId);
    if (!placement) continue;
    groups++;
    people += placement.people;
  }
  return { groups,people };
}

function physicalShare(state, targetSite, slot, except=null) {
  let groups = 0;
  let people = 0;
  for (const order of Object.values(state.orders)) {
    if (order.status === 'cancelled') continue;
    for (const item of order.slots) {
      const placement = placementFor(order,item.id);
      if (except && placement?.loan === except) continue;
      if (actualSite(order,item.id) !== targetSite || !overlap(item,slot)) continue;
      groups++;
      people += order.visit.party;
    }
  }
  return { groups,people };
}

function heldSeats(state, targetSite, slot, except=null, sharedCapacity) {
  let held = 0;
  for (const loan of Object.values(state.loans ?? {})) {
    if (loan.status !== 'active' || loan.to !== targetSite || loan.id === except) continue;
    for (const id of loan.slots) {
      const moved = session(id);
      if (!overlap(moved,slot)) continue;
      held += loanCapacity(state,loan,moved,sharedCapacity).held;
    }
  }
  return held;
}

function holdSignature(state, targetSite, slot) {
  let signature = 0;
  for (const loan of Object.values(state.loans ?? {})) {
    if (loan.status !== 'active' || loan.to !== targetSite) continue;
    if (loan.slots.some(id => overlap(session(id),slot))) signature += loan.version;
  }
  return signature;
}

function originalBooked(state, slotId) {
  let people = 0;
  for (const order of Object.values(state.orders)) {
    if (order.status === 'cancelled') continue;
    if (order.slots.some(item => item.id === slotId)) people += order.visit.party;
  }
  return people;
}

function physicalOwn(state, slot) {
  let people = 0;
  for (const order of Object.values(state.orders)) {
    if (order.status === 'cancelled') continue;
    const item = order.slots.find(row => row.id === slot.id);
    if (item && actualSite(order,item.id) === slot.site) people += order.visit.party;
  }
  return people;
}

export function spaceAt(state, slot) {
  const moved = activeLoan(state,slot.id);
  if (moved) {
    return {
      booked: originalBooked(state,slot.id), free:0, held:0,
      moved:moved.id, movedTo:moved.to, hold:moved.version,
    };
  }
  const booked = physicalOwn(state,slot);
  const share = physicalShare(state,slot.site,slot);
  const held = heldSeats(state,slot.site,slot,null,workshops[slot.site].capacity);
  const room = Math.max(0,workshops[slot.site].capacity - share.people - held);
  return {
    booked, free:room, held,
    hold:holdSignature(state,slot.site,slot),
  };
}

export function loanCapacity(state, loan, slot, sharedCapacity=workshops[loan.to].capacity) {
  const accepted = acceptedOnSlot(state,slot.id);
  const share = physicalShare(state,loan.to,slot,loan.id);
  const held = heldSeats(state,loan.to,slot,loan.id,sharedCapacity);
  const room = Math.max(0,sharedCapacity - share.people - accepted.people - held);
  const loanFree = Math.max(0,loan.seats-accepted.people);
  return {
    accepted:accepted.groups, acceptedPeople:accepted.people,
    free:Math.min(room,loanFree),
    physicalFree:room, loanFree, held:Math.min(room,loanFree),
  };
}

function previousStep(state, order, index) {
  if (index === 0) return { site:order.visit.gate, departed:order.visit.ready, id:null };
  const previous = order.slots[index-1];
  const pending = !order.attendance[previous.id] &&
    (activeLoan(state,previous.id) || state.closures?.[previous.id]?.closed);
  return {
    id:previous.id, site:actualSite(order,previous.id), departed:previous.end, pending,
  };
}

export function eligibility(state, order, slot) {
  const index = order.slots.findIndex(item => item.id === slot.id);
  const loan = activeLoan(state,slot.id);
  if (index < 0 || !loan) {
    return { ok:false, reasons:[{ reason:'loan-inactive' }] };
  }
  const previous = previousStep(state,order,index);
  const walk = travel(previous.site,loan.to,order.visit.pace);
  const arrive = previous.departed + walk;
  const slack = slot.start - arrive;
  if (placementFor(order,slot.id)) {
    return {
      ok:true, accepted:true, reasons:[],
      previous:{ site:previous.site,departed:previous.departed,id:previous.id },
      walk, arrive, slack,
    };
  }
  if (order.attendance[slot.id]) {
    return {
      ok:true, attended:true, reasons:[],
      previous:{ site:previous.site,departed:previous.departed,id:previous.id },
      walk, arrive, slack,
    };
  }
  const capacity = loanCapacity(state,loan,slot);
  const reasons = [];
  if (previous.pending) reasons.push({ reason:'prior-pending' });
  if (slack < 0) reasons.push({ reason:'walk', minutes:-slack });
  if (capacity.free < order.visit.party) reasons.push({ reason:'capacity', free:capacity.free });
  return {
    ok:reasons.length === 0, accepted:false, attended:false,
    previous:{ site:previous.site,departed:previous.departed,id:previous.id },
    walk, arrive, slack, capacity, reasons,
  };
}

function groupRow(state, order, slot) {
  const loan = activeLoan(state,slot.id);
  if (!loan) return null;
  const verdict = eligibility(state,order,slot);
  const placement = placementFor(order,slot.id);
  return {
    id:order.id, group:order.visit.group, party:order.visit.party,
    slot:slot.id, start:slot.start, end:slot.end, version:order.version,
    loan:loan.id, loanVersion:loan.version, to:loan.to,
    from:verdict.previous?.site ?? null, walk:verdict.walk ?? null,
    arrive:verdict.arrive ?? null, slack:verdict.slack ?? null,
    ok:verdict.ok, accepted:Boolean(placement),
    site:placement?.site ?? null, minute:order.attendance[slot.id]?.minute ?? null,
    attended:Boolean(order.attendance[slot.id]),
    free:verdict.capacity?.free ?? null,
    reasons:verdict.reasons,
  };
}

function originalRows(state, loan) {
  const rows = [];
  for (const order of Object.values(state.orders)) {
    if (order.status === 'cancelled') continue;
    for (const slot of order.slots) {
      if (slot.site !== loan.to) continue;
      if (!loan.slots.some(id => overlap(session(id),slot))) continue;
      rows.push({
        id:order.id, group:order.visit.group, party:order.visit.party,
        slot:slot.id, start:slot.start, end:slot.end,
        attended:Boolean(order.attendance[slot.id]),
        kept:true,
      });
    }
  }
  return rows;
}

export function loanDesk(state, day, filter='') {
  if (filter) need(Object.hasOwn(workshops,filter),'site','工坊不存在',404);
  need(days.includes(day),'day','该日暂无开放排期',404);
  const rows = onDay(day).map(session => ({ ...session,...spaceAt(state,session) }));
  const selected = Object.values(state.loans ?? {}).filter(loan =>
    loan.day === day && (!filter || loan.from === filter || loan.to === filter));
  const loans = selected.map(loan => {
    const acceptedGroups = loan.slots.reduce((total,id) => total + acceptedOnSlot(state,id).groups,0);
    const acceptedPeople = loan.slots.reduce((total,id) => total + acceptedOnSlot(state,id).people,0);
    const free = loan.status === 'active'
      ? loan.slots.reduce((total,id) => total + loanCapacity(state,loan,session(id)).free,0)
      : 0;
    const held = loan.status === 'active'
      ? loan.slots.reduce((total,id) => total + loanCapacity(state,loan,session(id)).held,0)
      : 0;
    return {
      id:loan.id, day:loan.day, from:loan.from, to:loan.to, status:loan.status,
      seats:loan.seats, version:loan.version, note:loan.note, at:loan.at,
      slots:loan.slots,
      times:loan.slots.map(id => { const slot = session(id); return { start:slot.start,end:slot.end }; }),
      accepted:{ groups:acceptedGroups,people:acceptedPeople }, held, free,
    };
  });
  const groups = [];
  const original = [];
  for (const order of Object.values(state.orders)) {
    if (order.status === 'cancelled') continue;
    for (const slot of order.slots) {
      if (!selected.some(loan => loan.slots.includes(slot.id))) continue;
      const row = groupRow(state,order,slot);
      if (row) groups.push(row);
    }
  }
  for (const loan of selected) {
    for (const row of originalRows(state,loan)) {
      if (!original.some(item => item.id === row.id && item.slot === row.slot)) original.push(row);
    }
  }
  const spaces = [];
  const seen = new Set();
  for (const loan of selected) {
    for (const id of loan.slots) {
      const slot = session(id);
      if (!seen.has(slot.id)) {
        seen.add(slot.id);
        const row = rows.find(item => item.id === slot.id);
        spaces.push({
          slot:slot.id,site:slot.site,start:slot.start,end:slot.end,
          capacity:slot.capacity,booked:row.booked,free:row.free,held:row.held,
          state:loan.status === 'active' ? 'moved' : 'open',
        });
      }
      for (const target of rows) {
        if (target.site !== loan.to || !overlap(target,slot) || seen.has(target.id)) continue;
        seen.add(target.id);
        spaces.push({
          slot:target.id,site:target.site,start:target.start,end:target.end,
          capacity:target.capacity,booked:target.booked,free:target.free,held:target.held,
          state:'shared',
        });
      }
    }
  }
  return {
    day, site:filter || null, loans, groups, original, spaces,
    totals:loans.reduce((total,loan) => {
      total.loans += 1;
      total.accepted += loan.accepted.groups;
      total.held += loan.held;
      total.free += loan.free;
      return total;
    },{loans:0,accepted:0,held:0,free:0}),
  };
}

export function declareLoan(state,input,at) {
  requireRole(input.role,'HOST');
  object(input);
  const id = code(input.id,'借场');
  need(days.includes(input.day),'day','请选择有效的研学日');
  const from = site(input.from).id;
  const to = site(input.to).id;
  need(from !== to,'site','借出场与承接场须为不同工坊');
  const existing = state.loans?.[id] ?? null;
  const expected = number(input.expected,0,100000,'借场版本');
  need((existing?.version ?? 0) === expected,'stale-loan','借场安排已变化，须重新读取',409);
  if (existing) {
    need(existing.day === input.day && existing.from === from && existing.to === to,
      'loan-shape','已登记的借场不能改动日期或工坊',409);
  }
  const status = input.status ?? existing?.status ?? 'active';
  need(LOAN_STATES.has(status),'loan-state','借场状态无效');
  const seats = number(input.seats,1,workshops[to].capacity,'借出工作位');
  let ids;
  if (Array.isArray(input.slots)) {
    ids = list(input.slots,1,60,'借场场次',value => {
      need(typeof value === 'string','session','借场场次无效');
      const slot = session(value);
      need(slot.day === input.day && slot.site === from,'session','借场场次不属于出借工坊当日排期');
      return slot.id;
    });
  } else if (existing) ids = existing.slots.slice();
  else ids = onDay(input.day).filter(slot => slot.site === from).map(slot => slot.id);
  distinct(ids,'借场场次');
  if (status === 'active') {
    for (const other of Object.values(state.loans ?? {})) {
      if (other.id === id || other.status !== 'active' || other.to !== to) continue;
      for (const id of ids) {
        const moved = session(id);
        if (other.slots.some(source => overlap(session(source),moved))) {
          need(false,'loan-target','承接现场同一时段已有其他借场安排');
        }
      }
    }
  }
  if (existing) {
    for (const id of existing.slots) {
      if (ids.includes(id)) continue;
      const placed = Object.values(state.orders).some(order => order.placements?.[id]);
      need(!placed,'loan-scope','已有承接的场次不能移出借场范围',409);
    }
  }
  for (const other of Object.values(state.loans ?? {})) {
    if (other.id === id) continue;
    const shared = ids.filter(value => other.slots.includes(value));
    need(!shared.length,'loan-overlap','同一场次已登记在其他借场安排');
  }
  const previousVersion = existing?.version ?? 0;
  const updated = {
    id, day:input.day, from, to, slots:ids, seats, status,
    version:previousVersion+1,
    note:words(input.note,160,'借场说明'), at,
  };
  state.loans ??= {};
  state.loans[id] = updated;
  return updated;
}

export function placeOrder(state,input,at) {
  requireRole(input.role,'HOST');
  const id = code(input.id,'行程');
  need(Object.hasOwn(state.orders,id),'order','该预约不存在',404);
  const order = state.orders[id];
  need(number(input.expected,1,10001,'预约版本') === order.version,
    'stale-order','预约已被其他经办更新',409);
  need(order.status === 'reserved','cancelled','已取消的行程不能承接借场',409);
  const slot = order.slots.find(item => item.id === input.slot);
  need(slot,'wrong-slot','此场并非预约的一部分',409);
  need(!placementFor(order,slot.id),'placed','这一站已经承接借场',409);
  need(!order.attendance[slot.id],'attendance','这一站已经有到访记录',409);
  const loan = activeLoan(state,slot.id);
  need(loan,'loan-inactive','该场次当前没有生效中的借场安排',409);
  if (input.expectedLoan !== undefined) {
    need(number(input.expectedLoan,1,100000,'借场版本') === loan.version,
      'stale-loan','借场安排已变化，须重新读取',409);
  }
  const verdict = eligibility(state,order,slot);
  need(verdict.ok,'loan-unfit','这一团当前不能承接至借用场地',409);
  order.placements ??= {};
  order.placements[slot.id] = {
    site:loan.to, loan:loan.id, people:order.visit.party, at,
    walk:verdict.walk, arrive:verdict.arrive, slack:verdict.slack,
  };
  order.version++;
  order.events.push({
    type:'placed',role:'HOST',at,version:order.version,
    slot:slot.id,site:loan.to,loan:loan.id,people:order.visit.party,
  });
  return order;
}
