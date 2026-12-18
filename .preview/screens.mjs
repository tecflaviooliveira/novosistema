import {chromium} from 'playwright-core';
import fs from 'node:fs';
const b=await chromium.launch({channel:'chrome'});
await Promise.all(['login','index','controle-producao','relatorio-producao','os-recusadas','backups','usuarios','usuarios#cadastros','relatorio-producao#recusadas'].map(async name=>{
const p=await b.newPage({viewport:{width:1366,height:900}});
const users=['admin','user','refused'].map((role,i)=>({role,name:['Ana Silva','Flávio','Maria Souza'][i],id:String(i+1),username:['ana','flavio','maria'][i],total:0,active:true,createdAt:new Date().toISOString()}));
const user=users[name.includes('recusadas')?2:name.startsWith('usuarios')||name==='backups'?0:1];
const orders=['Orçamento','Aprovada','Garantia','Orçamento'].map((status,i)=>({id:String(i+1),os:String(2451+i),modelo:['Epson L3250','HP 416','Canon G3110','Epson L3250'][i],serie:'BR024'+i,status,data:new Date().toISOString().slice(0,10),createdAt:new Date(),situations:['Valor do orçamento']}));p.on('pageerror',e=>console.log(name,e.message));
await p.route('**/*',r=>{
let path=new URL(r.request().url()).pathname;
return path.startsWith('/api/')?r.fulfill({json:{user,users,owner:user,configured:true,records:orders,archivedRecords:[],monthlyReports:[],tecnico:user.name,revision:0,orders,situations:['Valor do orçamento','Outro'],enabled:true,items:[{createdAt:new Date(),accounts:3,records:4,bytes:30000,kind:'daily'}],monthlyBudgets:[]}}):fs.existsSync('public'+path)?r.fulfill({path:'public'+path}):r.abort();
});
const [file,hash]=name.split('#');
await p.goto('http://localhost/'+file+'.html'+(hash?'#'+hash:''));
await p.waitForTimeout(700);
for(const width of [1366,390,320]){
await p.setViewportSize({width,height:900});
await p.waitForTimeout(170);
const extra=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
if(extra)console.log('overflow',name,width,extra);
if(width!==320)await p.screenshot({path:'.preview/'+name.replace('#','-')+(width===390?'-mobile':'')+'.png',fullPage:true});
}
console.log(name,(await p.locator('body').innerText()).replaceAll('\n',' ').slice(100,210))
}));
await b.close()
