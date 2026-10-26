"""Optional browser checks for repo categories (areas inside a monorepo).
Run: python3 -m pip install playwright && python3 -m playwright install chromium
     python3 test/categories.browser.py [screenshot-dir]
Uses intercepted fixture responses; no local town data needed.
"""
import json, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

HTML = (Path(__file__).resolve().parents[1] / 'public/index.html').read_text()
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
R = "tempohq-node"
def ag(repo, branch, cat=None, by=None, status="working"):
    a = dict(id=f"{repo}/{branch}", repo=repo, title=branch, branch=branch, status=status, last="2026-10-26T21:00:00Z", path=f"~/code/{repo}")
    if cat is not None or repo == R: a.update(category=cat, categoryBy=by)
    return a
AGENTS = [ag(R, "feat/billing-retry", "Billing", "branch"), ag(R, "feat/proration", "Billing", "folder"),
          ag(R, "fix/invoice-rounding", "Billing", "folder"),  # a fix/ branch: still on the Billing floor
          ag(R, "feat/usage-meter", "Billing", "folder", "idle"),
          ag(R, "feat/sso-login", "Auth", "branch"),  # only 1 in Auth: stays with its team, badge only
          ag(R, "fix/flaky-ci"), ag(R, "feat/onboarding"),
          ag(R, "feat/reports-export", "Reports", "branch"),  # a second small category: another section on Product Eng
          ag("kite-mobile", "feat/wind-forecast")]
TODOS = [dict(id="b1", title="Retry failed invoices", area=f"{R}/Billing", done=False),
         dict(id="b2", title="Lowercase tag works", area=f"{R}/billing", done=False),
         dict(id="u1", title="Unconfigured category", area=f"{R}/Growth", done=False),
         dict(id="r1", title="Plain repo todo", area=R, done=False),
         dict(id="h1", title="Water the plants", area="Home", done=False),
         dict(id="n1", title="Not a repo prefix", area="nowhere/Billing", done=False)]
DATA = dict(demo=False, agents=AGENTS, links=[], quests={k: True for k in ["grow", "tabs", "ground", "wake", "phone", "morning"]},
            config=dict(city="sf", categories=["Home", "Health"], repoCategories={R: ["Billing", "Auth", "Reports"]}, categoryFloorMin=3), todos=TODOS,
            smallWins=dict(total=5, byArea={f"{R}/billing": 3, "home": 2}))

