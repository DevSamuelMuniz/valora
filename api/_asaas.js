import { ApiError } from './_utils.js';
export function asaasConfig(env=process.env){
  const key=env.ASAAS_API_KEY||'';
  const sandbox=String(env.ASAAS_ENV||'sandbox').toLowerCase()!=='production';
  return {key,sandbox,base:sandbox?'https://api-sandbox.asaas.com/v3':'https://api.asaas.com/v3',
    webhookToken:env.ASAAS_WEBHOOK_TOKEN||'',whatsapp:(env.VALORA_WHATSAPP||'5585999572599').replace(/\D/g,'')};
}
export async function asaas(path,{method='GET',data,fetchFn=fetch,env}={}){
  const c=asaasConfig(env);
  if(!c.key) throw new ApiError(503,'O pagamento online ainda não está disponível. Finalize pelo WhatsApp ou tente novamente em instantes.','payment_not_configured');
  const r=await fetchFn(c.base+path,{method,headers:{'Content-Type':'application/json','User-Agent':'ValoraBeauty/1.0',access_token:c.key},
    body:data?JSON.stringify(data):undefined});
  const j=await r.json().catch(()=>({}));
  if(!r.ok){const d=j.errors?.[0]?.description;throw new ApiError(502,d?`Asaas: ${d}`:'O Asaas não aceitou a cobrança agora. Tente novamente.','asaas_rejected')}
  return j;
}
export function dueDate(days=1){const d=new Date(Date.now()+days*864e5);return d.toISOString().slice(0,10)}
export async function createCharge({order,customer,method,fetchFn,env}){
  const cust=await asaas('/customers',{method:'POST',fetchFn,env,data:{
    name:customer.name,email:customer.email,mobilePhone:customer.phone.replace(/\D/g,''),
    cpfCnpj:customer.cpfCnpj?.replace(/\D/g,'')||undefined,externalReference:order.id}});
  const total=(order.subtotal+(order.shipping||0))/100;
  const pay=await asaas('/payments',{method:'POST',fetchFn,env,data:{
    customer:cust.id,billingType:method==='pix'?'PIX':'UNDEFINED',value:total,dueDate:dueDate(method==='pix'?1:3),
    description:`Pedido Valora ${order.id}`,externalReference:order.id}});
  let pix=null;
  if(method==='pix'){const q=await asaas(`/payments/${pay.id}/pixQrCode`,{fetchFn,env});
    pix={payload:q.payload,encodedImage:q.encodedImage,expirationDate:q.expirationDate};}
  return {paymentId:pay.id,customerId:cust.id,status:pay.status,invoiceUrl:pay.invoiceUrl,pix,total};
}
export const PAID_EVENTS=new Set(['PAYMENT_CONFIRMED','PAYMENT_RECEIVED','CHECKOUT_PAID']);
export function whatsappUrl(number,order){
  if(!number) return null;
  const items=(order.items||[]).map(i=>`${i.quantity}x ${i.name}`).join(', ');
  const total=((order.total??order.subtotal+(order.shipping||0))/100).toFixed(2).replace('.',',');
  const c=order.customer||{},a=order.address||{};
  const delivery=a.street?` Entrega: ${a.street}, ${a.number}${a.complement?' · '+a.complement:''} - ${a.neighborhood}, ${a.city}/${a.state}, CEP ${a.cep}.`:'';
  const who=c.name?` Sou ${c.name}.`:'';
  const text=`Oi! Quero finalizar meu pedido na Valora: ${items}. Total R$ ${total}. Pedido ${order.id}.${who}${delivery}`;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}
