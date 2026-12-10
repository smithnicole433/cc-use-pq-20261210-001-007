import { button,field,form,minute,options,paragraph,select,table,tag } from './elements.js';
import { orderView } from './order.js';

const reasons = {
  'prior-pending':'上一站尚未确定','walk':'上一站赶来不足','capacity':'承接空间不足',
  'loan-inactive':'借场尚未生效',
};

const statusNames = {active:'借场生效',ended:'借场结束'};

function slotsText(times) {
  return (times ?? []).map(row => minute(row.start)+'–'+minute(row.end)).join('、');
}

function summary(catalog,result) {
  const [loan] = result.loans;
  if (!loan) return paragraph('当日没有借场安排。',{'data-loans':'0'});
  return tag('div',{'data-loan':loan.id},
    paragraph(catalog.workshops[loan.from].title+' → '+catalog.workshops[loan.to].title+
      ' · '+statusNames[loan.status]+' · 借出 '+loan.seats+' 位',{'data-status':loan.status}),
    paragraph('承接 '+loan.accepted.groups+' 团 · '+loan.accepted.people+' 人 · 还能接 '+loan.free+
      ' 位 · 留位 '+loan.held+' 位 · 本日 '+slotsText(loan.times),
    {'data-free':loan.free,'data-held':loan.held,'data-accepted':loan.accepted.groups}),
  );
}

function placeName(catalog,site) {
  if (!site) return '集合点';
  if (catalog.workshops[site]) return catalog.workshops[site].title;
  return catalog.gates[site] ?? site;
}

function groupCells(row,catalog) {
  const where = placeName(catalog,row.from);
  const state = row.accepted ? '已承接 '+catalog.workshops[row.to].title :
    row.attended ? '已到访' : row.ok ? '可以承接' : '不能承接';
  const why = row.reasons.length ? row.reasons.map(item =>
    reasons[item.reason]+(item.minutes ? ' '+item.minutes+' 分钟' :
      item.free !== undefined ? ' 余 '+item.free+' 位' : '')).join('；') : '—';
  return [
    row.id,catalog.roster[row.group],row.party,where,
    row.walk === null ? '—' : row.walk+' 分钟',
    row.arrive === null ? '—' : minute(row.arrive),
    row.slack === null ? '—' : row.slack+' 分钟',state,why,
  ];
}

function groupRows(groups,catalog,reveal) {
  if (!groups.length) return paragraph('借出场次还没有预约团组。');
  const cells = groups.map(row => groupCells(row,catalog).map((value,index) =>
    index === 0 ? button(value,()=>reveal(row.id),{'data-order':row.id}) : value));
  return table('借场团组',['编号','团组','人数','上一站','步行','可到时刻','余量','状态','待办'],cells);
}

function placementForm(groups,write) {
  const ready = groups.filter(row => row.ok && !row.accepted && !row.attended);
  if (!ready.length) return paragraph('当前没有可以先办承接的团组。');
  return form('办理借场承接',[
    select('预约','id',ready.map(row=>[row.id,row.group+' · '+row.slot])),
  ],values=>{
    const row = ready.find(item => item.id === values.id);
    return write('place',{
      role:'HOST',id:row.id,expected:row.version,slot:row.slot,expectedLoan:row.loanVersion,
    },result=>'已承接 '+result.id+' 至借用场地');
  });
}

function originalRows(original,catalog,reveal) {
  if (!original.length) return paragraph('借出场次没有需要保留的原课预约。');
  return table('原课预约',['编号','团组','人数','原场次','时段','安排'],original.map(row=>[
    button(row.id,()=>reveal(row.id),{'data-original':row.id}),
    catalog.roster[row.group],row.party,row.slot,
    minute(row.start)+'–'+minute(row.end),
    row.attended ? '已按原预约到访' : '保留原预约，照常接待',
  ]));
}

function spaceRows(spaces,catalog) {
  const labels = {
    moved:'原场次已借出，不开放普通预约',
    shared:'借用时段，保留给借场团组',
    open:'借场结束，按实际释放',
  };
  return table('现场空间',['场次','工坊','时段','容量','已预约','可接','留位','状态'],spaces.map(row=>[
    row.slot,catalog.workshops[row.site].title,minute(row.start)+'–'+minute(row.end),
    row.capacity,row.booked,row.free,row.held,labels[row.state] ?? row.state,
  ]));
}

function scopeText(slots) {
  return slots.join(',');
}

function pick(label,name,items,chosen) {
  const element = tag('label',{},label,tag('select',{name},options(items)));
  if (chosen) element.querySelector('select').value = chosen;
  return element;
}

function loanControls(day,catalog,result,write) {
  const [loan] = result.loans;
  const venues = Object.entries(catalog.workshops).map(([key,value])=>[key,value.title]);
  return form(loan?'调整借场范围':'登记临时借场',[
    pick('出借工坊','from',venues,loan?.from),
    pick('承接工坊','to',venues,loan?.to),
    field('借出工作位','seats',{type:'number',min:1,max:22,value:loan?.seats ?? 6}),
    field('借用场次','scope',{value:scopeText(loan?.slots ?? []),placeholder:'留空借用出借工坊当日全部场次'}),
    select('动作','status',[['active','借场生效'],['ended','借场结束']]),
    field('现场说明','note',{maxlength:160,required:'',value:loan?.note ?? ''}),
    tag('input',{type:'hidden',name:'expected',value:loan?.version ?? 0}),
    tag('input',{type:'hidden',name:'id',value:loan?.id ?? 'LOAN-'+day}),
    tag('input',{type:'hidden',name:'day',value:day}),
  ],values=>{
    const chosen = values.scope.split(',').map(value=>value.trim()).filter(Boolean);
    const body = {
      role:'HOST',id:values.id,day,from:values.from,to:values.to,
      seats:Number(values.seats),status:values.status,note:values.note,expected:Number(values.expected),
    };
    if (chosen.length) body.slots = chosen;
    return write('loan',body,result=>'借场已'+statusNames[result.status]+' · 今日 '+result.slots.length+' 场');
  });
}

export async function show({catalog,selection,read,write,report,open}) {
  const result = await read('loans',{day:selection.day,site:selection.site});
  const reveal = id => open('loan',id);
  const content = [
    tag('h2',{},'借场工作台'),
    paragraph('核对借用场地的实际上课地点、上一站能否按时到达，以及此刻能承接的团组。',
      {'data-day':selection.day,'data-site':selection.site || '全部工坊'}),
    summary(catalog,result),
    loanControls(selection.day,catalog,result,write),
    groupRows(result.groups,catalog,reveal),
    placementForm(result.groups,write),
    originalRows(result.original,catalog,reveal),
    spaceRows(result.spaces,catalog),
  ];
  if (selection.order) {
    const order = await read('order',{id:selection.order});
    content.push(paragraph('原预约仍按原编号有效，实际办理结果如下。'));
    content.push(...orderView(order,catalog,write,'HOST'));
  }
  return content;
}
