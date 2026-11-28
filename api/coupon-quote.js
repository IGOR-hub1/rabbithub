'use strict';

const {verifyFirebaseRequest}=require('../lib/firebase-auth');
const {readBody}=require('../lib/http-body');
const {createService}=require('../lib/partners-coupons');
const {createLimiter}=require('../lib/pix-rate-limit');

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
    const supplied=request.body;
    const raw=supplied===undefined?await readBody(request,512):Buffer.isBuffer(supplied)?supplied.toString('utf8'):
      typeof supplied==='string'?supplied:JSON.stringify(supplied);
    if(Buffer.byteLength(raw||'')>512)throw Object.assign(new Error('Solicitação muito grande.'),{statusCode:413});
    let body;try{body=JSON.parse(raw||'{}');}catch{throw Object.assign(new Error('JSON inválido.'),{statusCode:400});}
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==2||
      typeof body.planId!=='string'||typeof body.couponCode!=='string')
      throw Object.assign(new Error('Envie somente planId e couponCode.'),{statusCode:400});
    await createLimiter().consume('lookup',identity.sub,request);
    const quote=await createService().quote(identity.sub,body.planId,body.couponCode);
    response.statusCode=200;
    response.end(JSON.stringify({ok:true,quote:{planId:quote.planId,couponCode:quote.code,
      originalAmountCents:quote.originalAmountCents,discountCents:quote.discountCents,
      amountCents:quote.amountCents,currency:quote.currency}}));
  }catch(error){
    response.statusCode=Number(error.statusCode)||500;
    response.end(JSON.stringify({ok:false,error:error.statusCode?error.message:'Falha interna.'}));
  }
};
