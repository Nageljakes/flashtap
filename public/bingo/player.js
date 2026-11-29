(() => {
  const $=selector=>document.querySelector(selector);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let labels=[];
  let state,card,joining=false,toastTimer;
  const socket=io('/bingo');
  $('#slip').insertAdjacentHTML('beforebegin','<section id="bonus-panel" class="panel bonus-panel" hidden aria-live="polite"><div class="eyebrow">LUCKY NUMBER BONUS</div><h2 id="bonus-title"></h2><p id="bonus-description" class="small muted"></p><button id="bonus-claim" class="primary" hidden>Claim bonus prize</button><p id="bonus-status" class="small"></p></section>');
  const stored=key=>{try{return localStorage.getItem(key)||'';}catch{return '';}};
  const store=(key,value)=>{try{localStorage.setItem(key,value);}catch{}};
  $('#name').value=stored('flashbingo-name');
  function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,4500);}
  function command(event,data={}){if(!socket.connected)return toast('Reconnecting. Keep this page open.');if(event==='mark'||event==='claim')data={...data,roundId:state.roundId};socket.timeout(5000).emit(event,data,(error,result)=>{if(error||!result?.ok)toast(result?.error||'Could not reach the host. Please try again.');});}
  function join(){
    if(joining||!socket.connected)return;joining=true;
    socket.timeout(5000).emit('join',{name:$('#name').value,token:stored('flashbingo-token')},(error,result)=>{
      joining=false;
      if(error||!result?.ok)return toast(result?.error||'Could not join. Please try again.');
      store('flashbingo-token',result.token);store('flashbingo-name',$('#name').value);
    });
  }
  function render(){
    if(!state)return;
    labels=state.stages.map(stage=>stage.label);
    const brand=state.branding||{};
    document.documentElement.style.setProperty('--accent',brand.themeColor||'#ffd05b');
    $('#venue').textContent=[brand.venueName||state.settings.venue,brand.branch].filter(Boolean).join(' · ')||'YOUR GAME NIGHT';
    $('#tagline').textContent=brand.tagline||'';$('#ticker').hidden=!brand.ticker;$('#ticker span').textContent=brand.ticker||'';
    if(!card)return;
    $('#join-panel').hidden=true;$('#game-panel').hidden=false;
    $('#player-name').textContent=card.name;$('#card-number').textContent=`Slip #${String(card.cardNo).padStart(4,'0')}`;
    $('#set-title').textContent=state.set.name;
    $('#latest-call').textContent=state.latest?[state.latest.call,state.latest.title,state.latest.artist].filter(Boolean).join(' · '):'Waiting for the host';
    $('#latest-number').textContent=state.latest?.id??'◎';
    const stage=state.stages[state.stage-1];
    const prize=brand.prizes?.[stage.prizeKey]||state.settings.prizes[state.stage-1];
    $('#stage-info').textContent=`Stage ${state.stage} of ${labels.length}: ${stage.label}${prize?' · '+prize:''}. ${stage.description}`;
    const themed=/^(music|trivia)/.test(state.set.type||'');
    $('#slip').className=`slip${card.card.kind==='90'?' ninety':''}${themed?' themed':''}`;
    let html=card.card.kind==='75'?['B','I','N','G','O'].map(l=>`<div class="letter">${l}</div>`).join(''):'';
    html+=card.card.grid.flat().map(id=>{
      if(id===null)return '<div class="empty" aria-hidden="true"></div>';
      if(id===0)return '<button type="button" class="free marked" disabled>★<br>FREE</button>';
      const item=card.items.find(i=>i.id===id),marked=card.marks.includes(id),called=state.called.includes(id);
      const corner=stage.id==='four-corners' && card.cornerIds.includes(id);
      return `<button type="button" data-id="${id}" class="${marked?'marked':called?'available':''}${corner?' corner':''}" aria-pressed="${marked}" aria-label="${esc(`${id} ${themed?item?.title||'':''}${corner?', corner target':''}${marked?', marked':called?', called':', not called yet'}`)}"><strong>${id}${marked?' ✓':''}</strong>${themed?`<small>${esc(item?.title)}</small>`:''}</button>`;
    }).join('');
    $('#slip').innerHTML=html;
    $('#recent').innerHTML=state.recent.map(item=>`<span title="${esc(item?.title)}">${esc(item?.id)}</span>`).join('');
    $('#draw-count').textContent=`${state.called.length} called`;
    const claim=card.claim;
    const canClaim=card.canClaim;
    const awarded=state.winners.some(w=>w.cardNo===card.cardNo&&w.stage===state.stage);
    $('#claim').disabled=!socket.connected||!canClaim||state.phase!=='playing'||claim?.status==='pending'||awarded;
    $('#claim-status').textContent=state.phase==='finished'?'Game complete! Wait for the host to start the next game.':claim?.status==='pending'?'Your bingo is with the host. Calling is paused.':claim?.status==='accepted'?`Bingo confirmed! ${labels[claim.stage-1]} awarded.`:claim?.status==='rejected'?'The host declined your claim. Check your slip and ask the host.':canClaim?'You have the pattern. Claim your bingo!':`${card.evaluation.marked} of ${card.evaluation.total} squares marked`;
    if (claim?.claimOrder) $('#claim-status').textContent += ` ${labels[claim.stage-1]} claim #${claim.claimOrder}${claim.claimOrder === 1 ? ' — yours reached the host first.' : ' in host receipt order.'}`;
    const bonus=state.bonus, myBonus=card.bonus;
    $('#bonus-panel').hidden=!bonus?.enabled;
    if(bonus?.enabled){
      $('#bonus-panel').classList.toggle('bonus-revealed',!!bonus.revealed);
      $('#bonus-title').textContent=bonus.revealed?`Lucky number ${bonus.number} · ${bonus.prize}`:bonus.prize;
      $('#bonus-description').textContent=!bonus.revealed?(state.phase==='finished'?'The lucky number was not drawn in this game.':'Watch for the lucky number! Everyone who has it on their slip when it is drawn can claim once.'):myBonus?.eligible?(myBonus.claim?'Your slip qualifies for this bonus.':'Your slip has the lucky number! Claim your extra prize.'):'This bonus is for slips that had the lucky number when it was drawn.';
      $('#bonus-claim').hidden=!bonus.revealed||!myBonus?.eligible||!!myBonus?.claim;
      $('#bonus-claim').disabled=!socket.connected;
      $('#bonus-status').textContent=myBonus?.claim?`${{pending:'Your bonus claim is with the host.',accepted:'Your bonus prize is awarded! Collect it from the host.',rejected:'The host declined this bonus claim.'}[myBonus.claim.status]} Claim #${myBonus.claim.claimOrder}.`:'';
      if(bonus.revealed&&myBonus?.eligible){const cell=$(`[data-id="${bonus.number}"]`);if(cell)cell.classList.add('lucky-square');}
    }
  }
  $('#join-form').onsubmit=e=>{e.preventDefault();join();};
  $('#slip').onclick=e=>{const b=e.target.closest('[data-id]');if(b)command('mark',{id:Number(b.dataset.id)});};
  $('#claim').onclick=()=>command('claim');
  $('#bonus-claim').onclick=()=>command('bonus:claim');
  document.querySelectorAll('[data-emoji]').forEach(b=>b.onclick=()=>command('reaction',{emoji:b.dataset.emoji}));
  socket.on('connect',()=>{$('#connection').textContent='Connected';if(stored('flashbingo-token')||card)join();});
  socket.on('disconnect',()=>{$('#connection').textContent='Reconnecting…';joining=false;render();});
  socket.on('state',data=>{const changed=state&&data.session!==state.session;const newRound=state&&data.roundId!==state.roundId;state=data;if(changed&&card){card=null;join();toast('A new game is starting. Getting your fresh slip…');}else if(newRound&&card){card=null;$('#slip').innerHTML='';$('#claim').disabled=true;$('#claim-status').textContent='Clearing your slip for the next round…';toast(`New round: ${data.stages[data.stage-1].label}. Same numbers, all marks cleared.`);}render();});
  socket.on('card',data=>{card=data;render();});
  socket.on('branding',brand=>{if(state){state.branding=brand;render();}});
  socket.on('winner',winner=>toast(`🏆 ${winner.name} · ${labels[winner.stage-1]}!`));
  socket.on('bonus:winner',winner=>{if(winner.cardNo===card?.cardNo)toast(`Lucky number bonus: ${winner.prize} awarded!`);});
  socket.on('connect_error',()=>{$('#connection').textContent='Reconnecting…';});
})();
