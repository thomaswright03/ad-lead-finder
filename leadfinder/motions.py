"""The animations for the three flyer looks (Poster, Card, Tape).

Each one only moves what is already on a finished flyer, found by the ids and class names the
look's example file uses (skills/flyer-remake/look-*.html): #bg #shade .hook .p .sub .deal .price
.footer .cta #card. Anything it can't find just stays still. They are plain CSS animations, so
tiers.animate can step every one to an exact frame time.

Thomas chose these on 2026-12-11 from videos; his favourites carry more weight when one is picked.
"Spotlight" was dropped at his request.
"""

# ruff: noqa: E501  (the CSS of each animation is kept on its own lines, as it is written)
from __future__ import annotations

import hashlib
import re

BASE = """#bg{animation:bgz 6s linear both}@keyframes bgz{from{scale:1.1}to{scale:1}}
.w,.ch{display:inline-block}
@keyframes up{from{opacity:0;transform:translateY(40px)}to{opacity:1;transform:none}}
@keyframes fade{from{opacity:0}to{opacity:1}}
@keyframes shake{0%,100%{translate:0 0}20%{translate:-10px 7px}40%{translate:9px -6px}60%{translate:-6px 4px}80%{translate:4px -2px}}
@keyframes pulse{0%,100%{scale:1}50%{scale:1.09}}"""

HELPERS = r"""window.words=(sel)=>{let i=0;document.querySelectorAll(sel).forEach(el=>{const tw=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);const ns=[];while(tw.nextNode())ns.push(tw.currentNode);
 ns.forEach(n=>{const f=document.createDocumentFragment();n.textContent.split(/(\s+)/).forEach(t=>{if(!t)return;if(/^\s+$/.test(t)){f.append(' ');return}const s=document.createElement('span');s.className='w';s.style.setProperty('--i',i++);s.textContent=t;f.append(s)});n.replaceWith(f)})})};
window.chars=(sel)=>{document.querySelectorAll(sel).forEach(el=>{const t=el.textContent;el.textContent='';[...t].forEach((c,i)=>{const s=document.createElement('span');s.className='ch';s.style.setProperty('--i',i);s.innerHTML=c===' '?'&nbsp;':c;el.append(s)})})};"""

