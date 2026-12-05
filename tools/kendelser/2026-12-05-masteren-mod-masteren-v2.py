import sys, asyncio
sys.path.insert(0, '/home/claude/julefrokosten/tools')
import kendelse
word = "HUMANISTEN"
tiles = ""
for i, ch in enumerate(word):
    x = 95 + i * 90
    if ch == "I":
        tiles += f'''<g transform="translate({x},505)"><rect width="78" height="96" rx="12" fill="#fff" stroke="#c8102e" stroke-width="4" stroke-dasharray="10 7"/>
<text x="39" y="66" text-anchor="middle" font-size="52" font-weight="900" fill="#c8102e">?</text>
<text x="39" y="124" text-anchor="middle" font-size="17" font-weight="800" fill="#c8102e">skjult</text></g>'''
    else:
        tiles += f'''<g transform="translate({x},505)"><rect width="78" height="96" rx="12" fill="#2e8b57"/>
<text x="39" y="68" text-anchor="middle" font-size="54" font-weight="900" fill="#fff">{ch}</text></g>'''
mid = tiles + '''
<text x="540" y="672" text-anchor="middle" font-size="26" font-weight="700" fill="#1a1a1a">Kl. 09:26 leverede Janus et ord ud fra de 9 bogstaver,</text>
<text x="540" y="706" text-anchor="middle" font-size="26" font-weight="700" fill="#1a1a1a">der var tilgængelige. Havde I'et kunnet findes, vurderes</text>
<text x="540" y="740" text-anchor="middle" font-size="26" font-weight="700" fill="#1a1a1a">det, at Janus havde leveret det rigtige ord som den første.</text>'''
case = dict(kendelse.CASE,
    klager_mod="Masteren mod Masteren 🔎",
    paastand="Skattejagten: ",
    paastand_forkert="I'et var skjult",
    begrundelse="Bogstavet var umuligt at finde",
    forklaring="Janus fandt alle 9 bogstaver, der kunne findes",
    midte=mid,
    facit='<tspan x="540" dy="-20" font-size="36">Janus tildeles 1 point for ordet</tspan><tspan x="540" dy="44" font-size="36">+ 1 ekstra point for at være først ✔</tspan>',
    afgoerelse="Fejlen erkendes.",
    underlinje="Ære være Janus. 🕵️",
    stempel="GODKENDT", stempel_farve="#2e8b57", godkendt=True)
asyncio.run(kendelse.render('/home/claude/img/kendelse-masteren-mod-masteren-v2.png', case))
