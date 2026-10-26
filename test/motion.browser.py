"""Optional browser regression suite, no production dependencies.
Run: python3 -m pip install playwright && python3 -m playwright install chromium
     python3 test/motion.browser.py
Uses intercepted HTTP responses; no private repositories or local town data needed.
"""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

HTML = (Path(__file__).resolve().parents[1] / 'public/index.html').read_text()
BASE = dict(demo=False, agents=[dict(id='agent-1', repo='test-repo', title='feat/login', branch='feat/login', status='working', last='2026-10-25T20:00:00Z')], todos=[], links=[], quests={}, sample=None)

def fill_todo(page, title):
    if page.locator('#addSlot').get_attribute('data-open')!='true':
        page.locator('#addEntry').click()
        page.wait_for_function("document.getElementById('addSlot').dataset.open==='true'")
    page.locator('#atTitle').fill(title)

def run():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--no-sandbox'])
        context = browser.new_context(viewport=dict(width=1440, height=900))
        errors=[]
        def setup(reduced=False):
            page=context.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')
            state=json.loads(json.dumps(BASE));state['mode']='ok';state['writes']=0
            page.add_init_script('window.EventSource=class { constructor(){} };')
            def route(r):
                path=r.request.url.split('town.test')[-1]
                if path=='/': r.fulfill(body=HTML,content_type='text/html')
                elif path=='/data.json': r.fulfill(json=state)
                elif path=='/api/todo/add':
                    state['writes']+=1
                    if state['mode']=='error': r.fulfill(status=500,json={'error':'Test save failed'});return
                    if state['mode']=='network': r.abort();return
                    t=dict(r.request.post_data_json,id='todo-'+str(state['writes']),done=False,source='test')
                    state['todos'].append(t)
                    if state['mode']=='hold': state['pending']=(r,t);return
                    r.fulfill(json={'ok':True,'todo':t})
                else: r.fulfill(status=404,body='')
            page.route('http://town.test/**',route)
            page.goto('http://town.test/');page.wait_for_function('loaded && agents.length===1')
            return page,state

        page,state=setup()
        assert page.locator('#taskReceipt').is_hidden()
        assert page.locator('#townActivity').is_hidden(), 'Do not replay arrival at bootstrap'
        page.locator('#addEntry').click()
        page.locator('#atChips label', has_text='test-repo').click()
        fill_todo(page,'Fix <login> & redirect')
        page.locator('#atAdd').click()
        page.wait_for_function('recentTasks.size===1')
        assert page.locator('#atTitle').input_value()==''
        assert 'Fix <login> & redirect' in page.locator('#receiptText').inner_text()
        assert page.evaluate('siteById.get("todo-1").d===slotOf["test-repo"]')
        assert page.locator('[data-site="todo-1"]').inner_text().endswith('✓ Added')
        assert page.locator('#receiptShow').is_visible()
        assert page.evaluate('camAnim===null'), 'Adding must not steal camera'
        page.screenshot(path='/tmp/agent-town-delivery.png')
        page.locator('#receiptShow').click()
        assert page.evaluate('!!sel && sel.id==="todo-1"')
        # Same data can arrive repeatedly without a second celebration.
        page.evaluate('applyData('+json.dumps(state)+')')
        assert page.evaluate('deliveries.length')==1
        # Rapid confirmed adds retain distinct IDs and group confirmation.
        for title in ['Second task','Third task']:
            fill_todo(page,title);page.locator('#atAdd').click()
            page.wait_for_function('!addingTodo')
        assert state['writes']==3
        assert '3 tasks added' in page.locator('#receiptText').inner_text()
        # Saved but no room: no false "site ready" or broken Show me.
        page.evaluate('for(const k of SLOTS)LOTS[k]=[]')
        fill_todo(page,'No space');page.locator('#atAdd').click();page.wait_for_function('!addingTodo')
        assert page.locator('#receiptShow').is_hidden()
        page.wait_for_timeout(2100)
        # Backend failure and transport failure preserve the draft; never celebrate.
        page.evaluate('hideReceipt();deliveries.length=0')
        state['mode']='error'
        fill_todo(page,'Keep my draft');page.locator('#atAdd').click();page.wait_for_function('!addingTodo')
        assert page.locator('#atTitle').input_value()=='Keep my draft'
        assert 'Test save failed' in page.locator('#todoError').inner_text()
        assert page.locator('#taskReceipt').is_hidden()
        state['mode']='network'
        page.locator('#atAdd').click();page.wait_for_function('!addingTodo')
        assert page.locator('#taskReceipt').is_hidden()
        page.close()

        page,state=setup(reduced=True)
        assert page.evaluate('motionPreference.matches')
        fill_todo(page,'Personal task');page.locator('#atAdd').click();page.wait_for_function('!addingTodo')
        assert page.evaluate('siteById.get("todo-1").personal')
        assert page.evaluate('deliveries.every(d=>!d.flight)')
        assert page.locator('#deliveryToken').is_hidden()
        assert page.locator('.task-new').evaluate('e=>getComputedStyle(e).animationName')=='none'
        page.locator('#receiptShow').click()
        assert page.evaluate('camAnim===null')
        page.screenshot(path='/tmp/agent-town-reduced.png')
        page.close()

        page,state=setup()
        # Genuine stale/PR work gets a persistent nonblocking loader.
        state['stale']=True
        page.evaluate('applyData('+json.dumps(state)+')')
        assert page.locator('#townActivity').is_visible()
        assert page.locator('.activity-scan').is_visible()
        state['stale']=False
        state['agents'].append(dict(state['agents'][0],id='agent-2',title='feat/new'))
        page.evaluate('applyData('+json.dumps(state)+')')
        assert 'New worktree' in page.locator('#activityText').inner_text()
        assert page.locator('.activity-scan').is_hidden(), 'Do not claim loading after data is ready'
        until=page.evaluate('activityUntil')
        page.evaluate('applyData('+json.dumps(state)+')')
        assert page.evaluate('activityUntil')==until, 'Do not replay on each poll'
        state['agents'].append(dict(state['agents'][0],id='agent-3',repo='second-repo'))
        page.evaluate('applyData('+json.dumps(state)+')')
        assert 'second-repo' in page.locator('#activityText').inner_text()
        assert page.locator('#loader').is_hidden(), 'Do not replay first-launch bus'
        # Offscreen/repositioned destination: no token flying to an incorrect screen point.
        page.evaluate('cam.ox=-10000')
        fill_todo(page,'Offscreen task');page.locator('#atAdd').click();page.wait_for_function('!addingTodo')
        page.wait_for_timeout(100)
        assert page.locator('#deliveryToken').is_hidden()
        page.locator('#receiptShow').click();page.wait_for_timeout(500)
        # Exercise interrupted and low-CPU rendering, without asserting unmeasured FPS.
        cdp=context.new_cdp_session(page);cdp.send('Emulation.setCPUThrottlingRate',{'rate':4})
        fill_todo(page,'Slow CPU task');page.locator('#atAdd').click();page.wait_for_function('!addingTodo')
        page.wait_for_timeout(1600)
        assert page.locator('#taskReceipt').is_visible()
        page.screenshot(path='/tmp/agent-town-motion.png')
        cdp.send('Emulation.setCPUThrottlingRate',{'rate':1})
        page.close()
        page,state=setup()
        # Awaited save never shows success early, accepts no duplicate submit,
        # and preserves edits typed while the request is in flight.
        state['mode']='hold'
        fill_todo(page,'Saving task');page.locator('#atAdd').click()
        page.wait_for_function('addingTodo')
        assert page.locator('#taskReceipt').is_hidden()
        fill_todo(page,'Next draft')
        page.locator('#addTodo').evaluate('e=>e.dispatchEvent(new Event("submit",{cancelable:true}))')
        assert state['writes']==1
        r,t=state.pop('pending');r.fulfill(json={'ok':True,'todo':t})
        page.wait_for_function('!addingTodo')
        assert page.locator('#atTitle').input_value()=='Next draft'
        # Deferred 3D cue and Show me return to town without errors.
        state['mode']='ok'
        page.evaluate('open3D("town")');page.wait_for_function('V3.on')
        page.locator('#addTodo').evaluate('e=>e.dispatchEvent(new Event("submit",{cancelable:true}))');page.wait_for_function('!addingTodo')
        assert page.locator('#deliveryToken').is_hidden()
        page.locator('#receiptShow').click();page.wait_for_function('!V3.on')
        assert page.evaluate('sel.id==="todo-2"')
        page.wait_for_timeout(500)
        # Live preference changes stop a token immediately.
        fill_todo(page,'Interrupt me');page.locator('#atAdd').click();page.wait_for_function('!addingTodo')
        page.emulate_media(reduced_motion='reduce');page.wait_for_timeout(50)
        assert page.locator('#deliveryToken').is_hidden()
        page.close()
        # Narrow viewport and zero-agent town still expose Personal in dropdown.
        page,state=setup();page.set_viewport_size(dict(width=390,height=844))
        page.evaluate('applyData({agents:[],todos:[],links:[],quests:{},demo:true})')
        assert page.locator('#atChips input').count()==6 and page.locator('#atChips input:checked').get_attribute('value')==''  # Personal + 5 categories; Personal is the default
        fill_todo(page,'Mobile task');page.locator('#atAdd').click();page.wait_for_function('!addingTodo')
        assert page.locator('#taskReceipt').is_visible()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.close()
        browser.close()
        assert not errors, errors
        print('PASS: save, failure, network, placement, burst, repeat poll, overflow, reduced motion, activity, offscreen, 4x CPU, mobile; no page errors')

if __name__=='__main__': run()
