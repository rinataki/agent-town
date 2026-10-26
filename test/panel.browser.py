"""Optional browser checks for the header bar, right panel and Add todo button.
Run: python3 -m pip install playwright && python3 -m playwright install chromium
     python3 test/panel.browser.py
Uses intercepted fixture responses; no local town data needed.
"""
import json, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

HTML = (Path(__file__).resolve().parents[1] / 'public/index.html').read_text()
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
REPOS = {"pixel-bakery": ["feat/sourdough-timer", "fix/croissant-overflow", "chore/bump-oven-deps", "feat/gluten-free", "design/pastry-case"],
         "moonbase-api": ["perf/lunar-cache", "feat/oxygen-quota", "fix/crater-pagination"],
         "kite-mobile": ["feat/wind-forecast", "fix/string-tangle"], "rocket-docs": ["feat/search-stars", "docs/launch-checklist"], "garden-cli": ["feat/compost"]}
ST = ["working", "waiting", "review", "working", "idle", "working", "shipped", "snoozing", "waiting", "review", "working", "idle", "shipped"]
agents = []
for r, bs in REPOS.items():
    for b in bs:
        agents.append(dict(id=f"{r}/{b}", repo=r, title=b, branch=b, status=ST[len(agents)], last="2026-10-25T21:00:00Z", path=f"~/code/{r}"))
DATA = dict(demo=False, agents=agents, links=[], quests={k: True for k in ["grow", "tabs", "ground", "wake", "phone", "routine"]},
            todos=[dict(id="t1", title="Ship the sourdough timer", area="pixel-bakery", done=False),
                   dict(id="t2", title="Fix crater pagination", area="moonbase-api", due="2026-10-24", done=False),
                   dict(id="t3", title="Book dentist", area=None, done=False)])

