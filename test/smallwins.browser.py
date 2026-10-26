"""Optional browser checks for errands, gardens and grass (small wins).
Run: python3 -m pip install playwright && python3 -m playwright install chromium
     python3 test/smallwins.browser.py [screenshot-dir]
Uses intercepted fixture responses; no local town data needed.
"""
import json, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

HTML = (Path(__file__).resolve().parents[1] / 'public/index.html').read_text()
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
CATS = ["Home", "Health", "Admin", "Learning", "Social"]
AGENTS = [dict(id=f"{r}/{b}", repo=r, title=b, branch=b, status="working", last="2026-10-25T21:00:00Z", path=f"~/code/{r}")
          for r, b in [("pixel-bakery", "feat/timer"), ("pixel-bakery", "fix/oven"), ("moonbase-api", "perf/cache")]]
TODOS = [
    dict(id="r1", title="Ship the sourdough timer", area="pixel-bakery", done=False),
    dict(id="h1", title="Water the plants", area="Home", done=False),
    dict(id="h2", title="Take out recycling", area="home", done=False),  # tags match categories case-insensitively
    dict(id="p1", title="Reply to Sam", area=None, done=False),
    dict(id="u1", title="Odd tag", area="nowhere", done=False),  # unknown tag: Personal, not guessed
    dict(id="h3", title="Fix the drawer", area="Home", done=True, doneAt="2026-10-25T20:00:00Z"),
]
DATA = dict(demo=False, agents=AGENTS, links=[], quests={k: True for k in ["grow", "tabs", "ground", "wake", "phone", "morning"]},
            config=dict(city="sf", categories=CATS), todos=TODOS,
            smallWins=dict(total=9, byArea={"home": 5, "health": 2, "": 1, "pixel-bakery": 1}))