def run():
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=['--no-sandbox']); errors = []
        def page(data):
            c = b.new_context(viewport=dict(width=1440, height=900)); p = c.new_page()
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.add_init_script('window.EventSource=class{};')
            state = json.loads(json.dumps(data)); state['adds'] = []
            def route(r):
                u = r.request.url
                if u.endswith('/'): r.fulfill(body=HTML, content_type='text/html')
                elif 'data.json' in u: r.fulfill(json=state)
                elif u.endswith('/api/todo/add'):
                    body = r.request.post_data_json; state['adds'].append(body)
                    t = dict(body, id=f"n{len(state['todos'])}", done=False, source='TODO.md'); state['todos'].append(t); r.fulfill(json={'ok': True, 'todo': t})
                else: r.fulfill(status=404, body='')
            p.route('http://t.test/**', route); p.goto('http://t.test/'); p.wait_for_function(f'loaded&&agents.length==={len(data["agents"])}'); p.wait_for_timeout(400)
            return p, state

        p, state = page(DATA)
        hq = lambda: p.evaluate(f'''(()=>{{const b=BLDS.find(b=>b.repo==="{R}"&&b.role==="hq");
          const all=BLDS.filter(b=>b.repo==="{R}"&&(b.role==="hq"||b.role==="annex"));
          return {{floors:all.flatMap(b=>b.floors.map(F=>({{kind:F.kind,name:F.name,cat:!!(F.team&&F.team.cat),people:(F.people||[]).concat(F.away||[]).map(a=>a.branch)}})))}}}})()''')
        # 1) Billing has 4 citizens (>= 3): it gets a floor, fix/ branch included.
        fl = hq()["floors"]
        billing = [F for F in fl if F["name"].startswith("Billing")]
        assert len(billing) == 1 and billing[0]["cat"], fl
        assert sorted(billing[0]["people"]) == sorted(["feat/billing-retry", "feat/proration", "fix/invoice-rounding", "feat/usage-meter"]), billing
        # 2) Auth (1 citizen) has no floor; its citizen stays with a branch-prefix team.
        assert not any("Auth" in F["name"] for F in fl), fl
        sso = [F for F in fl if "feat/sso-login" in F["people"]]
        assert sso and not sso[0]["cat"], sso
        # 3) Teams still own the other floors: fix/flaky-ci is in Bug Squad, not with Billing.
        assert any("Bug Squad" in F["name"] and "fix/flaky-ci" in F["people"] for F in fl), fl
        assert not any("Bug Squad" in F["name"] and "fix/invoice-rounding" in F["people"] for F in fl)

        # 3b) Sections: small categories sit together on their team floor; category floors have none.
        secs = p.evaluate(f'''BLDS.filter(b=>b.repo==="{R}").flatMap(b=>b.floors.filter(F=>F.kind==="team").map(F=>({{name:F.name,secs:sectionsOf(F).map(q=>[q.name,q.people.map(a=>a.branch).sort()])}})))''')
        pe = [x for x in secs if x["name"].startswith("Product Eng")][0]["secs"]
        assert pe == [["Auth", ["feat/sso-login"]], ["Reports", ["feat/reports-export"]], [None, ["feat/onboarding"]]], pe
        assert [x for x in secs if x["name"] == "Billing"][0]["secs"] == [], "no sections on a category floor"
        assert [x for x in secs if x["name"].startswith("Bug Squad")][0]["secs"] == [], "no sections when nobody has a category"
        p.evaluate(f'open3D("bld",BLDS.find(b=>b.repo==="{R}"&&b.role==="hq"))'); p.wait_for_timeout(1800)
        assert 'Auth, Reports' in p.locator('#v3floors').inner_text(), p.locator('#v3floors').inner_text()
        fi = p.evaluate(f'(()=>{{const b=V3.b;return b.floors.findIndex(F=>F.name.startsWith("Product Eng"))}})()')
        p.locator(f'#v3floors .row[data-floor="{fi}"]').click(); p.wait_for_timeout(1800)
        if SHOTS: p.screenshot(path=f"{SHOTS}/cat_sections.png")
        p.keyboard.press('Escape'); p.wait_for_timeout(300); p.keyboard.press('Escape'); p.wait_for_timeout(300); p.keyboard.press('Escape'); p.wait_for_timeout(600)

        # 4) Raising the threshold removes the floor; teams take the people back.
        p.evaluate('CATMIN=5;planTown()')
        fl5 = hq()["floors"]
        assert not any(F["cat"] for F in fl5), fl5
        assert any("Bug Squad" in F["name"] and "fix/invoice-rounding" in F["people"] for F in fl5), fl5
        p.evaluate('CATMIN=3;planTown()')

        # 5) Badge: the citizen card names the category and how it was matched.
        p.evaluate(f'select(agents.find(a=>a.branch==="fix/invoice-rounding"))')
        card = p.locator('#card').inner_text()
        assert 'Category' in card and 'Billing' in card and 'by folder' in card, card
        p.evaluate(f'select(agents.find(a=>a.branch==="feat/billing-retry"))')
        assert 'by branch name' in p.locator('#card').inner_text()
        p.evaluate(f'select(agents.find(a=>a.branch==="fix/flaky-ci"))')
        assert 'Category' not in p.locator('#card').inner_text(), "no badge without a category"
        p.evaluate('select(null)')
        # Same category, same color; different categories, different colors.
        cols = p.evaluate(f'[catColor("{R}","Billing"),catColor("{R}","billing"),catColor("{R}","Auth")]')
        assert cols[0] == cols[1] != cols[2], cols
        # Face tooltip in the panel mentions it.
        assert p.evaluate(f'faceHtml(agents.find(a=>a.branch==="feat/proration")).includes("Billing")')

        # 6) Todos: @repo/Category goes to the repo, carries the category, and a Billing citizen builds it.
        site = lambda i: p.evaluate(f'(()=>{{const s=siteById.get("{i}");return s?{{personal:s.personal,d:s.d,cat:s.cat,builder:s.agent&&s.agent.category}}:null}})()')
        slot = p.evaluate(f'slotOf["{R}"]')
        assert site("b1") == dict(personal=False, d=slot, cat="Billing", builder="Billing"), site("b1")
        assert site("b2")["cat"] == "Billing" and site("b2")["d"] == slot, "category tag is case-insensitive, configured spelling wins"
        assert site("u1")["d"] == slot and site("u1")["cat"] == "Growth", "an unconfigured category still lands on the repo"
        assert site("r1")["cat"] is None and site("r1")["d"] == slot
        assert site("h1")["personal"] and site("n1")["personal"], "garden todos and non-repo prefixes are unchanged"
        assert p.locator('.row[data-site="b1"] .catchip').inner_text() == "Billing"
        assert p.locator('.row[data-site="r1"] .catchip').count() == 0
        p.evaluate('select(siteById.get("b1"))')
        assert 'Category' in p.locator('#card').inner_text() and 'Billing' in p.locator('#card').inner_text()
        p.evaluate('select(null)')
        # 7) Repo-category wins are repo work: no Personal grass from them.
        gw = p.evaluate('gardenWins()')
        assert gw.get("Personal", 0) == 0 and gw.get("Home") == 2, gw

        # 8) Add form: a chip per repo category; adding posts @repo/Category.
        p.locator('#addEntry').click(); p.wait_for_timeout(150)
        chip = p.locator('#atChips label', has_text=f'{R} · Billing')
        assert chip.count() == 1, p.locator('#atChips').inner_text()
        chip.click(); p.fill('#atTitle', 'Dunning emails')
        assert 'tempohq-node · Billing' in p.locator('#atHint').inner_text()
        p.locator('#atAdd').click(); p.wait_for_timeout(600)
        assert state['adds'] and state['adds'][-1]['area'] == f"{R}/Billing", state['adds']

        # 9) The name tag and the shoulder pin draw without errors (names on).
        p.evaluate('showNames=true'); p.wait_for_timeout(300)
        if SHOTS:
            a = p.evaluate(f'(()=>{{const a=agents.find(a=>a.branch==="feat/proration");follow=a;cam.z=3;return 1}})()'); p.wait_for_timeout(900)
            p.screenshot(path=f"{SHOTS}/cat_town.png")
            p.evaluate('follow=null;showNames=false;fit()')
            p.evaluate(f'open3D("bld",BLDS.find(b=>b.repo==="{R}"&&b.role==="hq"))'); p.wait_for_timeout(2500)
            p.screenshot(path=f"{SHOTS}/cat_hq.png")

        # 10) A town with no repo categories behaves as before (no category fields at all).
        plain = json.loads(json.dumps(DATA)); plain['config'].pop('repoCategories'); plain['config'].pop('categoryFloorMin')
        for a in plain['agents']: a.pop('category', None); a.pop('categoryBy', None)
        p2, _ = page(plain)
        assert not p2.evaluate('BLDS.some(b=>b.floors.some(F=>F.team&&F.team.cat))')
        assert p2.locator('#atChips label', has_text='·').count() == 0
        b.close()
        assert not errors, errors
    print("categories browser checks passed")

run()
