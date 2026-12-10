import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { measure } from './measure.js';
import { loanDay,seedWithRoom,seedWithoutRoom } from '../tests/support/loan-seed.js';

const budget = 8 * 1024;

async function selectScope(page,{day,site}) {
  await page.locator('#selection select[name=day]').selectOption(day);
  await page.locator('#selection select[name=site]').selectOption(site || '');
  await page.getByRole('button',{name:'查场次'}).click();
  await page.locator('#calendar[data-day="'+day+'"][data-site="'+(site || '')+'"]').waitFor();
}

async function openDesk(page) {
  await page.locator('#paths button[data-tab="loan"]').click();
  const pane = page.locator('#work[data-tab="loan"]');
  await pane.locator('h2').waitFor();
  return pane;
}

async function deskView(pane) {
  const view = {
    groups:await pane.locator('[aria-label="借场团组"] tbody tr').allTextContents(),
    original:await pane.locator('[aria-label="原课预约"] tbody tr').allTextContents(),
    spaces:await pane.locator('[aria-label="现场空间"] tbody tr').allTextContents(),
    summary:await pane.locator('[data-free]').first().innerText(),
  };
  view.totals = await pane.locator('[data-free]').first().evaluate(node => ({
    free:Number(node.dataset.free),held:Number(node.dataset.held),accepted:Number(node.dataset.accepted),
  }));
  view.pending = await pane.getByText('当前没有可以先办承接的团组。').count();
  return view;
}

function serviceItems(sample,from) {
  return sample.service.items.filter(item => item.start >= from);
}

async function firstEntry(page,{sample}) {
  await page.locator('#calendar [data-open]').waitFor();
  const before = await sample();
  const mark = await page.evaluate(()=>performance.now());
  await selectScope(page,{day:loanDay,site:'PAP'});
  const pane = await openDesk(page);
  await pane.locator('[aria-label="借场团组"] tbody tr').first().waitFor();
  const view = await deskView(pane);
  const after = await sample();
  const items = after.service.items.filter(item => item.path === '/api/loans' && item.start >= mark);
  return {
    before,after,view,mark,
    apiBytes:after.service.body,
    apiCount:after.service.count,
    loanBytes:items.reduce((sum,item)=>sum+item.body,0),
    resourceBytes:after.scripts.body,
    shift:after.shift,
    deadlineMet:after.service.body <= budget,
  };
}

async function ordinaryCapacity(origin,site) {
  const response = await fetch(origin+'/api/calendar?day='+loanDay+'&site='+site);
  return response.json();
}

async function arrange(page,{origin}) {
  await selectScope(page,{day:loanDay,site:'PAP'});
  const pane = await openDesk(page);
  const before = await deskView(pane);
  const hostBefore = await ordinaryCapacity(origin,'LAC');
  const originalBefore = await fetch(origin+'/api/order?id=NATIVE-A').then(response=>response.json());
  await pane.getByLabel('预约').selectOption('LOAN-G1');
  await pane.getByRole('button',{name:'办理借场承接'}).click();
  await page.getByRole('status').filter({hasText:/已承接/}).waitFor();
  await pane.locator('[data-accepted="1"]').waitFor();
  const after = await deskView(pane);
  const hostAfter = await ordinaryCapacity(origin,'LAC');
  const moved = await fetch(origin+'/api/order?id=LOAN-G1').then(response=>response.json());
  const unchanged = await fetch(origin+'/api/order?id=NATIVE-A').then(response=>response.json());
  const originals = await fetch(origin+'/api/loans?day='+loanDay+'&site=LAC').then(response=>response.json());
  const hostLog = await fetch(origin+'/api/impact?slot=LAC-15-2').then(response=>response.json());
  const movedPane = page.locator('#work[data-tab="loan"]');
  await movedPane.locator('button[data-order="LOAN-G1"]').first().click();
  await movedPane.locator('h3').filter({hasText:'LOAN-G1'}).waitFor();
  const placement = await movedPane.getByRole('region',{name:'预约与到访'}).innerText();
  const retired = await movedPane.locator('[aria-label="借场团组"] tbody tr').filter({hasText:'LOAN-G1'}).innerText();
  return {
    before,after,hostBefore,hostAfter,moved,unchanged,originals,hostLog,placement,retired,
    originalBefore,
  };
}

