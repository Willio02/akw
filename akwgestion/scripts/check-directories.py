"""Actual React UI with a local API boundary; requests are blocked, no DB/SMTP."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
root = Path(__file__).resolve().parents[1]
js = (root / '.directory-control' / 'directory-ui-fixture.js').read_text()
css = next((root / 'dist/public/assets').glob('index-*.css')).read_text()
reports = []
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    for width in [390, 1280]:
        page = browser.new_page(viewport={'width': width, 'height': 1000})
        page.route('**/*', lambda route: route.abort())
        page.set_content('<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>')
        page.add_style_tag(content=css); page.add_script_tag(content=js)
        page.get_by_role('button', name='Nouveau client', exact=True).click()
        page.get_by_label('Nom ou raison sociale').fill('Client créé au contrôle')
        page.get_by_label('E-mail', exact=True).fill('client@example.invalid')
        page.evaluate('window.failDirectorySave = true')
        page.get_by_role('button', name='Créer la fiche', exact=True).click()
        page.get_by_text('Erreur de contrôle simulée : saisie conservée.', exact=True).wait_for()
        assert page.get_by_label('Nom ou raison sociale').input_value() == 'Client créé au contrôle'
        page.evaluate('window.pauseDirectorySave = true')
        page.get_by_role('button', name='Créer la fiche', exact=True).click()
        page.get_by_role('button', name='Enregistrement…', exact=True).wait_for()
        assert page.get_by_label('Nom ou raison sociale').is_disabled()
        assert page.get_by_role('button', name='Annuler', exact=True).is_disabled()
        assert all(page.get_by_role('button', name='Fermer', exact=True).nth(i).is_disabled() for i in range(page.get_by_role('button', name='Fermer', exact=True).count()))
        page.evaluate('window.pauseDirectorySave = false; window.releaseDirectorySave()')
        page.wait_for_function('window.directoryStores.client.length === 2')
        page.get_by_role('dialog').wait_for(state='detached')
        page.get_by_role('textbox', name='Rechercher dans clients').fill('créé au contrôle')
        assert page.get_by_text('Client créé au contrôle', exact=True).is_visible()
        assert not page.get_by_text('Client de contrôle', exact=True).is_visible()
        page.evaluate('window.setDirectoryMode("suppliers")')
        page.get_by_role('button', name='Nouveau fournisseur', exact=True).click()
        page.get_by_label('Nom ou raison sociale').fill('Fournisseur créé au contrôle')
        page.get_by_role('button', name='Créer la fiche', exact=True).click()
        page.wait_for_function('window.directoryStores.supplier.length === 2')
        page.get_by_role('dialog').wait_for(state='detached')
        assert not page.get_by_text('Client créé au contrôle', exact=True).is_visible()
        page.evaluate('window.setDirectoryMode("catalog")')
        page.get_by_role('button', name='Nouvel article', exact=True).click()
        page.locator('#article-name').fill('Article créé au contrôle')
        page.locator('#article-unit').fill('boîte')
        page.locator('#article-buy-price').fill('1200,5')
        page.get_by_role('button', name='Créer l’article', exact=True).click()
        assert page.evaluate('window.directoryStores.article.length') == 2
        assert page.locator('.article-catalog-field-error').count() > 0
        page.locator('#article-buy-price').fill('1200')
        page.locator('#article-sell-price').fill('2000,0')
        page.get_by_role('button', name='Créer l’article', exact=True).click()
        page.wait_for_function('window.directoryStores.article.length === 3')
        page.get_by_role('dialog').wait_for(state='detached')
        page.evaluate('window.setDirectoryMode("cotation")')
        page.locator('#record-party-directory').select_option('90000000-0000-4000-8000-000000000002')
        assert page.locator('#field-supplier').input_value() == 'Fournisseur de contrôle'
        page.locator('#record-article-catalog').select_option('90000000-0000-4000-8000-000000000003')
        assert page.locator('#field-subject').input_value() == 'Gants du catalogue'
        assert page.locator('#field-unit').input_value() == 'paire'
        assert page.locator('#field-buyPrice').input_value() == '700'
        page.locator('#record-article-catalog').select_option('90000000-0000-4000-8000-000000000004')
        assert page.locator('#field-buyPrice').input_value() == ''
        page.locator('#record-article-catalog').select_option('90000000-0000-4000-8000-000000000003')
        page.locator('#field-buyPrice').fill('900')
        page.locator('#record-reference').fill('COT-LOCAL')
        page.locator('#field-date').fill('2026-12-14')
        page.locator('#field-quantity').fill('2')
        page.locator('#field-status').select_option('Demandé')
        page.get_by_role('button', name='Créer l’enregistrement', exact=True).click()
        page.wait_for_function('!!window.capturedDocument')
        captured = page.evaluate('window.capturedDocument.data')
        assert captured['supplierId'] == '90000000-0000-4000-8000-000000000002'
        assert captured['articleId'] == '90000000-0000-4000-8000-000000000003'
        assert captured['buyPrice'] == 900
        assert page.locator('#field-supplierId').count() == 0 and page.locator('#field-articleId').count() == 0
        page.evaluate('window.setDirectoryMode("affair")')
        page.locator('#record-party-directory').select_option('90000000-0000-4000-8000-000000000001')
        assert page.locator('#field-client').input_value() == 'Client de contrôle'
        assert page.locator('#field-clientAddress').input_value() == 'Adresse client de contrôle'
        page.locator('#field-client').fill('Client libre personnalisé')
        assert page.locator('#record-party-directory').input_value() == ''
        page.evaluate('window.setDirectoryMode("quote")')
        page.locator('#quote-article-1-catalog').select_option('90000000-0000-4000-8000-000000000003')
        assert page.locator('#quote-article-1-subject').input_value() == 'Gants du catalogue'
        assert page.locator('#quote-article-1-sell-price').input_value() == '1500'
        page.get_by_role('button', name='Ajouter un article', exact=True).click()
        page.locator('#quote-article-2-catalog').select_option('90000000-0000-4000-8000-000000000003')
        page.get_by_role('button', name='Enregistrer les articles', exact=True).click()
        page.wait_for_function('window.capturedQuote?.length === 2')
        assert all(line['articleId'] == '90000000-0000-4000-8000-000000000003' for line in page.evaluate('window.capturedQuote'))
        assert not page.evaluate('document.documentElement.scrollWidth > innerWidth')
        page.evaluate('window.setDirectoryRole("lecture"); window.setDirectoryMode("catalog")')
        page.get_by_role('heading', name='Catalogue d’articles', exact=True).wait_for()
        assert page.get_by_role('button', name='Nouvel article', exact=True).count() == 0
        reports.append({'width': width, 'created_client_supplier_article': True, 'separate_directories': True, 'search': True, 'retained_after_error': True, 'pending_blocked': True, 'catalog_fraction_rejected': True, 'quotation_prefill_and_price_override': True, 'empty_price_cleared': True, 'client_address_and_free_input': True, 'two_catalog_quote_lines': True, 'read_only': True})
        page.close()
    browser.close()
print(json.dumps(reports, ensure_ascii=False))
