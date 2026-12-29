let sessionPromise;
export function resetSession(){sessionPromise=null}
export async function getSession(){
  if(!sessionPromise){
    sessionPromise=fetch('/api/session',{credentials:'same-origin',cache:'no-store'})
      .then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);return d})
      .catch(e=>{sessionPromise=null;throw e});
  }
  return sessionPromise;
}
async function request(path,{method='GET',data,file}={}){
  const headers={};
  if(method!=='GET'){
    headers['Content-Type']=file?.type || 'application/json';
    headers['X-CSRF-Token']=(await getSession()).csrf;
  }
  const r=await fetch(path,{method,headers,body:file ?? (data?JSON.stringify(data):undefined),credentials:'same-origin',cache:'no-store'});
  let result={};
  try{result=await r.json()}catch{result={}}
  if(!r.ok){
    const e=Error(result.error||'Não foi possível continuar.');
    e.status=r.status;
    e.code=result.code;
    throw e;
  }
  return result;
}
export async function api(path,options={}){
  try{
    return await request(path,options);
  }catch(e){
    if(e.status===401||e.status===403)resetSession();
    // Access token vencido: /api/me renova a sessão pelo refresh token
    // (cookie HttpOnly) e tentamos a operação uma única vez.
    if(e.status===401&&!path.startsWith('/api/auth/')&&path!=='/api/me'){
      try{
        const me=await request('/api/me');
        if(me.authenticated)return await request(path,options);
      }catch{}
    }
    throw e;
  }
}