# id: (look, name, weight, css, js)
MOTIONS: dict[str, tuple[str, str, int, str, str]] = {
    "a1": (
        "poster",
        "Slam",
        1,
        r""".w{opacity:0;animation:slam .3s cubic-bezier(.2,1.5,.4,1) both;animation-delay:calc(.25s + var(--i)*.14s)}
@keyframes slam{from{opacity:0;transform:translateY(-90px) scale(1.7)}to{opacity:1;transform:none}}
#flyer{animation:shake .3s 1.25s both, shake .35s 2.25s both}
.sub{animation:up .5s cubic-bezier(.16,1,.3,1) 1.55s both}
.price{animation:tag .4s cubic-bezier(.2,1.5,.4,1) 2.0s both}@keyframes tag{from{opacity:0;transform:rotate(-24deg) scale(3)}to{opacity:1;transform:rotate(-3deg)}}
.deal>div:last-child{animation:up .5s cubic-bezier(.16,1,.3,1) 2.5s both}
.footer{animation:up .5s cubic-bezier(.16,1,.3,1) 2.9s both}
.cta{transform-origin:right center;animation:up .5s cubic-bezier(.16,1,.3,1) 2.9s both,pulse .7s 3.7s 3}""",
        r"""words('.hook div')""",
    ),
    "a2": (
        "poster",
        "Focus pull",
        3,
        r"""#m-blur{position:absolute;inset:0;z-index:0;pointer-events:none;animation:focus 1.5s ease-out both}@keyframes focus{from{backdrop-filter:blur(22px) grayscale(1) brightness(.55)}to{backdrop-filter:blur(0px) grayscale(0) brightness(1)}}
#shade{animation:fade 1.2s .3s both}
.hook div{animation:wipe .7s cubic-bezier(.16,1,.3,1) both}.hook div:nth-child(1){animation-delay:1.0s}.hook div:nth-child(2){animation-delay:1.3s}
@keyframes wipe{from{clip-path:inset(100% 0 0 0);transform:translateY(70px)}to{clip-path:inset(-10% -5% -10% -5%);transform:none}}
.hook .p{display:inline-block;animation:glow .6s 2.0s both}@keyframes glow{0%{color:#fff;scale:1}50%{color:#fff;scale:1.12;text-shadow:0 0 60px var(--accent,#B8FF3C)}100%{scale:1}}
.sub{animation:up .5s cubic-bezier(.16,1,.3,1) 2.3s both}
.price{animation:pw .5s cubic-bezier(.16,1,.3,1) 2.7s both}@keyframes pw{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(-20% -20% -20% -20%)}}
.deal>div:last-child{animation:up .5s cubic-bezier(.16,1,.3,1) 3.1s both}
.footer{animation:fade .6s 3.5s both}""",
        r"""document.getElementById('bg').insertAdjacentHTML('afterend','<div id="m-blur"></div>')""",
    ),
    "a3": (
        "poster",
        "Word roll",
        3,
        r""".hook div:nth-child(1){animation:up .5s cubic-bezier(.16,1,.3,1) .2s both}
.hook div:nth-child(2){animation:up .5s cubic-bezier(.16,1,.3,1) .6s both}
.hook .p{position:relative;display:inline-block}
.alt{position:absolute;left:0;top:0;color:#fff;opacity:0;animation:roll .75s both}.a1{animation-delay:.9s}.a2{animation-delay:1.65s}
@keyframes roll{0%{opacity:0;transform:translateY(55%)}18%,80%{opacity:1;transform:none}100%{opacity:0;transform:translateY(-55%)}}
.fin{display:inline-block;opacity:0;animation:land .45s cubic-bezier(.2,1.5,.4,1) 2.4s both}@keyframes land{from{opacity:0;transform:translateY(55%) scale(1.25)}to{opacity:1;transform:none}}
#flyer{animation:shake .3s 2.6s both}
.sub{animation:up .5s cubic-bezier(.16,1,.3,1) 3.0s both}
.price{transform-origin:0 0;animation:swing 1.1s 3.4s both}@keyframes swing{0%{opacity:0;transform:rotate(-55deg)}1%{opacity:1}35%{transform:rotate(7deg)}60%{transform:rotate(-7deg)}80%{transform:rotate(-1deg)}100%{opacity:1;transform:rotate(-3deg)}}
.deal>div:last-child{animation:up .5s cubic-bezier(.16,1,.3,1) 3.9s both}
.footer{animation:up .5s cubic-bezier(.16,1,.3,1) 4.3s both}""",
        r"""const p=document.querySelector('.hook .p');const r=(p.dataset.roll||'').split('|').map(s=>s.trim()).filter(Boolean).slice(0,2);const fin=document.createElement('span');fin.className='fin';fin.textContent=p.textContent;p.textContent='';p.append(fin);r.forEach((t,i)=>{const s=document.createElement('span');s.className='alt a'+(i+1);s.textContent=t;p.append(s)})""",
    ),
    "a4": (
        "poster",
        "Zoom punch-out",
        1,
        r"""#bg{transform-origin:50% 62%;animation:punch .9s cubic-bezier(.7,0,.1,1) .5s both}@keyframes punch{from{transform:scale(3)}to{transform:scale(1.03)}}
#shade{animation:fade .5s 1.1s both}
.w{opacity:0;animation:zin .32s cubic-bezier(.2,1.5,.4,1) both;animation-delay:calc(1.3s + var(--i)*.11s)}@keyframes zin{from{opacity:0;transform:scale(2.2)}to{opacity:1;transform:none}}
#flyer{animation:shake .3s 1.35s both}
.sub{animation:up .5s cubic-bezier(.16,1,.3,1) 2.3s both}
.price{animation:tag .4s cubic-bezier(.2,1.5,.4,1) 2.7s both}@keyframes tag{from{opacity:0;transform:rotate(-24deg) scale(3)}to{opacity:1;transform:rotate(-3deg)}}
.deal>div:last-child{animation:up .5s cubic-bezier(.16,1,.3,1) 3.1s both}
.footer{animation:up .5s cubic-bezier(.16,1,.3,1) 3.5s both}
.cta{transform-origin:right center;animation:pulse .7s 4.2s 2}""",
        r"""words('.hook div')""",
    ),
    "a5": (
        "poster",
        "Highlighter + flip board",
        1,
        r""".hook div{animation:up .55s cubic-bezier(.16,1,.3,1) both}.hook div:nth-child(1){animation-delay:.15s}.hook div:nth-child(2){animation-delay:.3s}
.hook .p{display:inline-block;text-shadow:none;padding:0 14px;margin:0 -14px;background:linear-gradient(var(--accent,#B8FF3C),var(--accent,#B8FF3C)) no-repeat 0 55%/0% 86%;animation:hl .35s cubic-bezier(.6,0,.2,1) .8s both}
@keyframes hl{from{background-size:0% 86%;color:var(--accent,#B8FF3C)}to{background-size:100% 86%;color:#0b0b0b}}
.sub{animation:up .4s cubic-bezier(.16,1,.3,1) 1.15s both}
.price{animation:fade .2s 1.4s both;perspective:600px}
.price .ch{transform-origin:50% 50%;animation:flap .35s cubic-bezier(.3,0,.3,1.4) both;animation-delay:calc(1.5s + var(--i)*.06s)}
@keyframes flap{0%{transform:rotateX(-90deg);opacity:0}1%{opacity:1}60%{transform:rotateX(25deg)}100%{transform:none;opacity:1}}
.deal>div:last-child{animation:up .4s cubic-bezier(.16,1,.3,1) 2.1s both}
.footer{animation:up .4s cubic-bezier(.16,1,.3,1) 2.4s both}""",
        r"""chars('.price')""",
    ),
    "b1": (
        "card",
        "Card rise + count up",
        1,
        r"""@property --n{syntax:'<integer>';inherits:false;initial-value:0}
.hook div{animation:left .6s cubic-bezier(.16,1,.3,1) both}.hook div:nth-child(1){animation-delay:.3s}.hook div:nth-child(2){animation-delay:.6s}
@keyframes left{from{opacity:0;transform:translateX(-80px)}to{opacity:1;transform:none}}
.sub{animation:up .5s cubic-bezier(.16,1,.3,1) 1.0s both}
#card{animation:rise .8s cubic-bezier(.2,1.5,.4,1) 1.5s both}@keyframes rise{from{transform:translateY(820px)}to{transform:none}}
.price.m-cnt{counter-reset:n var(--n);animation:cnt 1.1s cubic-bezier(.3,0,.2,1) 2.1s both,pulse .35s 3.2s 1}.price.m-cnt::before{content:attr(data-pre) counter(n) attr(data-suf)}
@keyframes cnt{from{--n:0}}
.terms{animation:fade .5s 3.2s both}
.cta b{animation:pulse .7s 3.9s 3}""",
        r"""const pr=document.querySelector('.price');const m=pr&&pr.children.length===0&&pr.textContent.trim().match(/^(\D*)(\d{1,6})(\D.*)?$/);if(m){pr.style.minWidth=pr.getBoundingClientRect().width+'px';pr.dataset.pre=m[1];pr.dataset.suf=m[3]||'';pr.style.setProperty('--n',m[2]);pr.textContent='';pr.classList.add('m-cnt')}""",
    ),
    "b2": (
        "card",
        "Coupon flip",
        1,
        r""".w{opacity:0;animation:blurin .55s ease-out both;animation-delay:calc(.3s + var(--i)*.13s)}
@keyframes blurin{from{opacity:0;filter:blur(18px);transform:translateY(20px)}to{opacity:1;filter:none;transform:none}}
.sub{animation:fade .6s 1.5s both}
#flyer{perspective:1600px}
#card{transform-origin:50% 0;animation:flip .9s cubic-bezier(.2,1.5,.4,1) 1.9s both}@keyframes flip{from{opacity:0;transform:rotateX(-95deg)}20%{opacity:1}to{opacity:1;transform:none}}
#card::after{content:"";position:absolute;top:0;bottom:0;left:0;width:240px;background:linear-gradient(100deg,transparent,rgba(255,255,255,.75),transparent);animation:shine .9s 3.0s both}
@keyframes shine{from{transform:translateX(-300px) skewX(-15deg)}to{transform:translateX(1100px) skewX(-15deg)}}
.cta b{animation:press .45s 3.9s 3}@keyframes press{0%,100%{scale:1;box-shadow:0 0 0 0 rgba(255,255,255,.7)}40%{scale:.9}70%{scale:1.05;box-shadow:0 0 0 26px rgba(255,255,255,0)}}""",
        r"""words('.hook div')""",
    ),
    "b4": (
        "card",
        "Marker circle",
        1,
        r"""#mk{position:absolute;inset:0;pointer-events:none}
#mk ellipse{fill:none;stroke:var(--deal,#FFD91A);stroke-width:16;stroke-linecap:round;stroke-dasharray:1;stroke-dashoffset:1;filter:drop-shadow(0 4px 6px rgba(0,0,0,.5))}
#mk .c{animation:draw .9s cubic-bezier(.5,0,.3,1) .4s both}#mk .c2{animation:draw .7s cubic-bezier(.5,0,.3,1) 1.1s both}
@keyframes draw{to{stroke-dashoffset:0}}
#shade{animation:fade .6s .1s both}
.hook div{animation:left .6s cubic-bezier(.16,1,.3,1) both}.hook div:nth-child(1){animation-delay:1.2s}.hook div:nth-child(2){animation-delay:1.45s}
@keyframes left{from{opacity:0;transform:translateX(-80px)}to{opacity:1;transform:none}}
.sub{animation:up .5s cubic-bezier(.16,1,.3,1) 2.1s both}
#card{animation:rise .8s cubic-bezier(.2,1.5,.4,1) 2.6s both}@keyframes rise{from{transform:translateY(820px)}to{transform:none}}
.cta b{animation:pulse .7s 3.9s 3}""",
        r"""const f=document.getElementById('flyer');const n=(f.dataset.spot||'').split(',').map(Number);if(n.length===4&&n.every(isFinite)){const[x,y,rx,ry]=n;document.getElementById('shade').insertAdjacentHTML('afterend',`<svg id="mk" viewBox="0 0 1080 1920"><ellipse class="c" pathLength="1" cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(-5 ${x} ${y})"/><ellipse class="c2" pathLength="1" cx="${x+8}" cy="${y+6}" rx="${rx*1.06}" ry="${ry*1.08}" transform="rotate(4 ${x} ${y})"/></svg>`)}""",
    ),
    "b5": (
        "card",
        "Caught on camera",
        3,
        r"""#shade{animation:fade .6s 1.5s both}
#vf{position:absolute;pointer-events:none;animation:vf 1.0s cubic-bezier(.6,0,.2,1) .2s both,fadeout .4s 1.6s forwards}
@keyframes vf{from{inset:60px 60px 60px 60px;opacity:0}15%{opacity:1}to{inset:640px 130px 760px 130px;opacity:1}}@keyframes fadeout{to{opacity:0}}
#vf i{position:absolute;width:90px;height:90px;border:10px solid #fff}
#vf i:nth-child(1){left:0;top:0;border-right:0;border-bottom:0}#vf i:nth-child(2){right:0;top:0;border-left:0;border-bottom:0}
#vf i:nth-child(3){left:0;bottom:0;border-right:0;border-top:0}#vf i:nth-child(4){right:0;bottom:0;border-left:0;border-top:0}
#fl{position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;animation:flash .5s 1.25s both}@keyframes flash{0%{opacity:0}12%{opacity:1}100%{opacity:0}}
#bg{animation:snap .5s 1.25s both}@keyframes snap{0%{scale:1}15%{scale:1.06}100%{scale:1.03}}
.w{opacity:0;animation:blurin .5s ease-out both;animation-delay:calc(1.7s + var(--i)*.12s)}
@keyframes blurin{from{opacity:0;filter:blur(18px);transform:translateY(20px)}to{opacity:1;filter:none;transform:none}}
.sub{animation:fade .6s 2.8s both}
#flyer{perspective:1600px}
#card{transform-origin:50% 0;animation:flip .9s cubic-bezier(.2,1.5,.4,1) 3.1s both}@keyframes flip{from{opacity:0;transform:rotateX(-95deg)}20%{opacity:1}to{opacity:1;transform:none}}
.cta b{animation:pulse .7s 4.3s 2}""",
        r"""words('.hook div');document.getElementById('shade').insertAdjacentHTML('afterend','<div id="vf"><i></i><i></i><i></i><i></i></div><div id="fl"></div>')""",
    ),
    "c1": (
        "tape",
        "Tape slap",
        1,
        r""".hook div:nth-child(1){animation:fromL .45s cubic-bezier(.2,1.5,.4,1) .3s both}.hook div:nth-child(2){animation:fromR .45s cubic-bezier(.2,1.5,.4,1) .8s both}
@keyframes fromL{from{transform:translateX(-1200px)}to{transform:none}}@keyframes fromR{from{transform:translateX(1200px)}to{transform:none}}
#flyer{animation:shake .28s .62s both,shake .28s 1.12s both}
.sub{animation:up .5s cubic-bezier(.16,1,.3,1) 1.4s both}
.price .ch{opacity:0;animation:pop .28s cubic-bezier(.2,1.5,.4,1) both;animation-delay:calc(1.8s + var(--i)*.09s)}@keyframes pop{from{opacity:0;transform:scale(.2) translateY(60px)}to{opacity:1;transform:none}}
.deal>div:last-child{animation:up .5s cubic-bezier(.16,1,.3,1) 2.6s both}
.footer{animation:bar .55s cubic-bezier(.16,1,.3,1) 3.0s both}@keyframes bar{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0)}}
.footer>*{animation:fade .4s 3.45s both}
.cta{animation:fade .4s 3.45s both,nudge .6s 4.0s 3}@keyframes nudge{0%,100%{translate:0}50%{translate:14px 0}}""",
        r"""chars('.price')""",
    ),
    "c2": (
        "tape",
        "Label printer",
        1,
        r""".hook div{animation:print .7s linear both}.hook div:nth-child(1){animation-delay:.3s}.hook div:nth-child(2){animation-delay:1.1s}
@keyframes print{from{clip-path:inset(-10% 100% -20% -2%)}to{clip-path:inset(-10% -3% -20% -2%)}}
.hook div.y{animation:print .7s linear 1.1s both,flash .5s 1.85s both}@keyframes flash{0%,100%{filter:none}40%{filter:brightness(1.6)}}
.sub{animation:fade .6s 2.0s both}
.deal{overflow:hidden;padding:14px 8px 8px 0;margin-top:22px}
.price{animation:lift .6s cubic-bezier(.16,1,.3,1) 2.4s both}@keyframes lift{from{transform:translateY(260px) skewY(8deg)}to{transform:none}}
.deal>div:last-child{animation:lift .6s cubic-bezier(.16,1,.3,1) 2.65s both}
.footer{animation:drawer .6s cubic-bezier(.16,1,.3,1) 3.2s both}@keyframes drawer{from{transform:translateY(520px)}to{transform:none}}
.cta{animation:nudge .6s 4.0s 3}@keyframes nudge{0%,100%{translate:0}50%{translate:14px 0}}""",
        r"""""",
    ),
    "c3": (
        "tape",
        "Handheld drop + stamp",
        3,
        r"""#bg{animation:hand 6s ease-in-out both}@keyframes hand{0%{transform:scale(1.1) translate(0,0) rotate(0)}25%{transform:scale(1.1) translate(-14px,10px) rotate(.5deg)}50%{transform:scale(1.09) translate(10px,-8px) rotate(-.4deg)}75%{transform:scale(1.08) translate(-8px,-6px) rotate(.3deg)}100%{transform:scale(1.07) translate(0,0) rotate(0)}}
.hook div{transform-origin:left top;animation:drop .6s both}.hook div:nth-child(1){animation-delay:.3s}.hook div:nth-child(2){animation-delay:.7s}
@keyframes drop{0%{opacity:0;transform:translateY(-900px) rotate(-14deg)}1%{opacity:1}60%{transform:translateY(0) rotate(4deg)}80%{transform:rotate(-2deg)}100%{opacity:1;transform:none}}
.sub{animation:up .5s cubic-bezier(.16,1,.3,1) 1.5s both}
.price{transform-origin:left center;animation:stamp .35s cubic-bezier(.3,0,.2,1) 2.0s both}@keyframes stamp{0%{opacity:0;transform:scale(2.8) rotate(-9deg)}70%{opacity:1;transform:scale(.93)}100%{opacity:1;transform:none}}
#flyer{animation:shake .32s 2.28s both}
.deal>div:last-child{animation:up .5s cubic-bezier(.16,1,.3,1) 2.6s both}
.footer{animation:up .55s cubic-bezier(.16,1,.3,1) 3.0s both}
.cta{animation:nudge .6s 3.8s 4}@keyframes nudge{0%,100%{translate:0}50%{translate:14px 0}}""",
        r"""""",
    ),
    "c4": (
        "tape",
        "Glitch",
        3,
        r"""#bg{animation:bgg .9s steps(1) .1s both}@keyframes bgg{0%{translate:0;filter:var(--grade,contrast(1.1) saturate(1.2))}15%{translate:-30px 0;filter:hue-rotate(60deg) contrast(1.5)}30%{translate:24px 0;filter:var(--grade,contrast(1.1) saturate(1.2))}45%{translate:-12px 0;filter:hue-rotate(-40deg) saturate(2)}60%,100%{translate:0;filter:var(--grade,contrast(1.1) saturate(1.2))}}
.hook div{animation:glitch .6s steps(1) both}.hook div:nth-child(1){animation-delay:.5s}.hook div:nth-child(2){animation-delay:1.0s}
@keyframes glitch{0%{opacity:0}5%{opacity:1;clip-path:inset(60% 0 10% 0);transform:translateX(-60px);filter:drop-shadow(14px 0 #f0f) drop-shadow(-14px 0 #0ff)}20%{opacity:1;clip-path:inset(10% 0 55% 0);transform:translateX(40px);filter:drop-shadow(14px 0 #f0f) drop-shadow(-14px 0 #0ff)}35%{opacity:1;clip-path:inset(40% 0 25% 0);transform:translateX(-24px);filter:drop-shadow(-10px 0 #f0f) drop-shadow(10px 0 #0ff)}50%{opacity:1;clip-path:inset(0 0 60% 0);transform:translateX(26px);filter:drop-shadow(8px 0 #f0f) drop-shadow(-8px 0 #0ff)}65%{opacity:1;clip-path:inset(-20%);transform:translateX(-10px);filter:drop-shadow(6px 0 #f0f) drop-shadow(-6px 0 #0ff)}80%{opacity:1;clip-path:inset(-20%);transform:translateX(5px);filter:none}100%{opacity:1;clip-path:inset(-20%);transform:none;filter:none}}
.sub{animation:fade .4s 1.7s both}
.price{animation:glitch .5s steps(1) 2.1s both}
.deal>div:last-child{animation:fade .4s 2.6s both}
.footer{animation:glitch .5s steps(1) 3.0s both}
#flyer{animation:shake .25s 1.5s both}
.cta{animation:nudge .6s 3.9s 3}@keyframes nudge{0%,100%{translate:0}50%{translate:14px 0}}""",
        r"""""",
    ),
    "c5": (
        "tape",
        "3D swing-in",
        1,
        r"""#flyer{perspective:1400px}
#bg{animation:drift 6s ease-in-out both}@keyframes drift{from{transform:scale(1.12) translateX(-30px)}to{transform:scale(1.06) translateX(20px)}}
#text{transform-style:preserve-3d;transform-origin:0 50%;animation:swing3 1.2s cubic-bezier(.16,1,.3,1) .3s both,float 3.5s ease-in-out 1.6s both}
@keyframes swing3{from{opacity:0;transform:rotateY(75deg) translateZ(200px)}to{opacity:1;transform:none}}
@keyframes float{0%,100%{translate:0 0;rotate:y 0deg}50%{translate:-8px -8px;rotate:y -4deg}}
.hook div{animation:pushz .7s cubic-bezier(.2,1.5,.4,1) both}.hook div:nth-child(1){animation-delay:.5s}.hook div:nth-child(2){animation-delay:.75s}
@keyframes pushz{from{transform:translateZ(-400px) translateX(200px);opacity:0}to{transform:none;opacity:1}}
.sub{animation:fade .5s 1.5s both}
.price{transform-origin:left center;animation:stamp .35s cubic-bezier(.3,0,.2,1) 2.0s both}@keyframes stamp{0%{opacity:0;transform:scale(2.8) rotate(-9deg)}70%{opacity:1;transform:scale(.93)}100%{opacity:1;transform:none}}
.deal>div:last-child{animation:up .5s cubic-bezier(.16,1,.3,1) 2.5s both}
.footer{animation:bar .55s cubic-bezier(.16,1,.3,1) 2.9s both}@keyframes bar{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0)}}""",
        r"""""",
    ),
}

