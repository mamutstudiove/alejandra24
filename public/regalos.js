(() => {
  const endpoint='/api/regalos';
  const list=document.querySelector('.inv-wishlist');
  const panel=document.getElementById('panel-regalos');
  const cards=[...list.querySelectorAll('[data-gift]')];
  const dialog=document.getElementById('gift-dialog');
  const form=document.getElementById('gift-reserve-form');
  const nameInput=document.getElementById('gift-name');
  const message=document.getElementById('gift-list-status');
  const retry=document.getElementById('gift-retry');
  const modalError=document.getElementById('gift-dialog-error');
  const submit=document.getElementById('gift-submit');
  const storageKey='alejandra24-reservas-v1';
  let tokens={};
  try {tokens=JSON.parse(localStorage.getItem(storageKey)||'{}')||{};}catch{}
  let reserved=new Set(), mine=new Set(), loaded=false, refreshing=false, current='', busy=false;
  let lastCheck=0;
  const save=()=>{try{localStorage.setItem(storageKey,JSON.stringify(tokens));}catch{}};
  const makeToken=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
  function showStatus(text,error=false) {
    message.textContent=text; message.dataset.error=String(error); retry.hidden=!error;
  }
  async function api(action,params={}){
    const request=action?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,...params})}:{method:'GET'};
    const response=await fetch(endpoint,{...request,cache:'no-store',signal:AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined});
    let data;
    try{data=await response.json();}catch{throw new Error('No se pudo consultar la disponibilidad.');}
    if(!response.ok)throw new Error(data.error||'No se pudo completar la reserva.');
    return data;
  }
  for(const card of cards){
    const actions=document.createElement('div');
    actions.className='gift-actions';
    card.append(actions);
  }
  function render(){
    for(const card of cards){
      const id=card.dataset.gift;
      const isReserved=reserved.has(id);
      const isMine=mine.has(id)&&isReserved;
      card.classList.toggle('is-reserved',isReserved);
      card.classList.toggle('is-mine',isMine);
      const actions=card.querySelector('.gift-actions');
      actions.replaceChildren();
      if(isReserved){
        const badge=document.createElement('span');
        badge.className='gift-badge'+(isMine?' mine':'');
        badge.textContent=isMine?'✓ Tu reserva':'✓ Ya reservado';
        actions.append(badge);
        if(isMine){
          const release=document.createElement('button');
          release.type='button';release.className='gift-release';release.textContent='Liberar mi reserva';
          release.disabled=busy||!loaded;
          release.addEventListener('click',()=>releaseGift(id));
          actions.append(release);
        }
      }else{
        const button=document.createElement('button');
        button.type='button';button.className='gift-btn';button.textContent='Yo le regalo esto';
        button.disabled=!loaded||busy;
        button.addEventListener('click',()=>openDialog(card));
        actions.append(button);
      }
    }
  }
  async function refresh({quiet=false}={}){
    if(refreshing||busy) return;
    refreshing=true;
    if(!loaded&&!quiet)showStatus('Consultando disponibilidad…');
    try{
      const data=await api();
      if(!Array.isArray(data.reserved))throw new Error('Respuesta no válida.');
      reserved=new Set(data.reserved);
      // Check token ownership privately. A saved token by itself never proves a reservation.
      const candidates=Object.fromEntries(Object.entries(tokens).filter(([id,t])=>reserved.has(id)&&typeof t==='string'));
      mine=new Set(Object.keys(candidates).length?(await api('mine',{tokens:candidates})).mine:[]);
      loaded=true;lastCheck=Date.now();
      showStatus('La disponibilidad se actualiza automáticamente.');
    }catch{
      loaded=false;
      showStatus('No pudimos comprobar los regalos disponibles. Intenta nuevamente.',true);
    }finally{refreshing=false;render();}
  }
  function openDialog(card){
    if(!loaded||busy||reserved.has(card.dataset.gift))return;
    current=card.dataset.gift;
    document.getElementById('gift-selected').textContent=card.querySelector('strong').textContent;
    modalError.hidden=true;
    nameInput.value=document.getElementById('guest-name')?.value||'';
    dialog.showModal();
    nameInput.focus();
  }
  document.getElementById('gift-close').addEventListener('click',()=>{if(!busy)dialog.close();});
  dialog.addEventListener('click',e=>{if(e.target===dialog&&!busy)dialog.close();});
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(busy||!current)return;
    const id=current;
    const name=nameInput.value.trim();
    modalError.hidden=true;
    if(name.length<2){modalError.textContent='Escribe tu nombre y apellido.';modalError.hidden=false;return;}
    tokens[id]=tokens[id]||makeToken();save();
    busy=true;submit.disabled=true;submit.textContent='Reservando…';render();
    try{
      await api('reserve',{id,token:tokens[id],name});
      reserved.add(id);mine.add(id);
      showStatus('¡Listo! Tu regalo quedó reservado. Gracias por pensar en mí.');
      dialog.close();
    }catch(err){
      modalError.textContent=err.message;modalError.hidden=false;
    }finally{
      busy=false;submit.disabled=false;submit.textContent='Reservar regalo ✦';
      render();
      if(dialog.open)refresh({quiet:true});
      else {lastCheck=Date.now();}
    }
  });
  async function releaseGift(id){
    if(busy||!loaded||!mine.has(id)||!confirm('¿Seguro que quieres liberar este regalo para que otra persona pueda reservarlo?'))return;
    busy=true;render();
    try{
      await api('release',{id,token:tokens[id]});
      reserved.delete(id);mine.delete(id);delete tokens[id];save();
      showStatus('Reserva liberada.');
    }catch(err){showStatus(err.message,true);}
    finally{busy=false;render();lastCheck=Date.now();}
  }
  retry.addEventListener('click',()=>refresh());
  new MutationObserver(()=>{if(!panel.hidden)refresh();}).observe(panel,{attributes:true,attributeFilter:['hidden']});
  window.addEventListener('focus',()=>{if(!panel.hidden)refresh({quiet:true});});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!panel.hidden)refresh({quiet:true});});
  setInterval(()=>{if(!document.hidden&&!panel.hidden&&!dialog.open&&Date.now()-lastCheck>=25000)refresh({quiet:true});},25000);
  render();
  if(!panel.hidden)refresh();
})();
