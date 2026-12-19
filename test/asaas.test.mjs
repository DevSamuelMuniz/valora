import test from 'node:test';import assert from 'node:assert';
import {createCharge,whatsappUrl,asaasConfig} from '../api/_asaas.js';
test('pix charge sandbox mock',async()=>{
 const calls=[];const fetchFn=async(url,o)=>{calls.push(url);return{ok:true,json:async()=>url.endsWith('/customers')?{id:'cus_1'}:url.includes('pixQrCode')?{payload:'pixcode',encodedImage:'abc'}:{id:'pay_1',status:'PENDING',invoiceUrl:'https://asaas/i'}}};
 const r=await createCharge({order:{id:'o1',subtotal:1000,shipping:2500},customer:{name:'Ana',email:'a@a.com',phone:'81999999999'},method:'pix',fetchFn,env:{ASAAS_API_KEY:'k',ASAAS_ENV:'sandbox'}});
 assert.equal(r.pix.payload,'pixcode');assert.equal(r.total,35);assert.ok(calls[0].includes('api-sandbox'));
});
test('whatsapp url',()=>{assert.ok(whatsappUrl('5581999999999',{id:'o1',total:3500,items:[{quantity:1,name:'Batom'}]}).startsWith('https://wa.me/'))});
test('sem chave nao cobra e erro é amigável',async()=>{
  await assert.rejects(
    ()=>createCharge({order:{id:'o',subtotal:1},customer:{name:'Ana',email:'a@a.com',phone:'81999999999'},method:'pix',env:{}}),
    (e)=>e.status===503&&e.code==='payment_not_configured'&&/WhatsApp/.test(e.message));
});
test('whatsapp url leva cliente e endereço de entrega',()=>{
  const url=whatsappUrl('5581999999999',{id:'o1',total:4990,items:[{quantity:1,name:'Batom'}],
    customer:{name:'Ana Souza'},address:{street:'Rua das Flores',number:'123',complement:'Apto 4',neighborhood:'Centro',city:'Olinda',state:'PE',cep:'53030010'}});
  const text=decodeURIComponent(url.split('text=')[1]);
  assert.match(text,/Ana Souza/);assert.match(text,/Rua das Flores, 123/);assert.match(text,/Olinda\/PE/);
});
