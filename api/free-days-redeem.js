'use strict';

const {verifyFirebaseRequest}=require('../lib/firebase-auth');
const {readBody}=require('../lib/http-body');
const {createLimiter}=require('../lib/pix-rate-limit');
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
    const supplied=request.body;
    const raw=supplied===undefined?await readBody(request,256):Buffer.isBuffer(supplied)?supplied.toString('utf8'):
      typeof supplied==='string'?supplied:JSON.stringify(supplied);
    if(Buffer.byteLength(raw||'')>256)throw Object.assign(new Error('Solicitação muito grande.'),{statusCode:413});
    let body;try{body=JSON.parse(raw||'{}');}catch{throw Object.assign(new Error('JSON inválido.'),{statusCode:400});}
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||
      typeof body.code!=='string'||!/^[A-Za-z0-9]{6,20}$/.test(body.code.trim()))
      throw Object.assign(new Error('Envie somente um código válido.'),{statusCode:400});
    await createLimiter().consume('freeDaysRedeem',identity.sub,request);
    const redemption=await createService().redeem(identity.sub,body.code);
    response.statusCode=200;
    response.end(JSON.stringify({ok:true,redemption}));
  }catch(error){
    response.statusCode=Number(error.statusCode)||500;
    response.end(JSON.stringify({ok:false,error:error.statusCode?error.message:'Falha interna.'}));
  }
};
