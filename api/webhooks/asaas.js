import { json, body, errorJson, ApiError, store } from '../_utils.js';
import { asaasConfig, PAID_EVENTS } from '../_asaas.js';
import { siteUrl } from '../_supabase.js';
import { notifyOrderProgress } from '../_whatsapp.js';
export async function fetch(request){
 try{
  const token=asaasConfig().webhookToken;
  if(!token||request.headers.get('asaas-access-token')!==token) throw new ApiError(401,'Webhook não autorizado.');
  const data=await body(request);
  const payment=data.payment||data.checkout||{};
  const orderId=payment.externalReference;
  if(PAID_EVENTS.has(data.event)&&orderId){
    const paid=await store.markCheckoutPaid(orderId,{payment_provider:'asaas',payment_id:payment.id||null,payment_status:payment.status||data.event});
    if(paid) await notifyOrderProgress(paid,siteUrl(request));
  }
  return json({ok:true});
 }catch(e){return errorJson(e)}
}
