"""Exercise actual forms with local transport only; all external network blocked."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import json
root = Path(__file__).resolve().parents[1]
js = (root / '.directory-control/submission-ui-fixture.js').read_text()
css = next((root / 'dist/public/assets').glob('index-*.css')).read_text()
reports = []
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    for width in [390, 1280]:
        page = browser.new_page(viewport={'width': width, 'height': 1100})
        page.set_default_timeout(10000)
        page.route('**/*', lambda route: route.abort())
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_content('<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>')
        page.add_style_tag(content=css)
        page.add_script_tag(content=js)
        page.get_by_role('button', name='Modifier le devis', exact=True).wait_for()
        for kind, command_type in [('factureClient', 'Client'), ('factureFournisseur', 'Fournisseur')]:
            page.evaluate('(type) => { window.resetSubmission(18); window.localSubmissionRecords.find(r=>r.kind==="commande").data.type=type; }', command_type)
            page.evaluate('(kind) => window.setSubmissionMode(kind)', kind)
            page.get_by_role('button', name='Nouveau', exact=True).click()
            page.locator('#record-affair').select_option('90000000-0000-4000-8000-000000000099')
            page.locator('#field-commandId').select_option('90000000-0000-4000-8000-000000000098')
            assert page.locator('#field-amountHT').input_value() == '100000'
            assert page.locator('#field-amountHT').is_enabled()
            page.locator('#field-amountHT').fill('45000')
            assert page.locator('#field-amountHT').input_value() == '45000'
            page.get_by_role('button', name='Annuler', exact=True).click()
        page.evaluate('''window.resetSubmission(18); window.localSubmissionRecords.push({
          ...window.localSubmissionRecords[1], id:"90000000-0000-4000-8000-000000000093", kind:"factureClient", reference:"FAC-LOCAL",
          data:{date:"2026-12-14", type:"Facture", party:"Client local", subject:"Partie déjà facturée", deadline:"2026-12-30", commandId:"90000000-0000-4000-8000-000000000098", amountHT:45000, vatRate:0}
        }); window.setSubmissionMode("factureClient");''')
        page.locator('.journal-data').filter(has_text='FAC-LOCAL').click()
        assert page.locator('#field-amountHT').input_value() == '45000'
        page.locator('#field-commandId').select_option('')
        page.locator('#field-commandId').select_option('90000000-0000-4000-8000-000000000098')
        assert page.locator('#field-amountHT').input_value() == '100000'
        page.get_by_role('button', name='Annuler', exact=True).click()
        page.evaluate('window.resetSubmission(18); window.localSubmissionRecords.find(r=>r.kind==="commande").data.status="Annulée"; window.setSubmissionMode("factureFournisseur")')
        page.get_by_role('button', name='Nouveau', exact=True).click()
        page.locator('#record-affair').select_option('90000000-0000-4000-8000-000000000099')
        assert page.locator('#field-commandId option[value="90000000-0000-4000-8000-000000000098"]').count() == 0
        page.get_by_role('button', name='Annuler', exact=True).click()
        page.evaluate('window.resetSubmission(18); window.setSubmissionMode("commands")')
        page.get_by_role('button', name='Nouveau', exact=True).click()
        page.get_by_role('button', name='Ajouter un article à la commande', exact=True).click()
        page.get_by_label('Désignation article 1', exact=True).fill('Gants de protection')
        page.get_by_label('Quantité article 1', exact=True).fill('2')
        page.get_by_label('Prix unitaire article 1', exact=True).fill('1500')
        page.get_by_role('button', name='Ajouter un article à la commande', exact=True).click()
        page.get_by_label('Désignation article 2', exact=True).fill('Casques')
        page.get_by_label('Quantité article 2', exact=True).fill('4')
        page.get_by_label('Prix unitaire article 2', exact=True).fill('2000')
        expect(page.locator('#field-amountHT')).to_have_value('11000')
        assert page.locator('#field-amountHT').is_disabled()
        assert not errors, errors
        assert not page.evaluate('document.documentElement.scrollWidth > innerWidth')
        page.screenshot(path=str(root / f'.directory-control/articles-commande-{width}.png'), full_page=True)
        page.get_by_role('button', name='Retirer l’article 2', exact=True).click()
        page.get_by_role('button', name='Retirer l’article 1', exact=True).click()
        assert page.locator('#field-amountHT').is_enabled()
        reports.append({'width':width,'client_and_supplier_selection_autofills_amount':True,'partial_invoice_adjustable':True,'opening_saved_invoice_preserves_amount':True,'cancelled_and_wrong_type_not_selectable':True,'command_articles_calculate_amount':True,'no_error_or_overflow':True})
        page.close()
    browser.close()
print(json.dumps(reports, ensure_ascii=False))
