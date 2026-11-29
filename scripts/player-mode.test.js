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

test('modo original usa o provedor final e rejeita o iframe intermediário bloqueado', () => {
    const context = vm.createContext({ URL });
    vm.runInContext(extract('    function originalScraperIframe(data){', '    function castIframeFromData(data){'), context);
    const intermediate = 'https://serv01.meusdoramas.club/#/video/119495/1/3/';
    const original = 'https://www.blogger.com/video.g?token=x';
    assert.equal(context.originalScraperIframe({serviceIframe:intermediate,iframe:original,provider:original}),original);
    assert.equal(context.originalScraperIframe({iframe:intermediate}),'');
    assert.equal(context.originalScraperIframe({iframe:original}),original);
    assert.equal(context.originalScraperIframe({iframe:'https://cdn.example/episode.mp4'}),'');
    assert.equal(context.originalScraperIframe({iframe:'javascript:alert(1)'}),'');
    assert.match(html,/id="original-player-link"/);
    assert.match(html,/originalLink\.href=originalUrl/);
});

test('pausa temporária ignora até configuração remota que pede o player próprio', async () => {
    const context=vm.createContext({Promise});
    vm.runInContext(extract('    function customPlayerEnabledForEpisode(){', '    var allEpisodes = [];'),context);
    assert.equal(await context.customPlayerEnabledForEpisode(),false);
    assert.doesNotMatch(html.slice(html.indexOf('    async function carregarPlayer() {'),html.indexOf('    function networkProfile(){')),/customPlayerEnabledForEpisode|resolvePlayerMedia|resolveProvider:\s*false/);
});

test('modo original consulta o provedor final uma vez e não resolve MP4/HLS', async () => {
    const calls=[];
    const original='https://www.blogger.com/video.g?token=x';
    const data={iframe:original,provider:original,sources:[],previousEpisode:null,nextEpisode:null};
    const context=vm.createContext({
        epLink:'https://meusanimes.blog/e/teste/',animeSlug:'teste',allEpisodes:[],retryCount:0,
        Date,Math,Promise,console,
        window:{setTimeout(){return 1;}},
        AF:{player(link,options){calls.push(['player',link,options]);return Promise.resolve(data);},resolvePlayerMedia(){calls.push('media');}},
        revelarTelaPlayer(){},carregarDetalhesEmSegundoPlano(){return Promise.resolve();},
        exibirPlayerOriginal(value){calls.push(['original',value]);return true;},
        originalEpisodeUrl(){return '';},
        aplicarNavegacao(){},mostrarErro(){throw new Error('não deve mostrar erro');}
    });
    vm.runInContext(extract('    async function carregarPlayer() {', '    function networkProfile(){'),context);
    await context.carregarPlayer();
    assert.equal(calls.filter(value=>Array.isArray(value)&&value[0]==='player').length,1);
    assert.equal(calls.includes('media'),false);
    assert.equal(calls[0][2].resolveProvider,true);
    assert.equal(calls[0][2].direct,false);
    assert.equal(calls[1][0],'original');
    assert.equal(calls[1][1].iframe,original);
});

test('iframe original monta imediatamente uma única URL sem esperar histórico', () => {
    const original='https://www.blogger.com/video.g?token=x';
    const wrapper={textContent:'player antigo',children:[],appendChild(node){this.children.push(node);}};
    const link={hidden:true,href:''};
    const summary={textContent:''};
    let assignments=0;
    const document={
        getElementById(id){return {'video-wrapper':wrapper,'original-player-link':link,'quality-summary':summary}[id]||null;},
        createElement(name){
            assert.equal(name,'iframe');
            const frame={setAttribute(key,value){this[key]=value;}};
            Object.defineProperty(frame,'src',{set(value){assignments++;this.source=value;}});
            return frame;
        }
    };
    const context=vm.createContext({
        URL,document,window:{},epLink:'https://meusanimes.blog/e/teste/',animeSlug:'a/teste',
        castSourceUrl:'',castIframeUrl:'',
        originalScraperIframe(){return original;},castIframeFromData(){return original;},
        updateCastContext(){},atualizarIdentificacaoEpisodio(){},
        mostrarErro(){throw new Error('não deve mostrar erro');}
    });
    vm.runInContext(extract('    function originalEpisodeUrl(data){', '    async function carregarPlayer() {'),context);
    assert.equal(context.exibirPlayerOriginal({iframe:original}),true);
    assert.equal(wrapper.textContent,'');
    assert.equal(wrapper.children.length,1);
    assert.equal(wrapper.children[0].source,original);
    assert.equal(wrapper.children[0]['data-player-mode'],'original');
    assert.equal(assignments,1);
    assert.equal(link.href,original);
    assert.equal(link.hidden,false);
    assert.equal(summary.textContent,'Player original do scraper');
});

test('provedor final ausente mostra a página original sem montar o iframe bloqueado', () => {
    let rendered=null;
    const context=vm.createContext({
        URL,epLink:'https://meusanimes.blog/e/fool-night-episodio-1/',
        originalScraperIframe(){return '';},
        mostrarErro(...args){rendered=args;}
    });
    vm.runInContext(extract('    function originalEpisodeUrl(data){', '    async function carregarPlayer() {'),context);
    assert.equal(context.exibirPlayerOriginal({iframe:'https://serv01.meusdoramas.club/#/video/326247/1/1/'}),false);
    assert.equal(rendered[0],'Player original indisponível');
    assert.equal(rendered[2],'https://meusanimes.blog/e/fool-night-episodio-1/');
});

test('admin mantém o player próprio em pausa e não oferece gravação para reativá-lo', () => {
    const admin=fs.readFileSync(path.join(__dirname,'../public/admin.html'),'utf8');
    assert.match(admin,/id="customPlayerEnabled"/);
    assert.match(admin,/Iframe original obrigatório/);
    assert.ok(admin.includes("$('customPlayerEnabled').disabled = true"));
    assert.ok(admin.includes("$('savePlayerMode').disabled = true"));
    assert.doesNotMatch(admin,/db\.ref\('dk_broadcast\/config'\)\.update\(\{playerMode:/);
});