def run():
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=['--no-sandbox']); errors = []
        def page(w=1440, h=900, scheme='light'):
            c = b.new_context(viewport=dict(width=w, height=h), color_scheme=scheme); p = c.new_page()
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.add_init_script('window.EventSource=class{};')
            state = json.loads(json.dumps(DATA))
            def route(r):
                u = r.request.url
                if u.endswith('/'): r.fulfill(body=HTML, content_type='text/html')
                elif 'data.json' in u: r.fulfill(json=state)
                elif u.endswith('/api/todo/add'):
                    t = dict(r.request.post_data_json, id=f"n{len(state['todos'])}", done=False); state['todos'].append(t); r.fulfill(json={'ok': True, 'todo': t})
                else: r.fulfill(status=404, body='')
            p.route('http://t.test/**', route); p.goto('http://t.test/'); p.wait_for_function('loaded&&agents.length===13'); p.wait_for_timeout(300)
            return p

        p = page()
        # Header: one bar; old buttons gone; display prefs and Close town live in Settings.
        for gone in ['#bLabels', '#bNames', '#cities', '#stats']: assert p.locator(gone).count() == 0, gone
        assert p.locator('#citySel option').count() == 4 and p.locator('#citySel').input_value() == 'sf'
        assert p.locator('#bClose').is_hidden()
        p.click('#bSettings'); p.wait_for_timeout(200)
        assert p.locator('#bClose').is_visible() and p.evaluate('document.activeElement.id') == 'setLabels'
        p.click('#setNames'); assert p.evaluate('showNames')
        p.click('#setLabels'); assert not p.evaluate('showLabels')
        p.keyboard.press('Escape'); p.wait_for_timeout(200); assert p.locator('#bClose').is_hidden()
        p.select_option('#citySel', 'tokyo'); assert p.evaluate('THEME===CITIES.tokyo')
        p.select_option('#citySel', 'sf')
        # Jump search: ⌘K focuses, arrows + Enter fly to the match.
        p.keyboard.press('Meta+k' if sys.platform == 'darwin' else 'Control+k')
        assert p.evaluate('document.activeElement.id') == 'jump'
        p.keyboard.type('crater'); p.wait_for_timeout(100)
        assert p.locator('#jumpList .opt').count() == 2  # the citizen and the todo
        p.keyboard.press('ArrowDown'); p.keyboard.press('Enter')
        assert p.evaluate('sel&&sel.isSite&&sel.id==="t2"')
        p.click('#cx')
        p.locator('#jump').fill('zzz'); p.locator('#jump').focus(); p.wait_for_timeout(50)
        assert 'No matches' in p.locator('#jumpList').inner_text()
        p.keyboard.press('Escape'); assert p.locator('#jumpList').is_hidden()
        # Panel: needs-you strip, cards ordered by who needs you, faces select citizens.
        assert '2 need you' in p.locator('.needs').inner_text()
        order = p.eval_on_selector_all('.hood', 'e=>e.map(x=>x.dataset.hood)')
        assert len(order) == 6 and order[-1] == 'personal'
        assert p.locator('.hood').first.locator('.badge').count() == 1
        assert p.locator('.face[data-id]').count() >= 13
        p.locator('.hood .face[data-id="kite-mobile/fix/string-tangle"]').click()
        assert p.evaluate('sel&&sel.id==="kite-mobile/fix/string-tangle"')
        assert p.locator('.hood .face.sel').count() == 1
        p.click('#cx')
        # Todos sit inside their neighborhood's card; personal todos in Personal.
        assert p.locator('.hood[data-hood="personal"] .row[data-site="t3"]').count() == 1
        assert 'late' in p.locator(".row[data-site=\"t2\"]").inner_text()
        # Folding a card persists across reloads.
        k = order[0]; p.click(f'.hood[data-hood="{k}"] .fold'); assert 'folded' in p.get_attribute(f'.hood[data-hood="{k}"]', 'class')
        p.reload(); p.wait_for_function('loaded&&agents.length===13'); assert 'folded' in p.get_attribute(f'.hood[data-hood="{k}"]', 'class')
        p.click(f'.hood[data-hood="{k}"] .fold')
        # Add todo: floating entry point, N shortcut, chips, Esc, add closes it and flashes the card.
        assert p.locator('#addTodo').is_hidden()
        p.keyboard.press('n'); p.wait_for_timeout(250)
        assert p.locator('#addTodo').is_visible() and p.evaluate('document.activeElement.id') == 'atTitle'
        assert p.locator('#atChips label').count() == 11 and p.locator('#atAdd').is_disabled()
        p.keyboard.press('Escape'); p.wait_for_timeout(200); assert p.locator('#addTodo').is_hidden() and p.evaluate('document.activeElement.id') == 'addEntry'
        p.click('#addEntry'); p.locator('#atChips label', has_text='rocket-docs').click()
        assert 'rocket-docs' in p.locator('#atHint').inner_text()
        p.locator('#atTitle').fill('Write the FAQ')
        if SHOTS: p.screenshot(path=f'{SHOTS}/composer.png')
        p.keyboard.press('Enter'); p.wait_for_function('!addingTodo'); p.wait_for_timeout(400)
        assert p.locator('#addTodo').is_hidden()
        assert p.locator('.hood[data-hood].flash, .hood[data-hood] .task-new').count() >= 1
        assert p.locator('.hood .task-new').inner_text().startswith('Write the FAQ')
        # Typing in the jump box must not trigger N.
        p.locator('#jump').focus(); p.keyboard.type('n'); assert p.locator('#addTodo').is_hidden(); p.keyboard.press('Escape')
        p.wait_for_timeout(2600)
        if SHOTS: p.screenshot(path=f'{SHOTS}/desktop.png')
        p.close()

        p = page(scheme='dark')
        if SHOTS: p.screenshot(path=f'{SHOTS}/dark.png')
        p.close()

        p = page(390, 844)
        boxes = p.evaluate('["title","tools","addSlot"].map(i=>{const r=document.getElementById(i).getBoundingClientRect();return [r.left,r.top,r.right,r.bottom]})')
        assert boxes[1][0] >= 0 and boxes[1][2] <= 390, boxes
        assert boxes[1][1] >= boxes[0][3] - 2, ('bar overlaps title', boxes)
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        p.click('#addEntry'); p.wait_for_timeout(250)
        r = p.locator('#addTodo').bounding_box(); assert r['x'] >= 0 and r['x'] + r['width'] <= 390 and r['y'] >= 0, r
        if SHOTS: p.screenshot(path=f'{SHOTS}/mobile.png')
        p.close(); b.close()
        assert not errors, errors
        print('PASS: header bar, settings, city, jump search, panel order/faces/fold, add todo flow, N shortcut, dark, mobile; no page errors')

if __name__ == '__main__': run()