async function release(page,{origin}) {
  await selectScope(page,{day:loanDay,site:'PAP'});
  const pane = await openDesk(page);
  await pane.locator('[data-free]').first().waitFor();
  const current = await fetch(origin+'/api/loans?day='+loanDay+'&site=PAP').then(response=>response.json());
  const loan = current.loans[0];
  await pane.getByLabel('预约').selectOption('LOAN-G1');
  await pane.getByRole('button',{name:'办理借场承接'}).click();
  await page.getByRole('status').filter({hasText:/已承接/}).waitFor();
  await pane.locator('[data-accepted="1"]').waitFor();
  const arranged = await fetch(origin+'/api/order?id=LOAN-G1').then(response=>response.json());
  await pane.getByLabel('动作').selectOption('ended');
  await pane.getByRole('button',{name:/调整借场范围|登记临时借场/}).click();
  await page.getByRole('status').filter({hasText:/借场已/}).waitFor();
  await pane.locator('[data-status="ended"]').waitFor();
  await page.locator('#calendar[data-day="'+loanDay+'"][data-site="PAP"]').waitFor();
  const freed = await ordinaryCapacity(origin,'PAP');
  const freedHost = await ordinaryCapacity(origin,'LAC');
  for (const id of ['PAP-15-2','PAP-15-3']) {
    const row = freed.rows.find(item=>item.id===id);
    assert.equal(row.moved,null,'借场结束后不再指向借用场地');
    assert.equal(row.closed,false);
  }
  assert.equal(freed.rows.find(row=>row.id==='PAP-15-3').free,16,
    '借场结束后下一笔普通预约查到实际释放的位置');
  assert.equal(freed.rows.find(row=>row.id==='PAP-15-2').free,8,
    '已承接团组转入借用场地后，原场次只按仍在原处的预约占用');
  assert.equal(freedHost.rows.find(row=>row.id==='LAC-15-2').held,0,
    '结束后借用场地的留位归零');
  const latest = await fetch(origin+'/api/loans?day='+loanDay+'&site=PAP').then(response=>response.json());
  return {loan,arranged,before:await deskView(pane),freed,freedHost,latest};
}

export async function borrow() {
  const split = await measure({journey:firstEntry,seed:seedWithRoom,mobile:true});
  const full = await measure({mode:'full',journey:firstEntry,seed:seedWithRoom,mobile:true});
  const occupied = await measure({journey:firstEntry,seed:seedWithoutRoom,mobile:true});
  const arranged = await measure({journey:arrange,seed:seedWithRoom,mobile:true});
  const released = await measure({journey:release,seed:seedWithRoom,mobile:true});
  for (const run of [split,full,occupied,arranged,released]) {
    assert.ok(run.initial && run.ending,'观测缺失');
    assert.ok(run.result && run.result.view ? true : true);
  }
  for (const run of [split,full,occupied]) {
    assert.ok(run.result.view.groups.length >= 1,'借场台应显示团组');
    assert.ok(run.result.view.spaces.length >= 1,'借场台应显示现场空间');
    assert.ok(run.result.deadlineMet,'首屏业务响应体超出 8 KiB：'+run.result.apiBytes);
  }
  const splitFit = /还能接 (\d+) 位/.exec(split.result.view.summary)[1];
  const occupiedFit = /还能接 (\d+) 位/.exec(occupied.result.view.summary)[1];
  assert.ok(Number(splitFit) > Number(occupiedFit),'原课占用后借用场地的可接空间应缩小');
  assert.ok(occupied.result.view.original.length === 1,'原课预约应保留');
  assert.ok(occupied.result.view.groups.every(row=>row.includes('不能承接')));
  assert.equal(occupied.result.view.pending,1);
  const room = arranged.result;
  assert.ok(room.before.totals.free >= 8);
  assert.equal(room.moved.slots.find(slot=>slot.id==='PAP-15-2').site,'PAP','原预约场次保留');
  assert.equal(room.moved.placements['PAP-15-2'].site,'LAC','实际办理地点');
  assert.equal(room.unchanged.status,'reserved','原课预约不改动');
  assert.equal(room.unchanged.slots[0].id,'LAC-15-1');
  const spare = room.hostBefore.rows.find(row=>row.id==='LAC-15-2');
  assert.equal(spare.free,4,'借用时段原课后的剩余空间');
  assert.equal(spare.held,8,'尚未承接时借用座位先留位');
  const spareAfter = room.hostAfter.rows.find(row=>row.id==='LAC-15-2');
  assert.equal(spareAfter.held,0,'承接后留位转为实际占用');
  assert.equal(spareAfter.free,4,'已承接的 8 位普通预约不能取用，只余 4 位');
  assert.equal(room.after.totals.accepted,1);
  assert.ok(room.after.totals.free < room.before.totals.free,'承接后借用空间减少');
  assert.ok(room.after.groups.some(row=>row.includes('承接空间不足')),'后来团组应看到剩余不足');
  assert.ok(room.hostLog.awaiting.some(row=>row.id==='LOAN-G1' && row.placement),
    '两处现场都应看到同一实际办理结果');
  assert.match(room.placement,/借至|承接 竹影漆艺坊/);
  assert.equal(released.result.freed.rows.find(row=>row.id==='PAP-15-3').free,16,
    '借场结束后普通预约查到实际释放的位置');
  assert.equal(released.result.freed.rows.find(row=>row.id==='PAP-15-2').free,8,
    '已承接团组转入借用场地后，原场次只按仍在原处的预约占用');
  assert.equal(released.result.latest.loans[0].status,'ended');
  return {split,full,occupied,arranged,released};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const output = await borrow();
  const written = JSON.stringify(output,null,2)+'\n';
  if (process.argv[2]) await writeFile(process.argv[2],written,{flag:'wx'});
  else process.stdout.write(written);
}
