'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const test=require('node:test');

const source=fs.readFileSync(path.join(__dirname,'../public/tv-mode.js'),'utf8');
function boot(userAgent,stored,search=''){
  const values=new Map(stored==null?[]:[['rh_tv_mode',stored]]);
  const classes=new Set();
  const events=[];
  const listeners={};
  const window={
    addEventListener(type,callback){listeners[type]=callback;}
  };
  const document={
    documentElement:{classList:{toggle(name,on){if(on)classes.add(name);else classes.delete(name);}}},
    dispatchEvent(event){events.push({type:event.type,detail:event.detail,classOn:classes.has('rh-tv-mode')});}
  };
  const context={
    window,document,navigator:{userAgent},location:{search},
    localStorage:{
      getItem(key){return values.has(key)?values.get(key):null;},
      setItem(key,value){values.set(key,value);}
    },
    CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}}
  };
  vm.runInNewContext(source,context,{filename:'tv-mode.js'});
  return {mode:window.XBunnyTVMode,alias:window.XBunnyPlayerTV,classes,values,events,listeners};
}

test('Modo TV inicia ligado em navegador identificado como Smart TV',()=>{
  const app=boot('Mozilla/5.0 VIZZION SmartTV Open Browser');
  assert.equal(app.mode.isEnabled(),true);
  assert.equal(app.classes.has('rh-tv-mode'),true);
  assert.equal(app.values.has('rh_tv_mode'),false,'deteccao automatica nao grava escolha manual');
});
test('PC e Android comum também iniciam com Modo TV ligado',()=>{
  for(const agent of ['Mozilla/5.0 Windows Chrome','Mozilla/5.0 Android 14 Chrome WebView']){
    const app=boot(agent);
    assert.equal(app.mode.isEnabled(),true,agent);
    assert.equal(app.classes.has('rh-tv-mode'),true,agent);
  }
});
test('escolha salva prevalece sobre deteccao e URL temporaria',()=>{
  assert.equal(boot('VIZZION SmartTV','0','?tv=1').mode.isEnabled(),false);
  assert.equal(boot('Windows Chrome','1','?tv=0').mode.isEnabled(),true);
  assert.equal(boot('Windows Chrome',null,'?tv=1').mode.isEnabled(),true);
});
test('toggle altera a classe imediatamente e salva somente no dispositivo',()=>{
  const app=boot('Windows Chrome');
  assert.equal(app.alias,app.mode);
  app.mode.setEnabled(true);
  assert.equal(app.mode.isEnabled(),true);
  assert.equal(app.classes.has('rh-tv-mode'),true);
  assert.equal(app.values.get('rh_tv_mode'),'1');
  assert.equal(app.events.at(-1).type,'rh:tv-modechange');
  app.mode.setEnabled(false);
  assert.equal(app.events.at(-1).classOn,true,'controles recebem o aviso antes de perder visibilidade');
  assert.equal(app.classes.has('rh-tv-mode'),false);
  assert.equal(app.values.get('rh_tv_mode'),'0');
  assert.deepEqual([...app.values.keys()],['rh_tv_mode']);
});
test('alteracao em outra aba atualiza o modo sem recarregar',()=>{
  const app=boot('Windows Chrome');
  app.listeners.storage({key:'rh_tv_mode',newValue:'1'});
  assert.equal(app.mode.isEnabled(),true);
  app.listeners.storage({key:'rh_tv_mode',newValue:'0'});
  assert.equal(app.mode.isEnabled(),false);
  app.listeners.storage({key:'rh_tv_mode',newValue:null});
  assert.equal(app.mode.isEnabled(),true);
});
