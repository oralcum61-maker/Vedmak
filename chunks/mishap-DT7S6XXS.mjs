/* vedmak Radmin VPN bundle (code-split) — built from vedmak.mjs */
import{e22_a as J,e21_f as Q,e20_a as L,e42_a as I,e42_d as X,e17_b as Y,e17_j as q,e24_f as O,e24_p as R,e24_r as W,e24_s as B,e24_u as F,e16_h as V,e13_b as P,e15_a as G,e15_c as _,e15_e as z,e3_A as K,e3_p as c,e3_q as E,e3_x as j,e0_a as S}from"./core-DAB59E6C.mjs";var A="vedmak",Z=["athletics","dodge","awareness","brawling","riding","endurance"];async function me(t,{skill:H="athletics",label:M="Несчастный случай",extraDice:x=0,avoidDamage:h=!1,skipDialog:$=!1}={}){if(!t)return E("Выберите персонажа для броска несчастного случая.");if(!t.isOwner&&!game.user?.isGM)return E("Бросок за персонажа делает его владелец или ведущий.");let e={skill:H,extraDice:Math.max(0,Number(x)||0),avoidDamage:!!h,label:M};if(!$){let f=Z.map(u=>{let s=t.system.skills?.[u]?.base??0;return`<option value="${u}"${u===e.skill?" selected":""}>${c(L[u]?.label??u)} (основа ${s})</option>`}).join(""),k=`
      <div class="vedmak-roll-dialog ct-mishap-dlg">
        <header class="dlg-head">
          <div class="dlg-ident">
            <span class="dlg-title">Бросок несчастного случая</span>
            <span class="dlg-sub">${c(t.name)} · не взрывающиеся 3d10 против навыка</span>
          </div>
          <div class="dlg-base"><span class="cap">КОСТИ</span><b>${3+e.extraDice}d10</b></div>
        </header>
        <div class="dlg-body">
          <div class="form-group">
            <label>Причина</label>
            <input type="text" name="label" value="${c(e.label)}">
          </div>
          <div class="form-group">
            <label>Навык защиты</label>
            <select name="skill">${f}</select>
          </div>
          <div class="form-group">
            <label>Дополнительные d10 (очень большая высота / тяжёлая опасность)</label>
            <input type="number" name="extraDice" value="${e.extraDice}" min="0" max="5" step="1">
          </div>
          <label class="ct-check-row">
            <input type="checkbox" name="avoidDamage" ${e.avoidDamage?"checked":""}>
            <span>При успехе избегает не только крита, но и всего урона (на усмотрение ведущего)</span>
          </label>
        </div>
      </div>`,b=await foundry.applications.api.DialogV2.wait({window:{title:"Бросок несчастного случая (3d10)",icon:"fa-solid fa-triangle-exclamation"},classes:["vedmak","vedmak-dialog","ct-dialog"],position:{width:460},content:k,buttons:[{action:"roll",label:"Бросить 3d10",default:!0,callback:S((u,s)=>{let m=s.form.elements;return{label:m.label.value.trim()||"Несчастный случай",skill:m.skill.value,extraDice:Math.max(0,Math.min(5,Number(m.extraDice.value)||0)),avoidDamage:!!m.avoidDamage.checked}},"callback")},{action:"cancel",label:"Отмена"}],rejectClose:!1});if(!b||b==="cancel")return null;e=b}let g=3+e.extraDice,l=await new Roll(`${g}d10`).evaluate(),T=J(t,e.skill),a=await Q({actor:t,title:`Защита: ${L[e.skill]?.label??e.skill}`,subtitle:`${e.label} (против ${g}d10 = ${l.total})`,parts:T,dc:l.total,skipDialog:!0,toChat:!1}),v=a?.total??0,r=l.total-v,d=r>0?W(r):null,p=d?R[d]:null,i=l.dice[0]?.results?.map(f=>f.result).join(" + ")??"",C=r<=0?`<div class="outcome success">${e.avoidDamage?"Успех — избегает урона и критического ранения!":"Успех — критического ранения нет."}</div>`:d?`<div class="outcome failure">Превышение на ${r} — <b>${c(p.label)} критическое ранение</b> (+${p.bonus} урона мимо брони)!</div>`:`<div class="outcome failure">Несчастный случай выше на ${r}, но до критического ранения (7+) не дотянуло.</div>`,U=d?`<div class="card-buttons"><button type="button" class="primary" data-vedmak="ctMishapCrit" data-actor="${c(t.token?.uuid??t.uuid)}" data-fallback="${c(t.uuid)}" data-level="${d}">Нанести крит (${c(p.label)}, +${p.bonus} ПЗ)</button></div>`:"",y=`<div class="vedmak-card defense ${d?"is-hit is-crit":r<=0?"is-miss":"is-hit"}">
    <header class="card-head">
      <img src="${c(t.img)}" alt="">
      <div class="card-ident">
        <span class="card-name">Несчастный случай: ${c(e.label)}</span>
        <span class="card-sub">${c(t.name)} · ${c(L[e.skill]?.label??e.skill)} ${v} против ${g}d10 (${i})</span>
      </div>
      <div class="card-value">${K()}<b>${l.total}</b><span class="cap">${g}d10</span></div>
    </header>
    <div class="card-body">${C}</div>
    ${U}
  </div>`;return{card:await ChatMessage.create({speaker:ChatMessage.getSpeaker({actor:t}),content:y,rolls:[l,...a?.rolls??[]],flags:{[A]:{mishap:{actorUuid:t.uuid,tokenUuid:t.token?.uuid??null,mishapTotal:l.total,checkTotal:v,margin:r,critLevel:d,applied:!1}}}},{messageMode:j()}),mishapTotal:l.total,checkTotal:v,margin:r,critLevel:d}}S(me,"rollMishap");z("applyMishapCrit",async({actorUuid:t,level:H,messageId:M},x)=>{let h=game.users.get(x),$=M?game.messages.get(M):null,e=$?.flags?.[A]?.mishap;if(e?.applied)return;let g=h?.isGM?e?.critLevel??H:e?.critLevel,l=R[g];if(!l)return;let T=h?.isGM?t||e?.tokenUuid||e?.actorUuid:e?.tokenUuid||e?.actorUuid,a=G(T)??G(e?.actorUuid);if(!a||!h?.isGM&&(!e||!_(x,a)))return;let v=S(async()=>{let d=await new Roll("2d6").evaluate(),p=F(g,d.total,a.system.effectiveAnatomy??"fourNoTail"),i=p?B[p]:null,C=O(a),U=Object.keys(C).find(o=>C[o].crit===i?.zone)??"torso",y=i?.organ&&a.system.lacksAnatomy,N=y?l.spiritBonus:l.bonus,f=a.system,k=f.hp?.value??0,b=k<0,u={},s=[],m=N;if((f.adrenaline?.tempHp??0)>0&&m>0){let o=Math.min(m,f.adrenaline.tempHp);m-=o;let n=f.adrenaline.tempHp-o;u["system.adrenaline.tempHp"]=n,s.push(`Временные ПЗ (адреналин) поглотили ${o} (осталось ${n}).`)}let w=k-m;if(u["system.hp.value"]=w,s.push(`Дополнительный урон мимо брони: −${m} ПЗ (${k} → ${w}).`),m>0&&(w<0&&I(a)?s.push(...X(a,w).lines):w<0&&(b&&(u["system.deathSaves.penalty"]=(f.deathSaves?.penalty??0)+1),s.push(b?"Ранен при смерти: порог испытания −1, новое испытание против смерти.":"При смерти! Испытание против смерти."))),await a.update(u),i&&!y){let o={wound:p,location:U,state:"fresh"};p==="lostTeeth"&&(o.teeth=(await new Roll("1d10").evaluate()).total),i.states.fresh.mods.stunEvery==="1d6"&&game.combat?.started&&(o.nextStunRound=game.combat.round+(await new Roll("1d6").evaluate()).total),await a.createEmbeddedDocuments("Item",[{name:i.label,type:"critWound",img:i.img??"icons/skills/wounds/injury-body-pain-gray.webp",system:o}]),o.teeth&&s.push(`Выбито зубов: ${o.teeth}.`);let n=i.states.fresh.mods;if(a.effects.some(D=>D.active&&D.flags?.[A]?.golemAutoStabilize)&&(n.bleeding||n.poisoned)){let D=a.itemTypes.critWound.at(-1);D?.system.wound===p&&await D.update({"system.state":"stabilized"}),s.push("Отвар из голема: критическое ранение с кровотечением/ядом стабилизировано автоматически.")}else n.bleeding&&await a.toggleStatusEffect("bleeding",{active:!0}),n.poisoned&&await a.toggleStatusEffect("poisoned",{active:!0});n.suffocating&&await a.toggleStatusEffect("suffocating",{active:!0}),n.noFlight&&a.statuses.has("flying")&&s.push(...await q(a,0,{forced:!0,reason:i.label})),I(a)&&(n.deathSave||n.death)?s.push("Бессмертие: смертельное ранение не убивает высшего вампира."):(n.deathSave&&s.push("Травма сердца: немедленное испытание против смерти."),n.death&&(await V(a),s.push("Смертельное ранение — мгновенная смерть."))),i.states.fresh.text&&s.push(i.states.fresh.text)}else y&&s.push("У существа нет органов — применён повышенный бонусный урон.");$&&await $.update({[`flags.${A}.mishap.applied`]:!0}),await P(a,`Несчастный случай: ${i?.label??l.label}`,s.map(o=>`<p>${c(o)}</p>`).join(""),{subtitle:`${a.name} · 2d6 = ${d.total}`,icon:"fa-solid fa-skull",cls:"ct-card is-crit",rolls:[d],messageMode:j()})},"run"),r=Y("serialByActor");return r?r(a,v):v()},{lockKey:S(({messageId:t})=>t||null,"lockKey")});export{me as rollMishap};
