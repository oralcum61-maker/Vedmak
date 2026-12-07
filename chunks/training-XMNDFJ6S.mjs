/* vedmak Radmin VPN bundle (code-split) — built from vedmak.mjs */
import{e18_a as g,e30_c as E,e12_g as k,e12_h as v,e3_p as d,e3_q as b,e0_a as m}from"./core-9735EDD6.mjs";var x="vedmak";function L(a){let s=a.system?.training?.skills??[],l=[];for(let e of s)if(e==="anyFencing"||e==="fencing")for(let n of v)l.includes(n)||l.push(n);else{let n=e==="sleightOfHand"?"sleight":e;g[n]&&!l.includes(n)&&l.push(n)}return l.length?l:[...v,"athletics","courage","physique"]}m(L,"trainingSkillKeys");async function _(a,s,{skipDialog:l=!1}={}){if(!a||!s||s.type!=="technique")return null;if(!a.isOwner&&!game.user?.isGM)return b("Проходить тренировку может владелец персонажа или ведущий.");if(s.system.learned)return ui.notifications?.info?.(`Приём «${s.name}» уже освоен.`),null;let e=s.system.training??{},n=k[s.system.tier]??k.novice,w=e.dc||n.dc,r=e.checksNeeded||n.checks,$=e.checksPassed||0,t=e.ip??n.ip,I=!!s.getFlag(x,"ctIpPaid"),p=Number(a.system.improvementPoints?.value??0),S=L(s).sort((i,c)=>(a.system.skills[c]?.base??0)-(a.system.skills[i]?.base??0)),y=S[0]??"swordsmanship",P=!1;if(!l){let i=S.map(o=>{let f=g[o],T=a.system.skills[o]?.base??0;return`<option value="${o}"${o===y?" selected":""}>${d(f?.label??o)} (основа ${T})</option>`}).join(""),c=`
      <div class="vedmak-roll-dialog ct-train-dlg">
        <header class="dlg-head">
          <div class="dlg-ident">
            <span class="dlg-title">Тренировка: ${d(s.name)}</span>
            <span class="dlg-sub">${d(n.label)} · пройдено ${$} из ${r} · ${d(e.days||n.days)}</span>
          </div>
          <div class="dlg-base"><span class="cap">СЛ</span><b>${w}</b></div>
        </header>
        <div class="dlg-body">
          ${e.checksText?`<p class="hint">Требования: ${d(e.checksText)}.</p>`:""}
          <div class="form-group">
            <label>Навык проверки</label>
            <select name="skill">${i}</select>
          </div>
          ${!I&&t>0?`
          <label class="ct-check-row">
            <input type="checkbox" name="payIp" ${p>=t?"checked":""}>
            <span>Списать стоимость обучения: <b>${t} О.У.</b> (у персонажа сейчас ${p} О.У.)</span>
          </label>`:""}
        </div>
      </div>`,u=await foundry.applications.api.DialogV2.wait({window:{title:`Обучение приёму: ${s.name}`,icon:"fa-solid fa-swords"},classes:["vedmak","vedmak-dialog","ct-dialog"],position:{width:460},content:c,buttons:[{action:"roll",label:"Тренироваться",default:!0,callback:m((o,f)=>({skill:f.form.elements.skill.value,payIp:!!f.form.elements.payIp?.checked}),"callback")},{action:"cancel",label:"Отмена"}],rejectClose:!1});if(!u||u==="cancel")return null;y=u.skill,P=u.payIp}if(P&&!I&&t>0){if(p<t)return b(`Не хватает О.У.: нужно ${t}, есть ${p}.`);await a.update({"system.improvementPoints.value":p-t}),await s.setFlag(x,"ctIpPaid",!0)}let h=await a.rollSkill(y,{dc:w,skipDialog:l,subtitle:`Обучение приёму «${s.name}» (${$+1}/${r})`});if(!h)return null;if(h.success){let i=Math.min(r,$+1),c=i>=r;await s.update({"system.training.checksPassed":i,...c?{"system.learned":!0}:{}}),c?(E("will"),ui.notifications?.info?.(`${a.name} освоил боевой приём «${s.name}»!`)):ui.notifications?.info?.(`Тренировка «${s.name}»: ${i} из ${r} проверок пройдено.`)}return h}m(_,"rollTechniqueTraining");export{_ as rollTechniqueTraining,L as trainingSkillKeys};
