import sys, asyncio
sys.path.insert(0, '/home/claude/julefrokosten/tools')
import kendelse
def phone(x, name, ok):
    col = "#2e8b57" if ok else "#c8102e"
    return f'''<g transform="translate({x},515)">
<rect width="120" height="210" rx="20" fill="#1a1a1a"/><rect x="8" y="22" width="104" height="166" rx="10" fill="#e9e2cf"/>
<rect x="38" y="8" width="44" height="8" rx="4" fill="#444"/>
<rect x="14" y="40" width="92" height="56" rx="10" fill="#fff" stroke="{col}" stroke-width="4"/>
<text x="60" y="62" text-anchor="middle" font-size="16" font-weight="800" fill="#1a1a1a">🔔 20:00</text>
<text x="60" y="86" text-anchor="middle" font-size="22">{'✅' if ok else '❌'}</text>
<text x="60" y="150" text-anchor="middle" font-size="22" font-weight="900" fill="#1a1a1a">{name}</text>
<text x="60" y="176" text-anchor="middle" font-size="14" font-weight="800" fill="{col}">{'Modtaget' if ok else 'Intet bip'}</text></g>'''
names = [("Thomas",1),("Dennis",0),("Kim",1),("Jesper",1),("Søren",1),("Janus",1)]
mid = ''.join(phone(78 + i*155, n, ok) for i,(n,ok) in enumerate(names))
case = dict(kendelse.CASE,
    klager_mod="Dennis mod Notifikationen 📱",
    paastand="Ingen besked kl. 20:00 – ",
    paastand_forkert="korrekt",
    begrundelse="Notifikationen nåede ikke ud til Dennis",
    forklaring="Teknikken svigtede – ikke Dennis",
    midte=mid,
    facit="Dennis får en ny chance ✔",
    afgoerelse="Protesten godkendes.",
    underlinje="Masteren beklager. 🍺",
    stempel="GODKENDT", stempel_farve="#2e8b57", godkendt=True)
asyncio.run(kendelse.render('/home/claude/img/kendelse-godkendt-eksempel.png', case))
