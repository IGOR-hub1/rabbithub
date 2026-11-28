'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {createService:createCoupons}=require('../lib/partners-coupons');
const {createService:createPartnerService}=require('../x-bunny-shared/partners-service');
const {createService:createOrders}=require('../lib/pix-orders');
const {createService:createStatus}=require('../lib/pix-status');
const {isOrderPrice}=require('../lib/plan-pricing');

function database(seed={}){
  const rows=new Map(Object.entries(seed).map(([path,value])=>[path,{value,version:1}]));
  return {rows,async request(path,method='GET',value,etag){
    const current=rows.get(path);
    if(method==='GET')return {value:current?JSON.parse(JSON.stringify(current.value)):null,etag:'v'+(current?.version||0)};
    if(method==='PUT'){
      if(etag==='null_etag'&&current||etag&&etag!=='null_etag'&&etag!=='v'+(current?.version||0))return {conflict:true};
      rows.set(path,{value,version:(current?.version||0)+1});return {value};
    }
    if(method==='PATCH'){
      for(const [key,item] of Object.entries(value)){
        const old=rows.get(key);
        rows.set(key,{value:item,version:(old?.version||0)+1});
        const parent=key.slice(0,key.lastIndexOf('/')),field=key.slice(key.lastIndexOf('/')+1);
        if(rows.has(parent)){
          const record=rows.get(parent);
          rows.set(parent,{value:{...record.value,[field]:item},version:record.version+1});
        }
      }
      return {value};
    }
    throw Error('Unexpected method');
  }};
}
function payments(){
  const rows=new Map();let version=0;
  const save=(id,value)=>{const item={id,value:{...value},updateTime:'v'+(++version)};rows.set(id,item);return item;};
  return {rows,async get(id){return rows.get(id)||null;},
    async create(id,value){return rows.has(id)?{conflict:true}:save(id,value);},
    async update(id,value,time){return rows.get(id)?.updateTime===time?save(id,value):{conflict:true};},
    async commitUpdate(id,value,time){return rows.get(id)?.updateTime===time?save(id,value):{conflict:true};},
    async rotateOrder(id,oldValue,newValue,time){
      if(rows.get(id)?.updateTime!==time)return {conflict:true};
      save(crypto.createHash('sha256').update('archive:'+oldValue.orderId).digest('hex'),oldValue);
      return save(id,newValue);
    },
    async findByOrderId(orderId){return [...rows.values()].find(row=>row.value.orderId===orderId)||null;},
    async findByUid(uid){return [...rows.values()].filter(row=>row.value.uid===uid);}
  };
}
function setup(){
  const at=Date.now();
  const main=database({'users/buyer':{uid:'buyer'}}),pay=payments();
  const partners=database({
    'coupons/FIRST10':{code:'FIRST10',kind:'coupon',status:'active',active:true,
      firstPurchaseOnly:true,partnerUid:'partner',campaignId:'camp',allowedPlans:['plus'],
      discountPercent:10,maxUses:1,used:0,startsAt:at-1000,expiresAt:at+86400000},
    'campaigns/camp':{id:'camp',partnerUid:'partner',status:'active',commissionPercent:20,
      rulesVersion:1,maxUses:1,used:0,startsAt:at-1000,expiresAt:at+86400000},
    'partners/partner':{uid:'partner',status:'approved',benefits:{commissionBoostPercent:0}}
  });
  const coupons=createCoupons({enabled:true,main,partners,payments:pay,now:()=>at});
  const posted=[];
  const orderService=createOrders({store:pay,couponService:coupons,accessToken:'APP_USR-1234567890',
    statusService:{reconcile:async()=>({status:'pending',paymentStatus:'action_required',qrCode:'PIX'})},
    fetch:async(_url,init)=>{const body=JSON.parse(init.body);posted.push(body);
      return {ok:true,json:async()=>({id:'ORD0123456789ABCDEF',external_reference:body.external_reference,
        type:'online',country_code:'BRA',currency_id:'BRL',processing_mode:'automatic',
        total_amount:body.total_amount,status:'action_required',transactions:{payments:[{
          id:'PAY123',amount:body.total_amount,status:'action_required',payment_method:{id:'pix',type:'bank_transfer',qr_code:'PIX'}}]}})};
    }});
  return {main,pay,partners,coupons,orderService,posted};
}
function gateway(record,status='approved'){
  const approved=status==='approved',reversed=status==='reversed';
  return {id:'ORD0123456789ABCDEF',external_reference:record.orderId,type:'online',
    country_code:'BRA',currency_id:'BRL',processing_mode:'automatic',
    total_amount:(record.amountCents/100).toFixed(2),
    total_paid_amount:(record.amountCents/100).toFixed(2),
    status:approved?'processed':reversed?'refunded':status==='rejected'?'failed':'canceled',
    status_detail:approved?'accredited':reversed?'refunded':status==='canceled'?'canceled':status==='rejected'?'failed':'expired',
    transactions:{payments:[{id:'PAY123',amount:(record.amountCents/100).toFixed(2),
      status:approved?'processed':'canceled',status_detail:approved?'accredited':'expired',
      payment_method:{id:'pix',type:'bank_transfer'}}]}};
}
test('cupom valida plano, primeira compra, limites e preço no servidor',async()=>{
  const {coupons,orderService,posted,partners,pay}=setup();
  await assert.rejects(coupons.quote('buyer','vip','FIRST10'),{statusCode:409});
  const quote=await coupons.quote('buyer','plus','FIRST10');
  assert.deepEqual([quote.originalAmountCents,quote.discountCents,quote.amountCents],[1990,199,1791]);
  const order=await orderService.create('buyer','buyer@example.com','plus','FIRST10');
  assert.equal(order.amountCents,1791);
  assert.equal(posted[0].total_amount,'17.91');
  assert.equal(posted[0].transactions.payments[0].amount,'17.91');
  assert.equal((await orderService.create('buyer','buyer@example.com','plus','FIRST10')).orderId,order.orderId);
  assert.equal(posted.length,1);
  assert.equal(partners.rows.get('coupons/FIRST10').value.used,0);
  assert.equal(pay.rows.size,1);
  const record=(await pay.findByOrderId(order.orderId)).value;
  assert.equal(isOrderPrice(record),true);
  assert.equal(isOrderPrice({...record,amountCents:1}),false);
  assert.equal(isOrderPrice({...record,discountCents:1}),false);
});
test('cupons permanecem desligados sem habilitação explícita',async()=>{
  const coupons=createCoupons({enabled:false});
  await assert.rejects(coupons.quote('buyer','plus','FIRST10'),{statusCode:503});
});
test('limite de um uso não permite duas reservas concorrentes',async()=>{
  const {coupons,main,partners}=setup();
  main.rows.set('users/second',{value:{uid:'second'},version:1});
  const results=await Promise.allSettled([
    coupons.reserve('buyer','plus','FIRST10'),coupons.reserve('second','plus','FIRST10')]);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(results.filter(result=>result.status==='rejected').length,1);
  assert.equal(partners.rows.get('campaigns/camp').value.used,0);
  assert.equal(Object.values(partners.rows.get('coupons/FIRST10').value.reservations).filter(x=>x==='reserved').length,1);
});
test('Pix normal e Pix com cupom não abrem simultaneamente para a primeira compra',async()=>{
  const {orderService,posted}=setup();
  const results=await Promise.allSettled([
    orderService.create('buyer','buyer@example.com','plus'),
    orderService.create('buyer','buyer@example.com','plus','FIRST10')]);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(posted.length,1);
});
test('reserva de primeira compra normal reutiliza o mesmo pedido em repetição',async()=>{
  const {orderService,posted,partners}=setup();
  const first=await orderService.create('buyer','buyer@example.com','plus');
  const second=await orderService.create('buyer','buyer@example.com','plus');
  assert.equal(first.orderId,second.orderId);
  assert.equal(posted.length,1);
  assert.equal(partners.rows.get('couponBuyer/buyer').value.status,'normal-reserved');
});
test('webhook confirmado cria um resgate, conversão e comissão pendente idempotentes',async()=>{
  const {coupons,orderService,pay,partners}=setup();
  const pending=await orderService.create('buyer','buyer@example.com','plus','FIRST10');
  const record=(await pay.findByOrderId(pending.orderId)).value;
  const status=createStatus({store:pay,couponService:coupons,accessToken:'APP_USR-1234567890',
    fetch:async()=>({ok:true,json:async()=>gateway(record)}),
    activator:{activate:async()=>({activatedAt:Date.now(),expiresAt:Date.now()+86400000})}});
  await status.reconcile('ORD0123456789ABCDEF','event-1');
  await status.reconcile('ORD0123456789ABCDEF','event-1');
  const commission=[...partners.rows.entries()].find(([path])=>path.startsWith('commissions/'))[1].value;
  assert.equal(commission.status,'pending');
  assert.equal(commission.amountCents,358);
  assert.equal(partners.rows.get('coupons/FIRST10').value.used,1);
  assert.equal(partners.rows.get('campaigns/camp').value.used,1);
  assert.equal(partners.rows.get('reports/partners/partner/totals').value.confirmedPurchases,1);
  assert.equal([...partners.rows.keys()].filter(path=>path.startsWith('redemptions/')).length,1);
  const commissionPath=[...partners.rows.keys()].find(path=>path.startsWith('commissions/'));
  partners.rows.get(commissionPath).value.status='approved';
  await status.reconcile('ORD0123456789ABCDEF','event-duplicate');
  assert.equal(partners.rows.get(commissionPath).value.status,'approved');
  await assert.rejects(coupons.quote('buyer','plus','FIRST10'),{statusCode:409});
});
test('compra confirmada aplica percentual mais fixo e orçamento da campanha',async()=>{
  const {coupons,orderService,pay,partners}=setup();
  partners.rows.get('campaigns/camp').value.fixedPurchaseCents=75;
  partners.rows.get('campaigns/camp').value.budgetCents=500;
  const pending=await orderService.create('buyer','buyer@example.com','plus','FIRST10');
  const record=(await pay.findByOrderId(pending.orderId)).value;
  const status=createStatus({store:pay,couponService:coupons,accessToken:'APP_USR-1234567890',
    fetch:async()=>({ok:true,json:async()=>gateway(record)}),
    activator:{activate:async()=>({activatedAt:Date.now(),expiresAt:Date.now()+86400000})}});
  await status.reconcile('ORD0123456789ABCDEF','event-fixed');
  const commission=[...partners.rows.entries()].find(([path])=>path.startsWith('commissions/'))[1].value;
  assert.equal(commission.amountCents,433);
  assert.equal(partners.rows.get('campaigns/camp').value.budgetUsedCents,433);
  assert.equal(partners.rows.get('financeState/partner').value.pendingCents,433);
  await status.reconcile('ORD0123456789ABCDEF','event-fixed');
  assert.equal(partners.rows.get('financeState/partner').value.pendingCents,433);
});
test('orçamento insuficiente não bloqueia compra confirmada nem cria comissão',async()=>{
  const {coupons,orderService,pay,partners}=setup();
  partners.rows.get('campaigns/camp').value.budgetCents=100;
  const pending=await orderService.create('buyer','buyer@example.com','plus','FIRST10');
  const record=(await pay.findByOrderId(pending.orderId)).value;
  const status=createStatus({store:pay,couponService:coupons,accessToken:'APP_USR-1234567890',
    fetch:async()=>({ok:true,json:async()=>gateway(record)}),
    activator:{activate:async()=>({activatedAt:Date.now(),expiresAt:Date.now()+86400000})}});
  await status.reconcile('ORD0123456789ABCDEF','event-budget');
  assert.equal(partners.rows.get('reports/partners/partner/totals').value.confirmedPurchases,1);
  assert.equal([...partners.rows.keys()].filter(path=>path.startsWith('commissions/')).length,0);
  assert.equal(partners.rows.get('campaigns/camp').value.budgetUsedCents||0,0);
});
test('aprovação e reembolso conciliam saldo e liberam orçamento uma vez',async()=>{
  const {coupons,orderService,pay,partners,main}=setup();
  partners.rows.get('campaigns/camp').value.budgetCents=500;
  main.rows.set('admins/root',{value:true,version:1});
  partners.rows.set('controlAdmins/root',{value:true,version:1});
  const pending=await orderService.create('buyer','buyer@example.com','plus','FIRST10');
  const record=(await pay.findByOrderId(pending.orderId)).value;
  let gatewayState='approved';
  const status=createStatus({store:pay,couponService:coupons,accessToken:'APP_USR-1234567890',
    fetch:async()=>({ok:true,json:async()=>gateway(record,gatewayState)}),
    activator:{activate:async()=>({activatedAt:Date.now(),expiresAt:Date.now()+86400000})}});
  await status.reconcile('ORD0123456789ABCDEF','event-approved');
  const commission=[...partners.rows.entries()].find(([path])=>path.startsWith('commissions/'))[1].value;
  const control=createPartnerService({stores:{main,partners},role:'control',verify:async req=>({sub:req.uid})});
  await control.financialAction({uid:'root'},{kind:'commission',id:commission.id,decision:'approved'});
  assert.equal(partners.rows.get('financeState/partner').value.approvedCents,358);
  gatewayState='reversed';
  await status.reconcile('ORD0123456789ABCDEF','event-refunded');
  await status.reconcile('ORD0123456789ABCDEF','event-refunded');
  assert.equal(partners.rows.get('financeState/partner').value.approvedCents,0);
  assert.equal(partners.rows.get('campaigns/camp').value.budgetUsedCents,0);
});
test('vencimento libera reserva sem resgate ou comissão',async()=>{
  const {coupons,orderService,pay,partners}=setup();
  const pending=await orderService.create('buyer','buyer@example.com','plus','FIRST10');
  const record=(await pay.findByOrderId(pending.orderId)).value;
  const status=createStatus({store:pay,couponService:coupons,accessToken:'APP_USR-1234567890',
    fetch:async()=>({ok:true,json:async()=>gateway(record,'expired')}),
    activator:{activate:async()=>{throw Error('VIP should not activate');}}});
  await status.reconcile('ORD0123456789ABCDEF','event-expired');
  assert.equal(partners.rows.get('couponBuyer/buyer').value.status,'released');
  assert.equal(partners.rows.get('coupons/FIRST10').value.used,0);
  assert.equal([...partners.rows.keys()].filter(path=>path.startsWith('commissions/')).length,0);
});
for(const terminal of ['rejected','canceled'])test(`${terminal} libera reserva sem registrar benefício`,async()=>{
  const {coupons,orderService,pay,partners}=setup();
  const pending=await orderService.create('buyer','buyer@example.com','plus','FIRST10');
  const record=(await pay.findByOrderId(pending.orderId)).value;
  const status=createStatus({store:pay,couponService:coupons,accessToken:'APP_USR-1234567890',
    fetch:async()=>({ok:true,json:async()=>gateway(record,terminal)}),
    activator:{activate:async()=>{throw Error('VIP should not activate');}}});
  await status.reconcile('ORD0123456789ABCDEF','event-terminal');
  assert.equal(partners.rows.get('couponBuyer/buyer').value.status,'released');
  assert.equal([...partners.rows.keys()].filter(path=>path.startsWith('redemptions/')).length,0);
});
test('reembolso marca comissão e conversão revertidas sem permitir reutilizar primeira compra',async()=>{
  const {coupons,orderService,pay,partners}=setup();
  const pending=await orderService.create('buyer','buyer@example.com','plus','FIRST10');
  const record=(await pay.findByOrderId(pending.orderId)).value;
  let state='approved';
  const status=createStatus({store:pay,couponService:coupons,accessToken:'APP_USR-1234567890',
    fetch:async()=>({ok:true,json:async()=>gateway(record,state)}),
    activator:{activate:async()=>({activatedAt:Date.now(),expiresAt:Date.now()+86400000})}});
  await status.reconcile('ORD0123456789ABCDEF','event-paid');
  state='reversed';await status.reconcile('ORD0123456789ABCDEF','event-refunded');
  assert.equal([...partners.rows.entries()].find(([path])=>path.startsWith('commissions/'))[1].value.status,'reversed');
  assert.equal([...partners.rows.entries()].find(([path])=>path.startsWith('redemptions/'))[1].value.status,'reversed');
  assert.equal(partners.rows.get('couponBuyer/buyer').value.status,'used');
  assert.equal(partners.rows.get('reports/partners/partner/totals').value.confirmedPurchases,0);
});
test('reembolso após aprovação da comissão remove o agregado aprovado',async()=>{
  const {coupons,orderService,pay,partners}=setup();
  const pending=await orderService.create('buyer','buyer@example.com','plus','FIRST10');
  const record=(await pay.findByOrderId(pending.orderId)).value;
  let state='approved';
  const status=createStatus({store:pay,couponService:coupons,accessToken:'APP_USR-1234567890',
    fetch:async()=>({ok:true,json:async()=>gateway(record,state)}),
    activator:{activate:async()=>({activatedAt:Date.now(),expiresAt:Date.now()+86400000})}});
  await status.reconcile('ORD0123456789ABCDEF','paid');
  const commissionPath=[...partners.rows.keys()].find(path=>path.startsWith('commissions/'));
  const commission=partners.rows.get(commissionPath).value;
  commission.status='approved';
  for(const path of ['reports/partners/partner/totals','reports/global/totals']){
    const value=partners.rows.get(path).value;
    value.commissionPendingCents=0;value.commissionApprovedCents=commission.amountCents;
    value.commissionDecisions={[commission.id]:'approved'};
  }
  state='reversed';await status.reconcile('ORD0123456789ABCDEF','refunded');
  const totals=partners.rows.get('reports/partners/partner/totals').value;
  assert.equal(totals.commissionPendingCents,0);
  assert.equal(totals.commissionApprovedCents,0);
});
