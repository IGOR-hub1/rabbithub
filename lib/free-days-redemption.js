'use strict';

const crypto=require('node:crypto');
const {createStore:createMainStore}=require('./affiliate-store');
const {createPartnersStore}=require('./partners-rtdb');
const {normalize}=require('./account-plan');
const finance=require('../x-bunny-shared/finance-ledger');

const DAY=86400000;
const uidPattern=/^[A-Za-z0-9_-]{1,128}$/;
const codePattern=/^[A-Z0-9]{6,20}$/;
const idPattern=/^f_[a-f0-9]{40}$/;
const fail=(message,statusCode=409)=>Object.assign(new Error(message),{statusCode});
const read=async(store,path)=>(await store.request(path)).value;
const count=value=>Number.isSafeInteger(value)&&value>=0?value:0;
const reserved=value=>Object.values(value?.reservations||{}).filter(state=>state==='reserved').length;

function createService(options={}){
  const enabled=options.enabled===undefined?process.env.PARTNERS_FREE_DAYS_ENABLED==='true':options.enabled===true;
  const now=options.now||Date.now;
  let main=options.main,partners=options.partners;
  function stores(){
    if(!enabled)throw fail('Resgate de dias grátis ainda não habilitado.',503);
    main ||=createMainStore();partners ||=createPartnersStore();
    return {main,partners};
  }
  function operationId(uid,code){return 'f_'+crypto.createHash('sha256').update(uid+'\0'+code).digest('hex').slice(0,40);}
  function validWindow(record){return Number.isSafeInteger(Number(record?.startsAt))&&
    Number.isSafeInteger(Number(record?.expiresAt))&&Number(record.startsAt)<=now()&&Number(record.expiresAt)>now();}
  function eligible(account){
    if(!account||typeof account!=='object'||account.banned===true||account.blocked===true)
      throw fail('Conta indisponível para o resgate.',403);
    const plan=normalize(account,now());
    if(plan.isPlus)throw fail('O plano Plus ativo não pode receber dias VIP adicionais.');
    if(plan.isVip&&plan.expiresAt===0)
      throw fail('Seu VIP atual não tem expiração; este código não acrescentaria dias.');
    if(plan.isVip&&(!Number.isSafeInteger(plan.expiresAt)||plan.expiresAt<=now()))
      throw fail('Validade do plano atual inválida.');
    return plan;
  }
  function publicResult(op,duplicate=false){return {operationId:op.id,code:op.code,
    days:op.days,expiresAt:op.expiresAt||null,status:op.state,duplicate};}
  async function validate(uid,code){
    if(!uidPattern.test(uid)||!codePattern.test(code))throw fail('Código inválido.',400);
    const {main,partners}=stores();
    const [item,account]=await Promise.all([
      read(partners,`freeDaysCodes/${code}`),read(main,`users/${uid}`)]);
    if(!item||item.code!==code||item.kind!=='freeDays'||item.status!=='active'||item.active!==true||
      item.perUserLimit!==1||!Number.isInteger(Number(item.freeDays))||Number(item.freeDays)<1||
      Number(item.freeDays)>30||!validWindow(item)||
      !uidPattern.test(item.partnerUid||'')||item.partnerUid===uid||
      !/^[A-Za-z0-9_-]{1,160}$/.test(item.campaignId||''))
      throw fail('Código de dias grátis indisponível.');
    const [campaign,partner]=await Promise.all([
      read(partners,`campaigns/${item.campaignId}`),read(partners,`partners/${item.partnerUid}`)]);
    if(!campaign||campaign.id!==item.campaignId||campaign.partnerUid!==item.partnerUid||
      campaign.status!=='active'||!validWindow(campaign)||partner?.status!=='approved'||
      campaign.allowedPlans&&(!Array.isArray(campaign.allowedPlans)||!campaign.allowedPlans.includes('vip')))
      throw fail('Campanha indisponível para VIP.');
    const codeLimit=Number(item.maxUses),campaignLimit=Number(campaign.maxUses||0);
    if(!Number.isSafeInteger(codeLimit)||codeLimit<1||codeLimit>1000||
      !Number.isSafeInteger(campaignLimit)||campaignLimit<0||campaignLimit>1000||
      count(item.used)+reserved(item)>=codeLimit||
      campaignLimit>0&&count(campaign.used)+reserved(campaign)>=campaignLimit)
      throw fail('Limite de resgates atingido.');
    eligible(account);
    const rewardCents=Number(campaign.freeDaysRewardCents||0)+Number(partner.benefits?.freeDaysRewardCents||0);
    if(!Number.isSafeInteger(rewardCents)||rewardCents<0||rewardCents>2000000)
      throw fail('Regra financeira da campanha inválida.');
    return {id:operationId(uid,code),uid,code,days:Number(item.freeDays),
      partnerUid:item.partnerUid,campaignId:item.campaignId,rewardCents,
      rulesVersion:Number(campaign.rulesVersion||1)};
  }
  async function createOperation(snapshot){
    const {partners}=stores(),path=`freeDaysOperations/${snapshot.id}`;
    const proposed={...snapshot,state:'reserved',createdAt:now(),updatedAt:now()};
    const saved=await partners.request(path,'PUT',proposed,'null_etag');
    if(!saved.conflict)return proposed;
    const current=await read(partners,path);
    if(!current||current.uid!==snapshot.uid||current.code!==snapshot.code||
      current.campaignId!==snapshot.campaignId||current.days!==snapshot.days)
      throw fail('Operação de resgate conflitante.',409);
    return current;
  }
  async function claim(op){
    const {partners}=stores(),path=`freeDaysClaims/${op.campaignId}/${op.uid}`;
    for(let attempt=0;attempt<6;attempt++){
      const versioned=await partners.request(path,'GET',undefined,true),current=versioned.value;
      if(current?.id===op.id&&['reserved','used'].includes(current.status))return;
      if(current&&current.status!=='released')
        throw fail('Esta conta já resgatou um código desta campanha.');
      const next={id:op.id,code:op.code,status:'reserved',at:now()};
      const saved=await partners.request(path,'PUT',next,versioned.etag||'null_etag');
      if(!saved.conflict)return;
    }
    throw fail('Resgate concorrente. Tente novamente.',503);
  }
  async function reserveResource(path,op){
    const {partners}=stores();
    for(let attempt=0;attempt<6;attempt++){
      const versioned=await partners.request(path,'GET',undefined,true),value=versioned.value;
      if(!value)throw fail('Código ou campanha indisponível.');
      const map=value.reservations||{};
      if(['reserved','used'].includes(map[op.id]))return;
      const max=Number(value.maxUses||0);
      if(value.status!=='active'||value.active===false||!validWindow(value)||
        max>0&&count(value.used)+reserved(value)>=max||
        Object.keys(map).length>=1000||
        value.allowedPlans&&(!Array.isArray(value.allowedPlans)||!value.allowedPlans.includes('vip'))||
        path.startsWith('freeDaysCodes/')&&Number(value.freeDays)!==op.days)
        throw fail('Código ou campanha sem disponibilidade.');
      const next={...value,reservations:{...map,[op.id]:'reserved'},updatedAt:now()};
      const saved=await partners.request(path,'PUT',next,versioned.etag||'null_etag');
      if(!saved.conflict)return;
    }
    throw fail('Resgate concorrente. Tente novamente.',503);
  }
  async function settleResource(path,op){
    const {partners}=stores();
    for(let attempt=0;attempt<6;attempt++){
      const versioned=await partners.request(path,'GET',undefined,true),value=versioned.value;
      if(!value)throw fail('Reserva não encontrada. Reenvie o resgate.',503);
      const map=value.reservations||{};
      if(map[op.id]==='used')return value;
      if(map[op.id]!=='reserved')throw fail('Reserva não encontrada. Reenvie o resgate.',503);
      const next={...value,reservations:{...map,[op.id]:'used'},used:count(value.used)+1,updatedAt:now()};
      const saved=await partners.request(path,'PUT',next,versioned.etag||'null_etag');
      if(!saved.conflict)return next;
    }
    throw fail('Conflito ao registrar o uso. Reenvie o resgate.',503);
  }
  async function setOperation(op,state,fields={}){
    const {partners}=stores(),path=`freeDaysOperations/${op.id}`;
    for(let attempt=0;attempt<6;attempt++){
      const versioned=await partners.request(path,'GET',undefined,true),current=versioned.value;
      if(!current||current.uid!==op.uid||current.code!==op.code)throw fail('Operação de resgate inválida.',503);
      if(current.state==='complete')return current;
      if(current.state===state&&Object.entries(fields).every(([key,value])=>current[key]===value))return current;
      const next={...current,...fields,state,updatedAt:now()};
      const saved=await partners.request(path,'PUT',next,versioned.etag||'null_etag');
      if(!saved.conflict)return next;
    }
    throw fail('Conflito na operação de resgate. Tente novamente.',503);
  }
  async function applyMain(op){
    const {main}=stores(),path=`users/${op.uid}`;
    for(let attempt=0;attempt<8;attempt++){
      const versioned=await main.request(path,'GET',undefined,true),account=versioned.value;
      if(!account||account.uid!==op.uid||account.banned===true||account.blocked===true)
        throw fail('Conta indisponível para aplicar o benefício.',403);
      const applied=account.appliedPaymentOrders&&typeof account.appliedPaymentOrders==='object'?
        account.appliedPaymentOrders:{};
      const prior=applied[op.id];
      if(prior){
        if(prior.kind!=='freeDays'||prior.code!==op.code||prior.days!==op.days||
          !Number.isSafeInteger(prior.expiresAt))throw fail('Resgate já aplicado com dados diferentes.',409);
        return {expiresAt:prior.expiresAt,activatedAt:prior.activatedAt,duplicate:true};
      }
      const plan=eligible(account),activatedAt=now();
      const base=plan.isVip?plan.expiresAt:activatedAt;
      const expiresAt=base+op.days*DAY;
      if(!Number.isSafeInteger(expiresAt)||expiresAt<=activatedAt||expiresAt>activatedAt+2*365*DAY)
        throw fail('Validade promocional excede o limite permitido.');
      const entry={kind:'freeDays',code:op.code,campaignId:op.campaignId,
        partnerUid:op.partnerUid,days:op.days,activatedAt,expiresAt};
      const next={...account,plan:'VIP',currentPlan:'VIP',premium:true,vip:true,isPremium:true,
        premiumUntil:expiresAt,vipUntil:expiresAt,planExpiresAt:expiresAt,
        subscriptionStatus:'active',planActivatedAt:activatedAt,planUpdatedAt:activatedAt,
        appliedPaymentOrders:{...applied,[op.id]:entry}};
      const saved=await main.request(path,'PUT',next,versioned.etag||'null_etag');
      if(!saved.conflict)return {expiresAt,activatedAt,duplicate:false};
    }
    throw fail('Conta alterada simultaneamente. Tente novamente.',503);
  }
  async function markClaim(op){
    const {partners}=stores(),path=`freeDaysClaims/${op.campaignId}/${op.uid}`;
    for(let attempt=0;attempt<6;attempt++){
      const versioned=await partners.request(path,'GET',undefined,true),current=versioned.value;
      if(!current||current.id!==op.id)throw fail('Reserva do usuário alterada.',503);
      if(current.status==='used')return;
      const saved=await partners.request(path,'PUT',{...current,status:'used',updatedAt:now()},versioned.etag||'null_etag');
      if(!saved.conflict)return;
    }
    throw fail('Conflito ao concluir resgate. Tente novamente.',503);
  }
  async function totals(path,op,rewardCents){
    const {partners}=stores();
    for(let attempt=0;attempt<6;attempt++){
      const versioned=await partners.request(path,'GET',undefined,true),value=versioned.value||{};
      const markers=value.freeDaysApplied||{};
      if(markers[op.id]===true)return;
      const next={...value,freeDaysApplied:{...markers,[op.id]:true},
        freeDaysRedemptions:count(value.freeDaysRedemptions)+1,redemptions:count(value.redemptions)+1,
        commissionPendingCents:count(value.commissionPendingCents)+rewardCents};
      const saved=await partners.request(path,'PUT',next,versioned.etag||'null_etag');
      if(!saved.conflict)return;
    }
    throw fail('Conflito nos totais do resgate. Tente novamente.',503);
  }
  async function finish(op,grant){
    const {partners}=stores();
    const code=await settleResource(`freeDaysCodes/${op.code}`,op);
    const campaign=await settleResource(`campaigns/${op.campaignId}`,op);
    const at=grant.activatedAt||now();
    const rewardId='g_'+op.id;
    let rewardCents=0;
    if(op.rewardOutcome!=='skipped'&&Number.isSafeInteger(op.rewardCents)&&op.rewardCents>0){
      const allocation=await finance.budget(partners,op.campaignId,rewardId,op.rewardCents);
      if(allocation.reserved){
        op=await setOperation(op,'applied',{rewardOutcome:'reserved'});
        rewardCents=op.rewardCents;
        const proposed={id:rewardId,partnerUid:op.partnerUid,campaignId:op.campaignId,
          sourceId:op.id,sourceVerified:true,rulesVersion:op.rulesVersion||1,kind:'freeDays',
          amount:rewardCents/100,amountCents:rewardCents,currency:'BRL',status:'pending',
          at,createdBy:'free-days-verified'};
        const created=await partners.request(`commissions/${rewardId}`,'PUT',proposed,'null_etag');
        const commission=created.conflict?await read(partners,`commissions/${rewardId}`):proposed;
        if(!commission||commission.partnerUid!==op.partnerUid||commission.amountCents!==rewardCents)
          throw fail('Recompensa conflitante para este resgate.',503);
        await partners.request(`byPartner/commissions/${op.partnerUid}/${rewardId}`,'PUT',commission);
        await finance.entry(partners,op.partnerUid,rewardId+'_pending','pending',rewardCents,
          {sourceId:op.id,at});
      }else op=await setOperation(op,'applied',{rewardOutcome:'skipped'});
    }
    const redemption={id:op.id,kind:'freeDays',code:op.code,campaignId:op.campaignId,
      partnerUid:op.partnerUid,buyerUid:op.uid,freeDays:op.days,at,
      expiresAt:grant.expiresAt,status:'confirmed',rewardCents};
    const canonical=await partners.request(`redemptions/${op.id}`,'PUT',redemption,'null_etag');
    if(canonical.conflict){
      const existing=await read(partners,`redemptions/${op.id}`);
      if(!existing||existing.buyerUid!==op.uid||existing.code!==op.code)
        throw fail('Resgate conflitante no Firebase Partners.',503);
    }
    await partners.request(`byPartner/redemptions/${op.partnerUid}/${op.id}`,'PUT',redemption,'null_etag');
    await partners.request('','PATCH',{
      [`byPartner/freeDaysCodes/${op.partnerUid}/${op.code}/used`]:count(code.used),
      [`byPartner/campaigns/${op.partnerUid}/${op.campaignId}/used`]:count(campaign.used)
    });
    await markClaim(op);
    await totals(`reports/partners/${op.partnerUid}/totals`,op,rewardCents);
    await totals('reports/global/totals',op,rewardCents);
    return setOperation(op,'complete',{expiresAt:grant.expiresAt,activatedAt:at});
  }
  async function redeem(uid,rawCode){
    const code=String(rawCode||'').trim().toUpperCase();
    if(!uidPattern.test(uid)||!codePattern.test(code))throw fail('Código inválido.',400);
    const {main,partners}=stores(),id=operationId(uid,code);
    let op=await read(partners,`freeDaysOperations/${id}`);
    if(op){
      if(op.uid!==uid||op.code!==code||!['reserved','applied','complete'].includes(op.state))
        throw fail('Operação de resgate indisponível.');
      if(op.state==='complete')return publicResult(op,true);
    }else{
      op=await createOperation(await validate(uid,code));
    }
    const account=await read(main,`users/${uid}`);
    const prior=account?.appliedPaymentOrders?.[id];
    if(!prior){
      // Uma reserva antiga não pode ativar benefício após expiração ou suspensão.
      const [item,campaign,partner]=await Promise.all([
        read(partners,`freeDaysCodes/${op.code}`),
        read(partners,`campaigns/${op.campaignId}`),
        read(partners,`partners/${op.partnerUid}`)]);
      if(!item||item.kind!=='freeDays'||item.status!=='active'||item.active!==true||
        Number(item.freeDays)!==op.days||!validWindow(item)||
        !campaign||campaign.status!=='active'||!validWindow(campaign)||
        campaign.partnerUid!==op.partnerUid||
        campaign.allowedPlans&&!campaign.allowedPlans.includes('vip')||
        partner?.status!=='approved')
        throw fail('Código ou campanha não está mais disponível.');
      // Reservas com ID estável permitem retomar esta etapa sem duplicar dias.
      await claim(op);
      await reserveResource(`campaigns/${op.campaignId}`,op);
      await reserveResource(`freeDaysCodes/${op.code}`,op);
    }
    const grant=await applyMain(op);
    op=await setOperation(op,'applied',{expiresAt:grant.expiresAt,activatedAt:grant.activatedAt});
    op=await finish(op,grant);
    return publicResult(op,grant.duplicate);
  }
  async function recover(operationIdValue){
    if(!idPattern.test(operationIdValue||''))throw fail('Operação inválida.',400);
    const {main,partners}=stores(),op=await read(partners,`freeDaysOperations/${operationIdValue}`);
    if(!op||!uidPattern.test(op.uid)||!codePattern.test(op.code)||op.id!==operationIdValue)
      throw fail('Operação não encontrada.',404);
    if(op.state==='complete')return publicResult(op,true);
    const account=await read(main,`users/${op.uid}`),grant=account?.appliedPaymentOrders?.[op.id];
    if(!grant||grant.kind!=='freeDays'){
      try{return await redeem(op.uid,op.code);}
      catch(error){return {operationId:op.id,status:op.state,needsReview:true,
        message:'Benefício ainda não consta na conta principal. Revise a reserva e a validade da campanha.',
        reason:error.statusCode?error.message:'Falha interna.'};}
    }
    const completed=await finish(op,grant);
    return publicResult(completed,true);
  }
  return {redeem,recover};
}

module.exports={createService};
