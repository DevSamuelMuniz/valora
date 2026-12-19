import { json, body, session, mutation, requireAccount, owned, checkoutView, errorJson, ApiError, store, routeParam } from '../../_utils.js';
import { withCookies } from '../../_supabase.js';
import { createCharge, whatsappUrl, asaasConfig } from '../../_asaas.js';
export async function fetch(request,{params={}}={}){
 try{
  mutation(request,session(request));
  const user=await requireAccount(request);
  const row=await owned(routeParam(request,params,'id','checkouts'),user.id);
  const data=await body(request);
  if(!row.shipping_id) throw new ApiError(422,'Selecione uma opção de entrega.');
  const order=checkoutView(row);
  if(data.method==='whatsapp'){
    const url=whatsappUrl(asaasConfig().whatsapp,order);
    if(!url) throw new ApiError(503,'WhatsApp da loja ainda não configurado.');
    return json({method:'whatsapp',url,order},200,withCookies({},user.cookies));
  }
  if(!['pix','card'].includes(data.method)) throw new ApiError(422,'Escolha Pix, cartão ou WhatsApp.');
  const c=data.customer||{};
  if(!c.name||c.name.length<3||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email||'')||(c.phone||'').replace(/\D/g,'').length<10)
    throw new ApiError(422,'Confira nome, e-mail e celular para pagar.');
  const charge=await createCharge({order,customer:c,method:data.method});
  try{await store.updateCheckout(user.id,row.id,{payment_provider:'asaas',payment_id:charge.paymentId,payment_method:data.method,payment_status:charge.status});}catch{}
  return json({method:data.method,...charge,order},201,withCookies({},user.cookies));
 }catch(e){return errorJson(e)}
}
