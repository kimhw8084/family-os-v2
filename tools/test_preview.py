"""Optional design-only smoke test; requires playwright and Chromium. No production qualification."""
from pathlib import Path
import shutil
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
url=(root/'design/preview.html').as_uri()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=shutil.which("chromium") or None,headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1440,'height':1000})
    errors=[]; page.on('pageerror',lambda e: errors.append(str(e)))
    page.set_content((root/'design/preview.html').read_text())
    assert page.locator('h1').inner_text()=='Household overview'
    page.screenshot(path=str(root/'design/desktop.png'),full_page=True)
    page.locator('aside').get_by_role('button',name='Decisions',exact=True).click()
    page.get_by_label('Decision for Wireless headphones').select_option('Keep')
    assert page.locator('#list').get_by_text('Wireless headphones').count()==0
    page.locator('aside').get_by_role('button',name='Orders',exact=True).click()
    page.get_by_label('Search items').fill('dock')
    assert page.locator('#list .row').count()==1
    page.get_by_role('button',name='Details',exact=True).click()
    assert page.locator('dialog').is_visible()
    page.get_by_role('button',name='Close',exact=True).click()
    page.get_by_label('Family member').select_option('Member 2')
    assert page.locator('#list .row').count()==1
    page.get_by_label('Family member').select_option('All')
    page.locator('aside').get_by_role('button',name='Refunds',exact=True).click()
    assert '$84.99' in page.locator('#content').inner_text()
    page.locator('aside').get_by_role('button',name='Bonuses',exact=True).click()
    assert '$200.00 shortfall' in page.locator('#bonus').inner_text()
    page.locator('aside').get_by_role('button',name='Trips',exact=True).click()
    assert '2 eligible packages' in page.locator('#content').inner_text()
    page.get_by_label('Package prepared').check()
    assert '1 prepared' in page.locator('#content').inner_text()
    page.get_by_role('button',name='Next',exact=True).click()
    assert 'Kitchen organizer' in page.locator('.code').inner_text()
    page.get_by_role('button',name='Toggle theme').click()
    assert page.locator('html').get_attribute('class')=='dark'
    page.get_by_role('button',name='Toggle theme').click()
    for w in [360,390,430,768,1024,1440,1920]:
        page.set_viewport_size({'width':w,'height':900})
        for route in ['Overview','Orders','Decisions','Returns','Trips','Refunds','Bonuses','Actions','Calendar','Inbox','Integrations','Cards','Benefits','More']:
            page.evaluate('(route)=>go(route)',route)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(w,route)
    page.close(); page=browser.new_page(viewport={'width':390,'height':844}); page.on('pageerror',lambda e: errors.append(str(e))); page.set_content((root/'design/preview.html').read_text())
    page.screenshot(path=str(root/'design/mobile.png'),full_page=True)
    page.locator('nav.mobile').get_by_role('button',name='Orders',exact=True).click()
    assert page.locator('h1').inner_text()=='Orders'
    assert not errors,errors
    browser.close()
print('PASS: design-only Chromium preview, 14 routes at 7 widths, decision/search/filter/dialog/refund/bonus/trip/theme/mobile nav.')
