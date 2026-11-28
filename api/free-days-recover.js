'use strict';

const crypto=require('node:crypto');
const {verifyFirebaseRequest}=require('../lib/firebase-auth');
const {readBody}=require('../lib/http-body');
const {createStore:createMainStore}=require('../lib/affiliate-store');
const {createPartnersStore}=require('../lib/partners-rtdb');
const {createService}=require('../lib/free-days-redemption');

module.exports=async function handler(request,response){
  response.setHeader('Cache-Control','no-store');
  response.setHeader('Content-Type','application/json; charset=utf-8');
  response.setHeader('X-Content-Type-Options','nosniff');
  if(request.method!=='POST'){
    response.setHeader('Allow','POST');response.statusCode=405;
    return response.end(JSON.stringify({ok:false,error:'Método não permitido.'}));
  }
  try{
    const identity=await verifyFirebaseRequest(request);
    const main=createMainStore(),partners=createPartnersStore();
    const [mainAdmin,controlAdmin]=await Promise.all([
      main.request('admins/'+identity.sub),partners.request('controlAdmins/'+identity.sub)]);
    if(mainAdmin.value!==true||controlAdmin.value!==true)
      throw Object.assign(new Error('Admin Supremo obrigatório.'),{statusCode:403});
    if(process.env.CONTROL_REQUIRE_MFA==='true'&&!identity.firebase?.sign_in_second_factor)
      throw Object.assign(new Error('Autenticação multifator obrigatória.'),{statusCode:403});
    const supplied=request.body;
    const raw=supplied===undefined?await readBody(request,256):Buffer.isBuffer(supplied)?supplied.toString('utf8'):
      typeof supplied==='string'?supplied:JSON.stringify(supplied);
    if(Buffer.byteLength(raw||'')>256)throw Object.assign(new Error('Solicitação muito grande.'),{statusCode:413});
    let body;try{body=JSON.parse(raw||'{}');}catch{throw Object.assign(new Error('JSON inválido.'),{statusCode:400});}
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||
      typeof body.operationId!=='string'||!/^f_[a-f0-9]{40}$/.test(body.operationId))
      throw Object.assign(new Error('Informe somente operationId.'),{statusCode:400});
    const redemption=await createService({main,partners}).recover(body.operationId);
    const at=Date.now(),id=String(at).padStart(13,'0')+'_'+crypto.randomBytes(12).toString('base64url');
    await partners.request('audit/'+id,'PUT',{id,actorUid:identity.sub,
      action:'freeDays.recover',target:body.operationId,at,before:null,
      after:{status:redemption.status,needsReview:redemption.needsReview===true}},'null_etag');
    response.statusCode=200;response.end(JSON.stringify({ok:true,redemption}));
  }catch(error){
    response.statusCode=Number(error.statusCode)||500;
    response.end(JSON.stringify({ok:false,error:error.statusCode?error.message:'Falha interna.'}));
  }
};
