"""Exercise real VAT/forms locally with the directory API boundary isolated."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
root = Path(__file__).resolve().parents[1]
js = (root / '.directory-control/directory-ui-fixture.js').read_text()
css = next((root / 'dist/public/assets').glob('index-*.css')).read_text()
reports = []
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    for width in [390, 1280]:
        page = browser.new_page(viewport={'width': width, 'height': 1000})
        page.set_default_timeout(10000)
        page.route('**/*', lambda route: route.abort())
        page.set_content('<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>')
        page.add_style_tag(content=css); page.add_script_tag(content=js)
        for mode in ['vat-quote', 'vat-client', 'vat-supplier']:
            page.evaluate('(mode) => { delete window.capturedDocument; window.setDirectoryMode(mode); }', mode)
            key = 'quoteVatRate' if mode == 'vat-quote' else 'vatRate'
            select = page.locator(f'#field-{key}')
            select.wait_for(); assert select.input_value() == ''
            select.select_option('18')
            totals = page.get_by_label('Totaux estimés avec TVA')
            expected_ht = 2 * 1500 if mode == 'vat-quote' else 100000
            normalized = totals.inner_text().replace('\u202f', '').replace('\u00a0', '').replace(' ', '')
            assert str(round(expected_ht * 0.18)) in normalized
            assert str(expected_ht + round(expected_ht * 0.18)) in normalized
            page.get_by_role('button', name='Enregistrer la version', exact=True).click()
            page.wait_for_function('(key) => window.capturedDocument?.data[key] === 18', arg=key)
            select.select_option('0')
            normalized = totals.inner_text().replace('\u202f', '').replace('\u00a0', '').replace(' ', '')
            assert str(expected_ht) in normalized and 'TVA(0%)' in normalized
            page.get_by_role('button', name='Enregistrer la version', exact=True).click()
            page.wait_for_function('(key) => window.capturedDocument?.data[key] === 0', arg=key)
            assert not page.evaluate('document.documentElement.scrollWidth > innerWidth')
        page.evaluate('delete window.capturedDocument; window.setDirectoryMode("vat-legacy")')
        page.locator('#field-quoteVatRate').wait_for()
        assert page.locator('#field-quoteVatRate').input_value() == '5'
        page.get_by_role('button', name='Enregistrer la version', exact=True).click()
        page.wait_for_function('window.capturedDocument?.data.quoteVatRate === 5')
        page.locator('#field-quoteVatRate').select_option('18')
        assert page.locator('#field-quoteVatRate').input_value() == '18'
        page.evaluate('window.setDirectoryMode("vat-readonly")')
        page.locator('#field-quoteVatRate').wait_for()
        assert page.locator('#field-quoteVatRate').is_disabled()
        reports.append({'width': width, 'devis_factures_client_fournisseur': True, 'yes_18_no_0': True, 'instant_totals': True, 'numeric_payload': True, 'no_implicit_choice': True, 'historical_rate_retained': True, 'read_only': True, 'no_overflow': True})
        page.close()
    browser.close()
print(json.dumps(reports, ensure_ascii=False))
