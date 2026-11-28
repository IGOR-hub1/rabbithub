'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createService}=require('../lib/free-days-redemption');

const NOW=2000000000000,DAY=86400000;
function memory(initial={}){
  const data=new Map(Object.entries(initial).map(([key,value])=>[key,structuredClone(value)]));
  const versions=new Map();let failPath='';
  return {data,failOnce(path){failPath=path;},
    async request(path,method='GET',value,etag){
      if(method==='GET')return {value:structuredClone(data.get(path)??null),etag:'v'+(versions.get(path)||0)};
      if(method==='PATCH'){
        for(const [key,item] of Object.entries(value)){data.set(key,structuredClone(item));versions.set(key,(versions.get(key)||0)+1);}
        return {value:null};
      }
      assert.equal(method,'PUT');
      if(path===failPath){failPath='';throw Object.assign(new Error('Falha simulada'),{statusCode:503});}
      if(etag==='null_etag'&&data.has(path)||etag&&etag!=='null_etag'&&etag!=='v'+(versions.get(path)||0))return {conflict:true};
      data.set(path,structuredClone(value));versions.set(path,(versions.get(path)||0)+1);
      return {value:structuredClone(value)};
    }};
}
function setup(extra={}){
  const main=memory({'users/buyer':{uid:'buyer',plan:'Free',premium:false,...extra.account}});
  const campaign={id:'campaign01',partnerUid:'seller',status:'active',startsAt:NOW-1000,
    expiresAt:NOW+DAY,maxUses:2,used:0,allowedPlans:['vip']};
  const item=code=>({code,kind:'freeDays',partnerUid:'seller',campaignId:'campaign01',
    status:'active',active:true,startsAt:NOW-1000,expiresAt:NOW+DAY,
    maxUses:2,used:0,freeDays:3,perUserLimit:1});
  const partners=memory({'campaigns/campaign01':campaign,'partners/seller':{status:'approved'},
    'freeDaysCodes/BUNNYFREE':item('BUNNYFREE'),'freeDaysCodes/EXTRAFREE':item('EXTRAFREE')});
  const service=createService({enabled:true,now:()=>NOW,main,partners});
  return {main,partners,service};
}

test('concede três dias, registra parceiro e repetições não acrescentam dias',async()=>{
  const {main,partners,service}=setup();
  const first=await service.redeem('buyer','bunnyfree');
  assert.equal(first.status,'complete');assert.equal(first.days,3);
  assert.equal(first.expiresAt,NOW+3*DAY);
  assert.equal(main.data.get('users/buyer').premiumUntil,NOW+3*DAY);
  assert.equal(partners.data.get('redemptions/'+first.operationId).partnerUid,'seller');
  assert.equal(partners.data.get('reports/partners/seller/totals').freeDaysRedemptions,1);
  const second=await service.redeem('buyer','BUNNYFREE');
  assert.equal(second.duplicate,true);
  assert.equal(main.data.get('users/buyer').premiumUntil,NOW+3*DAY);
  assert.equal(partners.data.get('freeDaysCodes/BUNNYFREE').used,1);
});

test('VIP com prazo é estendido; Plus e VIP permanente são inelegíveis',async()=>{
  const timed=setup({account:{plan:'VIP',premium:true,premiumUntil:NOW+DAY}});
  const result=await timed.service.redeem('buyer','BUNNYFREE');
  assert.equal(result.expiresAt,NOW+4*DAY);
  for(const account of [{plan:'Plus',premium:true,premiumUntil:NOW+DAY},
    {plan:'VIP',premium:true,premiumUntil:0}]){
    const {main,service}=setup({account});
    await assert.rejects(service.redeem('buyer','BUNNYFREE'),{statusCode:409});
    assert.equal(main.data.get('users/buyer').premiumUntil,account.premiumUntil);
  }
});

test('somente um código por campanha para a mesma conta',async()=>{
  const {service}=setup();
  await service.redeem('buyer','BUNNYFREE');
  await assert.rejects(service.redeem('buyer','EXTRAFREE'),{statusCode:409});
});

