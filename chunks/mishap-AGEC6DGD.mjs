/* vedmak Radmin VPN bundle (code-split) — built from vedmak.mjs */
import{e16_a as B,e16_f as ee,e47_f as _,e47_p as E,e47_r as z,e47_s as P,e47_u as V,e53_a as ae,e46_f as te,e23_a as H,e14_b as Z,e14_l as N,e14_m as O,e13_h as X,e11_a as I,e11_e as q,e11_j as J,e48_b as Q,e1_B as Y,e1_p as n,e1_r as j,e1_y as G,e0_a as M}from"./core-76B90142.mjs";import"./chunk-TIJVVVGC.mjs";var U="vedmak",se=["athletics","dodge","awareness","brawling","riding","endurance"];async function he(s,{skill:F="athletics",label:x="Несчастный случай",extraDice:L=0,avoidDamage:w=!1,skipDialog:k=!1}={}){if(!s)return j("Выберите персонажа для броска несчастного случая.");if(!s.isOwner&&!game.user?.isGM)return j("Бросок за персонажа делает его владелец или ведущий.");let a={skill:F,extraDice:Math.max(0,Number(L)||0),avoidDamage:!!w,label:x};if(!k){let D=se.map(m=>{let f=s.system.skills?.[m]?.base??0;return`<option value="${m}"${m===a.skill?" selected":""}>${n(H[m]?.label??m)} (основа ${f})</option>`}).join(""),v=`
      <div class="vedmak-roll-dialog ct-mishap-dlg">
        <header class="dlg-head">
          <div class="dlg-ident">
            <span class="dlg-title">Бросок несчастного случая</span>
            <span class="dlg-sub">${n(s.name)} · не взрывающиеся 3d10 против навыка</span>
          </div>
          <div class="dlg-base"><span class="cap">КОСТИ</span><b>${3+a.extraDice}d10</b></div>
        </header>
        <div class="dlg-body">
          <div class="form-group">
            <label>Причина</label>
            <input type="text" name="label" value="${n(a.label)}">
          </div>
          <div class="form-group">
            <label>Навык защиты</label>
            <select name="skill">${D}</select>
          </div>
          <div class="form-group">
            <label>Дополнительные d10 (очень большая высота / тяжёлая опасность)</label>
            <input type="number" name="extraDice" value="${a.extraDice}" min="0" max="5" step="1">
          </div>
          <label class="ct-check-row">
            <input type="checkbox" name="avoidDamage" ${a.avoidDamage?"checked":""}>
            <span>При успехе избегает не только крита, но и всего урона (на усмотрение ведущего)</span>
          </label>
        </div>
      </div>`,p=await foundry.applications.api.DialogV2.wait({window:{title:"Бросок несчастного случая (3d10)",icon:"fa-solid fa-triangle-exclamation"},classes:["vedmak","vedmak-dialog","ct-dialog"],position:{width:460},content:v,buttons:[{action:"roll",label:"Бросить 3d10",default:!0,callback:M((m,f)=>{let l=f.form.elements;return{label:l.label.value.trim()||"Несчастный случай",skill:l.skill.value,extraDice:Math.max(0,Math.min(5,Number(l.extraDice.value)||0)),avoidDamage:!!l.avoidDamage.checked}},"callback")},{action:"cancel",label:"Отмена"}],rejectClose:!1});if(!p||p==="cancel")return null;a=p}let g=3+a.extraDice,i=await new Roll(`${g}d10`).evaluate(),R=ae(s,a.skill),e=await te({actor:s,title:`Защита: ${H[a.skill]?.label??a.skill}`,subtitle:`${a.label} (против ${g}d10 = ${i.total})`,parts:R,dc:i.total,skipDialog:!0,toChat:!1}),h=e?.total??0,c=i.total-h,t=c>0?z(c):null,u=t?E[t]:null,b=i.dice[0]?.results?.map(D=>D.result).join(" + ")??"",o=c<=0?`<div class="outcome success">${a.avoidDamage?"Успех — избегает урона и критического ранения!":"Успех — критического ранения нет."}</div>`:t?`<div class="outcome failure">Превышение на ${c} — <b>${n(u.label)} критическое ранение</b> (+${u.bonus} урона мимо брони)!</div>`:`<div class="outcome failure">Несчастный случай выше на ${c}, но до критического ранения (7+) не дотянуло.</div>`,C=t?`<div class="card-buttons"><button type="button" class="primary" data-vedmak="ctMishapCrit" data-actor="${n(s.token?.uuid??s.uuid)}" data-fallback="${n(s.uuid)}" data-level="${t}">Нанести крит (${n(u.label)}, +${u.bonus} ПЗ)</button></div>`:"",T=`<div class="vedmak-card defense ${t?"is-hit is-crit":c<=0?"is-miss":"is-hit"}">
    <header class="card-head">
      <img src="${n(s.img)}" alt="">
      <div class="card-ident">
        <span class="card-name">Несчастный случай: ${n(a.label)}</span>
        <span class="card-sub">${n(s.name)} · ${n(H[a.skill]?.label??a.skill)} ${h} против ${g}d10 (${b})</span>
      </div>
      <div class="card-value">${Y()}<b>${i.total}</b><span class="cap">${g}d10</span></div>
    </header>
    <div class="card-body">${o}</div>
    ${C}
  </div>`;return{card:await ChatMessage.create({speaker:ChatMessage.getSpeaker({actor:s}),content:T,rolls:[i,...e?.rolls??[]],flags:{[U]:{mishap:{actorUuid:s.uuid,tokenUuid:s.token?.uuid??null,mishapTotal:i.total,checkTotal:h,margin:c,critLevel:t,applied:!1}}}},{messageMode:G()}),mishapTotal:i.total,checkTotal:h,margin:c,critLevel:t}}M(he,"rollMishap");J("applyMishapCrit",async({actorUuid:s,level:F,messageId:x},L)=>{let w=game.users.get(L),k=x?game.messages.get(x):null,a=k?.flags?.[U]?.mishap;if(a?.applied)return;let g=w?.isGM?a?.critLevel??F:a?.critLevel,i=E[g];if(!i)return;let R=w?.isGM?s||a?.tokenUuid||a?.actorUuid:a?.tokenUuid||a?.actorUuid,e=I(R)??I(a?.actorUuid);if(!e||!w?.isGM&&(!a||!q(L,e)))return;let h=M(async()=>{let u=await new Roll("2d6").evaluate(),b=V(g,u.total,e.system.effectiveAnatomy??"fourNoTail"),o=b?P[b]:null,C=_(e),T=Object.keys(C).find(r=>C[r].crit===o?.zone)??"torso",A=o?.organ&&e.system.lacksAnatomy,D=A?i.spiritBonus:i.bonus,v=e.system,p=v.hp?.value??0,m=p<0,f={},l=[],$=D;if((v.adrenaline?.tempHp??0)>0&&$>0){let r=Math.min($,v.adrenaline.tempHp);$-=r;let S=v.adrenaline.tempHp-r;f["system.adrenaline.tempHp"]=S,l.push(`Временные ПЗ (адреналин) поглотили ${r} (осталось ${S}).`)}let y=p-$;f["system.hp.value"]=y,l.push(`Дополнительный урон мимо брони: −${$} ПЗ (${p} → ${y}).`),$>0&&(y<0&&B(e)?l.push(...ee(e,y).lines):y<0&&(m&&(f["system.deathSaves.penalty"]=(v.deathSaves?.penalty??0)+1),l.push(m?"Ранен при смерти: порог испытания −1, новое испытание против смерти.":"При смерти! Испытание против смерти."))),await e.update(f);let K=null;if(o&&!A){let r={wound:b,location:T,state:"fresh"};b==="lostTeeth"&&(r.teeth=(await new Roll("1d10").evaluate()).total),o.states.fresh.mods.stunEvery==="1d6"&&game.combat?.started&&(r.nextStunRound=game.combat.round+(await new Roll("1d6").evaluate()).total);let[S]=await e.createEmbeddedDocuments("Item",[{name:o.label,type:"critWound",img:o.img??"icons/skills/wounds/injury-body-pain-gray.webp",system:r}]);r.teeth&&l.push(`Выбито зубов: ${r.teeth}.`);let d=o.states.fresh.mods;e.effects.some(W=>W.active&&W.flags?.[U]?.golemAutoStabilize)&&(d.bleeding||d.poisoned)?(S&&await S.update({"system.state":"stabilized"}),l.push("Отвар из голема: критическое ранение с кровотечением/ядом стабилизировано автоматически.")):(d.bleeding&&await e.toggleStatusEffect("bleeding",{active:!0}),d.poisoned&&await e.toggleStatusEffect("poisoned",{active:!0})),d.suffocating&&await e.toggleStatusEffect("suffocating",{active:!0}),d.noFlight&&e.statuses.has("flying")&&(K={reason:o.label}),B(e)&&(d.deathSave||d.death)?l.push("Бессмертие: смертельное ранение не убивает высшего вампира."):(d.deathSave&&l.push("Травма сердца: немедленное испытание против смерти."),d.death&&(await X(e),l.push("Смертельное ранение — мгновенная смерть."))),o.states.fresh.text&&l.push(o.states.fresh.text)}else A&&l.push("У существа нет органов — применён повышенный бонусный урон.");return{cfg:o,r:u,mishapLines:l,forcedFlight:K,dealt:Math.max(0,p-(e.system.hp?.value??y))}},"run"),c=Z("serialByActor"),t=await(c?c(e,()=>N(e,h)):N(e,h));t&&(t.forcedFlight?t.mishapLines.push(...await O(e,0,{forced:!0,reason:t.forcedFlight.reason})):t.mishapLines.push(...await O(e,t.dealt)),k&&await k.update({[`flags.${U}.mishap.applied`]:!0}),await Q(e,`Несчастный случай: ${t.cfg?.label??i.label}`,t.mishapLines.map(u=>`<p>${n(u)}</p>`).join(""),{subtitle:`${e.name} · 2d6 = ${t.r.total}`,icon:"fa-solid fa-skull",cls:"ct-card is-crit",rolls:[t.r],messageMode:G()}))},{lockKey:M(({messageId:s})=>s||null,"lockKey")});export{he as rollMishap};
