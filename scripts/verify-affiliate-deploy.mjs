import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const required = [
  'api/affiliates.mjs',
  'api/stream.mjs',
  'api/plans.js',
  'api/pix-order.js',
  'api/mercado-pago-webhook.js',
  'api/pix-status.js',
  'api/pix-orders.js',
  'server.js',
  'lib/affiliate-service.js',
  'lib/affiliate-store.js',
  'lib/firebase-auth.js',
  'lib/account-plan.js',
  'lib/plan-pricing.js',
  'lib/pix-orders.js',
  'lib/firestore-payment-orders.js',
  'lib/pix-status.js',
  'lib/pix-entitlements.js',
  'lib/plan-duration.js',
  'x-bunny-shared/finance-ledger.js',
  'x-bunny-shared/firebase-rtdb-store.js',
  'x-bunny-shared/firebase-projects.js',
  'x-bunny-shared/firebase-auth.js',
  'x-bunny-shared/partner-vip.js',
  'x-bunny-shared/payout-verifier.js',
  'x-bunny-shared/partners-service.js',
  'API ANIMES E CHAT/database.rules.json',
  'public/admin.html',
  'public/partners.html',
  'public/affiliates-admin.html',
  'public/affiliate.html',
  'public/simulator-admin.html'
];
const missing = required.filter(file => !fs.statSync(path.join(root, file), {throwIfNoEntry: false})?.isFile());
if (missing.length) throw new Error('Deploy incompleto. Arquivos ausentes: ' + missing.join(', '));
const adminHtml = fs.readFileSync(path.join(root, 'public/admin.html'), 'utf8');
const playerHtml = fs.readFileSync(path.join(root, 'public/player-animes.html'), 'utf8');
if (!adminHtml.includes('Iframe original obrigatório') ||
    !playerHtml.includes('originalScraperIframe') ||
    !playerHtml.includes('exibirPlayerOriginal(playerData)')) {
  throw new Error('Deploy incompleto. O modo de player original não está nas páginas publicadas.');
}
if (config.framework !== null || config.outputDirectory !== 'public' ||
    !config.functions?.['api/affiliates.mjs'] || !config.functions?.['api/stream.mjs'] ||
    !config.functions?.['api/pix-order.js'] ||
    !config.functions?.['api/mercado-pago-webhook.js'] || !config.functions?.['api/pix-status.js'] || !config.functions?.['api/pix-orders.js'] ||
    !config.rewrites?.some(route => route.source === '/api/affiliates/:action' && route.destination === '/api/affiliates?action=:action') ||
    !config.rewrites?.some(route => route.source === '/stream' && route.destination === '/api/stream')) {
  throw new Error('Configuração Vercel incompatível com a API de afiliados e os arquivos estáticos.');
}
console.log('Deploy verificado: funções de afiliados e streaming, dependências e arquivos públicos presentes.');