def run():
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=['--no-sandbox']); errors = []
        def page(data, reduced=False):
            c = b.new_context(viewport=dict(width=1440, height=900)); p = c.new_page()
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')
            p.add_init_script('window.EventSource=class{};')
            state = json.loads(json.dumps(data)); state['posts'] = []
            def route(r):
                u = r.request.url
                if u.endswith('/'): r.fulfill(body=HTML, content_type='text/html')
                elif 'data.json' in u: r.fulfill(json=state)
                elif u.endswith('/api/todo'):
                    body = r.request.post_data_json; state['posts'].append(body)
                    for t in state['todos']:
                        if t['id'] == body['id']:
                            t['done'] = body['done']; t['doneAt'] = '2026-10-25T23:00:00Z' if body['done'] else None
                            k = (t.get('area') or '').lower(); state['smallWins']['byArea'][k] = state['smallWins']['byArea'].get(k, 0) + (1 if body['done'] else -1)
                    r.fulfill(json={'ok': True})
                elif u.endswith('/api/todo/add'):
                    t = dict(r.request.post_data_json, id=f"n{len(state['todos'])}", done=False, source='TODO.md'); state['todos'].append(t); r.fulfill(json={'ok': True, 'todo': t})
                else: r.fulfill(status=404, body='')
            p.route('http://t.test/**', route); p.goto('http://t.test/'); p.wait_for_function('loaded&&agents.length===3'); p.wait_for_timeout(400)
            return p, state

        p, state = page(DATA)
        # Errands are sprouts in their garden; repo todos are still construction sites.
        site = lambda i: p.evaluate(f'(()=>{{const s=siteById.get("{i}");return s?{{personal:s.personal,g:s.g,off:!!s.offMap,d:s.d}}:null}})()')
        assert site("r1") == dict(personal=False, g=None, off=False, d=p.evaluate('slotOf["pixel-bakery"]')), site("r1")
        assert site("h1")["g"] == "Home" and not site("h1")["off"]
        assert site("h2")["g"] == "Home", "case-insensitive tag"
        assert site("p1")["g"] == "Personal" and site("u1")["g"] == "Personal", "unknown tags are not guessed into a category"
        # Each garden gets its own repo-free district.
        homes = p.evaluate('GHOME'); assert homes["Home"] != homes["Personal"], homes
        assert not p.evaluate('Object.values(GHOME).some(k=>DIST[k].name)'), "gardens avoid repo districts while there's room"
        # A finished errand leaves the map: not drawn, not pickable, but listed so it can be reopened.
        assert site("h3")["off"]
        assert p.locator('.hood[data-hood="g:Home"] .row[data-site="h3"]').count() == 1
        assert 'GRASS STAYS' in p.locator('.hood[data-hood="g:Home"]').inner_text()
        # Garden cards: Personal + categories with something in them; empty ones hidden.
        hoods = p.evaluate('[...document.querySelectorAll(".hood[data-hood]")].map(h=>h.dataset.hood)')
        for k in ["personal", "g:Home", "g:Health"]: assert k in hoods, (k, hoods)
        for k in ["g:Admin", "g:Learning", "g:Social"]: assert k not in hoods, (k, hoods)
        assert '🌱 5' in p.locator('.hood[data-hood="g:Home"] .hoodH').inner_text()
        assert '🌱 2' in p.locator('.hood[data-hood="g:Health"] .hoodH').inner_text(), "a garden with only grass still shows"
        # Grass: one tuft per win (repo wins excluded), four per cell, on cells no sprout uses.
        g = p.evaluate('GRASS.map(c=>({g:c.g,t:c.tufts,f:c.flowers,cell:c.cx+","+c.cy}))')
        tufts = lambda name: sum(c['t'] for c in g if c['g'] == name)
        assert (tufts("Home"), tufts("Health"), tufts("Personal")) == (5, 2, 1), g
        assert all(c['t'] <= 4 for c in g)
        used = set(p.evaluate('sites.filter(s=>!s.offMap).map(s=>s.cx+","+s.cy)'))
        assert not used & {c['cell'] for c in g}, "grass never sits under a sprout"
        # Marker and picking.
        assert p.evaluate('pick(...(()=>{const s=siteById.get("h3"),[x,y]=iso(s.x,s.y,0);return[x*cam.z+cam.ox,y*cam.z+cam.oy]})())?.id!=="h3"')
        if SHOTS:
            p.evaluate('(()=>{const s=siteById.get("h1");follow=s;})()'); p.wait_for_timeout(900); p.screenshot(path=f'{SHOTS}/garden.png')

        # Mark an errand done from its card: one POST, it leaves the map, grass pops in.
        p.evaluate('select(siteById.get("h1"),false)')
        assert 'Growing' in p.locator('#card').inner_text() and 'Home' in p.locator('#card').inner_text()
        p.click('#doneBtn'); p.wait_for_function('siteById.get("h1")&&siteById.get("h1").offMap', timeout=5000)
        assert state['posts'] == [dict(id="h1", done=True)]
        assert p.evaluate('GRASS.filter(c=>c.g==="Home").reduce((n,c)=>n+c.tufts,0)') == 6
        assert p.evaluate('GRASS.some(c=>c.g==="Home"&&c.pop)'), "the newest tuft pops in"
        # Reopen: grass goes back down, the sprout returns.
        p.evaluate('select(siteById.get("h1"),false)'); assert 'Reopen' in p.locator('#doneBtn').inner_text()
        p.click('#doneBtn'); p.wait_for_function('siteById.get("h1")&&!siteById.get("h1").offMap', timeout=5000)
        assert p.evaluate('GRASS.filter(c=>c.g==="Home").reduce((n,c)=>n+c.tufts,0)') == 5

        # Add an errand to a category from the composer. (The info card sits over the
        # composer when both are open; that predates this feature, so close it first.)
        p.click('#cx'); p.click('#addEntry'); p.locator('#atChips label', has_text='Health').click()
        assert 'Plants a sprout in Health' in p.locator('#atHint').inner_text()
        p.locator('#atChips label', has_text='pixel-bakery').click(); assert 'Breaks ground' in p.locator('#atHint').inner_text()
        p.locator('#atChips label', has_text='Health').click()
        p.locator('#atTitle').fill('Book dentist'); p.keyboard.press('Enter'); p.wait_for_function('!addingTodo'); p.wait_for_timeout(300)
        new = state['todos'][-1]; assert new['area'] == 'Health', new
        assert 'sprout planted' in p.locator('#receiptText').inner_text()
        assert site(new['id'])['g'] == 'Health'

        # 3D view renders sprouts and grass without errors.
        p.click('#b3d'); p.wait_for_timeout(1200); assert p.evaluate('V3.on')
        if SHOTS: p.screenshot(path=f'{SHOTS}/garden-3d.png')
        p.keyboard.press('Escape'); p.wait_for_timeout(400)

        # Lots of wins: drawing stays bounded (≤4 tufts and ≤4 flowers per cell), the count keeps going.
        big = json.loads(json.dumps(DATA)); big['smallWins'] = dict(total=5000, byArea={"home": 5000})
        p2, _ = page(big, reduced=True)
        cells = p2.evaluate('GRASS.filter(c=>c.g==="Home")')
        assert cells and all(c['tufts'] == 4 and c['flowers'] == 4 for c in cells), cells[:2]
        assert len(cells) <= p2.evaluate('(LOTS[GHOME.Home]||[]).length')
        assert '🌱 5000' in p2.locator('.hood[data-hood="g:Home"] .hoodH').inner_text()
        if SHOTS: p2.evaluate('follow=siteById.get("h1")'); p2.wait_for_timeout(900); p2.screenshot(path=f'{SHOTS}/meadow.png')

        # Older servers (no categories / smallWins in data) still work: defaults, no grass.
        old = json.loads(json.dumps(DATA)); del old['smallWins']; del old['config']
        p3, _ = page(old)
        assert p3.evaluate('CATS.length===5&&GRASS.length===0')
        assert site_g(p3, "h1") == "Home"

        assert not errors, errors
        print('smallwins browser checks passed')

def site_g(p, i): return p.evaluate(f'siteById.get("{i}").g')

if __name__ == '__main__': run()
