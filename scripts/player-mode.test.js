'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../public/player-animes.html'), 'utf8');
function extract(start, end) {
    const from = html.indexOf(start);
    const to = html.indexOf(end, from);
    assert.ok(from >= 0 && to > from);
    return html.slice(from, to);
}

test('modo original usa o iframe publicado pelo scraper antes do provedor resolvido', () => {
    const context = vm.createContext({ URL });
    vm.runInContext(extract('    function originalScraperIframe(data){', '    function castIframeFromData(data){'), context);
    const original = 'https://serv01.meusdoramas.club/#/video/119495/1/3/';
    assert.equal(context.originalScraperIframe({serviceIframe:original,iframe:'https://www.blogger.com/video.g?token=x'}),original);
    assert.equal(context.originalScraperIframe({iframe:original}),original);
    assert.equal(context.originalScraperIframe({iframe:'https://cdn.example/episode.mp4'}),'');
    assert.equal(context.originalScraperIframe({iframe:'javascript:alert(1)'}),'');
    assert.match(html,/id="original-player-link"/);
    assert.match(html,/originalLink\.href=originalIframe/);
});

test('somente uma ativação explícita permite o player personalizado', async () => {
    const pathRead=[];
    let stored='original';
    const firebase={apps:[{}],database(){return {ref(path){pathRead.push(path);return {once(){return Promise.resolve({val(){return stored;}});}};}};}};
    const context=vm.createContext({
        Promise,
        window:{DK_FIREBASE_CONFIG:{},firebase,setTimeout,clearTimeout},
        firebase
    });
    vm.runInContext(extract('    function customPlayerEnabledForEpisode(){', '    var allEpisodes = [];'),context);
    assert.equal(await context.customPlayerEnabledForEpisode(),false);
    stored='custom';
    assert.equal(await context.customPlayerEnabledForEpisode(),true);
    stored=true;
    assert.equal(await context.customPlayerEnabledForEpisode(),false);
    assert.deepEqual(pathRead,[
        'dk_broadcast/config/playerMode',
        'dk_broadcast/config/playerMode',
        'dk_broadcast/config/playerMode'
    ]);
});

test('modo original não resolve MP4/HLS e entrega o iframe ao player', async () => {
    const calls=[];
    const original='https://serv01.meusdoramas.club/#/video/119495/1/3/';
    const data={iframe:original,sources:[],previousEpisode:null,nextEpisode:null};
    const context=vm.createContext({
        epLink:'https://meusanimes.blog/e/teste/',animeSlug:'teste',allEpisodes:[],retryCount:0,
        Date,Math,Promise,console,
        window:{setTimeout(){return 1;}},
        customPlayerEnabledForEpisode(){return Promise.resolve(false);},
        AF:{player(){calls.push('player');return Promise.resolve(data);},resolvePlayerMedia(){calls.push('media');}},
        revelarTelaPlayer(){},carregarDetalhesEmSegundoPlano(){return Promise.resolve();},
        exibirPlayer(value,originalMode){calls.push(['exibir',value,originalMode]);},
        aplicarNavegacao(){},mostrarErro(){throw new Error('não deve mostrar erro');}
    });
    vm.runInContext(extract('    async function carregarPlayer() {', '    function networkProfile(){'),context);
    await context.carregarPlayer();
    assert.equal(calls.filter(value=>value==='player').length,1);
    assert.equal(calls.includes('media'),false);
    assert.equal(calls[1][0],'exibir');
    assert.equal(calls[1][1].iframe,original);
    assert.equal(calls[1][2],true);
});

test('admin grava a escolha global na configuração protegida', () => {
    const admin=fs.readFileSync(path.join(__dirname,'../public/admin.html'),'utf8');
    const rules=JSON.parse(fs.readFileSync(path.join(__dirname,'../API ANIMES E CHAT/database.rules.json'),'utf8'));
    assert.match(admin,/id="customPlayerEnabled"/);
    assert.match(admin,/db\.ref\('dk_broadcast\/config'\)\.update\(\{playerMode:enabled\?'custom':'original',customPlayerEnabled:enabled\}\)/);
    assert.equal(rules.rules.dk_broadcast.config['.read'],true);
    assert.match(rules.rules.dk_broadcast.config['.write'],/root\.child\('admins'\)/);
});
