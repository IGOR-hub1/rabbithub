'use strict';

const {createStore}=require('../x-bunny-shared/firebase-rtdb-store');

function createPartnersStore(options={}){
  const id=String(options.projectId||process.env.PARTNERS_FIREBASE_PROJECT_ID||'').trim();
  const url=options.databaseURL||process.env.PARTNERS_FIREBASE_DATABASE_URL;
  const mainId=String(process.env.FIREBASE_PROJECT_ID||'animes-64408').trim();
  if(!id||!url||id===mainId)
    throw Object.assign(new Error('Firebase Partners não configurado no servidor.'),{statusCode:503});
  let account=options.account;
  if(!account){
    try{account=JSON.parse(process.env.PARTNERS_FIREBASE_SERVICE_ACCOUNT_JSON||'null');}
    catch{throw Object.assign(new Error('Credencial Firebase Partners inválida.'),{statusCode:503});}
  }
  return createStore({projectId:id,databaseURL:url,account,fetch:options.fetch});
}

module.exports={createPartnersStore};