LOOK = re.compile(r"""id=["']flyer["'][^>]*\bdata-look=["'](poster|card|tape)["']|data-look=["'](poster|card|tape)["'][^>]*id=["']flyer["']""")


def look_of(flyer_html: str) -> str | None:
    """'poster', 'card' or 'tape' when the flyer was built from one of the three looks."""
    m = LOOK.search(flyer_html)
    return (m.group(1) or m.group(2)) if m else None


def fits(motion: str, flyer_html: str) -> bool:
    """Whether a flyer has what this animation needs (roll words, a spot to circle)."""
    if motion == "a3":
        return bool(re.search(r"""data-roll=["'][^"'|]+\|?""", flyer_html))
    if motion == "b4":
        return bool(re.search(r"""data-spot=["']\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*\d+""", flyer_html))
    return True


# The styles a customer can tick on the order form (site/lib/styles.js lists the same ids). The
# marker circle is left out: it only suits a photo where the problem is one small spot.
PICKABLE = tuple(k for k in sorted(MOTIONS) if k != "b4")


def wanted(styles: object) -> list[str]:
    """The styles a customer ticked, as ids we know, in their order, each once. Takes the order's
    list (or a comma-separated string) and drops anything that is not a style on the form."""
    raw = styles.split(",") if isinstance(styles, str) else styles if isinstance(styles, (list, tuple)) else []
    out: list[str] = []
    for x in raw:
        k = str(x).strip().lower()
        if k in PICKABLE and k not in out:
            out.append(k)
    return out


