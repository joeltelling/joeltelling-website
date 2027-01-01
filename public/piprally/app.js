const $ = selector => document.querySelector(selector)
const app = $('#app'), modal = $('#modal')
const glyphs = {
  book:'<path d="M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15"/>',
  trophy:'<path d="M7 3h10v7a5 5 0 0 1-10 0zM7 5H3v2a5 5 0 0 0 5 5m9-7h4v2a5 5 0 0 1-5 5m-4 3v5m-4 1h8"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  arrow:'<path d="M4 12h16m-7-7 7 7-7 7"/>',
  save:'<path d="M4 3h12l5 5v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM7 3v6h9V3M7 21v-7h10v7"/>',
  x:'<path d="m6 6 12 12M6 18 18 6"/>',
  history:'<path d="M3 12a9 9 0 1 1 3 6.7M3 6v6h6m3-5v6l3 2"/>',
  undo:'<path d="m9 4-6 6 6 6M3 10h11q7 0 7 7v2"/>',
  crown:'<path d="m2 6 5 4 5-7 5 7 5-4-3 13H5Z"/>',
  edit:'<path d="m3 21 5-1L21 7l-4-4L4 16zm11-15 4 4"/>',
  menu:'<circle cx="4" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="20" cy="12" r="1.2"/>',
  back:'<path d="M9 5h12v14H9l-7-7zm3 4 6 6m-6 0 6-6"/>'
}
const icon = name => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyphs[name]}</svg>`
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const fmt = n => n.toLocaleString('en-US')
const colors = ['#ff716b','#68b6ff','#ab91ff','#62da95','#ff9e4a','#f889c6','#55d3ce','#ffcf49']
function die(i) {
  const dots = [[4],[0,8],[0,4,8],[0,2,6,8],[0,2,4,6,8],[0,2,3,5,6,8]][i%6]
  return `<svg class="die" viewBox="0 0 36 36" aria-hidden="true"><rect x="1.3" y="1.3" width="33.4" height="33.4" rx="9" fill="${colors[i%8]}" stroke="currentColor" stroke-width="2.4"/>${dots.map(n=>`<circle cx="${9.5+n%3*8.5}" cy="${9.5+Math.floor(n/3)*8.5}" r="${i%6===0?4.5:3.05}" fill="currentColor"/>`).join('')}</svg>`
}
const rulesButton = `<button class="pill" data-action="rules">${icon('book')}Rules</button>`
const key = 'pip-rally-v1'
const blank = () => ({name:'',score:'',id:Math.random().toString(36).slice(2)})
const fresh = () => ({game:null,history:[],draft:{players:[blank(),blank()],goal:10000}})
let state = fresh(), editing = false, draft, timer
let snapshot = null, pending = false, customGoal = false
const footer = $('#save')
function validBoard(board, setup = false){
  const whole = n => Number.isSafeInteger(n) && n >= 0
  if (!board || !whole(board.goal) || board.goal > 999999999 || (!setup && !board.goal)) return false
  const list = board.players
  if (!Array.isArray(list) || list.length < 2) return false
  if (!setup && (!whole(board.current) || board.current >= list.length)) return false
  const ids = new Set()
  return list.every(p => {
    if (!p || typeof p.name !== 'string' || typeof p.id !== 'string' || !p.id || ids.has(p.id)) return false
    ids.add(p.id)
    if (setup && p.score === '') return true
    const score = setup && typeof p.score === 'string' && /^\d+$/.test(p.score) ? Number(p.score) : p.score
    return whole(score) && score <= (setup ? 999999999 : 1199999998)
  })
}
function loadSnapshot(raw){
  snapshot = raw
  footer.innerHTML = icon('save')+'Saved on this device'
  if (raw === null) return fresh()
  try {
    const saved = JSON.parse(raw)
    if (validBoard(saved?.game)) {
      const history = Array.isArray(saved.history) ? saved.history : []
      if (!history.every(h => validBoard(h?.before) && typeof h.title === 'string' && typeof h.detail === 'string')) {
        footer.textContent = 'Scores restored. Damaged undo history was skipped.'
        return {game:saved.game, draft:null, history:[]}
      }
      return {game:saved.game, history, draft:null}
    }
    if (saved?.game === null && validBoard(saved.draft, true)) {
      return {game:null, draft:saved.draft, history:[]}
    }
  } catch {}
  footer.textContent = 'Could not restore the saved game. Enter new scores to start over.'
  return fresh()
}
function storageError(){
  footer.textContent = 'Storage unavailable. Keep this tab open.'
}
try { state = loadSnapshot(localStorage.getItem(key)) } catch { storageError() }

// Always compare against the copy we last read, including after a tab was suspended.
// Never write when restoring, rendering, or receiving a change from another tab.
function refresh(conflict = false){
  let latest
  try { latest = localStorage.getItem(key) } catch { storageError(); return false }
  if (latest === snapshot) return false
  const interrupted = conflict || pending || editing || modal.open
  pending = false
  modal.close()
  state = loadSnapshot(latest)
  render()
  if (!state.game) { wantsWake = false; syncDisplay() }
  toast(interrupted ? 'Scores changed in another tab. Check them and retry your edit.' : 'Updated from another tab')
  return true
}
function persist(){
  if (!pending || refresh(true)) return
  pending = false
  try {
    const next = JSON.stringify(state)
    localStorage.setItem(key,next)
    snapshot = next
    footer.innerHTML = icon('save')+'Saved on this device'
  } catch { storageError() }
}
// A navigation can cancel a queued lock request before its callback runs.
window.addEventListener('pagehide',persist)
function save(){
  if (pending) return
  pending = true
  // Serialize the read, comparison and write across tabs, coalescing quick inputs.
  if (navigator.locks) navigator.locks.request(key,persist).catch(() => { pending=false; storageError() })
  else persist()
}
window.addEventListener('storage', e => { if (e.key === key || e.key === null) refresh() })
window.addEventListener('pageshow', () => refresh())
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh() })
function toast(text){
  clearTimeout(timer)
  $('#notice').textContent=text
  timer=setTimeout(()=>$('#notice').textContent='',2300)
}
function sheet(title,body){
  modal.innerHTML=`<div class="row ruled"><h2 id="modal-title">${esc(title)}</h2><button class="x" data-action="close" aria-label="Close">${icon('x')}</button></div>${body}`
  if(!modal.open) modal.showModal()
  modal.scrollTop=0
}
modal.addEventListener('click',e=>{
  if(e.target!==modal)return
  const r=modal.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) modal.close()
})
function render(){
  editing=false
  document.body.classList.toggle('active',!!state.game)
  if(state.game) board()
  else { draft=state.draft; customGoal=!!draft.custom || ![5000,10000].includes(draft.goal); setup() }
}
function setup(){
  const remove=draft.players.length>2
  app.innerHTML=`
    <div class="row ruled"><h1>${editing?'Edit game':'Game setup'}</h1>${editing?'<button class="pill" data-action="cancel">Cancel</button>':rulesButton}</div>
    <div class="${remove?'removable':''}">
      <div class="labels"><span>Players</span><span>${editing?'Total points':'Starting pts'}</span></div>
      ${draft.players.map((p,i)=>`
        <div class="entry">
          <label class="box">${die(i)}<input aria-label="Player ${i+1} name" data-player="${i}" maxlength="30" autocomplete="off" placeholder="Player ${i+1}" value="${esc(p.name)}"></label>
          <label class="box scorebox"><input inputmode="numeric" aria-label="Player ${i+1} points" data-score="${i}" placeholder="0" value="${esc(p.score)}"></label>
          ${remove?`<button class="x" data-action="remove" data-i="${i}" aria-label="Remove player ${i+1}">${icon('x')}</button>`:''}
        </div>`).join('')}
    </div>
    <button class="add" data-action="add">${icon('plus')}Add player</button>
    <div class="goal">
      <div class="label">${icon('trophy')}Winning score</div>
      <div class="options">${[5000,10000,0].map(n=>`<button data-action="goal" data-i="${n}" aria-pressed="${n?!customGoal&&draft.goal===n:customGoal}">${n?fmt(n):'Custom'}</button>`).join('')}</div>
      ${customGoal?`<label class="box full"><input inputmode="numeric" id="custom" aria-label="Custom winning score" placeholder="Enter winning score" value="${esc(draft.goal||'')}"></label>`:''}
    </div>
    <div class="error" id="warning" role="alert"></div>
    <button class="primary" data-action="start">${editing?'Save changes':'Start game'} ${icon('arrow')}</button>`
  setupWarning()
}
document.addEventListener('focusin',e=>{
  if(e.target.matches('input[inputmode=numeric]'))e.target.select()
})
function readNumber(el){
  const raw = el.value.trim().replace(/[０-９٠-٩۰-۹]/g, c => String(c.charCodeAt(0) & 15))
  const digits = raw.replaceAll(',','')
  const max = el.id === 'points' ? 8 : 9
  const valid = digits.length <= max && /^(?:[0-9]*|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(raw)
  el.setAttribute('aria-invalid',String(!valid))
  if (valid && el.value !== digits) el.value = digits
  return valid
}
function setupWarning(){
  const invalid = app.querySelector('[aria-invalid=true]')
  const reached = draft.goal && draft.players.some(p => Number(p.score) >= draft.goal)
  $('#warning').textContent = invalid ? 'Enter whole numbers from 0 to 999,999,999. Check the highlighted fields.'
    : reached ? 'A player has reached the goal. Saving will show final scores.' : ''
  $('[data-action=start]').disabled = !!invalid
  $('[data-action=add]').disabled = !!invalid
}
document.addEventListener('input',e=>{
  const el=e.target
  if(!el.matches('input,select') || e.isComposing)return
  const valid=el.inputMode!=='numeric' || readNumber(el)
  if(modal.open){
    if(el.id==='points'||el.id==='card')updateTurn()
    return
  }
  if(!el.matches('input'))return
  if(valid){
    if(el.id==='custom') draft.goal=Number(el.value)
    if(el.hasAttribute('data-player')) draft.players[el.dataset.player].name=el.value
    if(el.hasAttribute('data-score')) draft.players[el.dataset.score].score=el.value
    if(!editing)save()
  }
  setupWarning()
})
document.addEventListener('keydown',e=>{
  if(e.key!=='Enter'||!e.target.matches('input'))return
  e.preventDefault()
  if(e.repeat || e.isComposing)return
  if(e.target.id==='points')return bank(false)
  if(e.target.hasAttribute('data-player')){
    const next=Number(e.target.dataset.player)+1
    const field=$(`[data-player="${next}"]`)
    if(field)field.focus()
    else if(e.target.value.trim()) $('[data-action=add]').click()
    else e.target.blur()
  }else e.target.blur()
})
function commit(next,title,detail){
  state.history.push({before:state.game,title,detail})
  state.game=next
  modal.close()
  save()
  render()
}
function start(){
  if(!draft.goal){
    $('#warning').textContent='Enter a winning score above zero.'
    return $('#custom').focus()
  }
  const players=draft.players.map((p,i)=>({...p,name:p.name.trim()||'Player '+(i+1),score:Number(p.score)}))
  const game={players,goal:draft.goal,current:0}
  if(editing){
    const old=state.game
    game.current=draft.current
    const notes=[]
    if(old.goal!==game.goal) notes.push('Goal '+fmt(old.goal)+' → '+fmt(game.goal))
    for(const p of old.players) if(!players.some(q=>q.id===p.id)) notes.push('Removed '+p.name)
    commit(game,'Game edited',notes.concat(players.map(p=>p.name+' '+fmt(p.score))).join(' · '))
  }else{
    state.game=game
    state.history=[]
    state.draft=null
    save()
    render()
  }
  window.scrollTo(0,0)
}
function board(){
  const {players,goal,current}=state.game
  const best=Math.max(...players.map(p=>p.score))
  const won=best>=goal
  const leaders=players.filter(p=>p.score===best)
  const last=state.history.at(-1)
  app.innerHTML=`
  <div class="row ruled"><div><h1>${won?'Final scores':'Scoreboard'}</h1>
    <div class="target">${icon('trophy')}Goal · ${fmt(goal)}</div></div>${rulesButton}</div>
  ${won?`<div class="win">${icon('trophy')}<h1>${leaders.map(p=>esc(p.name)).join(' & ')} ${leaders.length>1?'tie':'wins'}!</h1><p>${fmt(best)} points</p></div>`:''}
  <div class="board">
    ${players.map((p,i)=>`<button class="player ${p.score>=1000000?'large-total':''} ${i===current&&!won?'current':''}" data-action="${won?'edit':'score'}" data-i="${i}" aria-label="${won?'Edit':'Score for'} ${esc(p.name)}, ${fmt(p.score)} points">
      ${die(i)}<span class="info"><span class="name"><span class="trim">${esc(p.name)}</span>${best>0&&p.score===best?icon('crown'):''}</span>
      <span class="track"><i style="background:${colors[i%8]};width:${Math.min(100,100*p.score/goal)}%"></i></span></span>
      <span class="display total">${fmt(p.score)}</span>${won?'':`<span class="plus">${icon('plus')}</span>`}</button>`).join('')}
  </div>
  ${won?`<button class="primary" data-action="rematch">Play again ${icon('arrow')}</button>`:
    `<button class="primary" data-action="score" data-i="${current}">${icon('plus')}<span class="trim">Score for ${esc(players[current].name)}</span></button>`}
  <div class="tools">
    <button data-action="undo" ${last?'':'disabled'}>${icon('undo')}Undo</button>
    <button data-action="history">${icon('history')}History</button>
    <button data-action="menu">${icon('menu')}Game</button>
  </div>`
}
const cards={
  normal:['No adjustment','Enter the points you earned this turn.'],
  300:['Bonus +300','Use after a fill. Enter points before the bonus.'],
  400:['Bonus +400','Use after a fill. Enter points before the bonus.'],
  500:['Bonus +500','Use after a fill. Enter points before the bonus.'],
  1000:['Fill 1000','After a required fill, add 1,000 to the dice points.'],
  must:['Must Bust','Keep all scoring dice until you bust. Bank everything earned.'],
  double:['Double Trouble','After two consecutive fills, double all points this turn.'],
  vengeance:['Vengeance 2500',''],
  skip:['No Dice','Lose this turn and all unbanked points.']
}
let seat
function leaders(){
  const {players}=state.game
  const high=Math.max(...players.map(p=>p.score))
  return players.filter(p=>p.score===high)
}
function score(i){
  seat=i
  const p=state.game.players[i]
  const solo=leaders().length===1&&leaders()[0]===p
  sheet('Score for '+p.name,`
    <div class="money"><input aria-label="Turn points" inputmode="numeric" id="points" placeholder="0" autocomplete="off"><button data-action="clear" aria-label="Clear points">${icon('back')}</button></div>
    <div class="chips">${[50,100,500,1000].map(n=>`<button data-action="plus" data-i="${n}">+${fmt(n)}</button>`).join('')}</div>
    <label>Draw card<select id="card">${['normal','300','400','500','1000','must','double','vengeance','skip'].map(k=>`<option value="${k}" ${k==='vengeance'&&solo?'disabled':''}>${cards[k][0]}${k==='vengeance'&&solo?' (leader must redraw)':''}</option>`).join('')}</select></label>
    <p id="hint"></p>
    <div id="keep"><label class="continue"><input type="checkbox" id="stay">Keep rolling after banking</label></div>
    <div class="actions"><button class="bust" data-action="bust">Bust</button><button class="primary" id="bank" data-action="bank"></button></div>
  `)
  updateTurn()
}
function amount(){
  const card=$('#card').value
  const points=$('#points').getAttribute('aria-invalid')==='true'?0:Number($('#points').value)
  return card==='skip'?0:card==='double'?points*2:points+(Number(card)||0)
}
function updateTurn(){
  const card=$('#card').value, skip=card==='skip', must=card==='must'
  const special=['double','vengeance'].includes(card)
  $('#hint').textContent=card==='vengeance'?'After a fill, subtract 2,500 from '+leaders().map(p=>p.name).join(', ')+' (minimum zero).':cards[card][1]
  const invalid=!skip && $('#points').getAttribute('aria-invalid')==='true'
  const player=state.game.players[seat]
  const loss=card==='vengeance'&&leaders().includes(player)?Math.min(2500,player.score):0
  $('#keep').hidden=!special || player.score-loss+amount()>=state.game.goal
  if(invalid) $('#hint').textContent='Enter a whole number from 0 to 99,999,999.'
  $('#points').disabled=skip
  $('.chips').querySelectorAll('button').forEach(b=>b.disabled=skip||invalid)
  $('.bust').hidden=skip||must
  $('#bank').textContent=invalid?'Bank':skip?'Skip turn':must&&!amount()?'Bank 0':'Bank '+fmt(amount())
  $('#bank').disabled=invalid||!skip&&!must&&!Number($('#points').value)
}
let lastCommit
function bank(bust,event){
  if(!modal.open || !modal.querySelector('#bank') || refresh(true))return
  const card=$('#card').value
  if(!bust&&$('#bank').disabled)return
  if(event?.detail) lastCommit={time:performance.now(), x:event.clientX, y:event.clientY}
  const next=structuredClone(state.game),p=next.players[seat]
  const earned=bust?0:amount()
  const detail=[]
  if(card!=='normal')detail.push(cards[card][0])
  if(!bust&&card==='vengeance'){
    for(const leader of leaders()){
      const target=next.players.find(q=>q.id===leader.id)
      const loss=Math.min(2500,target.score)
      target.score-=loss
      if(loss) detail.push(target.name+' −'+fmt(loss))
    }
  }
  p.score+=earned
  const keep=!bust&&!$('#keep').hidden&&$('#stay').checked
  next.current=keep?seat:(seat+1)%next.players.length
  const outcome=bust?'Bust':card==='skip'?'No Dice':'+'+fmt(earned)
  const title=p.name+' · '+outcome
  if(card==='skip')detail.pop()
  detail.push(fmt(p.score)+' total')
  if(keep)detail.push('Continued turn')
  commit(next,title,detail.join(' · '))
  toast(title)
}
function rules(){
  sheet('Quick rules',`
    <table><tbody><tr><td>Single 5</td><td>50</td></tr><tr><td>Single 1</td><td>100</td></tr><tr><td>Triple 1s</td><td>1,000</td></tr><tr><td>Triple 2s through 6s</td><td>Face × 100</td></tr><tr><td>Straight (1 to 6)</td><td>1,500</td></tr></tbody></table>
    <p>Triples and straights count only when rolled together.</p>
    <details><summary>Turns, fills &amp; busts</summary><p>Highest die starts. Play clockwise. Draw a card, roll six dice and set aside at least one scoring die per roll. Bank to end your turn or risk the points by rolling the remaining dice.</p><p>Score all six dice for a fill. To keep going, draw again and start with six dice unless the card says otherwise. A roll without points is a bust. Lose the unbanked points and pass the dice. First to the goal wins.</p></details>
    <details><summary>Draw cards</summary>
    <p><b>Bonus</b> · Add 300, 400 or 500 only on a fill. You can stop early without the bonus.</p>
    <p><b>Fill 1000</b> · A fill is required. Earn 1,000 extra for success.</p>
    <p><b>No Dice</b> · End your turn and discard any unbanked points.</p>
    <p><b>Must Bust</b> · Set aside every scoring die. After a fill, keep rolling without drawing. When you bust, bank the points earned.</p>
    <p><b>Double Trouble</b> · Complete two fills in a row to bank twice the turn’s points. You can continue safely.</p>
    <p><b>Vengeance</b> · Redraw or complete a fill to bank your points and deduct 2,500 from each previous leader, down to zero. All tied leaders lose points, even the player taking the turn. A sole leader must redraw. You can keep going after banking.</p></details>
    <details><summary>Using the scorekeeper</summary><p>Enter names in play order and copy any scores from paper. Tap any player to record their turn. The highlight moves to the next player when you bank or bust.</p><p>Enter a complete turn total or tap the point buttons to add rolls. Choose a card if you want its effect applied to the amount. For several bonuses, include earlier ones in the amount.</p><p>Use Undo for the most recent change, or Game → Edit game to adjust totals, players or the goal. This browser saves one game.</p></details>
    <a class="source" rel="noopener" target="_blank" href="https://lot.ahml.info/Fill_Or_Bust_Rules.pdf">Bowman Games · Full rules (PDF) ↗</a>`)
}
function reset(keep){
  wantsWake=false
  syncDisplay()
  const {players,goal}=state.game
  state=fresh()
  if(keep)state.draft={players:players.map(p=>({...p,score:''})),goal}
  modal.close()
  save()
  render()
  window.scrollTo(0,0)
}
function undo(){
  const item=state.history.pop()
  if(!item)return
  state.game=item.before
  modal.close()
  save()
  render()
  toast('Undid '+item.title)
}
let wakeLock, wantsWake = false
async function syncDisplay() {
  if (!wantsWake || document.hidden) {
    await wakeLock?.release()
    return
  }
  if (wakeLock && !wakeLock.released) return
  try {
    wakeLock = await navigator.wakeLock.request('screen')
    wakeLock.addEventListener('release', () => {
      if (!document.hidden && wakeLock?.released) {
        wantsWake = false
        if ($('#awake')) $('#awake').checked = false
      }
    })
  } catch {
    wantsWake = false
    if ($('#awake')) $('#awake').checked = false
    alert('Your browser could not keep the screen awake. Check power saving settings.')
  }
}
document.addEventListener('visibilitychange',syncDisplay)
document.addEventListener('change',e=>{
  if(e.target.id==='awake'){
    wantsWake=e.target.checked
    syncDisplay()
  }
})

const actions={
  async share(){
    const {players,goal}=state.game
    const rows=[...players].sort((a,b)=>b.score-a.score).map(p=>p.name+' · '+fmt(p.score))
    const text=['Pip Rally · Goal '+fmt(goal),...rows].join('\n')
    try {
      if(navigator.share) await navigator.share({text})
      else {
        await navigator.clipboard.writeText(text)
        modal.close()
        toast('Scores copied')
      }
    } catch(error) {
      if(error.name!=='AbortError')sheet('Standings','<p>'+esc(text).replaceAll('\n','<br>')+'</p>')
    }
  },
  rules, start, score, undo,
  close:()=>modal.close(),
  cancel:render,
  add(){
    draft.players.push(blank())
    setup()
    $(`[data-player="${draft.players.length-1}"]`).focus()
  },
  remove(i){
    draft.players.splice(i,1)
    if(editing){
      if(i<draft.current) draft.current--
      if(draft.current===draft.players.length) draft.current=0
    }
    setup()
  },
  goal(n){
    if(!n && customGoal) return $('#custom').focus()
    customGoal=!n
    if(!editing) draft.custom=customGoal
    draft.goal=n
    setup()
    if(!n)$('#custom').focus()
  },
  plus(n){
    const field=$('#points')
    field.value=Math.min(99999999,Number(field.value)+n)
    updateTurn()
  },
  clear(){$('#points').value='';readNumber($('#points'));updateTurn()},
  bust:(_,event)=>bank(true,event),
  bank:(_,event)=>bank(false,event),
  edit(){
    editing=true
    draft=structuredClone(state.game)
    customGoal=![5000,10000].includes(draft.goal)
    modal.close()
    document.body.classList.remove('active')
    setup()
    window.scrollTo(0,0)
  },
  menu(){
    sheet('Game options',`<div class="menu">
      <button class="plain" data-action="share">${navigator.share?'Share':'Copy'} standings</button>
      ${navigator.wakeLock?`<label class="continue"><input type="checkbox" id="awake" ${wantsWake?'checked':''}>Keep screen awake</label>`:''}
      <button class="plain" data-action="edit">${icon('edit')}Edit players &amp; scores</button>
      <button class="plain" data-action="rematch">Play again with this group</button>
      <button class="plain" data-action="new">New game</button></div>`)
  },
  rematch(){
    sheet('Play again?',`<p>Keep the players and goal. Clear all scores and history.</p><button class="primary" data-action="keep">Reset scores</button>`)
  },
  new(){
    sheet('New game?',`<p>This will clear the players, scores and history on this device.</p><button class="primary" data-action="reset">Clear &amp; start over</button>`)
  },
  keep:()=>reset(true),
  reset:()=>reset(false),
  history(){
    const log=state.history
    const start=(log[0]?.before||state.game).players
    sheet('Score history',`
      ${log.length?'<button data-action="undo" class="pill">'+icon('undo')+'Undo last change</button>':''}
      ${[...log].reverse().map(item=>`<div class="log">${esc(item.title)}<span>${esc(item.detail)}</span></div>`).join('')}
      <div class="log">Starting points<span>${start.map(p=>esc(p.name)+' '+fmt(p.score)).join(' · ')}</span></div>`)
  }
}
document.addEventListener('click',e=>{
  const button=e.target.closest('button[data-action]')
  if(!button)return
  const op=button.dataset.action
  if(!modal.open && modal.contains(button))return
  // Only suppress a second tap at the same spot as the dismissed sheet.
  // Once a different control is used, even a fast next turn is intentional.
  const previous=lastCommit
  lastCommit=null
  if(previous && !modal.open && e.detail && performance.now()-previous.time<320 &&
      Math.hypot(e.clientX-previous.x,e.clientY-previous.y)<8) return
  if(refresh(true))return
  if(['remove','goal'].includes(op)){
    const bad=app.querySelector('[aria-invalid=true]')
    if(bad && !(op==='goal'&&bad.id==='custom') && !(op==='remove'&&bad.dataset.score===button.dataset.i))return bad.focus()
  }
  actions[op](Number(button.dataset.i),e)
  if(!editing&&['add','remove','goal'].includes(op))save()
})
render()

// A mobile keyboard can shrink the visual viewport without changing CSS vh.
function sizeSheet(){
  if(!window.visualViewport)return
  const {height,offsetTop}=window.visualViewport
  modal.style.setProperty('--visible',Math.max(100,height-16)+'px')
  modal.style.top=offsetTop+'px'
  modal.style.bottom=Math.max(0,innerHeight-height-offsetTop)+'px'
}
window.visualViewport?.addEventListener('resize',sizeSheet)
window.visualViewport?.addEventListener('scroll',sizeSheet)
sizeSheet()
