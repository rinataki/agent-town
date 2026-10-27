"""Optional browser checks for the floating widget (index.html?widget).
Run: python3 -m pip install playwright && python3 -m playwright install chromium
     python3 test/widget.browser.py [screenshot-dir]
Uses intercepted fixture responses and a fake Mac app bridge; no local town data needed.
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
agents[2]['pr'] = 412; agents[2]['prState'] = 'OPEN'
DATA = dict(demo=False, agents=agents, links=[], quests={k: True for k in ["grow", "tabs", "ground", "wake", "phone", "routine"]}, todos=[])
# The Mac app's WKScriptMessageHandler, faked: every message lands in window.__msgs.
BRIDGE = 'window.EventSource=class{};window.__msgs=[];window.webkit={messageHandlers:{agentTown:{postMessage:m=>window.__msgs.push(m)}}};'


def run():
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=['--no-sandbox']); errors = []

        def page(scheme='light', bridge=True, state=None, reduced=False):
            c = b.new_context(viewport=dict(width=360, height=520), color_scheme=scheme, reduced_motion='reduce' if reduced else 'no-preference')
            p = c.new_page(); p.on('pageerror', lambda e: errors.append(str(e)))
            p.add_init_script(BRIDGE if bridge else 'window.EventSource=class{};')
            st = state if state is not None else json.loads(json.dumps(DATA))
            def route(r):
                u = r.request.url
                if '/data.json' in u: r.fulfill(json=st)
                elif u.split('?')[0].endswith('/'): r.fulfill(body=HTML, content_type='text/html')
                else: r.fulfill(status=404, body='')
            p.route('http://t.test/**', route); p.goto('http://t.test/?widget'); p.wait_for_function('loaded&&agents.length===13'); p.wait_for_timeout(300)
            return p, st

        msgs = lambda p, kind: p.evaluate(f'window.__msgs.filter(m=>m.widget==="{kind}")')

        p, st = page()
        # Widget mode: the town, toolbar and right panel are gone; the page is see-through for the native glass.
        assert p.evaluate('WIDGET') and p.locator('#stage').is_hidden() and p.locator('aside').is_hidden()
        assert p.evaluate('getComputedStyle(document.body).backgroundColor') in ('rgba(0, 0, 0, 0)', 'transparent')
        # The canvas never animates in the widget: frame() doesn't run.
        t0 = p.evaluate('T'); p.wait_for_timeout(300); assert p.evaluate('T') == t0 == 0
        # Collapsed pill: who needs you, with their faces.
        assert '2 need you' in p.locator('.wpill').inner_text()
        assert p.locator('.wpill .wmini').count() == 2
        assert p.locator('.wpanel').evaluate('e=>getComputedStyle(e).opacity') == '0'
        s = msgs(p, 'size')[-1]; assert s['open'] is False and s['h'] == 40 and 120 < s['w'] < 260, s
        assert msgs(p, 'need')[-1]['n'] == 2
        if SHOTS: p.locator('#widget').screenshot(path=f'{SHOTS}/pill.png', omit_background=True)
        # Expand: same breakdown as the right panel, busiest-needing neighborhood first.
        p.click('.wpill'); p.wait_for_timeout(350)
        assert p.locator('#widget').get_attribute('data-open') == 'true'
        s = msgs(p, 'size')[-1]; assert s['open'] is True and s['w'] == 304 and s['h'] > 200, s
        assert p.locator('.whood').count() == 5 and p.locator('#widget .face[data-id]').count() == 13
        assert '2 need you' in p.locator('.wneed').inner_text()
        assert p.locator('.whood').first.locator('.badge').count() == 1
        assert 'snoozing' in p.locator('.wlegend').inner_text()
        if SHOTS: p.screenshot(path=f'{SHOTS}/panel-light.png', omit_background=True, clip=dict(x=360 - 304, y=0, width=304, height=s['h']))
        # A face asks the app to open the town on that citizen.
        p.locator('#widget .face[data-id="kite-mobile/fix/string-tangle"]').click()
        assert msgs(p, 'open')[-1]['id'] == 'kite-mobile/fix/string-tangle'
        p.click('[data-w="need"]'); assert msgs(p, 'open')[-1]['id'] == 'pixel-bakery/fix/croissant-overflow'
        p.click('[data-w="app"]'); assert msgs(p, 'open')[-1]['id'] is None
        # Unfold a neighborhood: one row per citizen with branch, status, PR and time; needs-you first.
        assert p.locator('.wrow').count() == 0
        p.click('.whood[data-k] .hh >> nth=0'); p.wait_for_timeout(250)
        first = p.locator('.whood').first
        assert first.get_attribute('class').endswith('open') and first.locator('.hh').get_attribute('aria-expanded') == 'true'
        assert first.locator('.wrow').count() == 5 and first.locator('.face').count() == 0
        rows = first.locator('.wrow').all_inner_texts()
        assert any(r.startswith('fix/croissant-overflow') and 'Needs you' in r for r in rows), rows
        assert any('PR #412' in r for r in rows) and all('ago' in r for r in rows), rows
        assert rows.index(next(r for r in rows if 'Idle' in r)) > rows.index(next(r for r in rows if 'Needs you' in r))  # busiest first, like the panel
        # Other neighborhoods stay folded; a row opens the town on that citizen.
        assert p.locator('.whood.open').count() == 1 and p.locator('.wrow').count() == 5
        p.locator('.wrow[data-id="pixel-bakery/chore/bump-oven-deps"]').click()
        assert msgs(p, 'open')[-1]['id'] == 'pixel-bakery/chore/bump-oven-deps'
        if SHOTS: p.screenshot(path=f'{SHOTS}/panel-expanded.png', omit_background=True, clip=dict(x=360 - 304, y=0, width=304, height=msgs(p, 'size')[-1]['h']))
        # It stays unfolded after a refresh of the data, and after a reload.
        p.evaluate('poll(true)'); p.wait_for_timeout(150); assert p.locator('.wrow').count() == 5
        assert json.loads(p.evaluate('localStorage.getItem("agentTownWidgetExp")')) == ['d0']
        p.reload(); p.wait_for_function('loaded&&agents.length===13'); p.wait_for_timeout(300)
        assert p.locator('.whood.open').count() == 1 and p.locator('.wrow').count() == 5
        # Fold it back.
        p.click('.whood.open .hh'); p.wait_for_timeout(250)
        assert p.locator('.whood.open').count() == 0 and p.locator('.wrow').count() == 0 and p.locator('#widget .face[data-id]').count() == 13
        # The open state survives reloads (the app reloads the widget after updates).
        assert p.evaluate('localStorage.getItem("agentTownWidgetOpen")') == '1'
        # Corners: the app says where the panel sits; content anchors to that corner.
        p.evaluate('agentTownWidgetCorner("bl")'); assert p.locator('#widget').get_attribute('data-corner') == 'bl'
        assert p.locator('.wpanel').evaluate('e=>getComputedStyle(e).left') == '0px'
        p.evaluate('agentTownWidgetCorner("nope")'); assert p.locator('#widget').get_attribute('data-corner') == 'bl'
        # Dragging the header hands off to the app after 4px; a drag is not a click.
        box = p.locator('.whead .ttl').bounding_box(); x, y = box['x'] + 5, box['y'] + 5
        p.mouse.move(x, y); p.mouse.down(); p.mouse.move(x + 2, y); assert not msgs(p, 'drag')
        p.mouse.move(x + 30, y + 20); p.mouse.up(); assert len(msgs(p, 'drag')) == 1 and len(msgs(p, 'dragEnd')) == 1
        # Dragging a neighborhood header also moves the panel, and doesn't unfold it.
        box = p.locator('.whood .nm').first.bounding_box(); x, y = box['x'] + 5, box['y'] + 5
        p.mouse.move(x, y); p.mouse.down(); p.mouse.move(x + 30, y + 20); p.mouse.up(); p.wait_for_timeout(100)
        assert len(msgs(p, 'drag')) == 2 and p.locator('.whood.open').count() == 0
        # Collapse; Esc also collapses.
        p.click('[data-w="collapse"]'); p.wait_for_timeout(250); assert msgs(p, 'size')[-1]['open'] is False
        p.click('.wpill'); p.keyboard.press('Escape'); assert p.locator('#widget').get_attribute('data-open') == 'false'
        # Someone new needs you: their face drops in, one ring pulse, the app hears the new count.
        st['agents'][0]['status'] = 'waiting'; p.evaluate('poll(true)'); p.wait_for_timeout(200)
        assert '3 need you' in p.locator('.wpill').inner_text() and msgs(p, 'need')[-1]['n'] == 3
        assert p.locator('.wpill .wmini.drop').count() == 1 and p.locator('.wping.go').count() == 1
        p.evaluate('poll(true)'); p.wait_for_timeout(100); assert p.locator('.wmini.drop').count() == 0  # only once
        # Nobody needs you: a calm pill with just the count.
        for a in st['agents']:
            if a['status'] == 'waiting': a['status'] = 'working'
        p.evaluate('poll(true)'); p.wait_for_timeout(100)
        assert '13 citizens' in p.locator('.wpill').inner_text() and p.locator('.wpill .wmini').count() == 0
        # Town closed: the pill says so instead of showing stale faces.
        p.route('http://t.test/data.json', lambda r: r.fulfill(status=500, body=''))
        p.evaluate('poll(true)'); p.wait_for_timeout(100); assert 'asleep' in p.locator('.wpill').inner_text()
        p.close()

        p, _ = page(scheme='dark'); p.click('.wpill'); p.wait_for_timeout(350)
        h = msgs(p, 'size')[-1]['h']
        if SHOTS: p.screenshot(path=f'{SHOTS}/panel-dark.png', omit_background=True, clip=dict(x=360 - 304, y=0, width=304, height=h))
        p.close()

        # Reduced motion: arrivals fade instead of dropping.
        p, st = page(reduced=True); st['agents'][0]['status'] = 'waiting'; p.evaluate('poll(true)'); p.wait_for_timeout(50)
        assert p.locator('.wmini.drop').first.evaluate('e=>getComputedStyle(e).animationName') == 'wfade'
        p.close()

        # Opened in a plain browser (no app): still renders; faces fall back to opening the town page.
        p, _ = page(bridge=False); p.click('.wpill'); p.wait_for_timeout(300)
        assert p.locator('.whood').count() == 5
        p.locator('#widget .face[data-id]').first.click(); p.wait_for_url('http://t.test/'); p.close()

        # The normal town page is unchanged: no widget, canvas animating.
        p = b.new_context(viewport=dict(width=1280, height=800)).new_page(); p.on('pageerror', lambda e: errors.append(str(e)))
        p.add_init_script('window.EventSource=class{};')
        p.route('http://t.test/**', lambda r: r.fulfill(json=DATA) if '/data.json' in r.request.url else r.fulfill(body=HTML, content_type='text/html') if r.request.url.endswith('/') else r.fulfill(status=404, body=''))
        p.goto('http://t.test/'); p.wait_for_function('loaded&&agents.length===13'); p.wait_for_timeout(300)
        assert not p.evaluate('WIDGET') and p.locator('#widget').is_hidden() and p.locator('#stage').is_visible() and p.evaluate('T') > 0
        assert p.evaluate('agentTownFocus("kite-mobile/fix/string-tangle")') and p.evaluate('sel&&sel.id==="kite-mobile/fix/string-tangle"')
        assert p.evaluate('agentTownFocus("missing")') is False
        # The canvas follows the town area even when the window itself doesn't resize
        # (the side panel appearing late, WebKit laying out after first paint).
        assert p.evaluate('document.getElementById("c").width') == p.evaluate('stage.clientWidth*DPR')
        p.evaluate('document.querySelector("aside").style.display="none"'); p.wait_for_timeout(200)
        assert p.evaluate('stage.clientWidth') == 1280 and p.evaluate('document.getElementById("c").width') == p.evaluate('1280*DPR')
        p.close(); b.close()
        assert not errors, errors
        print('PASS: widget mode hides the town, no frame loop, pill/needs, expand/collapse sizes, faces open the app, unfold a neighborhood into rows (branch/status/PR/time, busiest first, persists, drag still works), corners, drag handoff, arrivals, calm/asleep, dark, reduced motion, browser fallback, main page unchanged and canvas tracks the town area; no page errors')


if __name__ == '__main__': run()
