(function(){
  'use strict';
  var STORAGE_KEY='rh_tv_mode';
  var detected=/Smart.?TV|Tizen|WebOS|Web0S|VIZIO|VIZZION|HbbTV|NetCast|Android TV|Google TV|AFT[A-Z0-9]+|BRAVIA/i.test(navigator.userAgent||'');
  var saved=null;
  try{saved=localStorage.getItem(STORAGE_KEY);}catch(error){}
  var query=location.search.match(/[?&]tv=(1|0)(?:&|$)/);
  var enabled=saved==='1'?true:saved==='0'?false:query?query[1]==='1':detected;

  function apply(value){
    enabled=!!value;
    // Avisa os controles antes de ocultar elementos focados ao desligar o modo.
    document.dispatchEvent(new CustomEvent('rh:tv-modechange',{detail:{enabled:enabled}}));
    document.documentElement.classList.toggle('rh-tv-mode',enabled);
  }
  function setEnabled(value){
    var next=!!value;
    try{localStorage.setItem(STORAGE_KEY,next?'1':'0');}catch(error){}
    apply(next);
  }
  var mode={
    isEnabled:function(){return enabled;},
    isDetected:function(){return detected;},
    setEnabled:setEnabled
  };
  window.XBunnyTVMode=mode;
  // Compatibilidade com o controlador do player criado antes da preferencia.
  window.XBunnyPlayerTV=mode;
  apply(enabled);
  window.addEventListener('storage',function(event){
    if(event.key!==STORAGE_KEY)return;
    if(event.newValue==='1'||event.newValue==='0')apply(event.newValue==='1');
    else apply(query?query[1]==='1':detected);
  });
})();
