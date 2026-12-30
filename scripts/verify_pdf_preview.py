"""Run after building app/dist. Requires Playwright (WebKit, Chromium) and ReportLab."""
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen.canvas import Canvas

DIST = Path(__file__).resolve().parents[1] / 'app/dist'


def sample():
    # The only marks on the page require a predefined CMap. A broken viewer
    # can still report a successful page render while leaving this page blank.
    pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
    data = BytesIO()
    pdf = Canvas(data, pagesize=(595, 842))
    for text in ('中文打印预览', '双面文档测试'):
        pdf.setFont('STSong-Light', 64)
        pdf.drawString(55, 420, text)
        pdf.showPage()
    pdf.save()
    return data.getvalue()


def verify(engine, fixture):
    maps = set()

    def respond(route):
        url = urlsplit(route.request.url)
        if url.scheme == 'blob' and url.path.startswith('https://print.test/'):
            return route.continue_()
        if url.hostname != 'print.test':
            return route.abort()
        if url.path == '/sample.pdf':
            return route.fulfill(body=fixture, content_type='application/pdf')
        file = (DIST / ('index.html' if url.path == '/preview/test' else url.path[1:])).resolve()
        if not file.is_relative_to(DIST) or not file.is_file():
            return route.abort()
        if file.suffix == '.bcmap':
            maps.add(file.name)
        route.fulfill(path=file)

    browser = engine.launch()
    page = browser.new_page(viewport={'width': 1440, 'height': 900}, service_workers='block')
    page.route('**/*', respond)
    page.add_init_script("""
      history.replaceState({usr:{filePath:'/sample.pdf',fileName:'sample.pdf'}},'')
      window.__TAURI__ = {}
      window.__TAURI_INTERNALS__ = {
        metadata: {currentWindow:{label:'main'}, currentWebview:{label:'main'}},
        transformCallback: () => 1, unregisterCallback: () => {},
        invoke: async cmd => {
          if(cmd==='account_current') return {success:true,data:null}
          if(cmd==='check_network_connectivity') return {success:true,data:true}
          if(cmd==='document_prepare') return {success:true,data:{path:'/sample.pdf',
            name:'sample.pdf',info:{num_pages:2,page_size:[595,842],file_size:2500}}}
          if(cmd==='plugin:fs|read_file') return (await fetch('/sample.pdf')).arrayBuffer()
          return {success:false}
        }
      }
    """)
    page.goto('https://print.test/preview/test')
    page.wait_for_function("""() => {
      const canvases = [...document.querySelectorAll('[data-page-number="1"] canvas')]
      return canvases.length >= 2 && canvases.every(c => {
        if(c.width < 80 || c.style.visibility === 'hidden') return false
        const pixels = c.getContext('2d').getImageData(0,0,c.width,c.height).data
        let ink = 0
        for(let i=0;i<pixels.length;i+=4) if(pixels[i]<200 && pixels[i+3]) ink++
        return ink > c.width*c.height*0.001 && ink < c.width*c.height*0.1
      })
    }""", timeout=15000)
    assert 'UniGB-UCS2-H.bcmap' in maps, maps
    page.get_by_role('button', name='Show back').click()
    page.locator('[data-page-number="2"] canvas').first.wait_for(state='visible')
    print(engine.name, 'PASS offline Chinese thumbnail, sheet and duplex navigation')
    browser.close()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        document = sample()
        for browser_type in (playwright.webkit, playwright.chromium):
            verify(browser_type, document)
