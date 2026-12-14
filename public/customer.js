import {products,findProduct} from './catalog.js';
import {api} from './network.js';
const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}};
const write=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}};
const remove=key=>{try{localStorage.removeItem(key)}catch{}};
const cleanCart=value=>Object.fromEntries(products.filter(p=>Number.isInteger(value?.[p.id])&&value[p.id]>0).map(p=>[p.id,Math.min(10,value[p.id])]));
const cleanFavorites=value=>Array.isArray(value)?[...new Set(value.filter(id=>findProduct(id)))]:[];
export const customer={user:null,cart:cleanCart(read('valora-cart',{})),favorites:cleanFavorites(read('valora-favorites',[])),error:null,onchange:()=>{},pending:false};
const guestSnapshot=()=>({cart:cleanCart(read('valora-cart',{})),favorites:cleanFavorites(read('valora-favorites',[]))});
function snapshotKey(){return `valora-account-${customer.user.id}`}
function outboxKey(){return `valora-outbox-${customer.user.id}`}
function cache(){if(customer.user)write(snapshotKey(),{cart:customer.cart,favorites:customer.favorites});else{write('valora-cart',customer.cart);write('valora-favorites',customer.favorites)}customer.onchange()}
function fromServer(data){customer.cart=Object.fromEntries(data.cart.map(p=>[p.id,p.quantity]));customer.favorites=data.favorites}
let flushing=null;
export async function flush(){
 if(!customer.user)return;if(flushing)return flushing;
 const owner=customer.user.id;
 flushing=(async()=>{await Promise.resolve();customer.pending=true;customer.onchange();try{
  while(true){const box=read(outboxKey(),{cart:{},favorites:{}});const entry=Object.entries(box.cart||{})[0]||Object.entries(box.favorites||{})[0];if(!entry)break;const [id,value]=entry,kind=Object.hasOwn(box.cart||{},id)?'cart':'favorites';
   await api(`/api/account/${kind}`,{method:'PATCH',data:kind==='cart'?{id,quantity:value}:{id,saved:value}});
   if(customer.user?.id!==owner)return;
   const latest=read(outboxKey(),{cart:{},favorites:{}});if(latest[kind]?.[id]===value)delete latest[kind][id];write(outboxKey(),latest);
  }customer.error=null;
 }catch(e){customer.error=e;throw e}finally{customer.pending=false;customer.onchange();flushing=null}})();return flushing;
}
function enqueue(kind,id,value){const box=read(outboxKey(),{cart:{},favorites:{}});box[kind]??={};box[kind][id]=value;if(!write(outboxKey(),box)){customer.error=Error('Não foi possível salvar a alteração neste navegador.');return}flush().catch(()=>customer.onchange())}
export function saveCart(cart){const next=cleanCart(cart),previous=customer.cart;customer.cart=next;if(customer.user)for(const p of products)if((previous[p.id]||0)!==(next[p.id]||0))enqueue('cart',p.id,next[p.id]||0);cache()}
export function saveFavorite(id,saved){if(!findProduct(id))return;customer.favorites=saved?[...new Set([...customer.favorites,id])]:customer.favorites.filter(x=>x!==id);if(customer.user)enqueue('favorites',id,saved);cache()}
export async function initialize(){
 try{
  const me=await api('/api/me');if(!me.authenticated){customer.user=null;customer.cart=guestSnapshot().cart;customer.favorites=guestSnapshot().favorites;customer.error=null;customer.onchange();return}
  customer.user=me.user;let state=me;
  // A saved import ID makes retries safe. MAX quantity avoids doubling the same browser cart.
  for(let attempt=0;attempt<3;attempt++){
   const guest=guestSnapshot();if(!Object.keys(guest.cart).length&&!guest.favorites.length)break;
   const signature=JSON.stringify(guest),saved=read('valora-guest-import',null),importId=saved?.signature===signature?saved.id:crypto.randomUUID();write('valora-guest-import',{signature,id:importId});
   state=await api('/api/account/sync',{method:'POST',data:{importId,cart:Object.entries(guest.cart).map(([id,quantity])=>({id,quantity})),favorites:guest.favorites}});
   if(JSON.stringify(guestSnapshot())===signature){remove('valora-cart');remove('valora-favorites');remove('valora-guest-import');break}
  }
  fromServer(state);
  const box=read(outboxKey(),{cart:{},favorites:{}});
  for(const [id,q]of Object.entries(box.cart||{})){if(findProduct(id)){if(q)customer.cart[id]=q;else delete customer.cart[id]}}
  for(const [id,saved]of Object.entries(box.favorites||{})){if(findProduct(id))customer.favorites=saved?[...new Set([...customer.favorites,id])]:customer.favorites.filter(x=>x!==id)}
  cache();await flush();
 }catch(e){customer.error=e;customer.onchange()}
}
export function localLogout(){if(customer.user){remove(snapshotKey());}customer.user=null;customer.cart=guestSnapshot().cart;customer.favorites=guestSnapshot().favorites;customer.onchange()}
export const ready=initialize();
