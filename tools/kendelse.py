"""Masterens kendelse – fast skabelon til protester i julefrokost-spillet.

Opbygning (altid den samme):
  ⚖️ MASTEREN ⚖️
  KENDELSE I SAGEN
  <Klager> mod <Opgave>            (rød undertitel)
  Klagers påstand:   <påstand>     (det forkerte tal streget ud med rødt)
  Masteren:          <begrundelse>
  <grøn forklaringslinje>
  <midterfelt: illustration der viser facit – fx kalender med gavedage>
  <mørk boks med facit ✔>
  <Afgørelse> + <underlinje> + "— Masteren, dommer"
  Rødt stempel (AFVIST / GODKENDT) nederst til højre, dommerhammer øverst til højre.

Brug:  python3 kendelse.py   (ret felterne i CASE nedenfor; midterfeltet tegnes i middle())
Kræver playwright (chromium). Gemmer kendelse.png (1080×1080).
"""
import asyncio

CASE = {
    "klager_mod": "Kim mod Gavelavinen 🎁",
    "paastand": "22 × 23 / 2 = ",
    "paastand_forkert": "253",
    "begrundelse": "Gaver fra I DAG til OG MED juleaften",
    "forklaring": "2. december → 24. december = 23 gavedage",
    "facit": "23 × 24 / 2 = 276 ✔",
    "afgoerelse": "Protesten afvises.",
    "underlinje": "Selvtilliden bevares dog. 🎁🧮",
    "stempel": "AFVIST",          # eller "GODKENDT"
    "stempel_farve": "#c8102e",   # grøn ved godkendt: "#2e8b57"
    "godkendt": False,            # True: påstanden vises grøn med ✔ i stedet for overstreget
    "midte": None,                # egen SVG til midterfeltet (y ≈ 500–760); None = kalenderen
}

def middle():
    """Midterfeltet (y ≈ 500–760). Her: kalender 2.–24. dec. med gavenumre."""
    out = ""
    for i, d in enumerate(range(2, 25)):
        x = 78 + (i % 12) * 78; y = 520 + (i // 12) * 120
        hl = d in (2, 24)
        out += f'''<g transform="translate({x},{y})"><rect width="70" height="100" rx="10" fill="{'#f3d36b' if hl else '#fff'}" stroke="#1a1a1a" stroke-width="3"/>
<rect width="70" height="26" rx="10" fill="#c8102e"/><rect y="14" width="70" height="12" fill="#c8102e"/>
<text x="35" y="20" text-anchor="middle" font-size="15" font-weight="900" fill="#fff">DEC</text>
<text x="35" y="58" text-anchor="middle" font-size="30" font-weight="900" fill="#1a1a1a">{d}</text>
<text x="35" y="88" text-anchor="middle" font-size="18" font-weight="800" fill="#2e8b57">🎁{i+1}</text></g>'''
    return out

def svg(c):
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080" font-family="Inter,Helvetica,Arial,sans-serif">
<rect width="1080" height="1080" fill="#0f2a1f"/>
<g transform="rotate(-1.2 540 540)">
<rect x="40" y="40" width="1000" height="1000" rx="18" fill="#f7f1e1" stroke="#d4af37" stroke-width="10"/>
<text x="540" y="128" text-anchor="middle" font-size="30" font-weight="800" fill="#7a5d12" letter-spacing="6">⚖️  MASTEREN  ⚖️</text>
<text x="540" y="200" text-anchor="middle" font-size="66" font-weight="900" fill="#1a1a1a">KENDELSE I SAGEN</text>
<text x="540" y="262" text-anchor="middle" font-size="40" font-weight="800" fill="#c8102e">{c["klager_mod"]}</text>
<line x1="120" y1="295" x2="960" y2="295" stroke="#d4af37" stroke-width="4"/>
<text x="120" y="352" font-size="30" font-weight="700" fill="#333">Klagers påstand:</text>
<text x="420" y="352" font-size="30" font-weight="900" fill="#1a1a1a">{c["paastand"]}{('<tspan fill="#2e8b57">' + c["paastand_forkert"] + ' ✔</tspan>') if c.get("godkendt") else ('<tspan text-decoration="line-through" fill="#c8102e">' + c["paastand_forkert"] + '</tspan>')}</text>
<text x="120" y="404" font-size="30" font-weight="700" fill="#333">Masteren:</text>
<text x="420" y="404" font-size="30" font-weight="900" fill="#1a1a1a">{c["begrundelse"]}</text>
<text x="540" y="478" text-anchor="middle" font-size="28" font-weight="800" fill="#2e8b57">{c["forklaring"]}</text>
{c.get("midte") or middle()}
<rect x="170" y="790" width="740" height="96" rx="20" fill="#0f2a1f"/>
<text x="540" y="856" text-anchor="middle" font-size="{54 if len(c["facit"]) <= 24 else 42}" font-weight="900" fill="#f3d36b">{c["facit"]}</text>
<text x="120" y="944" font-size="34" font-weight="900" fill="#1a1a1a">{c["afgoerelse"]}</text>
<text x="120" y="988" font-size="26" font-weight="700" fill="#555">{c["underlinje"]}</text>
<text x="120" y="1028" font-size="22" font-style="italic" fill="#555">— Masteren, dommer</text>
</g>
<g transform="translate({790 if len(c["stempel"]) <= 6 else 800},945) rotate(-12)" opacity=".9">
<rect x="{-170 if len(c["stempel"]) <= 6 else -205}" y="-62" width="{340 if len(c["stempel"]) <= 6 else 410}" height="124" rx="16" fill="none" stroke="{c["stempel_farve"]}" stroke-width="12"/>
<rect x="{-152 if len(c["stempel"]) <= 6 else -187}" y="-46" width="{304 if len(c["stempel"]) <= 6 else 374}" height="92" rx="10" fill="none" stroke="{c["stempel_farve"]}" stroke-width="4"/>
<text x="0" y="{26 if len(c["stempel"]) <= 6 else 22}" text-anchor="middle" font-size="{74 if len(c["stempel"]) <= 6 else 60}" font-weight="900" fill="{c["stempel_farve"]}" letter-spacing="{6 if len(c["stempel"]) <= 6 else 3}">{c["stempel"]}</text></g>
<text x="905" y="300" font-size="90">🔨</text>
</svg>'''

async def render(path="kendelse.png", case=None):
    from playwright.async_api import async_playwright
    html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0}</style></head><body>' + svg(case or CASE) + '</body></html>'
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={"width": 1080, "height": 1080})
        await pg.set_content(html); await pg.wait_for_timeout(300)
        await pg.screenshot(path=path); await b.close()

if __name__ == "__main__":
    asyncio.run(render())
