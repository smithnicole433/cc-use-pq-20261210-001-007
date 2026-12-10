import { days,workshops,gates,roster,roles,onDay } from './schedule.js';
import { availability } from '../journey/places.js';
import { loanDesk } from '../journey/loans.js';
import { listOrders } from '../gate/orders.js';
import { need } from './values.js';

export function reference() {
  return { days,workshops,gates,roster,roles,defaultDay:days[0] };
}

export function calendar(state, day, filter = '') {
  if (filter) need(Object.hasOwn(workshops,filter),'site','工坊不存在',404);
  const items = availability(state,day).filter(item => !filter || item.site === filter);
  const terse = items.map(item => ({
    id:item.id, site:item.site, day:item.day, start:item.start, end:item.end,
    booked:item.booked, free:item.free,
    closed:Boolean(item.closure?.closed), note:item.closure?.closed ? item.closure.note : null,
    moved:item.moved ? item.moved.to : null, held:item.held || 0,
    version:item.closure?.version ?? 0,
  }));
  return {
    day, rows:terse,
    totals:items.reduce((totals,item) => {
      totals.open += item.closure?.closed ? 0 : 1;
      totals.capacity += item.capacity;
      totals.booked += item.booked;
      totals.free += item.closure?.closed ? 0 : item.free;
      return totals;
    },{open:0,capacity:0,booked:0,free:0}),
  };
}

export function deskView(state, day) {
  return loanDesk(state, day);
}

export function desk(state, day) {
  if (day) onDay(day);
  const orders = listOrders(state,day);
  const counters = {reserved:0,blocked:0,visiting:0,done:0,cancelled:0};
  for (const order of orders) counters[order.stage]++;
  return {day,orders,counters};
}