def looks_for(styles: list[str]) -> list[str]:
    """The looks those styles belong to, in the customer's order, each once."""
    out: list[str] = []
    for k in styles:
        if MOTIONS[k][0] not in out:
            out.append(MOTIONS[k][0])
    return out


def choose(flyer_html: str, seed: str = "", allowed: list[str] | tuple[str, ...] = ()) -> str | None:
    """The animation for this flyer: one that suits its look, the same one every time for the same
    flyer, spread across flyers so they do not all move alike. None for a flyer with no look.
    ``allowed`` are the styles the customer ticked: one of those is used when any suits the
    flyer's look, otherwise the choice is ours as usual."""
    look = look_of(flyer_html)
    if not look:
        return None
    ticked = [k for k in allowed if k in MOTIONS and MOTIONS[k][0] == look and fits(k, flyer_html)]
    pool = ticked or [k for k, m in sorted(MOTIONS.items()) for _ in range(m[2]) if m[0] == look and fits(k, flyer_html)]
    if not pool:
        return None
    n = int(hashlib.sha256((seed or flyer_html).encode()).hexdigest()[:8], 16)
    return pool[n % len(pool)]


def block(motion: str) -> str:
    """The <style> and <script> that add one animation to a flyer."""
    _, _, _, css, js = MOTIONS[motion]
    script = (
        "(()=>{const run=()=>{" + HELPERS + ";try{" + js + "}catch(e){}document.body.dataset.motion='" + motion + "'};"
        "(document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve()).then(()=>setTimeout(run,60))})()"
    )
    return f'<style id="motion" data-motion="{motion}">{BASE}\n{css}</style><script id="motion-js">{script}</script>'
