'use strict';

// Valores provisórios em centavos. Uma futura cobrança deve receber apenas o
// identificador do plano e consultar esta tabela no servidor.
const PRICES = Object.freeze({
  vip: Object.freeze({id:'vip',name:'VIP',currency:'BRL',amountCents:100,priceRevision:'vip-test-1'}),
  plus: Object.freeze({id:'plus',name:'Plus',currency:'BRL',amountCents:1990,priceRevision:'plus-1'})
});
// Pedidos criados antes desta revisão não tinham priceRevision. A validação do
// Webhook deve continuar reconhecendo exatamente o preço gravado nesses pedidos.
const LEGACY_PRICES=Object.freeze({vip:990,plus:1990});

function getPlan(id){
  return Object.prototype.hasOwnProperty.call(PRICES,id) ? PRICES[id] : null;
}

function isOrderPrice(record){
  const plan=getPlan(record?.planId);
  if(!plan||!Number.isSafeInteger(record.amountCents)||record.amountCents<=0)return false;
  if(record.couponCode){
    const percent=Number(record.couponDiscountPercent);
    const original=Number(record.originalAmountCents);
    const discount=Number(record.discountCents);
    return record.priceRevision===plan.priceRevision&&original===plan.amountCents&&
      /^[A-Z0-9]{6,20}$/.test(record.couponCode)&&
      Number.isFinite(percent)&&percent>0&&percent<=100&&Math.round(percent*100)===percent*100&&
      discount>=1&&discount===Math.round(original*percent/100)&&record.amountCents===original-discount&&
      record.amountCents>=1&&/^[A-Za-z0-9_-]{1,160}$/.test(record.couponCampaignId||'')&&
      /^[A-Za-z0-9_-]{1,128}$/.test(record.couponPartnerUid||'')&&
      /^[0-9a-f-]{36}$/.test(record.orderId||'');
  }
  if(record.priceRevision===plan.priceRevision)return record.amountCents===plan.amountCents;
  return record.priceRevision===undefined&&record.amountCents===LEGACY_PRICES[record.planId];
}

function publicPrices(){
  return Object.values(PRICES).map(({id,name,currency,amountCents})=>({id,name,currency,amountCents}));
}

function discountedPrice(plan,percent){
  if(!plan||!Number.isFinite(percent)||percent<=0||percent>100||Math.round(percent*100)!==percent*100)
    return null;
  const discountCents=Math.round(plan.amountCents*percent/100);
  const amountCents=plan.amountCents-discountCents;
  return discountCents>=1&&amountCents>=1?{originalAmountCents:plan.amountCents,discountCents,amountCents}:null;
}

module.exports={getPlan,publicPrices,isOrderPrice,discountedPrice};
