export const loanDay = '2026-12-15';

const native = {
  day:loanDay,gate:'WEST',group:'RIVER',pace:'regular',party:8,ready:510,finish:1080,venues:['LAC','MUSE'],
};
const arriving = {
  day:loanDay,gate:'WEST',group:'POPLAR',pace:'regular',party:8,ready:510,finish:1080,venues:['MUSE','PAP'],
};
const shortRoom = {
  day:loanDay,gate:'EAST',group:'PAVILION',pace:'regular',party:8,ready:520,finish:1080,venues:['PAP','SHOE'],
};

export const loanSlots = {
  native:['LAC-15-1','MUSE-15-2'],
  arriving:['MUSE-15-1','PAP-15-2'],
  far:['PAP-15-2','SHOE-15-5'],
};

export const loanNote = '纸窗剪艺坊场地临时不能用';

function sign(book,id,plan) {
  return book.perform('book',{
    request:'SEED-'+id,id,role:'GUIDE',visit:plan.input,slots:plan.chosen.map(row=>row.id),
    fingerprint:plan.fingerprint,note:'研学组确认本次行程',
  });
}

export async function seedWithRoom(book,inspect) {
  {
    await sign(book,'NATIVE-A',inspect(book.get(),native,loanSlots.native));
    await sign(book,'LOAN-G1',inspect(book.get(),arriving,loanSlots.arriving));
    await sign(book,'LOAN-G2',inspect(book.get(),shortRoom,loanSlots.far));
    book.perform('loan',{
      request:'SEED-LOAN',id:'LOAN-PAP-2',role:'HOST',day:loanDay,from:'PAP',to:'LAC',
      slots:['PAP-15-2','PAP-15-3'],seats:8,status:'active',note:loanNote,expected:0,
    });
  };
}

export async function seedWithoutRoom(book,inspect) {
  {
    await sign(book,'NATIVE-A',inspect(book.get(),native,loanSlots.native));
    await sign(book,'NATIVE-B',inspect(book.get(),{
      ...native,group:'PAVILION',ready:495,venues:['LAC','SHOE'],
    },['LAC-15-2','SHOE-15-4']));
    await sign(book,'LOAN-G1',inspect(book.get(),arriving,loanSlots.arriving));
    await sign(book,'LOAN-G2',inspect(book.get(),shortRoom,loanSlots.far));
    book.perform('loan',{
      request:'SEED-LOAN',id:'LOAN-PAP-2',role:'HOST',day:loanDay,from:'PAP',to:'LAC',
      slots:['PAP-15-2','PAP-15-3'],seats:8,status:'active',note:loanNote,expected:0,
    });
  };
}
