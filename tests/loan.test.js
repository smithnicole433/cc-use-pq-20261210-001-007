import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBook } from '../gate/book.js';
import { availability } from '../journey/places.js';
import { loanDesk } from '../journey/loans.js';
import { inspect } from '../journey/compose.js';
import { lookup } from '../gate/orders.js';

const day='2026-12-15';
const fixed=()=>new Date('2026-12-10T02:30:00Z');

function plan(book,id,visit,slots) {
  const candidate=inspect(book.get(),visit,slots);
  return {
    request:'REQ-'+id,id,role:'GUIDE',visit,slots,fingerprint:candidate.fingerprint,note:'研学负责人确认',
  };
}

function loan(book,request,slots,extra={}) {
  return book.perform('loan',{
    request,id:'LOAN-A',role:'HOST',day,from:'PAP',to:'LAC',slots,
    seats:6,status:'active',note:'纸窗剪艺坊场地临时不能用',expected:0,...extra,
  });
}

function place(book,id,slot,version,loanVersion,request) {
  return book.perform('place',{
    request,id,role:'HOST',expected:version,slot,expectedLoan:loanVersion,
  });
}

const visit={day,gate:'WEST',group:'RIVER',pace:'regular',party:8,ready:510,finish:960,venues:['LAC','PAP']};

