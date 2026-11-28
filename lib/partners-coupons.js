'use strict';

const crypto=require('node:crypto');
const {getPlan,discountedPrice}=require('./plan-pricing');
const {createStore:createMainStore}=require('./affiliate-store');
const {createPartnersStore}=require('./partners-rtdb');
const {createStore:createPaymentStore}=require('./firestore-payment-orders');
const finance=require('../x-bunny-shared/finance-ledger');
const codePattern=/^[A-Z0-9]{6,20}$/;
const uidPattern=/^[A-Za-z0-9_-]{1,128}$/;
const fail=(message,statusCode=409)=>Object.assign(new Error(message),{statusCode});
const read=async(store,path)=>(await store.request(path)).value;
const money=value=>Number.isSafeInteger(value)&&value>=0?value:0;

function createService(options={}){
  const enabled=options.enabled===undefined?process.env.PARTNERS_COUPONS_TEST_ENABLED==='true':options.enabled===true;
  function requireEnabled(){if(!enabled)throw fail('Cupons Pix ainda não foram habilitados para testes.',503);}
  const now=options.now||Date.now;
  let partners=options.partners,main=options.main,payments=options.payments;
  function stores(){
    requireEnabled();
    partners ||=createPartnersStore();
    main ||=createMainStore();payments ||=createPaymentStore();
    return {partners,main,payments};
  }
  function validWindow(record){return Number.isSafeInteger(Number(record?.startsAt))&&
    Number.isSafeInteger(Number(record?.expiresAt))&&Number(record.startsAt)<=now()&&Number(record.expiresAt)>now();}
  function countReservations(record){return Object.values(record?.reservations||{}).filter(value=>value==='reserved').length;}
  async function firstPurchase(uid){
    const {main,payments}=stores();
    const account=await read(main,`users/${uid}`);
    if(!account||account.banned===true||account.blocked===true)throw fail('Conta indisponível para o cupom.',403);
    if(account.appliedPaymentOrders&&Object.values(account.appliedPaymentOrders)
      .some(entry=>entry?.kind!=='freeDays'))
      throw fail('Cupom exclusivo para a primeira compra elegível.');
    const orders=await payments.findByUid(uid,1000);
    if(orders.length>=1000)throw fail('Histórico de compras exige revisão antes do cupom.');
    if(orders.some(item=>['approved','reversed'].includes(item.value.status)))
      throw fail('Cupom exclusivo para a primeira compra elegível.');
    if(orders.some(item=>['creating','pending'].includes(item.value.status)))
      throw fail('Conclua ou aguarde o vencimento do Pix pendente antes de aplicar o cupom.');
  }
  async function quote(uid,planId,rawCode){
    requireEnabled();
    const code=String(rawCode||'').trim().toUpperCase(),plan=getPlan(planId);
    if(!uidPattern.test(uid)||!plan)throw fail('Conta ou plano inválido.',400);
    if(!codePattern.test(code))throw fail('Cupom inválido.',400);
    const {partners}=stores();
    const coupon=await read(partners,`coupons/${code}`);
    if(!coupon||coupon.code!==code||coupon.kind!=='coupon'||coupon.status!=='active'||
      coupon.active!==true||coupon.firstPurchaseOnly!==true||!validWindow(coupon)||
      !Array.isArray(coupon.allowedPlans)||!coupon.allowedPlans.includes(planId)||
      !uidPattern.test(coupon.partnerUid||'')||coupon.partnerUid===uid||
      !/^[A-Za-z0-9_-]{1,160}$/.test(coupon.campaignId||''))
      throw fail('Cupom indisponível para este plano.');
    const [campaign,partner,claim]=await Promise.all([
      read(partners,`campaigns/${coupon.campaignId}`),read(partners,`partners/${coupon.partnerUid}`),
      read(partners,`couponBuyer/${uid}`)]);
    if(!campaign||campaign.id!==coupon.campaignId||campaign.partnerUid!==coupon.partnerUid||
      campaign.status!=='active'||!validWindow(campaign)||partner?.status!=='approved'||
      campaign.allowedPlans&&(!Array.isArray(campaign.allowedPlans)||!campaign.allowedPlans.includes(planId)))
      throw fail('Campanha indisponível.');
    const maxUses=Number(coupon.maxUses),campaignLimit=Number(campaign.maxUses||0);
    const ownReservation=claim?.status==='reserved'&&claim.code===code&&claim.planId===planId&&
      coupon.reservations?.[claim.orderId]==='reserved';
    if(claim?.status==='used'||claim?.status==='normal-reserved'||
      claim?.status==='reserved'&&(claim.code!==code||claim.planId!==planId))
      throw fail('Primeira compra promocional já reservada ou utilizada.');
    if(!Number.isSafeInteger(maxUses)||maxUses<1||maxUses>1000||
      !Number.isSafeInteger(campaignLimit)||campaignLimit<0||campaignLimit>1000||
      !ownReservation&&money(coupon.used)+countReservations(coupon)>=maxUses||
      !ownReservation&&campaignLimit>0&&money(campaign.used)+countReservations(campaign)>=campaignLimit)
      throw fail('Limite de utilização do cupom atingido.');
    const percent=Number(coupon.discountPercent),price=discountedPrice(plan,percent);
    if(!price)throw fail('Desconto incompatível com o preço deste plano.');
    await firstPurchase(uid);
    const configuredPercent=Number(campaign.commissionPercent||0)+Number(partner.benefits?.commissionBoostPercent||0);
    if(!Number.isFinite(configuredPercent)||configuredPercent<0)
      throw fail('Regra de comissão inválida.');
    const commissionPercent=Math.min(100,configuredPercent);
    const fixedPurchaseCents=Number(campaign.fixedPurchaseCents||0)+Number(partner.benefits?.fixedPurchaseCents||0);
    finance.purchaseCommission(price.amountCents,commissionPercent,fixedPurchaseCents);
    return {code,planId,partnerUid:coupon.partnerUid,campaignId:coupon.campaignId,
      discountPercent:percent,commissionPercent,fixedPurchaseCents,
      campaignRulesVersion:Number(campaign.rulesVersion||1),
      currency:'BRL',...price};
  }
  async function claimBuyer(uid,code,planId){
    const {partners}=stores(),path=`couponBuyer/${uid}`;
    for(let attempt=0;attempt<5;attempt++){
      const current=await partners.request(path,'GET',undefined,true),claim=current.value;
      if(claim?.status==='used')throw fail('Primeira compra promocional já utilizada.');
      if(claim?.status==='normal-reserved')throw fail('Outro Pix está em andamento nesta conta.');
      if(claim?.status==='reserved'){
        if(claim.code!==code||claim.planId!==planId)throw fail('Outro cupom já está reservado para esta conta.');
        return claim.orderId;
      }
      const orderId=crypto.randomUUID(),next={orderId,code,planId,status:'reserved',at:now()};
      const saved=await partners.request(path,'PUT',next,current.etag||'null_etag');
      if(!saved.conflict)return orderId;
    }
    throw fail('Cupom alterado por outra solicitação. Tente novamente.');
  }
  async function mutateResource(path,orderId,mode,planId){
    const {partners}=stores();
    for(let attempt=0;attempt<6;attempt++){
      const current=await partners.request(path,'GET',undefined,true),record=current.value;
      if(!record)throw fail('Campanha ou cupom indisponível.');
      const reservations=record.reservations||{},state=reservations[orderId];
      if(mode==='reserve'){
        if(state==='reserved'||state==='used')return;
        const max=Number(record.maxUses||0);
        if(record.status!=='active'||!validWindow(record)||
          record.allowedPlans&&(!Array.isArray(record.allowedPlans)||!record.allowedPlans.includes(planId))||
          max>0&&money(record.used)+countReservations(record)>=max||
          Object.keys(reservations).length>=1000)
          throw fail('Limite ou validade da campanha/cupom alterado.');
        reservations[orderId]='reserved';
      }else if(mode==='settle'){
        if(state==='used')return;
        if(state!=='reserved')throw fail('Reserva do cupom não encontrada. Reenvie a notificação.',503);
        reservations[orderId]='used';
      }else if(mode==='release'){
        if(!state||state==='used')return;
        delete reservations[orderId];
      }
      const next={...record,reservations:{...reservations},
        used:money(record.used)+(mode==='settle'?1:0),updatedAt:now()};
      const saved=await partners.request(path,'PUT',next,current.etag||'null_etag');
      if(!saved.conflict)return;
    }
    throw fail('Conflito ao atualizar a reserva do cupom. Reenvie a notificação.',503);
  }
  async function mutateBuyer(uid,orderId,status){
    const {partners}=stores(),path=`couponBuyer/${uid}`;
    for(let attempt=0;attempt<5;attempt++){
      const current=await partners.request(path,'GET',undefined,true),value=current.value;
      if(!value||value.orderId!==orderId)return;
      if(value.status===status||value.status==='used'&&status==='released')return;
      const saved=await partners.request(path,'PUT',{...value,status,updatedAt:now()},current.etag||'null_etag');
      if(!saved.conflict)return;
    }
    throw fail('Conflito na reserva do comprador. Reenvie a notificação.',503);
  }
  async function reserve(uid,planId,code){
    const quoted=await quote(uid,planId,code),orderId=await claimBuyer(uid,quoted.code,planId);
    try{
      await mutateResource(`campaigns/${quoted.campaignId}`,orderId,'reserve',planId);
      await mutateResource(`coupons/${quoted.code}`,orderId,'reserve',planId);
    }catch(error){
      await mutateResource(`campaigns/${quoted.campaignId}`,orderId,'release').catch(()=>{});
      await mutateBuyer(uid,orderId,'released').catch(()=>{});
      throw error;
    }
    return {orderId,...quoted};
  }
  function paths(record){return {coupon:`coupons/${record.couponCode}`,
    campaign:`campaigns/${record.couponCampaignId}`};}
  function id(record){return crypto.createHash('sha256').update(record.orderId).digest('hex').slice(0,32);}
  async function totals(path,record,mode,commissionCents){
    const {partners}=stores(),key=id(record);
    for(let attempt=0;attempt<6;attempt++){
      const current=await partners.request(path,'GET',undefined,true),value=current.value||{};
      const tracked=value.couponOrders||{},previous=tracked[key];
      if(previous===mode||previous==='reversed'&&mode==='confirmed')return;
      const sign=mode==='confirmed'?1:-1;
      const commissionDecision=value.commissionDecisions?.['c_'+key];
      const commissionField=mode==='reversed'&&commissionDecision==='approved'?
        'commissionApprovedCents':'commissionPendingCents';
      const commissionChange=mode==='reversed'&&commissionDecision==='rejected'?0:sign*commissionCents;
      const next={...value,couponOrders:{...tracked,[key]:mode},
        conversions:Math.max(0,money(value.conversions)+sign),
        confirmedPurchases:Math.max(0,money(value.confirmedPurchases)+sign),
        couponRedemptions:Math.max(0,money(value.couponRedemptions)+sign),
        redemptions:Math.max(0,money(value.redemptions)+sign),
        [commissionField]:Math.max(0,money(value[commissionField])+commissionChange)};
      if(mode==='reversed'&&previous!=='confirmed')return;
      const saved=await partners.request(path,'PUT',next,current.etag||'null_etag');
      if(!saved.conflict)return;
    }
    throw fail('Conflito nos totais do divulgador. Reenvie a notificação.',503);
  }
  async function settle(record){
    if(!record?.couponCode)return;
    if(record.status!=='approved'||record.gatewayStatus!=='processed'||
      record.gatewayStatusDetail!=='accredited')throw fail('Pagamento não confirmado para resgate.',409);
    const {partners}=stores(),p=paths(record),key=id(record),at=now();
    const redemptionId='r_'+key,conversionId='v_'+key,commissionId='c_'+key;
    const priorRedemption=await read(partners,`redemptions/${redemptionId}`);
    if(priorRedemption?.status==='reversed')return;
    await mutateResource(p.coupon,record.orderId,'settle');
    await mutateResource(p.campaign,record.orderId,'settle');
    await mutateBuyer(record.uid,record.orderId,'used');
    const [couponState,campaignState]=await Promise.all([read(partners,p.coupon),read(partners,p.campaign)]);
    const commissionCents=finance.purchaseCommission(record.amountCents,
      Number(record.couponCommissionPercent||0),Number(record.couponFixedPurchaseCents||0));
    const redemption={id:redemptionId,kind:'coupon',code:record.couponCode,partnerUid:record.couponPartnerUid,
      buyerUid:record.uid,orderId:record.orderId,at:priorRedemption?.at||at,status:'confirmed'};
    const conversion={id:conversionId,partnerUid:record.couponPartnerUid,buyerUid:record.uid,
      orderId:record.orderId,planId:record.planId,amountCents:record.amountCents,at,status:'confirmed'};
    const updates={[`redemptions/${redemptionId}`]:redemption,
      [`byPartner/redemptions/${record.couponPartnerUid}/${redemptionId}`]:redemption,
      [`conversions/${conversionId}`]:conversion,
      [`byPartner/coupons/${record.couponPartnerUid}/${record.couponCode}/used`]:money(couponState?.used),
      [`byPartner/campaigns/${record.couponPartnerUid}/${record.couponCampaignId}/used`]:money(campaignState?.used)};
    let payableCents=commissionCents;
    if(commissionCents>0){
      const allocation=await finance.budget(partners,record.couponCampaignId,commissionId,commissionCents);
      if(!allocation.reserved)payableCents=0;
    }
    if(payableCents>0){
      const commission={id:commissionId,partnerUid:record.couponPartnerUid,orderId:record.orderId,
        sourceId:record.orderId,sourceVerified:true,campaignId:record.couponCampaignId,
        rulesVersion:record.couponRulesVersion,amount:payableCents/100,amountCents:payableCents,
        currency:'BRL',status:'pending',at,createdBy:'mercado-pago-verified'};
      const created=await partners.request(`commissions/${commissionId}`,'PUT',commission,'null_etag');
      const existing=created.conflict?await read(partners,`commissions/${commissionId}`):commission;
      if(!existing||existing.sourceId!==record.orderId||existing.partnerUid!==record.couponPartnerUid)
        throw fail('Comissão conflitante para este pagamento.',503);
      await partners.request(`byPartner/commissions/${record.couponPartnerUid}/${commissionId}`,
        'PUT',existing,'null_etag');
      await finance.entry(partners,record.couponPartnerUid,commissionId+'_pending','pending',payableCents,
        {sourceId:record.orderId,at});
    }
    await partners.request('','PATCH',updates);
    await totals(`reports/partners/${record.couponPartnerUid}/totals`,record,'confirmed',payableCents);
    await totals('reports/global/totals',record,'confirmed',payableCents);
  }
  async function release(record){
    if(!record?.couponCode)return;
    const p=paths(record);
    await mutateResource(p.coupon,record.orderId,'release');
    await mutateResource(p.campaign,record.orderId,'release');
    await mutateBuyer(record.uid,record.orderId,'released');
  }
  async function reverse(record){
    if(!record?.couponCode)return;
    const {partners}=stores(),key=id(record),redemptionId='r_'+key,conversionId='v_'+key,commissionId='c_'+key;
    const redemption=await read(partners,`redemptions/${redemptionId}`);
    if(!redemption){await release(record);return;}
    const commission=await read(partners,`commissions/${commissionId}`);
    const at=now(),updates={
      [`redemptions/${redemptionId}/status`]:'reversed',
      [`byPartner/redemptions/${record.couponPartnerUid}/${redemptionId}/status`]:'reversed',
      [`conversions/${conversionId}/status`]:'reversed',
      [`redemptions/${redemptionId}/reversedAt`]:at};
    if(commission){
      updates[`commissions/${commissionId}/status`]='reversed';
      updates[`commissions/${commissionId}/reversedFrom`]=commission.reversedFrom||commission.status;
      updates[`commissions/${commissionId}/recoveryRequired`]=commission.status==='paid';
      updates[`byPartner/commissions/${record.couponPartnerUid}/${commissionId}/status`]='reversed';
      updates[`byPartner/commissions/${record.couponPartnerUid}/${commissionId}/reversedFrom`]=commission.reversedFrom||commission.status;
      updates[`byPartner/commissions/${record.couponPartnerUid}/${commissionId}/recoveryRequired`]=commission.status==='paid';
    }
    await partners.request('','PATCH',updates);
    const cents=money(commission?.amountCents);
    if(commission&&cents>0){
      const priorStatus=commission.reversedFrom||commission.status;
      const financeState=await read(partners,`financeState/${record.couponPartnerUid}`);
      const approvedPosted=financeState?.ledgerEntries?.[commissionId+'_approved'];
      const reversal=priorStatus==='paid'?'reversePaid':priorStatus==='approved'&&approvedPosted?'reverseApproved':
        priorStatus==='rejected'?null:'reversePending';
      if(reversal)await finance.entry(partners,record.couponPartnerUid,commissionId+'_reversed',reversal,cents,
        {sourceId:record.orderId,at});
      await finance.budget(partners,record.couponCampaignId,commissionId,cents,'release');
    }
    await totals(`reports/partners/${record.couponPartnerUid}/totals`,record,'reversed',cents);
    await totals('reports/global/totals',record,'reversed',cents);
  }
  async function assertNoReservation(uid){
    if(!enabled)return;
    const {partners}=stores(),claim=await read(partners,`couponBuyer/${uid}`);
    if(claim?.status==='reserved')throw fail('Há um Pix com cupom em andamento nesta conta.');
  }
  async function reserveNormal(uid,planId,orderId){
    if(!enabled)return orderId;
    const {partners}=stores(),path=`couponBuyer/${uid}`;
    for(let attempt=0;attempt<5;attempt++){
      const current=await partners.request(path,'GET',undefined,true),claim=current.value;
      if(claim?.status==='used')return orderId;
      if(claim?.status==='normal-reserved'&&claim.planId===planId)return claim.orderId;
      if(claim?.status==='reserved'||claim?.status==='normal-reserved')
        throw fail('Outro Pix está em andamento nesta conta.');
      const next={orderId,planId,status:'normal-reserved',at:now()};
      const saved=await partners.request(path,'PUT',next,current.etag||'null_etag');
      if(!saved.conflict)return orderId;
    }
    throw fail('Conflito ao reservar a primeira compra. Tente novamente.');
  }
  async function completeNormal(record,status){
    if(!enabled||record?.couponCode)return;
    await mutateBuyer(record.uid,record.orderId,status==='approved'?'used':'released');
  }
  return {quote,reserve,settle,release,reverse,assertNoReservation,reserveNormal,completeNormal};
}

module.exports={createService};