test('falha após concessão é recuperada sem nova extensão',async()=>{
  const {main,partners,service}=setup();
  partners.failOnce('redemptions/f_'+require('node:crypto').createHash('sha256').update('buyer\0BUNNYFREE').digest('hex').slice(0,40));
  await assert.rejects(service.redeem('buyer','BUNNYFREE'),{statusCode:503});
  const expiry=main.data.get('users/buyer').premiumUntil;
  const result=await service.redeem('buyer','BUNNYFREE');
  assert.equal(result.status,'complete');
  assert.equal(main.data.get('users/buyer').premiumUntil,expiry);
  assert.equal(partners.data.get('reports/global/totals').freeDaysRedemptions,1);
  assert.equal((await service.recover(result.operationId)).duplicate,true);
});

test('recuperação administrativa retoma reserva anterior à concessão',async()=>{
  const {main,partners,service}=setup();
  main.failOnce('users/buyer');
  await assert.rejects(service.redeem('buyer','BUNNYFREE'),{statusCode:503});
  const [operationId]=[...partners.data.keys()].filter(key=>key.startsWith('freeDaysOperations/'))
    .map(key=>key.split('/')[1]);
  assert.equal(main.data.get('users/buyer').premium,false);
  const recovered=await service.recover(operationId);
  assert.equal(recovered.status,'complete');
  assert.equal(main.data.get('users/buyer').premiumUntil,NOW+3*DAY);
  assert.equal(partners.data.get('freeDaysCodes/BUNNYFREE').used,1);
});

test('código expirado, limite de uso e parceiro suspenso impedem o benefício',async()=>{
  for(const change of [
    p=>{p.data.get('freeDaysCodes/BUNNYFREE').expiresAt=NOW;},
    p=>{p.data.get('freeDaysCodes/BUNNYFREE').maxUses=1;p.data.get('freeDaysCodes/BUNNYFREE').used=1;},
    p=>{p.data.get('partners/seller').status='suspended';}
  ]){
    const {main,partners,service}=setup();change(partners);
    await assert.rejects(service.redeem('buyer','BUNNYFREE'),{statusCode:409});
    assert.equal(main.data.get('users/buyer').premium,false);
  }
});

test('duas contas disputando o último resgate não ultrapassam o limite',async()=>{
  const {main,partners,service}=setup();
  main.data.set('users/buyer2',{uid:'buyer2',plan:'Free',premium:false});
  partners.data.get('campaigns/campaign01').maxUses=1;
  partners.data.get('freeDaysCodes/BUNNYFREE').maxUses=1;
  const outcomes=await Promise.allSettled([
    service.redeem('buyer','BUNNYFREE'),service.redeem('buyer2','BUNNYFREE')]);
  assert.equal(outcomes.filter(item=>item.status==='fulfilled').length,1);
  assert.equal(partners.data.get('freeDaysCodes/BUNNYFREE').used,1);
  assert.equal(partners.data.get('campaigns/campaign01').used,1);
});
test('recompensa por código grátis é opcional e respeita orçamento',async()=>{
  const enabled=setup();
  enabled.partners.data.get('campaigns/campaign01').freeDaysRewardCents=75;
  enabled.partners.data.get('campaigns/campaign01').budgetCents=100;
  const result=await enabled.service.redeem('buyer','BUNNYFREE');
  assert.equal(enabled.partners.data.get('commissions/g_'+result.operationId).amountCents,75);
  assert.equal(enabled.partners.data.get('financeState/seller').pendingCents,75);
  assert.equal(enabled.partners.data.get('campaigns/campaign01').budgetUsedCents,75);
  const disabled=setup();
  disabled.partners.data.get('campaigns/campaign01').freeDaysRewardCents=75;
  disabled.partners.data.get('campaigns/campaign01').budgetCents=50;
  const skipped=await disabled.service.redeem('buyer','BUNNYFREE');
  assert.equal(disabled.main.data.get('users/buyer').premiumUntil,NOW+3*DAY);
  assert.equal(disabled.partners.data.get('commissions/g_'+skipped.operationId),undefined);
  assert.equal(disabled.partners.data.get('freeDaysOperations/'+skipped.operationId).rewardOutcome,'skipped');
});