async function location(t) {
  const dir=await mkdtemp(join(tmpdir(),'lane-loan-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return join(dir,'book.sqlite3');
}

test('借场保留原场次和预约编号，已生效原课照常兑现，承接只看实际地点', async t=>{
  const book=openBook(await location(t),fixed);
  try {
    const signed=book.perform('book',plan(book,'TEAM-A',visit,['LAC-15-1','PAP-15-2']));
    assert.equal(signed.value.id,'TEAM-A');
    assert.equal(availability(book.get(),day).find(item=>item.id==='PAP-15-2').free,8);
    assert.equal(book.get().orders['TEAM-A'].slots[1].site,'PAP');

    const declared=loan(book,'LOAN-PAP-DAY',['PAP-15-2'],{seats:10});
    assert.equal(declared.value.status,'active');
    assert.equal(declared.value.version,1);
    assert.deepEqual(book.get().orders['TEAM-A'].slots.map(item=>item.id),['LAC-15-1','PAP-15-2']);
    assert.equal(book.get().orders['TEAM-A'].status,'reserved');

    const moved=availability(book.get(),day).find(item=>item.id==='PAP-15-2');
    assert.equal(moved.free,0,'原场次借出后不能按普通预约开放');
    assert.equal(moved.moved.to,'LAC');

    const desk=loanDesk(book.get(),day,'PAP');
    assert.equal(desk.loans.length,1);
    assert.equal(desk.groups.length,1);
    const group=desk.groups[0];
    assert.equal(group.id,'TEAM-A');
    assert.equal(group.from,'LAC');
    assert.equal(group.to,'LAC');
    assert.equal(group.walk,0);
    assert.equal(group.arrive,585);
    assert.equal(group.slack,40);
    assert.equal(group.ok,true,'上一站就在承接工坊，可按原场次时刻继续');
    assert.equal(group.reasons.length,0);
    assert.equal(group.free,10);

    const placed=place(book,'TEAM-A','PAP-15-2',1,1,'PLACE-A').value;
    assert.equal(placed.placements['PAP-15-2'].site,'LAC');
    assert.equal(placed.version,2);
    assert.equal(placed.events.at(-1).type,'placed');
    assert.equal(lookup(book.get(),'TEAM-A').slots[1].site,'PAP');

    const later=loanDesk(book.get(),day,'PAP');
    assert.equal(later.groups[0].accepted,true);
    assert.equal(later.groups[0].site,'LAC');
    assert.equal(later.totals.accepted,1);
    assert.equal(later.totals.free,2,'已承接的 8 人仍占借用空间');
    assert.equal(later.totals.held,2);

    book.perform('admit',{
      request:'GATE-TEAM-A1',id:'TEAM-A',role:'HOST',expected:2,slot:'LAC-15-1',minute:540,people:8,
    });
    const admitted=book.perform('admit',{
      request:'GATE-TEAM-A2',id:'TEAM-A',role:'HOST',expected:3,slot:'PAP-15-2',minute:625,people:8,
    }).value;
    assert.deepEqual(Object.keys(admitted.attendance),['LAC-15-1','PAP-15-2']);
    assert.equal(lookup(book.get(),'TEAM-A').stage,'done');
    assert.equal(loanDesk(book.get(),day,'PAP').totals.free,2,'已到访借场团不再占留位，原课仍占 8 位');
    assert.equal(loanDesk(book.get(),day,'PAP').totals.held,2);

    book.perform('loan',{
      request:'LOAN-END',id:'LOAN-A',role:'HOST',day,from:'PAP',to:'LAC',slots:['PAP-15-2'],
      seats:10,status:'ended',note:'借用范围确定结束',expected:1,
    });
    const freed=availability(book.get(),day).find(item=>item.id==='PAP-15-2');
    assert.equal(freed.free,16,'结束后下一笔普通预约应看到实际释放的位置');
    assert.equal(freed.moved,null);
    assert.equal(loanDesk(book.get(),day,'PAP').totals.free,0);
  } finally { book.close(); }
});

test('承接不得挤占已生效原课，两处不能把同一批位置重复承诺', async t=>{
  const book=openBook(await location(t),fixed);
  try {
    book.perform('book',plan(book,'NATIVE-ONE',{...visit,venues:['LAC','MUSE']},['LAC-15-1','MUSE-15-2']));
    book.perform('book',plan(book,'NATIVE-TWO',{...visit,venues:['LAC','SHOE']},['LAC-15-2','SHOE-15-3']));
    assert.equal(availability(book.get(),day).find(item=>item.id==='LAC-15-1').booked,8);
    assert.equal(availability(book.get(),day).find(item=>item.id==='LAC-15-2').booked,8);
    assert.equal(availability(book.get(),day).find(item=>item.id==='LAC-15-1').free,4);

    const early={...visit,party:8,venues:['MUSE','PAP']};
    book.perform('book',plan(book,'TEAM-B',early,['MUSE-15-1','PAP-15-2']));
    const small={...visit,party:4,venues:['MUSE','PAP']};
    book.perform('book',plan(book,'TEAM-C',small,['MUSE-15-1','PAP-15-2']));

    loan(book,'LOAN-LAC',['PAP-15-2'],{to:'LAC',seats:8});
    const desk=loanDesk(book.get(),day,'LAC');
    const space=desk.spaces.find(item=>item.slot==='LAC-15-2');
    assert.equal(space.state,'shared','借用时段仍开放的原课照常兑现');
    assert.equal(space.held,4,'留位以原课后的实际剩余为限');
    const moved=desk.spaces.find(item=>item.slot==='PAP-15-2');
    assert.equal(moved.state,'moved');
    assert.equal(moved.free,0,'原场次不向普通预约开放');

    const row=desk.groups.find(item=>item.id==='TEAM-B');
    assert.equal(row.ok,false,'借用时段原课只剩 4 位，不能再把同一批位置承诺给借场团');
    assert.ok(row.reasons.some(item=>item.reason==='capacity'));
    assert.equal(row.free,4);
    assert.throws(()=>place(book,'TEAM-B','PAP-15-2',1,1,'PLACE-B'),{code:'loan-unfit'});
    assert.equal(loanDesk(book.get(),day,'LAC').totals.accepted,0);

    const open=desk.groups.find(item=>item.id==='TEAM-C');
    assert.equal(open.ok,true,'前站路程足够且借用时段尚有 4 位');
    assert.equal(open.from,'MUSE');
    assert.equal(open.walk,13);
    assert.equal(open.arrive,593);
    assert.equal(open.slack,32);
    place(book,'TEAM-C','PAP-15-2',1,1,'PLACE-C');
    assert.equal(loanDesk(book.get(),day,'LAC').totals.accepted,1);
    assert.equal(loanDesk(book.get(),day,'LAC').totals.free,0);
    const remaining=loanDesk(book.get(),day,'LAC').groups.find(item=>item.id==='TEAM-B');
    assert.equal(remaining.free,0,'承接后普通与借场两套口径同时归零');
    const bumped=availability(book.get(),day).find(item=>item.id==='LAC-15-2');
    assert.equal(bumped.free,0,'承接占满后不再有可约空间');
    assert.equal(bumped.held,0,'4 人承接后留位已用掉');
  } finally { book.close(); }
});

test('借场范围缩小须保留已承接团组，恢复后普通预约看到释放', async t=>{
  const book=openBook(':memory:',fixed);
  try {
    book.perform('book',plan(book,'TEAM-D',{...visit,party:4},['LAC-15-1','PAP-15-2']));
    book.perform('loan',{
      request:'LOAN-WIDE',id:'LOAN-A',role:'HOST',day,from:'PAP',to:'LAC',
      slots:['PAP-15-2','PAP-15-3'],seats:6,status:'active',note:'上午场地临时不能用',expected:0,
    });
    const signed=place(book,'TEAM-D','PAP-15-2',1,1,'PLACE-D').value;
    assert.equal(signed.placements['PAP-15-2'].site,'LAC');
    assert.throws(()=>book.perform('loan',{
      request:'LOAN-SHRINK',id:'LOAN-A',role:'HOST',day,from:'PAP',to:'LAC',
      slots:['PAP-15-3'],seats:6,status:'active',note:'缩小范围',expected:1,
    }),{code:'loan-scope'});
    assert.throws(()=>book.perform('loan',{
      request:'LOAN-STALE',id:'LOAN-A',role:'HOST',day,from:'PAP',to:'LAC',
      slots:['PAP-15-3'],seats:6,status:'ended',note:'过时结束',expected:0,
    }),{code:'stale-loan'});
    const kept=book.perform('loan',{
      request:'LOAN-NARROW',id:'LOAN-A',role:'HOST',day,from:'PAP',to:'LAC',
      slots:['PAP-15-2'],seats:6,status:'active',note:'下午恢复正常，只借上午',expected:1,
    }).value;
    assert.equal(kept.slots.length,1);
    assert.equal(kept.version,2);
    assert.equal(loanDesk(book.get(),day,'PAP').groups.find(item=>item.id==='TEAM-D').accepted,true);
    assert.throws(()=>book.perform('place',{
      request:'PLACE-OLD-LOAN',id:'TEAM-D',role:'HOST',expected:2,slot:'PAP-15-2',expectedLoan:1,
    }),{code:'placed'});
    assert.throws(()=>book.perform('place',{
      request:'PLACE-NOT-LOAN',id:'TEAM-D',role:'HOST',expected:2,slot:'LAC-15-1',expectedLoan:2,
    }),{code:'loan-inactive'});
    const natural=availability(book.get(),day).find(item=>item.id==='PAP-15-3');
    assert.equal(natural.moved,null);
    assert.equal(natural.free,16,'不在借用范围的原场次照常可约');
  } finally { book.close(); }
});
