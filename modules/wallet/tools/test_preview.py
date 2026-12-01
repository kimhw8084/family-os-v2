from playwright.sync_api import sync_playwright
from pathlib import Path
import os, tempfile
p=Path(__file__).resolve().parents[1]/'design/preview.html'
out=Path(tempfile.mkdtemp(prefix='fwi-preview-'))
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=b.new_page(viewport={'width':1440,'height':1000});errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.set_content(p.read_text());page.screenshot(path=str(out/'desktop.png'),full_page=True);assert page.locator('h1').inner_text()=='Your household at a glance'
 page.locator('#owner').select_option('Jamie');assert page.locator('.metric strong').nth(1).inner_text()=='2';page.locator('#owner').select_option('all')
 page.locator('#nav button[data-page="Wallet"]').click();assert page.locator('.credit:visible').count()==4;page.locator('#filter').fill('Gold');assert page.locator('.credit:visible').count()==1;page.locator('.credit:visible').click();assert page.locator('#detail').is_visible();page.locator('#close').click()
 for name in ['Bonuses','Calendar','Benefits','Renewals','Analytics','Purchase']:
  page.locator(f'#nav button[data-page="{name}"]').click();assert page.locator('h1').inner_text()==name
 page.locator('#purchase').fill('1000');assert '$196' in page.locator('#calc').inner_text();page.locator('#theme').click();assert page.locator('html').get_attribute('class')=='dark';page.locator('#theme').click();page.locator('#nav button[data-page="Today"]').click()
 for width in [360,390,430,768,1024,1440]:
  page.set_viewport_size({'width':width,'height':844});assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),width
 page.set_viewport_size({'width':390,'height':844});page.screenshot(path=str(out/'mobile.png'),full_page=True);page.locator('#bottom button[data-page="More"]').click();page.locator('#detail button[data-page="Renewals"]').click();assert page.locator('h1').inner_text()=='Renewals';page.locator('[data-renew]').first.click();assert page.locator('#detail input[type=checkbox]').count()==5;page.locator('#detail input').first.check();assert not errors,errors
 print('PASS: Chromium preview browser test; eight routes, member filtering, search, modal, calculator, theme, mobile nav, closure checklist and no horizontal overflow at 360/390/430/768/1024/1440. No JS errors. Not production app qualification.')
 b.close()
