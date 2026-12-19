import { json, body, errorJson, ApiError, store } from '../_utils.js';
import { asaasConfig, PAID_EVENTS } from '../_asaas.js';
export async function fetch(request){
 try{
  const token=asaasConfig().webhookToken;
  if(!token||request.headers.get('asaas-access-token')!==token) throw new ApiError(401,'Webhook não autorizado.');
  const data=await body(request);
  const payment=data.payment||data.checkout||{};
  const orderId=payment.externalReference;
  if(PAID_EVENTS.has(data.event)&&orderId){
    await store.markCheckoutPaid(orderId,{payment_provider:'asaas',payment_id:payment.id||null,payment_status:payment.status||data.event});
  }
  return json({ok:true});
 }catch(e){return errorJson(e)}
}
